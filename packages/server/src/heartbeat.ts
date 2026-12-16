import { WebSocket } from 'ws';

/** The part of a `ws` WebSocket the heartbeat needs. */
export interface HeartbeatSocket {
  readonly readyState: number;
  ping(): void;
  terminate(): void;
  on(event: 'pong', listener: () => void): unknown;
}

export interface HeartbeatOptions {
  intervalMs: number;
  /** Pings in a row that may go unanswered for a whole interval before the connection is terminated. */
  maxMissedPongs: number;
  onRtt: (rttMs: number) => void;
}

export interface Heartbeat {
  /** Ping now, outside the interval, e.g. to measure RTT right after a join. */
  pingNow(): void;
  stop(): void;
}

/**
 * Pings the socket every interval, reports the RTT of each answered ping, and terminates a
 * connection that stops answering. A half-open connection (TCP still up, nothing gets through)
 * never closes on its own; terminating it fires the socket's `close` so its Warrior leaves the room.
 */
export function startHeartbeat(socket: HeartbeatSocket, options: HeartbeatOptions): Heartbeat {
  let pendingPingSentAt: number | null = null;
  let missedPongs = 0;

  const ping = () => {
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }
    pendingPingSentAt = Date.now();
    socket.ping();
  };

  const tick = () => {
    if (pendingPingSentAt !== null) {
      missedPongs += 1;
      if (missedPongs >= options.maxMissedPongs) {
        clearInterval(timer);
        socket.terminate();
        return;
      }
    }
    ping();
  };

  const timer = setInterval(tick, options.intervalMs);

  socket.on('pong', () => {
    missedPongs = 0;
    if (pendingPingSentAt !== null) {
      options.onRtt(Date.now() - pendingPingSentAt);
      pendingPingSentAt = null;
    }
  });

  return {
    pingNow: ping,
    stop: () => clearInterval(timer),
  };
}
