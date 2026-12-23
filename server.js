// LIGHT WARS - servidor autoritativo (salas, movimento, tiros, colisões, vida, placar)
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
app.use(express.static(__dirname + '/public'));

const W = 1600, H = 1000, PR = 18, SPEED = 270, TICK = 30, DT = 1 / TICK;
const MAX_PLAYERS = 12, RESPAWN_MS = 3000, INVULN_MS = 80, SPAWN_PROT_MS = 2500;

const WEAPONS = {
  pistola:      { name: 'PISTOLA',      dmg: 10, cd: 330, speed: 950,  range: 650,  pellets: 1, spread: 0.02, auto: false },
  ak47:         { name: 'AK-47',        dmg: 8,  cd: 110, speed: 1000, range: 750,  pellets: 1, spread: 0.06, auto: true },
  sniper:       { name: 'SNIPER',       dmg: 50, cd: 1200, speed: 2200, range: 2000, pellets: 1, spread: 0,    auto: false },
  escopeta:     { name: 'ESCOPETA',     dmg: 25, cd: 850, speed: 850,  range: 340,  pellets: 5, spread: 0.28, auto: false },
  metralhadora: { name: 'METRALHADORA', dmg: 5,  cd: 55,  speed: 1050, range: 600,  pellets: 1, spread: 0.1,  auto: true },
};

// paredes: [x, y, w, h]
const MAPS = {
  grid: { name: 'NEON GRID', walls: [[700, 420, 200, 160], [300, 200, 40, 200], [1260, 600, 40, 200], [300, 700, 200, 40], [1100, 260, 200, 40], [760, 120, 80, 40], [760, 840, 80, 40]] },
  reator: { name: 'REATOR', walls: [[600, 300, 400, 30], [600, 670, 400, 30], [600, 300, 30, 150], [600, 550, 30, 150], [970, 300, 30, 150], [970, 550, 30, 150], [200, 450, 100, 100], [1300, 450, 100, 100]] },
  labirinto: { name: 'LABIRINTO', walls: [[250, 150, 30, 350], [250, 650, 30, 200], [520, 350, 30, 500], [520, 150, 300, 30], [820, 150, 30, 250], [820, 600, 30, 250], [1100, 300, 30, 550], [1100, 150, 300, 30], [1350, 500, 30, 350], [650, 500, 250, 30]] },
};

const rooms = new Map();
const rnd = (a, b) => a + Math.random() * (b - a);
const now = () => Date.now();

function genCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do { s = Array.from({ length: 5 }, () => c[Math.floor(Math.random() * c.length)]).join(''); } while (rooms.has(s));
  return s;
}

function hitsWall(room, x, y, r) {
  const m = MAPS[room.map];
  if (x < r || y < r || x > W - r || y > H - r) return true;
  for (const [wx, wy, ww, wh] of m.walls) {
    const cx = Math.max(wx, Math.min(x, wx + ww)), cy = Math.max(wy, Math.min(y, wy + wh));
    if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
  }
  return false;
}

function pickSpawn(room, self) {
  let best = null, bestD = -1;
  for (let i = 0; i < 40; i++) {
    const x = rnd(60, W - 60), y = rnd(60, H - 60);
    if (hitsWall(room, x, y, PR + 10)) continue;
    let d = 1e9;
    for (const p of room.players.values()) if (p !== self && p.alive) d = Math.min(d, Math.hypot(p.x - x, p.y - y));
    if (d > bestD) { bestD = d; best = { x, y }; }
  }
  return best || { x: 100, y: 100 };
}

function pub(p) { return { id: p.id, name: p.name, weapon: p.weapon, kills: p.kills, deaths: p.deaths, score: p.score }; }

function sendRoom(room) {
  io.to(room.code).emit('room', {
    code: room.code, host: room.host, phase: room.phase, map: room.map, duration: room.duration,
    players: [...room.players.values()].map(pub),
  });
}

function feed(room, text, kind) { io.to(room.code).emit('feed', { text, kind }); }

function spawnPlayer(room, p) {
  const s = pickSpawn(room, p);
  p.x = s.x; p.y = s.y; p.hp = 100; p.alive = true; p.spawnProt = now() + SPAWN_PROT_MS;
  p.lowWarned = false; p.input = { mx: 0, my: 0, aim: 0, fire: false };
}

function startMatch(room) {
  room.phase = 'countdown';
  room.bullets = [];
  for (const p of room.players.values()) { p.kills = p.deaths = p.score = p.streak = 0; p.firstBlood = false; spawnPlayer(p.room = room, p); p.spawnProt = 0; p.respawnAt = 0; }
  room.countdownEnd = now() + 4000;
  sendRoom(room);
  io.to(room.code).emit('countdown', { ms: 4000 });
}

function endMatch(room) {
  room.phase = 'ended';
  const list = [...room.players.values()].sort((a, b) => b.score - a.score || a.deaths - b.deaths);
  const top = list[0];
  const tie = list.length > 1 && list[1].score === top.score && list[1].deaths === top.deaths;
  io.to(room.code).emit('ended', {
    winner: top && !(tie && top.score === 0) ? (tie ? 'EMPATE' : top.name) : 'EMPATE',
    ranking: list.map(pub),
  });
  sendRoom(room);
}

function killPlayer(room, victim, killer, weapon) {
  victim.alive = false; victim.hp = 0; victim.deaths++;
  victim.respawnAt = now() + RESPAWN_MS; victim.input.fire = false; victim.streak = 0;
  const k = killer && killer !== victim ? killer : null;
  if (k) { k.kills++; k.score += 100; k.streak++; }
  io.to(room.code).emit('kill', { victim: victim.id, killer: k ? k.id : null, victimName: victim.name, killerName: k ? k.name : null, weapon, x: victim.x, y: victim.y });
  feed(room, k ? `${k.name} eliminou ${victim.name}!` : `${victim.name} foi eliminado!`, 'kill');
  io.to(victim.id).emit('eliminated', { by: k ? k.name : null, kills: victim.kills, score: victim.score, time: Math.floor((now() - room.startAt) / 1000), respawnIn: RESPAWN_MS });
  if (k) {
    if (!k.firstBlood && !room.firstBlood) { room.firstBlood = true; k.firstBlood = true; feed(room, `${k.name} fez o PRIMEIRO SANGUE!`, 'achv'); }
    else feed(room, `${k.name} conseguiu uma eliminação!`, 'achv');
    if (k.streak === 3 || k.streak === 5) feed(room, `${k.name} está em sequência de ${k.streak} eliminações!`, 'achv');
  }
  sendRoom(room);
}

function segHit(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((cx - x1) * dx + (cy - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return (x1 + dx * t - cx) ** 2 + (y1 + dy * t - cy) ** 2 <= r * r;
}

function tick(room) {
  const t = now();
  if (room.phase === 'countdown' && t >= room.countdownEnd) { room.phase = 'playing'; room.startAt = t; room.endAt = t + room.duration * 1000; room.firstBlood = false; sendRoom(room); }
  const playing = room.phase === 'playing';
  if (playing && t >= room.endAt) endMatch(room);

  if (playing) {
    for (const p of room.players.values()) {
      if (!p.alive) continue;
      let { mx, my } = p.input; const l = Math.hypot(mx, my);
      if (l > 1) { mx /= l; my /= l; }
      const nx = p.x + mx * SPEED * DT, ny = p.y + my * SPEED * DT;
      if (!hitsWall(room, nx, p.y, PR)) p.x = nx;
      if (!hitsWall(room, p.x, ny, PR)) p.y = ny;
      p.aim = p.input.aim;
      const w = WEAPONS[p.weapon];
      if (p.input.fire && t - p.lastShot >= w.cd) {
        p.lastShot = t; p.shotSeq++;
        const sid = p.id + ':' + p.shotSeq;
        for (let i = 0; i < w.pellets; i++) {
          const a = p.aim + (Math.random() - 0.5) * 2 * w.spread;
          const sp = w.speed * (w.pellets > 1 ? rnd(0.9, 1.1) : 1);
          room.bullets.push({ id: ++room.bid, x: p.x + Math.cos(p.aim) * 26, y: p.y + Math.sin(p.aim) * 26, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, dmg: w.dmg, owner: p.id, weapon: p.weapon, left: w.range, sid });
        }
        io.to(room.code).emit('shot', { id: p.id, weapon: p.weapon, x: p.x, y: p.y, a: p.aim });
      }
    }
    // balas
    const alive = [];
    for (const b of room.bullets) {
      const x1 = b.x, y1 = b.y, x2 = x1 + b.vx * DT, y2 = y1 + b.vy * DT;
      const len = Math.hypot(x2 - x1, y2 - y1);
      let dead = false;
      // parede (amostragem)
      const n = Math.ceil(len / 8);
      for (let i = 1; i <= n && !dead; i++) {
        const sx = x1 + (x2 - x1) * i / n, sy = y1 + (y2 - y1) * i / n;
        if (hitsWall(room, sx, sy, 2)) { dead = true; io.to(room.code).emit('impact', { x: sx, y: sy, weapon: b.weapon }); }
      }
      if (!dead) {
        for (const p of room.players.values()) {
          if (!p.alive || p.id === b.owner || !segHit(x1, y1, x2, y2, p.x, p.y, PR)) continue;
          dead = true;
          if (t < p.spawnProt || t < p.invulnUntil || p.hitSids.has(b.sid)) break; // proteção / sem dano duplicado
          p.hitSids.add(b.sid); if (p.hitSids.size > 30) p.hitSids.delete(p.hitSids.values().next().value);
          p.invulnUntil = t + INVULN_MS;
          p.hp = Math.max(0, p.hp - b.dmg);
          const killer = room.players.get(b.owner);
          io.to(room.code).emit('hit', { target: p.id, by: b.owner, dmg: b.dmg, hp: p.hp, x: p.x, y: p.y, weapon: b.weapon });
          if (p.hp <= 0) killPlayer(room, p, killer, b.weapon);
          else if (p.hp <= 30 && !p.lowWarned) { p.lowWarned = true; feed(room, `${p.name} está com pouca vida!`, 'warn'); }
          break;
        }
      }
      b.x = x2; b.y = y2; b.left -= len;
      if (!dead && b.left > 0) alive.push(b);
    }
    room.bullets = alive;
  }

  io.to(room.code).volatile.emit('state', {
    t, left: playing ? Math.max(0, room.endAt - t) : 0, phase: room.phase,
    p: [...room.players.values()].map(p => ({ id: p.id, x: Math.round(p.x), y: Math.round(p.y), a: +p.aim.toFixed(2), hp: p.hp, al: p.alive ? 1 : 0, w: p.weapon, pr: t < p.spawnProt ? 1 : 0, k: p.kills, d: p.deaths, s: p.score })),
    b: room.bullets.map(b => [b.id, Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), b.weapon]),
  });
}

io.on('connection', (socket) => {
  socket.emit('init', { weapons: WEAPONS, maps: Object.fromEntries(Object.entries(MAPS).map(([k, m]) => [k, { name: m.name, walls: m.walls }])), W, H, PR });
  let room = null;

  function join(code, name) {
    code = String(code || '').toUpperCase().trim();
    name = String(name || '').replace(/[<>]/g, '').trim().slice(0, 14);
    if (!name) return socket.emit('err', 'Digite seu nome para começar.');
    const r = rooms.get(code);
    if (!r) return socket.emit('err', 'Sala não encontrada. Verifique o código.');
    if (r.players.size >= MAX_PLAYERS) return socket.emit('err', 'Sala cheia.');
    const p = { id: socket.id, name, weapon: 'pistola', x: 0, y: 0, aim: 0, hp: 100, alive: true, kills: 0, deaths: 0, score: 0, streak: 0,
      lastShot: 0, shotSeq: 0, invulnUntil: 0, spawnProt: 0, respawnAt: 0, hitSids: new Set(), input: { mx: 0, my: 0, aim: 0, fire: false }, lowWarned: false };
    r.players.set(socket.id, p);
    socket.join(code); room = r;
    if (r.phase !== 'lobby') spawnPlayer(r, p);
    socket.emit('joined', { code, you: socket.id });
    feed(r, `${name} entrou na sala.`, 'info');
    sendRoom(r);
  }

  socket.on('create', ({ name }) => {
    const code = genCode();
    rooms.set(code, { code, players: new Map(), host: socket.id, phase: 'lobby', map: 'grid', duration: 180, bullets: [], bid: 0,
      timer: null });
    const r = rooms.get(code);
    r.timer = setInterval(() => tick(r), 1000 / TICK);
    join(code, name);
  });
  socket.on('join', ({ code, name }) => join(code, name));

  socket.on('weapon', (w) => { const p = room && room.players.get(socket.id); if (p && WEAPONS[w]) { p.weapon = w; sendRoom(room); } });
  socket.on('config', ({ map, duration }) => {
    if (!room || room.host !== socket.id || room.phase !== 'lobby') return;
    if (MAPS[map]) room.map = map;
    if ([60, 120, 180, 300].includes(duration)) room.duration = duration;
    sendRoom(room);
  });
  socket.on('start', () => { if (room && room.host === socket.id && room.phase === 'lobby') startMatch(room); });
  socket.on('again', () => { if (room && room.host === socket.id && room.phase === 'ended') { room.phase = 'lobby'; room.bullets = []; sendRoom(room); io.to(room.code).emit('lobby'); } });
  socket.on('input', (i) => {
    const p = room && room.players.get(socket.id); if (!p || !p.alive || !i) return;
    const f = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
    p.input = { mx: f(i.mx), my: f(i.my), aim: Number.isFinite(i.aim) ? i.aim : p.aim, fire: !!i.fire };
  });
  socket.on('respawn', () => {
    const p = room && room.players.get(socket.id);
    if (!p || p.alive || room.phase !== 'playing' || now() < p.respawnAt) return;
    spawnPlayer(room, p);
    io.to(room.code).emit('respawn', { id: p.id, name: p.name });
    feed(room, `${p.name} voltou à partida!`, 'info');
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const p = room.players.get(socket.id);
    room.players.delete(socket.id);
    if (p) feed(room, `${p.name} saiu da sala.`, 'info');
    if (room.players.size === 0) { clearInterval(room.timer); rooms.delete(room.code); return; }
    if (room.host === socket.id) { room.host = room.players.keys().next().value; feed(room, `${room.players.get(room.host).name} agora é o criador da sala.`, 'info'); }
    sendRoom(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('LIGHT WARS rodando na porta ' + PORT));
