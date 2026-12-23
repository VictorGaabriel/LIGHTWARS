# LIGHT WARS

Arena multiplayer online no navegador. Node.js + Socket.IO (servidor autoritativo) e Canvas + MediaPipe Hands (câmera).

## Rodar
    npm install
    npm start        # http://localhost:3000

## Jogar pela internet (cidades diferentes)
- Teste rápido: `npx cloudflared tunnel --url http://localhost:3000` (ou ngrok). Gera um link HTTPS público.
- Permanente: publique em Render / Railway / Fly.io (Web Service Node, comando `npm start`). Eles dão HTTPS e usam `PORT` automaticamente.
- A câmera exige HTTPS (ou localhost).

## Controles
- Teclado: WASD/setas mover, mouse mira e atira (ou Espaço), 1-5 troca arma.
- Câmera: mão aberta no centro = parado; mover a mão = andar; punho fechado = atirar. Mira automática no inimigo mais próximo.
- Celular: joystick + botão FOGO, mira automática.
