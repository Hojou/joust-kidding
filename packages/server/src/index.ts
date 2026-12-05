import { ClientMessage } from '@game/shared';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { GameRoom } from './room.js';

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;

process.on('uncaughtException', (err) => {
  console.error('[Process UncaughtException]', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Process UnhandledRejection]', reason);
});

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', name: 'Joust Kidding Server' }));
});

const wss = new WebSocketServer({ server });

wss.on('error', (err) => {
  console.error('[WSS Error]', err);
});

// Single default room for MVP
const defaultRoom = new GameRoom('arena-main');

wss.on('connection', (ws: WebSocket) => {
  let myPlayerId: string | null = null;

  ws.on('error', (err) => {
    console.warn(`[Client WS Error] (Player: ${myPlayerId || 'unknown'}):`, err.message);
  });

  ws.on('message', (data: string) => {
    try {
      const msg: ClientMessage = JSON.parse(data.toString());

      // msg is untrusted JSON: an unknown `type` matches no case and is ignored.
      switch (msg.type) {
        case 'join':
          myPlayerId = defaultRoom.addPlayer(ws, msg.playerName);
          ws.send(JSON.stringify({ type: 'welcome', playerId: myPlayerId }));
          break;
        case 'lock_in':
          if (myPlayerId) {
            defaultRoom.handleLockIn(myPlayerId, msg.action);
          }
          break;
        case 'add_bot':
          defaultRoom.addBot(msg.isDummy ?? false);
          break;
        case 'start_round':
          defaultRoom.startRound();
          break;
      }
    } catch (err) {
      console.error('Failed to parse client message:', err);
    }
  });

  ws.on('close', () => {
    if (myPlayerId) {
      defaultRoom.removePlayer(myPlayerId);
    }
  });
});

server.listen(PORT, () => {
  console.log(`[GameServer] Running on http://localhost:${PORT}`);
});
