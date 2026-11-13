import { ClientMessage, ServerMessage } from '@game/shared';

export class NetworkManager {
  private socket: WebSocket | null = null;
  private url: string;
  private onMessageCallback: (msg: ServerMessage) => void;

  constructor(url: string, onMessage: (msg: ServerMessage) => void) {
    this.url = url;
    this.onMessageCallback = onMessage;
    this.connect();
  }

  private connect() {
    this.socket = new WebSocket(this.url);

    this.socket.onopen = () => {
      console.log('[Network] Connected to game server');
      const randomName = `Warrior_${Math.floor(Math.random() * 900) + 100}`;
      this.send({ type: 'join', playerName: randomName });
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
