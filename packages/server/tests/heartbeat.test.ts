import { EventEmitter } from 'events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeartbeatSocket, startHeartbeat } from '../src/heartbeat.js';

const OPEN = 1;
const INTERVAL_MS = 3000;

class FakeSocket extends EventEmitter implements HeartbeatSocket {
  public readyState = OPEN;
  public pings = 0;
  public terminated = false;

  ping(): void {
    this.pings += 1;
  }

  terminate(): void {
    this.terminated = true;
  }

  pong(): void {
    this.emit('pong');
  }
}

describe('startHeartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pings every interval and reports the RTT of each answered ping', () => {
    const socket = new FakeSocket();
    const onRtt = vi.fn();
    startHeartbeat(socket, { intervalMs: INTERVAL_MS, maxMissedPongs: 2, onRtt });

    vi.advanceTimersByTime(INTERVAL_MS);
    expect(socket.pings).toBe(1);
    vi.advanceTimersByTime(40);
    socket.pong();
    expect(onRtt).toHaveBeenLastCalledWith(40);

    vi.advanceTimersByTime(INTERVAL_MS - 40);
    expect(socket.pings).toBe(2);
    vi.advanceTimersByTime(120);
    socket.pong();
    expect(onRtt).toHaveBeenLastCalledWith(120);
  });

  it('pingNow sends a ping straight away so RTT is known before the first interval', () => {
    const socket = new FakeSocket();
    const onRtt = vi.fn();
    const heartbeat = startHeartbeat(socket, { intervalMs: INTERVAL_MS, maxMissedPongs: 2, onRtt });

    heartbeat.pingNow();
    expect(socket.pings).toBe(1);
    vi.advanceTimersByTime(25);
    socket.pong();
    expect(onRtt).toHaveBeenCalledWith(25);
  });

  it('keeps a connection that answers every ping, however long it lives', () => {
    const socket = new FakeSocket();
    const heartbeat = startHeartbeat(socket, {
      intervalMs: INTERVAL_MS,
      maxMissedPongs: 2,
      onRtt: () => undefined,
    });
    heartbeat.pingNow();

    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(300);
      socket.pong();
      vi.advanceTimersByTime(INTERVAL_MS - 300);
    }
    expect(socket.terminated).toBe(false);
  });

  it('terminates a connection once maxMissedPongs pings in a row go unanswered', () => {
    const socket = new FakeSocket();
    startHeartbeat(socket, { intervalMs: INTERVAL_MS, maxMissedPongs: 2, onRtt: () => undefined });

    vi.advanceTimersByTime(INTERVAL_MS); // ping 1
    vi.advanceTimersByTime(INTERVAL_MS); // ping 1 missed, ping 2
    expect(socket.terminated).toBe(false);
    expect(socket.pings).toBe(2);

    vi.advanceTimersByTime(INTERVAL_MS); // ping 2 missed
    expect(socket.terminated).toBe(true);
    expect(socket.pings).toBe(2);
  });

  it('forgives a missed pong once the connection answers again', () => {
    const socket = new FakeSocket();
    startHeartbeat(socket, { intervalMs: INTERVAL_MS, maxMissedPongs: 2, onRtt: () => undefined });

    vi.advanceTimersByTime(INTERVAL_MS); // ping 1
    vi.advanceTimersByTime(INTERVAL_MS); // ping 1 missed, ping 2
    socket.pong();
    vi.advanceTimersByTime(INTERVAL_MS); // ping 3
    vi.advanceTimersByTime(INTERVAL_MS); // ping 3 missed, ping 4
    expect(socket.terminated).toBe(false);
  });

  it('stops pinging and never terminates after stop()', () => {
    const socket = new FakeSocket();
    const heartbeat = startHeartbeat(socket, {
      intervalMs: INTERVAL_MS,
      maxMissedPongs: 2,
      onRtt: () => undefined,
    });

    vi.advanceTimersByTime(INTERVAL_MS);
    heartbeat.stop();
    vi.advanceTimersByTime(INTERVAL_MS * 5);
    expect(socket.pings).toBe(1);
    expect(socket.terminated).toBe(false);
  });

  it('does not ping a socket that is no longer open', () => {
    const socket = new FakeSocket();
    const heartbeat = startHeartbeat(socket, {
      intervalMs: INTERVAL_MS,
      maxMissedPongs: 2,
      onRtt: () => undefined,
    });
    socket.readyState = 2; // CLOSING

    heartbeat.pingNow();
    vi.advanceTimersByTime(INTERVAL_MS);
    expect(socket.pings).toBe(0);
  });
});
