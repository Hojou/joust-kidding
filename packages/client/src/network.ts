import { ClientMessage, ServerMessage } from '@game/shared';

export class NetworkManager {
  private socket: WebSocket | null = null;
  private url: string;
  private onMessageCallback: (msg: ServerMessage) => void;
  private pingInterval: number | null = null;

  /** PROTOTYPE (#17): read by the browser test hook. */
  public get status(): 'connecting' | 'open' | 'closed' {
    const state = this.socket?.readyState;
    if (state === WebSocket.OPEN) return 'open';
    return state === WebSocket.CONNECTING ? 'connecting' : 'closed';
  }

  constructor(url: string, onMessage: (msg: ServerMessage) => void) {
    this.url = url;
    this.onMessageCallback = onMessage;
    this.connect();
  }

  private clearPingInterval() {
    if (this.pingInterval !== null) {
      window.clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private connect() {
    this.clearPingInterval();
    this.socket = new WebSocket(this.url);

    this.socket.onopen = () => {
      console.log('[Network] Connected to game server');
      const randomName = `Warrior_${Math.floor(Math.random() * 900) + 100}`;
      this.send({ type: 'join', playerName: randomName });
      this.send({ type: 'ping', clientTime: performance.now() });

      this.pingInterval = window.setInterval(() => {
        this.send({ type: 'ping', clientTime: performance.now() });
      }, 3000);
    };

    this.socket.onmessage = (event) => {
      try {
        const msg: ServerMessage = JSON.parse(event.data);
        this.onMessageCallback(msg);
      } catch (err) {
        console.error('[Network] Error parsing message:', err);
      }
    };

    this.socket.onclose = () => {
      console.log('[Network] Disconnected, reconnecting in 2s...');
      this.clearPingInterval();
      setTimeout(() => this.connect(), 2000);
    };

    this.socket.onerror = (err) => {
      console.error('[Network] WebSocket error:', err);
    };
  }

  public send(msg: ClientMessage) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(msg));
    }
  }
}
