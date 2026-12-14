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

const server = http.createServer((_req, res) => {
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
  let pendingPingSentAt: number | null = null;

  const sendProtocolPing = () => {
    if (ws.readyState === WebSocket.OPEN) {
      pendingPingSentAt = Date.now();
      ws.ping();
    }
  };

  const pingInterval = setInterval(sendProtocolPing, 3000);

  ws.on('pong', () => {
    if (myPlayerId && pendingPingSentAt !== null) {
      defaultRoom.recordPlayerRtt(myPlayerId, Date.now() - pendingPingSentAt);
      pendingPingSentAt = null;
    }
  });

  ws.on('error', (err) => {
    console.warn(`[Client WS Error] (Player: ${myPlayerId || 'unknown'}):`, err.message);
  });

  ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
    try {
      const text = Buffer.isBuffer(data)
        ? data.toString()
        : Array.isArray(data)
        ? Buffer.concat(data).toString()
        : Buffer.from(data).toString();
      const msg: ClientMessage = JSON.parse(text);

      // msg is untrusted JSON: an unknown `type` matches no case and is ignored.
      switch (msg.type) {
        case 'join':
          myPlayerId = defaultRoom.addPlayer(ws, msg.playerName);
          ws.send(JSON.stringify({ type: 'welcome', playerId: myPlayerId }));
          sendProtocolPing();
          break;
        case 'lock_in':
          if (myPlayerId) {
            defaultRoom.handleLockIn(myPlayerId, msg.action);
          }
          break;
        case 'cancel_action':
          if (myPlayerId) {
            defaultRoom.handleCancel(myPlayerId);
          }
          break;
        case 'set_timing_preset':
          defaultRoom.setTimingPreset(msg.preset);
          break;
        case 'ping':
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'pong',
                clientTime: msg.clientTime,
                serverTime: Date.now(),
                rttMs: myPlayerId ? defaultRoom.getPlayerRtt(myPlayerId) : undefined,
              })
            );
          }
          break;
        case 'add_bot':
          defaultRoom.addBot(msg.isDummy ?? false, myPlayerId ?? undefined);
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
    clearInterval(pingInterval);
    if (myPlayerId) {
      defaultRoom.removePlayer(myPlayerId);
    }
  });
});

server.listen(PORT, () => {
  console.log(`[GameServer] Running on http://localhost:${PORT}`);
});
