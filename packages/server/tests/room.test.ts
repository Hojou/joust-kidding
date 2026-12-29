import { COMBAT_CYCLE_MS, ServerMessage } from '@game/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoom, PlayerTransport } from '../src/room.js';

type CycleStart = Extract<ServerMessage, { type: 'cycle_start' }>;

class MockTransport implements PlayerTransport {
  public readonly readyState = 1;
  public messages: ServerMessage[] = [];

  /** `onSend` runs as each message goes out. */
  constructor(private readonly onSend?: (msg: ServerMessage) => void) {}

  send(data: string): void {
    const msg = JSON.parse(data) as ServerMessage;
    this.messages.push(msg);
    this.onSend?.(msg);
  }

  clear(): void {
    this.messages = [];
  }

  get cycleStarts(): CycleStart[] {
    return this.messages.filter((m) => m.type === 'cycle_start');
  }

  /** What a combatant did in the Combat Cycle whose outcome arrived last. */
  lastActionOf(id: string): string | undefined {
    return this.cycleStarts.at(-1)?.outcome?.scheduledActions?.[id]?.actionId;
  }
}

/** A Round with Alice at (1,3) and Bob at (5,3), just started. */
function duel(room = new GameRoom('duel')) {
  const sockA = new MockTransport();
  const sockB = new MockTransport();
  const alice = room.addPlayer(sockA, 'Alice');
  const bob = room.addPlayer(sockB, 'Bob');
  room.startRound();
  sockA.clear();
  sockB.clear();
  return { room, sockA, sockB, alice, bob };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('GameRoom fixed beat', () => {
  it('resolves every 2000ms when nobody has a Plan', () => {
    const { room, sockA } = duel();

    vi.advanceTimersByTime(COMBAT_CYCLE_MS - 1);
    expect(room.cycleNumber).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room.cycleNumber).toBe(2);
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    expect(room.cycleNumber).toBe(3);
    expect(sockA.cycleStarts.map((m) => m.cycleNumber)).toEqual([2, 3]);
  });

  it('never resolves early when everyone has a Plan', () => {
    const { room, alice, bob } = duel();
    room.handleLockIn(alice, 1, { combatantId: alice, actionId: 'step', direction: 'E' });
    room.handleLockIn(bob, 1, { combatantId: bob, actionId: 'step', direction: 'W' });

    vi.advanceTimersByTime(COMBAT_CYCLE_MS - 1);
    expect(room.cycleNumber).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room.cycleNumber).toBe(2);
  });

  it('never waits for a lagging player', () => {
    const { room, alice } = duel();
    room.recordPlayerRtt(alice, 900);

    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    expect(room.cycleNumber).toBe(2);
  });

  it('stays on the beat over many Combat Cycles although every one is handled late', () => {
    const fakeNow = performance.now.bind(performance);
    let lateMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => fakeNow() + lateMs);

    const startedAt: number[] = [];
    const room = new GameRoom('late');
    room.addPlayer(
      new MockTransport((msg) => {
        if (msg.type !== 'cycle_start') return;
        startedAt.push(performance.now());
        lateMs += 7;
      }),
      'Alice'
    );
    vi.advanceTimersByTime(100 * COMBAT_CYCLE_MS);

    const [roundStart = 0] = startedAt;
    const offBeatMs = startedAt.map((t, i) => t - roundStart - i * COMBAT_CYCLE_MS);
    expect(startedAt.length).toBeGreaterThanOrEqual(100);
    expect(Math.max(...offBeatMs)).toBeLessThanOrEqual(7);
  });

  it('resolves a beat once when its timer fires early', () => {
    const fakeNow = performance.now.bind(performance);
    let earlyMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => fakeNow() - earlyMs);
    const { room } = duel();

    earlyMs = 0.5;
    vi.advanceTimersByTime(COMBAT_CYCLE_MS + 100);
    expect(room.cycleNumber).toBe(2);
  });

  it('skips missed beats after a long stall instead of resolving them in a burst', () => {
    const fakeNow = performance.now.bind(performance);
    let stalledMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => fakeNow() + stalledMs);
    const { room, sockA } = duel();

    stalledMs = 10 * COMBAT_CYCLE_MS + 500;
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    expect(room.cycleNumber).toBe(2);
    expect(sockA.cycleStarts.at(-1)?.countdownMs).toBe(1500 - 60);

    vi.advanceTimersByTime(1499);
    expect(room.cycleNumber).toBe(2);
    vi.advanceTimersByTime(1);
    expect(room.cycleNumber).toBe(3);
  });

  it('starts the beat over when the Round restarts', () => {
    const { room } = duel();
    vi.advanceTimersByTime(1500);
    room.startRound();

    vi.advanceTimersByTime(COMBAT_CYCLE_MS - 1);
    expect(room.cycleNumber).toBe(1);
    vi.advanceTimersByTime(1);
    expect(room.cycleNumber).toBe(2);
  });
});

describe('GameRoom countdowns', () => {
  it.each([
    [20, 1920],
    [200, 1740],
    [350, 1590],
  ])('gives a player at %ims RTT a countdown of %ims', (rttMs, countdownMs) => {
    const { room, sockA, sockB, alice } = duel();
    room.recordPlayerRtt(alice, rttMs);

    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    expect(sockA.cycleStarts.at(-1)?.countdownMs).toBe(countdownMs);
    // Nobody else pays for it.
    expect(sockB.cycleStarts.at(-1)?.countdownMs).toBe(1940);
  });

  it('gives a player who joins mid-cycle what is left of it, and no outcome', () => {
    const { room, sockA } = duel();
    vi.advanceTimersByTime(COMBAT_CYCLE_MS + 500);
    sockA.clear();
    const late = new MockTransport();
    room.addPlayer(late, 'Late');

    expect(late.cycleStarts).toEqual([
      { type: 'cycle_start', cycleNumber: 2, countdownMs: 1500 - 60 },
    ]);
    expect(sockA.cycleStarts).toEqual([]);
  });
});

describe('GameRoom Plans', () => {
  it('plays the newest Plan that arrived before it resolves', () => {
    const { room, sockA, alice } = duel();
    room.handleLockIn(alice, 1, { combatantId: alice, actionId: 'step', direction: 'N' });
    vi.advanceTimersByTime(COMBAT_CYCLE_MS - 1);
    room.handleLockIn(alice, 1, { combatantId: alice, actionId: 'strike_heavy', direction: 'N' });
    vi.advanceTimersByTime(1);

    expect(sockA.lastActionOf(alice)).toBe('strike_heavy');
  });

  it('Holds after a Cancel', () => {
    const { room, sockA, alice } = duel();
    room.handleLockIn(alice, 1, { combatantId: alice, actionId: 'step', direction: 'N' });
    room.handleCancel(alice, 1);
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);

    expect(sockA.lastActionOf(alice)).toBe('hold');
  });

  it('drops a Plan for a Combat Cycle it has already resolved', () => {
    const { room, sockA, alice } = duel();
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    room.handleLockIn(alice, 1, { combatantId: alice, actionId: 'step', direction: 'N' });
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);

    expect(sockA.lastActionOf(alice)).toBe('hold');
  });

  it('drops a Cancel for a Combat Cycle it has already resolved', () => {
    const { room, sockA, alice } = duel();
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    room.handleLockIn(alice, 2, { combatantId: alice, actionId: 'step', direction: 'N' });
    room.handleCancel(alice, 1);
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);

    expect(sockA.lastActionOf(alice)).toBe('step');
  });

  it('moves a Warrior one tile per Combat Cycle when each one starts with a Step', () => {
    const { room, alice } = duel();
    for (const [cycle, x] of [[1, 2], [2, 3]] as const) {
      room.handleLockIn(alice, cycle, { combatantId: alice, actionId: 'step', direction: 'E' });
      vi.advanceTimersByTime(COMBAT_CYCLE_MS);
      expect(room.getGameState().combatants[alice]?.position).toEqual({ x, y: 3 });
    }
  });
});

describe('GameRoom outcomes', () => {
  it('opens a Round without an outcome, after the state it starts from', () => {
    const { room, sockA } = duel();
    room.startRound();

    expect(sockA.messages.map((m) => m.type)).toEqual(['state_sync', 'cycle_start']);
    expect(sockA.cycleStarts[0]).not.toHaveProperty('outcome');
  });

  it('sends the outcome and the next Combat Cycle in one message, and nothing else', () => {
    const { sockA } = duel();
    vi.advanceTimersByTime(COMBAT_CYCLE_MS);

    expect(sockA.messages).toEqual([
      {
        type: 'cycle_start',
        cycleNumber: 2,
        countdownMs: 1940,
        outcome: expect.objectContaining({ cycleNumber: 1 }),
      },
    ]);
  });

  it('ends a won Round with its last outcome and starts no other Combat Cycle', () => {
    const room = new GameRoom('win');
    const sock = new MockTransport();
    const alice = room.addPlayer(sock, 'Alice');
    const dummy = room.addBot(true, alice);
    room.startRound();

    // Three Heavy Strikes of 35 defeat a Training Dummy with 100 HP.
    for (const cycle of [1, 2, 3]) {
      sock.clear();
      room.handleLockIn(alice, cycle, { combatantId: alice, actionId: 'strike_heavy', direction: 'E' });
      vi.advanceTimersByTime(COMBAT_CYCLE_MS);
    }

    expect(room.phase).toBe('round_over');
    expect(sock.messages).toEqual([
      {
        type: 'round_over',
        outcome: expect.objectContaining({ cycleNumber: 3, winnerId: alice }),
      },
    ]);
    const [last] = sock.messages;
    expect(last?.type === 'round_over' && last.outcome.events).toContainEqual(
      expect.objectContaining({ type: 'combatant_defeat', targetId: dummy })
    );

    vi.advanceTimersByTime(5 * COMBAT_CYCLE_MS);
    expect(sock.messages).toHaveLength(1);
  });
});

describe('GameRoom spawns', () => {
  it('spawns up to 12 combatants without overlapping tiles', () => {
    const room = new GameRoom('test-scale');
    room.addPlayer(new MockTransport(), 'Host');
    for (let i = 0; i < 11; i++) {
      room.addBot(false);
    }
    room.startRound();

    const combatants = Object.values(room.getGameState().combatants);
    expect(combatants).toHaveLength(12);
    expect(new Set(combatants.map((c) => `${c.position.x},${c.position.y}`)).size).toBe(12);
  });
});

describe('GameRoom Training Dummy placement', () => {
  it('puts a Training Dummy in front of the Warrior who asked for it, facing them', () => {
    const room = new GameRoom('test-dummy-requester');
    room.addPlayer(new MockTransport(), 'Alice'); // first to join: spawn (1,3) facing E
    const bob = room.addPlayer(new MockTransport(), 'Bob'); // spawn (5,3) facing W

    const dummy = room.addBot(true, bob);

    const combatants = room.getGameState().combatants;
    expect(combatants[bob]?.position).toEqual({ x: 5, y: 3 });
    expect(combatants[dummy]?.position).toEqual({ x: 4, y: 3 });
    expect(combatants[dummy]?.facing).toBe('E');
  });

  it('puts the Training Dummy back next to its requester when the Round restarts', () => {
    const room = new GameRoom('test-dummy-restart');
    room.addPlayer(new MockTransport(), 'Alice');
    const bob = room.addPlayer(new MockTransport(), 'Bob');
    const dummy = room.addBot(true, bob);

    room.startRound();

    const combatants = room.getGameState().combatants;
    expect(combatants[bob]?.position).toEqual({ x: 5, y: 3 });
    expect(combatants[dummy]?.position).toEqual({ x: 4, y: 3 });
    expect(combatants[dummy]?.facing).toBe('E');
  });
});
