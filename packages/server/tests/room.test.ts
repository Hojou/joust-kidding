import { ServerMessage, TIMING_PRESETS } from '@game/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoom, PlayerTransport } from '../src/room.js';

class MockTransport implements PlayerTransport {
  public readonly readyState = 1;
  public messages: ServerMessage[] = [];

  send(data: string): void {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }

  clear(): void {
    this.messages = [];
  }
}

describe('GameRoom Adaptive Early Resolution & RTT-Fair Deadlines', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves early after minPlanningMs + earlySettleMs once all alive humans commit', () => {
    const room = new GameRoom('test-early');
    const sockA = new MockTransport();
    const sockB = new MockTransport();

    const pA = room.addPlayer(sockA, 'Alice');
    const pB = room.addPlayer(sockB, 'Bob');
    room.startRound();

    sockA.clear();
    sockB.clear();

    // Both commit very fast (at 100ms and 150ms)
    vi.advanceTimersByTime(100);
    room.handleLockIn(pA, { combatantId: pA, actionId: 'step', direction: 'E' });

    vi.advanceTimersByTime(50);
    room.handleLockIn(pB, { combatantId: pB, actionId: 'step', direction: 'W' });

    // Before minPlanningMs (1000ms), must remain in planning
    vi.advanceTimersByTime(849); // total elapsed: 999ms
    expect(room.phase).toBe('planning');

    // Right at 1000ms (minPlanningMs), fires early instead of waiting 2500ms!
    vi.advanceTimersByTime(1);
    expect(room.phase).toBe('resolution');
    expect(sockA.messages.some((m) => m.type === 'resolution_results')).toBe(true);
  });

  it('resets the earlySettleMs grace timer so 2-key combos are not cut off mid-input', () => {
    const room = new GameRoom('test-combo');
    const sockA = new MockTransport();
    const pA = room.addPlayer(sockA, 'Alice');
    room.addBot(true); // Training dummy
    room.startRound();
    sockA.clear();

    // First key (direction W -> Step N) at 800ms
    vi.advanceTimersByTime(800);
    room.handleLockIn(pA, { combatantId: pA, actionId: 'step', direction: 'N' });
    expect(room.phase).toBe('planning');

    // Second key (K -> Heavy Strike N) arrives 200ms later (at 1000ms)
    vi.advanceTimersByTime(200);
    room.handleLockIn(pA, { combatantId: pA, actionId: 'strike_heavy', direction: 'N' });
    expect(room.phase).toBe('planning');

    // At 1150ms (when old settle timer would have fired), must still wait for 1000 + 350 = 1350ms
    vi.advanceTimersByTime(349);
    expect(room.phase).toBe('planning');

    vi.advanceTimersByTime(1);
    expect(room.phase).toBe('resolution');

    const resMsg = sockA.messages.find((m) => m.type === 'resolution_results');
    expect(resMsg?.type).toBe('resolution_results');
    if (resMsg?.type === 'resolution_results') {
      expect(resMsg.results.scheduledActions?.[pA]?.actionId).toBe('strike_heavy');
    }
  });

  it('aborts early resolution when a player sends cancel_action', () => {
    const room = new GameRoom('test-cancel');
    const sockA = new MockTransport();
    const sockB = new MockTransport();

    const pA = room.addPlayer(sockA, 'Alice');
    const pB = room.addPlayer(sockB, 'Bob');
    room.startRound();

    vi.advanceTimersByTime(200);
    room.handleLockIn(pA, { combatantId: pA, actionId: 'step', direction: 'E' });
    room.handleLockIn(pB, { combatantId: pB, actionId: 'step', direction: 'W' });

    // Alice cancels at 300ms
    vi.advanceTimersByTime(100);
    room.handleCancel(pA);

    // Advance past minPlanningMs + earlySettleMs (1500ms total): must still be planning!
    vi.advanceTimersByTime(1200);
    expect(room.phase).toBe('planning');

    // Once Alice re-commits at 1500ms, fires 350ms later at 1850ms
    room.handleLockIn(pA, { combatantId: pA, actionId: 'block', direction: 'E' });
    vi.advanceTimersByTime(350);
    expect(room.phase).toBe('resolution');
  });

  it('enforces per-player RTT-fair deadlines between low-ping Denmark and high-ping India players', () => {
    const room = new GameRoom('test-rtt');
    const sockDK = new MockTransport();
    const sockIN = new MockTransport();

    const dk = room.addPlayer(sockDK, 'Denmark');
    const india = room.addPlayer(sockIN, 'India');

    room.recordPlayerRtt(dk, 20);
    room.recordPlayerRtt(india, 200);
    room.startRound();

    sockDK.clear();
    sockIN.clear();

    const maxPlan = TIMING_PRESETS.normal.maxPlanningMs; // 2500ms

    // At 2650ms (maxPlanningMs + 150ms):
    // DK grace = 20 + 60 = 80ms -> deadline 2580ms (EXPIRED)
    // IN grace = 200 + 60 = 260ms -> deadline 2760ms (STILL VALID)
    vi.advanceTimersByTime(maxPlan + 150);
    expect(room.phase).toBe('planning');

    room.handleLockIn(dk, { combatantId: dk, actionId: 'strike_heavy', direction: 'E' });

    vi.advanceTimersByTime(40); // 2690ms
    room.handleLockIn(india, { combatantId: india, actionId: 'strike_fast', direction: 'W' });

    // Advance past IN's deadline (2760ms) -> resolution fires
    vi.advanceTimersByTime(70);
    expect(room.phase).toBe('resolution');

    const resMsg = sockIN.messages.find((m) => m.type === 'resolution_results');
    expect(resMsg?.type).toBe('resolution_results');
    if (resMsg?.type === 'resolution_results') {
      // DK's late packet was rejected so DK Holds; IN's packet was accepted
      expect(resMsg.results.scheduledActions?.[dk]?.actionId).toBe('hold');
      expect(resMsg.results.scheduledActions?.[india]?.actionId).toBe('strike_fast');
    }
  });

  it('does not broadcast state_sync at t=0 of resolution (no outcome spoilers)', () => {
    const room = new GameRoom('test-no-spoiler');
    const sockA = new MockTransport();
    const pA = room.addPlayer(sockA, 'Alice');
    room.addBot(true);
    room.startRound();

    sockA.clear();

    vi.advanceTimersByTime(100);
    room.handleLockIn(pA, { combatantId: pA, actionId: 'strike_fast', direction: 'E' });
    vi.advanceTimersByTime(900); // fires at 1000ms

    expect(room.phase).toBe('resolution');
    const typesDuringRes = sockA.messages.map((m) => m.type);
    expect(typesDuringRes).toContain('phase_change');
    expect(typesDuringRes).toContain('resolution_results');
    expect(typesDuringRes).not.toContain('state_sync');

    // Only after resolutionMs (1300ms) does the next Planning Phase + state_sync arrive
    vi.advanceTimersByTime(TIMING_PRESETS.normal.resolutionMs);
    expect(room.phase).toBe('planning');
    expect(sockA.messages.some((m) => m.type === 'state_sync')).toBe(true);
  });

  it('supports blitz timing preset and spawns up to 12 combatants without overlapping tiles', () => {
    const room = new GameRoom('test-scale');
    const sock = new MockTransport();
    room.addPlayer(sock, 'Host');
    for (let i = 0; i < 11; i++) {
      room.addBot(false);
    }

    room.setTimingPreset('blitz');
    expect(room.timing.maxPlanningMs).toBe(1200);
    expect(room.timing.resolutionMs).toBe(1100);

    room.startRound();
    const state = room.getGameState();
    const combatants = Object.values(state.combatants);
    expect(combatants).toHaveLength(12);

    const occupied = new Set(combatants.map((c) => `${c.position.x},${c.position.y}`));
    expect(occupied.size).toBe(12);
    expect(state.timingConfig?.preset).toBe('blitz');
  });

  it('commits consecutive-cycle Steps cleanly when a flushed buffer locks in at Combat Cycle 2 t=0', () => {
    const room = new GameRoom('test-consecutive');
    const sockA = new MockTransport();
    const pA = room.addPlayer(sockA, 'Alice');
    room.startRound();

    expect(room.cycleNumber).toBe(1);
    expect(room.getGameState().combatants[pA]?.position).toEqual({ x: 1, y: 3 });

    // Combat Cycle 1: lock in Step E
    room.handleLockIn(pA, { combatantId: pA, actionId: 'step', direction: 'E' });
    vi.advanceTimersByTime(TIMING_PRESETS.normal.minPlanningMs);
    expect(room.phase).toBe('resolution');

    // Finish Combat Cycle 1 Resolution -> Combat Cycle 2 Planning starts
    vi.advanceTimersByTime(TIMING_PRESETS.normal.resolutionMs);
    expect(room.phase).toBe('planning');
    expect(room.cycleNumber).toBe(2);
    expect(room.getGameState().combatants[pA]?.position).toEqual({ x: 2, y: 3 });

    // Client flushes buffered Step E at t=0ms of Combat Cycle 2 Planning
    room.handleLockIn(pA, { combatantId: pA, actionId: 'step', direction: 'E' });
    vi.advanceTimersByTime(TIMING_PRESETS.normal.minPlanningMs);
    expect(room.phase).toBe('resolution');

    // Finish Combat Cycle 2 Resolution -> character advanced to (3, 3) without skipping a cycle
    vi.advanceTimersByTime(TIMING_PRESETS.normal.resolutionMs);
    expect(room.phase).toBe('planning');
    expect(room.cycleNumber).toBe(3);
    expect(room.getGameState().combatants[pA]?.position).toEqual({ x: 3, y: 3 });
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
