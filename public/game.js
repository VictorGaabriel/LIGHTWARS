/* LIGHT WARS - cliente */
const socket = io();
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let cfg = null, me = null, roomCode = null, room = null, screen = 'home';
const players = new Map(); // id -> estado de render
let bullets = [], lastState = null, stateAt = 0, timeLeft = 0, phase = 'lobby';
const particles = [], floaters = [];
let shake = 0, flash = 0;

const WCOL = { pistola: '#00d9ff', ak47: '#ff9d2e', sniper: '#ff2d55', escopeta: '#ffd24a', metralhadora: '#b57bff' };
const PCOL = ['#ff2d55', '#9b5cff', '#ff9d2e', '#2ee6c8', '#ff5ec4', '#c8ff3d', '#5c8cff', '#ff6a3d'];
const MAPCOL = { grid: '#00d9ff', reator: '#ff2d55', labirinto: '#9b5cff' };
const WINFO = {
  pistola: 'Equilibrada. Boa cadência e alcance médio.',
  ak47: 'Automática. Boa cadência de tiros.',
  sniper: 'Dano enorme, precisão total, disparo lento.',
  escopeta: 'Devastadora à curta distância.',
  metralhadora: 'Altíssima velocidade, dano baixo.',
};
const WSVG = {
  pistola: '<rect x="18" y="14" width="50" height="12" rx="2"/><rect x="22" y="26" width="14" height="22" rx="2"/><rect x="40" y="26" width="10" height="6"/>',
  ak47: '<rect x="4" y="18" width="92" height="7"/><rect x="30" y="14" width="40" height="14" rx="2"/><path d="M50 28h12l-4 24h-12z"/><path d="M14 26h20v10h-20z"/><rect x="96" y="20" width="14" height="3"/>',
  sniper: '<rect x="2" y="24" width="112" height="5"/><rect x="30" y="14" width="30" height="7" rx="3"/><rect x="40" y="21" width="4" height="4"/><rect x="2" y="20" width="30" height="16" rx="3"/><rect x="60" y="29" width="8" height="14"/>',
  escopeta: '<rect x="14" y="16" width="96" height="5"/><rect x="14" y="23" width="96" height="5"/><rect x="50" y="29" width="26" height="8" rx="3"/><path d="M2 20h14v20h-14z"/>',
  metralhadora: '<rect x="14" y="16" width="64" height="14" rx="3"/><rect x="78" y="20" width="30" height="5"/><rect x="26" y="30" width="20" height="18" rx="3"/><path d="M6 14h10v26h-10z"/><rect x="56" y="10" width="14" height="6"/>',
};

function showScreen(id) { screen = id; $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id)); }
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), 2600); }
function err(t) { $('#homeErr').textContent = t; toast(t); }
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');

/* ---------------- ÁUDIO (sintetizado) ---------------- */
let AC = null;
function audio() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (AC && AC.state === 'suspended') AC.resume(); return AC; }
function noise(dur, vol, freq, q = 1) {
  const a = audio(); if (!a) return;
  const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = a.createBufferSource(); s.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = a.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(a.destination); s.start();
}
function tone(f1, f2, dur, vol, type = 'square') {
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain(); o.type = type;
  o.frequency.setValueAtTime(f1, a.currentTime); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), a.currentTime + dur);
  g.gain.setValueAtTime(vol, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + dur);
}
const sfx = {
  pistola: () => { tone(900, 200, 0.12, 0.08); noise(0.1, 0.25, 1800); },
  ak47: () => { tone(300, 80, 0.1, 0.1, 'sawtooth'); noise(0.12, 0.3, 900); },
  sniper: () => { tone(160, 30, 0.5, 0.25, 'sawtooth'); noise(0.5, 0.5, 500, 0.5); },
  escopeta: () => { tone(120, 30, 0.3, 0.25, 'sawtooth'); noise(0.35, 0.6, 400, 0.4); },
  metralhadora: () => { tone(500, 150, 0.05, 0.06); noise(0.05, 0.2, 2500); },
  hit: () => { tone(200, 60, 0.12, 0.15, 'triangle'); },
  kill: () => { tone(600, 100, 0.5, 0.2, 'sawtooth'); noise(0.4, 0.3, 300); },
  respawn: () => { tone(200, 900, 0.3, 0.12, 'sine'); },
  beep: (hi) => { tone(hi ? 1200 : 600, hi ? 1200 : 600, 0.2, 0.15, 'sine'); },
};
function dist2listener(x, y) { const p = players.get(me); if (!p) return 1; return Math.max(0.25, 1 - Math.hypot(p.x - x, p.y - y) / 1800); }

/* ---------------- HOME / SALAS ---------------- */
const params = new URLSearchParams(location.search);
if (params.get('sala')) $('#code').value = params.get('sala').toUpperCase().slice(0, 5);
$('#name').value = localStorage.getItem('lw_name') || '';
function getName() { const n = $('#name').value.trim(); if (!n) { err('Digite seu nome para começar.'); $('#name').focus(); return null; } localStorage.setItem('lw_name', n); return n; }
$('#btnCreate').onclick = () => { audio(); const n = getName(); if (n) socket.emit('create', { name: n }); };
$('#btnJoin').onclick = () => { audio(); const n = getName(); if (!n) return; const c = $('#code').value.trim(); if (c.length < 5) return err('Digite o código de 5 caracteres da sala.'); socket.emit('join', { code: c, name: n }); };
$('#code').addEventListener('keydown', (e) => e.key === 'Enter' && $('#btnJoin').click());
socket.on('err', err);
socket.on('init', (d) => { cfg = d; buildLobbyUI(); });
socket.on('disconnect', () => toast('Conexão perdida. Recarregue a página.'));
socket.on('joined', ({ code, you }) => {
  me = you; roomCode = code; $('#roomCode').textContent = code;
  history.replaceState(null, '', '?sala=' + code);
  showScreen('lobby');
});

function inviteLink() { return location.origin + '/?sala=' + roomCode; }
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); } catch (e) {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) {} t.remove();
  }
  toast(msg);
}
$('#btnCopyCode').onclick = () => copy(roomCode, 'Código copiado: ' + roomCode);
$('#btnCopyLink').onclick = async () => {
  const text = `Entre na minha sala do LIGHT WARS! Código: ${roomCode}\n${inviteLink()}`;
  copy(text, 'Convite copiado! Envie para os amigos.');
};

function buildLobbyUI() {
  const ms = $('#mapSel'); ms.innerHTML = Object.entries(cfg.maps).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join('');
  const maxd = 1000;
  $('#weapons').innerHTML = Object.entries(cfg.weapons).map(([k, w]) => `
    <div class="wcard" data-w="${k}">
      <svg viewBox="0 0 120 56" fill="${WCOL[k]}" style="color:${WCOL[k]}">${WSVG[k]}</svg>
      <h4 style="color:${WCOL[k]}">${w.name}</h4>
      <div class="st">Dano: <b>${w.dmg}${w.pellets > 1 ? ' ×' + w.pellets : ''}</b><div class="bar"><i style="width:${Math.min(100, w.dmg * 2)}%"></i></div>
      Cadência<div class="bar"><i style="width:${Math.min(100, (1000 / w.cd) * 5.5)}%"></i></div>
      Alcance<div class="bar"><i style="width:${Math.min(100, w.range / 20)}%"></i></div>
      <span>${WINFO[k]}</span></div>
    </div>`).join('');
  $$('.wcard').forEach((c) => (c.onclick = () => { socket.emit('weapon', c.dataset.w); audio(); }));
}
$('#mapSel').onchange = () => socket.emit('config', { map: $('#mapSel').value, duration: +$('#durSel').value });
$('#durSel').onchange = $('#mapSel').onchange;
$('#btnStart').onclick = () => socket.emit('start');
$('#btnAgain').onclick = () => socket.emit('again');
$('#btnRespawn').onclick = () => socket.emit('respawn');

socket.on('room', (r) => {
  room = r; phase = r.phase;
  const isHost = r.host === me;
  $('#pcount').textContent = r.players.length;
  $('#plist').innerHTML = r.players.map((p) => `<li><span>${p.id === r.host ? '<span class="crown">♛</span> ' : ''}${esc(p.name)}${p.id === me ? ' (você)' : ''}</span><small>${cfg.weapons[p.weapon].name}</small></li>`).join('');
  $('#hostCfg').style.display = isHost ? 'block' : 'none';
  $('#cfgInfo').innerHTML = isHost ? '' : `<label>MAPA: ${cfg.maps[r.map].name} • ${r.duration / 60} min</label>`;
  $('#btnStart').style.display = isHost ? 'block' : 'none';
  $('#waitHost').style.display = isHost ? 'none' : 'block';
  $('#mapSel').value = r.map; $('#durSel').value = r.duration;
  const mine = r.players.find((p) => p.id === me);
  $$('.wcard').forEach((c) => c.classList.toggle('sel', mine && c.dataset.w === mine.weapon));
  $('#btnAgain').style.display = isHost ? 'block' : 'none'; $('#endWait').style.display = isHost ? 'none' : 'block';
  for (const p of r.players) { if (!players.has(p.id)) players.set(p.id, mk(p)); const pl = players.get(p.id); pl.name = p.name; pl.color = PCOL[hash(p.id) % PCOL.length]; }
  for (const id of [...players.keys()]) if (!r.players.find((p) => p.id === id)) players.delete(id);
  if (r.phase !== 'lobby' && screen === 'lobby') showScreen('game'), resize();
});
const mk = (p) => ({ id: p.id, name: p.name, x: 0, y: 0, tx: 0, ty: 0, a: 0, hp: 100, al: 1, w: 'pistola', pr: 0, recoil: 0, init: false });
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

socket.on('lobby', () => { $('#end').classList.remove('show'); $('#death').classList.remove('show'); bullets = []; showScreen('lobby'); });
socket.on('countdown', ({ ms }) => {
  showScreen('game'); resize(); $('#end').classList.remove('show'); $('#death').classList.remove('show'); bullets = [];
  let n = Math.round(ms / 1000) - 1;
  const step = () => { if (n > 0) { big(n, 140); sfx.beep(false); n--; setTimeout(step, 1000); } else { big('LUTAR!', 110); sfx.beep(true); } };
  step();
});
function big(text, size) { const b = $('#bigmsg'); b.style.fontSize = size ? size + 'px' : ''; b.textContent = text; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); clearTimeout(big.t); big.t = setTimeout(() => (b.textContent = ''), 1600); }

socket.on('feed', ({ text, kind }) => {
  const d = document.createElement('div'); d.className = 'fi ' + kind; d.textContent = text; $('#feed').prepend(d);
  setTimeout(() => d.remove(), 5000);
  while ($('#feed').children.length > 6) $('#feed').lastChild.remove();
});

/* ---------------- ESTADO / EVENTOS ---------------- */
socket.on('state', (s) => {
  lastState = s; stateAt = performance.now(); timeLeft = s.left; phase = s.phase;
  for (const p of s.p) {
    let pl = players.get(p.id); if (!pl) { pl = mk({ id: p.id, name: '?' }); pl.color = PCOL[hash(p.id) % PCOL.length]; players.set(p.id, pl); }
    if (!pl.init || (!pl.al && p.al)) { pl.x = p.x; pl.y = p.y; pl.init = true; }
    pl.tx = p.x; pl.ty = p.y; pl.a = p.a; pl.hp = p.hp; pl.al = p.al; pl.w = p.w; pl.pr = p.pr; pl.k = p.k; pl.d = p.d; pl.s = p.s;
  }
  bullets = s.b.map((b) => ({ id: b[0], x: b[1], y: b[2], vx: b[3], vy: b[4], w: b[5] }));
});
socket.on('shot', (e) => {
  const pl = players.get(e.id); if (pl) pl.recoil = 1;
  burst(e.x + Math.cos(e.a) * 28, e.y + Math.sin(e.a) * 28, WCOL[e.weapon], e.weapon === 'escopeta' ? 8 : 3, 120, 0.15);
  const v = dist2listener(e.x, e.y); if (v > 0.2) { const a = audio(); if (a) sfx[e.weapon](); }
});
socket.on('impact', (e) => burst(e.x, e.y, WCOL[e.weapon], 5, 140, 0.3));
socket.on('hit', (e) => {
  burst(e.x, e.y, '#ff2d55', 12, 220, 0.5); burst(e.x, e.y, WCOL[e.weapon], 6, 160, 0.4);
  floaters.push({ x: e.x, y: e.y - 30, t: '-' + e.dmg, life: 1, c: e.by === me ? '#ffd24a' : '#ff6b86' });
  if (e.target === me) { shake = 10; flash = 1; sfx.hit(); if (navigator.vibrate) navigator.vibrate(60); } else if (e.by === me) sfx.hit();
});
socket.on('kill', (e) => {
  burst(e.x, e.y, '#ff2d55', 40, 400, 0.9); burst(e.x, e.y, '#9b5cff', 30, 300, 0.9); shake = Math.max(shake, 14);
  sfx.kill();
  big(`${e.victimName.toUpperCase()} FOI ELIMINADO!`, Math.min(70, innerWidth / 12));
});
socket.on('respawn', (e) => {
  const pl = players.get(e.id); if (pl) { pl.init = false; }
  if (e.id === me) { $('#death').classList.remove('show'); sfx.respawn(); } else if (pl) burst(pl.tx, pl.ty, '#00d9ff', 20, 200, 0.6);
});
let respTimer = null;
socket.on('eliminated', (e) => {
  $('#dBy').textContent = e.by || 'ninguém (acidente)'; $('#dScore').textContent = e.score; $('#dKills').textContent = e.kills;
  $('#dTime').textContent = Math.floor(e.time / 60) + ':' + String(e.time % 60).padStart(2, '0');
  $('#death').classList.add('show');
  const btn = $('#btnRespawn'); btn.disabled = true; let left = Math.ceil(e.respawnIn / 1000);
  clearInterval(respTimer);
  const upd = () => { if (left > 0) { btn.textContent = `VOLTAR À PARTIDA (${left})`; left--; } else { btn.textContent = 'VOLTAR À PARTIDA'; btn.disabled = false; clearInterval(respTimer); } };
  upd(); respTimer = setInterval(upd, 1000);
});
socket.on('ended', ({ winner, ranking }) => {
  $('#death').classList.remove('show');
  $('#winner').textContent = winner === 'EMPATE' ? 'EMPATE!' : '🏆 ' + winner.toUpperCase() + ' VENCEU!';
  $('#endTable').innerHTML = '<tr><th>#</th><th>JOGADOR</th><th>ELIM.</th><th>MORTES</th><th>PTS</th></tr>' + ranking.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.score}</td></tr>`).join('');
  $('#end').classList.add('show'); sfx.beep(true);
});

/* ---------------- ENTRADAS ---------------- */
const keys = {}; let mouse = { x: 0, y: 0, down: false, active: false }, stick = { x: 0, y: 0 }, fireTouch = false, lastAim = 0;
addEventListener('keydown', (e) => {
  if (screen !== 'game' || e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  const n = +e.key; if (n >= 1 && n <= 5) socket.emit('weapon', Object.keys(cfg.weapons)[n - 1]);
});
addEventListener('keyup', (e) => (keys[e.code] = false));
const cv = $('#cv'), ctx = cv.getContext('2d');
cv.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true; });
cv.addEventListener('mousedown', (e) => { mouse.down = true; mouse.active = true; mouse.x = e.clientX; mouse.y = e.clientY; audio(); });
addEventListener('mouseup', () => (mouse.down = false));
cv.addEventListener('contextmenu', (e) => e.preventDefault());

(function touchSetup() {
  const st = $('#stick'), kn = $('#knob');
  const move = (t) => { const r = st.getBoundingClientRect(); let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2); const m = Math.hypot(dx, dy), max = 50; if (m > max) { dx = dx / m * max; dy = dy / m * max; } stick.x = dx / max; stick.y = dy / max; kn.style.transform = `translate(${dx}px,${dy}px)`; };
  const reset = () => { stick.x = stick.y = 0; kn.style.transform = ''; };
  let sid = null;
  st.addEventListener('touchstart', (e) => { e.preventDefault(); sid = e.changedTouches[0].identifier; move(e.changedTouches[0]); audio(); }, { passive: false });
  st.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === sid) move(t); }, { passive: false });
  st.addEventListener('touchend', (e) => { for (const t of e.changedTouches) if (t.identifier === sid) reset(); });
  st.addEventListener('touchcancel', reset);
  const fb = $('#fireBtn');
  fb.addEventListener('touchstart', (e) => { e.preventDefault(); fireTouch = true; fb.classList.add('on'); audio(); }, { passive: false });
  fb.addEventListener('touchend', () => { fireTouch = false; fb.classList.remove('on'); });
  fb.addEventListener('touchcancel', () => { fireTouch = false; fb.classList.remove('on'); });
})();

function nearestEnemy() {
  const m = players.get(me); if (!m) return null; let best = null, bd = 1e9;
  for (const p of players.values()) { if (p.id === me || !p.al || !p.init) continue; const d = Math.hypot(p.x - m.x, p.y - m.y); if (d < bd) { bd = d; best = p; } }
  return best;
}
function computeInput() {
  let mx = 0, my = 0, fire = false;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1; if (keys.KeyD || keys.ArrowRight) mx += 1;
  if (keys.KeyW || keys.ArrowUp) my -= 1; if (keys.KeyS || keys.ArrowDown) my += 1;
  mx += stick.x; my += stick.y;
  fire = mouse.down || keys.Space || fireTouch;
  const h = handInput();
  if (h) { mx += h.mx; my += h.my; fire = fire || h.fire; }
  const l = Math.hypot(mx, my); if (l > 1) { mx /= l; my /= l; }
  const m = players.get(me); let aim = lastAim;
  if (m) {
    const useMouse = mouse.active && !document.body.classList.contains('touch') && !h;
    const en = nearestEnemy();
    if (useMouse) { const w = toWorld(mouse.x, mouse.y); aim = Math.atan2(w.y - m.y, w.x - m.x); }
    else if (en) aim = Math.atan2(en.y - m.y, en.x - m.x);
    else if (l > 0.2) aim = Math.atan2(my, mx);
  }
  lastAim = aim;
  return { mx, my, aim, fire };
}
setInterval(() => { if (screen === 'game' && phase === 'playing') { const i = computeInput(); socket.emit('input', i); } }, 33);

/* ---------------- CÂMERA (MediaPipe Hands) ---------------- */
let camOn = false, stream = null, hands = null, camBusy = false, hand = null, handT = 0;
const vid = $('#vid'), vcv = $('#vidcv'), vctx = vcv.getContext('2d'), camwrap = $('#camwrap');
document.body.appendChild(camwrap); Object.assign(camwrap.style, { position: 'fixed', zIndex: 30 });
function camMsg(t, bad) { $$('.camMsg').forEach((e) => { e.textContent = t; e.style.color = bad ? '#ff6b86' : ''; }); }
function camUI() { $$('.camBtn').forEach((b) => { b.classList.toggle('on', camOn); b.textContent = camOn ? '📷 CÂMERA ATIVA (desconectar)' : '📷 CONECTAR CÂMERA'; }); camwrap.style.display = camOn ? 'block' : 'none'; $('#camGame').style.display = 'block'; }
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = () => rej(new Error('script')); document.head.appendChild(s); }); }
async function connectCamera() {
  audio();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return camMsg('Câmera indisponível: use HTTPS (ou localhost) e um navegador atualizado.', true);
  try {
    camMsg('Solicitando permissão da câmera…');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 } }, audio: false });
  } catch (e) {
    const m = { NotAllowedError: 'Permissão negada. Libere a câmera no ícone de cadeado do navegador e tente de novo.', NotFoundError: 'Nenhuma câmera encontrada neste dispositivo.', NotReadableError: 'A câmera está sendo usada por outro aplicativo.' }[e.name];
    return camMsg(m || 'Não foi possível acessar a câmera: ' + e.name, true);
  }
  vid.srcObject = stream; await vid.play().catch(() => {});
  camOn = true; camUI(); $('#camstate').textContent = 'Carregando IA…'; camMsg('Carregando reconhecimento de mãos…');
  try {
    if (!window.Hands) await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js');
    hands = new Hands({ locateFile: (f) => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/' + f });
    hands.setOptions({ maxNumHands: 1, modelComplexity: 0, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
    hands.onResults(onHands);
    await hands.initialize();
  } catch (e) { disconnectCamera(); return camMsg('Falha ao carregar o MediaPipe (verifique a internet).', true); }
  camMsg('Câmera ativa! Mão aberta move • punho fechado atira.');
  const loop = async () => { if (!camOn) return; if (!camBusy && vid.readyState >= 2) { camBusy = true; try { await hands.send({ image: vid }); } catch (e) {} camBusy = false; } requestAnimationFrame(loop); };
  loop();
}
function disconnectCamera() { camOn = false; hand = null; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; camUI(); camMsg(''); }
$$('.camBtn').forEach((b) => (b.onclick = () => (camOn ? disconnectCamera() : connectCamera())));
camUI();
const CONN = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
function onHands(r) {
  vctx.clearRect(0, 0, vcv.width, vcv.height);
  // zona neutra
  vctx.strokeStyle = 'rgba(0,217,255,.5)'; vctx.strokeRect(vcv.width * 0.39, vcv.height * 0.39, vcv.width * 0.22, vcv.height * 0.22);
  const lm = r.multiHandLandmarks && r.multiHandLandmarks[0];
  if (!lm) { $('#camstate').textContent = 'Mostre a mão'; return; }
  const X = (p) => (1 - p.x) * vcv.width, Y = (p) => p.y * vcv.height;
  vctx.strokeStyle = '#9b5cff'; vctx.lineWidth = 2; vctx.beginPath(); for (const [a, b] of CONN) { vctx.moveTo(X(lm[a]), Y(lm[a])); vctx.lineTo(X(lm[b]), Y(lm[b])); } vctx.stroke();
  vctx.fillStyle = '#00d9ff'; for (const p of lm) { vctx.beginPath(); vctx.arc(X(p), Y(p), 3, 0, 7); vctx.fill(); }
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let ext = 0; for (const [tip, pip] of [[8, 6], [12, 10], [16, 14], [20, 18]]) if (d(lm[tip], lm[0]) > d(lm[pip], lm[0]) * 1.05) ext++;
  const fist = ext <= 1;
  const cx = (lm[0].x + lm[9].x) / 2, cy = (lm[0].y + lm[9].y) / 2;
  const dz = (v) => { const a = Math.abs(v); return a < 0.07 ? 0 : Math.sign(v) * Math.min(1, (a - 0.07) / 0.15); };
  hand = { mx: dz(0.5 - cx), my: dz(cy - 0.5), fire: fist }; handT = performance.now();
  $('#camstate').textContent = fist ? '🔥 ATIRANDO' : 'Movendo';
}
function handInput() { return camOn && hand && performance.now() - handT < 400 ? hand : null; }

/* ---------------- RENDER ---------------- */
let cw = 0, ch = 0, sc = 1, ox = 0, oy = 0;
function resize() { const d = Math.min(devicePixelRatio || 1, 2); cw = cv.width = innerWidth * d; ch = cv.height = innerHeight * d; }
addEventListener('resize', resize); resize();
function toWorld(px, py) { const d = cw / innerWidth; return { x: (px * d - ox) / sc, y: (py * d - oy) / sc }; }
function burst(x, y, c, n, sp, life) { for (let i = 0; i < n; i++) { const a = Math.random() * 7, s = Math.random() * sp; particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, c, r: 1.5 + Math.random() * 2.5 }); } }
const hpCol = (h) => (h > 60 ? '#2ee66b' : h > 30 ? '#ffd24a' : '#ff2d55');
let lastT = performance.now(), boardT = 0;

function draw(now) {
  requestAnimationFrame(draw);
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  if (screen !== 'game' || !cfg || !room) return;
  const W = cfg.W, H = cfg.H, map = cfg.maps[room.map], col = MAPCOL[room.map] || '#00d9ff';
  sc = Math.min(cw / W, ch / H); ox = (cw - W * sc) / 2; oy = (ch - H * sc) / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#04050d'; ctx.fillRect(0, 0, cw, ch);
  const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake; shake *= 0.88; if (shake < 0.3) shake = 0;
  ctx.setTransform(sc, 0, 0, sc, ox + sx, oy + sy);
  // arena
  const g = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 900); g.addColorStop(0, '#0e1230'); g.addColorStop(1, '#070816');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = col + '22'; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = 0; x <= W; x += 50) { ctx.moveTo(x, 0); ctx.lineTo(x, H); } for (let y = 0; y <= H; y += 50) { ctx.moveTo(0, y); ctx.lineTo(W, y); } ctx.stroke();
  ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = 25; ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.strokeRect(2, 2, W - 4, H - 4);
  ctx.fillStyle = '#10142e'; ctx.lineWidth = 2;
  for (const [x, y, w, h] of map.walls) { ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h); }
  ctx.restore();
  // balas
  const el = (performance.now() - stateAt) / 1000;
  ctx.save(); ctx.lineCap = 'round';
  for (const b of bullets) {
    const x = b.x + b.vx * el, y = b.y + b.vy * el, c = WCOL[b.w], k = b.w === 'sniper' ? 0.05 : 0.025;
    ctx.shadowColor = c; ctx.shadowBlur = 14; ctx.strokeStyle = c; ctx.lineWidth = b.w === 'sniper' ? 4 : b.w === 'metralhadora' ? 2 : 3;
    ctx.beginPath(); ctx.moveTo(x - b.vx * k, y - b.vy * k); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 7); ctx.fill();
  }
  ctx.restore();
  // jogadores
  const PR = cfg.PR;
  for (const p of players.values()) {
    if (!p.init) continue;
    const k = 1 - Math.exp(-dt * 22); p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k; p.recoil *= 0.85;
    const isMe = p.id === me, c = isMe ? '#00d9ff' : p.color;
    ctx.save(); ctx.translate(p.x, p.y);
    if (!p.al) {
      ctx.globalAlpha = 0.45; ctx.strokeStyle = '#777'; ctx.lineWidth = 3; ctx.fillStyle = '#222';
      ctx.beginPath(); ctx.arc(0, 0, PR, 0, 7); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-9, -9); ctx.lineTo(9, 9); ctx.moveTo(9, -9); ctx.lineTo(-9, 9); ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = '#ff2d55'; ctx.font = 'bold 13px Segoe UI'; ctx.textAlign = 'center'; ctx.shadowColor = '#ff2d55'; ctx.shadowBlur = 8;
      ctx.fillText('ELIMINADO', 0, -PR - 14); ctx.fillStyle = '#aaa'; ctx.shadowBlur = 0; ctx.font = '12px Segoe UI'; ctx.fillText(p.name, 0, -PR - 28);
      ctx.restore(); continue;
    }
    ctx.shadowColor = c; ctx.shadowBlur = 20;
    // arma
    ctx.save(); ctx.rotate(p.a); const len = (p.w === 'sniper' ? 38 : p.w === 'escopeta' ? 32 : 28) - p.recoil * 5;
    ctx.strokeStyle = WCOL[p.w]; ctx.lineWidth = p.w === 'sniper' ? 4 : 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(len, 0); ctx.stroke(); ctx.restore();
    // corpo
    const bg = ctx.createRadialGradient(-5, -5, 2, 0, 0, PR); bg.addColorStop(0, '#fff'); bg.addColorStop(0.35, c); bg.addColorStop(1, '#0b0d22');
    ctx.fillStyle = bg; ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, PR, 0, 7); ctx.fill(); ctx.stroke();
    if (p.pr) { ctx.strokeStyle = 'rgba(255,255,255,' + (0.4 + 0.4 * Math.sin(now / 80)) + ')'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, PR + 8, 0, 7); ctx.stroke(); }
    ctx.shadowBlur = 0;
    // nome e vida
    ctx.fillStyle = isMe ? '#00d9ff' : '#fff'; ctx.font = 'bold 14px Segoe UI'; ctx.textAlign = 'center'; ctx.fillText(p.name, 0, -PR - 20);
    ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(-26, -PR - 14, 52, 7);
    ctx.fillStyle = hpCol(p.hp); ctx.fillRect(-25, -PR - 13, 50 * Math.max(0, p.hp) / 100, 5);
    ctx.restore();
  }
  // partículas
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i]; q.life -= dt; if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.94; q.vy *= 0.94;
    ctx.globalAlpha = q.life / q.max; ctx.fillStyle = q.c; ctx.shadowColor = q.c; ctx.shadowBlur = 8; ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i]; f.life -= dt; if (f.life <= 0) { floaters.splice(i, 1); continue; }
    f.y -= 40 * dt; ctx.globalAlpha = f.life; ctx.fillStyle = f.c; ctx.font = 'bold 20px Segoe UI'; ctx.textAlign = 'center'; ctx.fillText(f.t, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  // vinheta de dano
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const meP = players.get(me);
  if (flash > 0.01 || (meP && meP.al && meP.hp <= 30 && phase === 'playing')) {
    const a = Math.max(flash, meP && meP.al && meP.hp <= 30 ? 0.25 + 0.15 * Math.sin(now / 150) : 0);
    const v = ctx.createRadialGradient(cw / 2, ch / 2, ch * 0.35, cw / 2, ch / 2, ch * 0.85); v.addColorStop(0, 'rgba(255,0,40,0)'); v.addColorStop(1, `rgba(255,0,40,${a})`);
    ctx.fillStyle = v; ctx.fillRect(0, 0, cw, ch); flash *= 0.9;
  }
  hud(now, meP);
}
function hud(now, meP) {
  const s = Math.ceil(timeLeft / 1000);
  $('#timer').textContent = phase === 'playing' ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : phase === 'countdown' ? 'PREPARE-SE' : '--:--';
  if (meP) { const h = Math.max(0, meP.hp); const b = $('#myhpbar'); b.style.width = h + '%'; b.style.background = hpCol(h); $('#myhptxt').textContent = h + ' / 100'; }
  if (now - boardT > 200) {
    boardT = now;
    const list = [...players.values()].filter((p) => p.k !== undefined).sort((a, b) => b.s - a.s || a.d - b.d || a.name.localeCompare(b.name));
    $('#board').innerHTML = '<table><tr><th>#</th><th>JOGADOR</th><th>K</th><th>M</th><th>PTS</th></tr>' + list.map((p, i) => `<tr class="${p.id === me ? 'me ' : ''}${i === 0 && p.s > 0 ? 'first' : ''}"><td>${i + 1}</td><td>${i === 0 && p.s > 0 ? '👑 ' : ''}${esc(p.name)}</td><td>${p.k}</td><td>${p.d}</td><td>${p.s}</td></tr>`).join('') + '</table>';
  }
}
requestAnimationFrame(draw);
