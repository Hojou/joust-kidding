import type { Combatant, ResolutionEvent, RoundResolutionResult } from '@game/shared';
import { describe, expect, it } from 'vitest';
import {
  COMBAT_CYCLE_MS,
  ResolutionCue,
  scheduleResolutionCues,
} from '../src/resolutionCues.js';

function warrior(id: string, overrides: Partial<Combatant> = {}): Combatant {
  return {
    id,
    name: id,
    classId: 'warrior',
    position: { x: 0, y: 0 },
    facing: 'S',
    health: 100,
    maxHealth: 100,
    pushPower: 1,
    isAlive: true,
    stagger: 0,
    ...overrides,
  };
}

const before: Record<string, Combatant> = {
  a: warrior('a', { position: { x: 1, y: 1 }, facing: 'E' }),
  b: warrior('b', { position: { x: 2, y: 1 }, facing: 'W' }),
};

function result(
  events: ResolutionEvent[],
  updated: Record<string, Combatant> = before
): RoundResolutionResult {
  return { turnNumber: 1, events, updatedCombatants: updated };
}

function ofKind<K extends ResolutionCue['kind']>(
  cues: ResolutionCue[],
  kind: K
): Extract<ResolutionCue, { kind: K }>[] {
  return cues.filter((c): c is Extract<ResolutionCue, { kind: K }> => c.kind === kind);
}

describe('scheduleResolutionCues', () => {
  it('yields a badge cue for every event with a badge, all at the start of the Combat Cycle', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_whiff', badge: 'WHIFF', actorId: 'b', actionId: 'block', message: '' },
      {
        speedTimestamp: 0.2,
        type: 'strike_hit',
        badge: 'HIT',
        actorId: 'a',
        actionId: 'strike_fast',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        damage: 15,
        targetHealthAfter: 85,
        message: '',
      },
      { speedTimestamp: 0.5, type: 'strike_disrupted', badge: 'DISRUPTED', actorId: 'b', actionId: 'strike_heavy', message: '' },
    ];

    const badges = ofKind(scheduleResolutionCues(result(events), before), 'badge');

    expect(badges.map((b) => b.badge).sort()).toEqual(['DISRUPTED', 'HIT', 'WHIFF']);
    expect(badges.every((b) => b.atMs === 0)).toBe(true);
    // A badge without a struck tile sits over its actor.
    expect(badges.find((b) => b.badge === 'DISRUPTED')?.tile).toEqual({ x: 2, y: 1 });
    expect(badges.find((b) => b.badge === 'HIT')?.tile).toEqual({ x: 2, y: 1 });
  });

  it('lands a health change at its strike time', () => {
    const events: ResolutionEvent[] = [
      {
        speedTimestamp: 0.5,
        type: 'strike_guard_break',
        badge: 'GUARD BREAK',
        actorId: 'a',
        actionId: 'strike_heavy',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        damage: 35,
        targetHealthAfter: 65,
        message: '',
      },
    ];

    const cues = scheduleResolutionCues(result(events), before);
    const [strike] = ofKind(cues, 'strike');
    const [health] = ofKind(cues, 'health');

    expect(strike).toMatchObject({ atMs: 500, actionId: 'strike_heavy', outcome: 'guard_break' });
    expect(health).toEqual({ kind: 'health', atMs: 500, combatantId: 'b', health: 65 });
  });

  it('plays a blocked strike with the Action that was struck, not a guess from damage', () => {
    const events: ResolutionEvent[] = [
      {
        speedTimestamp: 0.2,
        type: 'strike_blocked',
        badge: 'BLOCKED',
        actorId: 'a',
        actionId: 'strike_fast',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        message: '',
      },
    ];

    const cues = scheduleResolutionCues(
      {
        ...result(events),
        scheduledActions: {
          a: { actorId: 'a', actionId: 'strike_fast', direction: 'E', effectiveSpeed: 0.2, windUpTime: 0.15 },
        },
      },
      before
    );

    expect(ofKind(cues, 'strike')).toEqual([
      expect.objectContaining({ atMs: 200, actionId: 'strike_fast', outcome: 'blocked' }),
    ]);
    expect(ofKind(cues, 'wind_up')).toEqual([
      { kind: 'wind_up', atMs: 0, combatantId: 'a', actionId: 'strike_fast', impactAtMs: 200, disrupted: false },
    ]);
    expect(ofKind(cues, 'health')).toEqual([]);
  });

  it('schedules a defeat at its strike time, after the health change', () => {
    const events: ResolutionEvent[] = [
      {
        speedTimestamp: 0.2,
        type: 'strike_hit',
        badge: 'HIT',
        actorId: 'a',
        actionId: 'strike_fast',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        damage: 15,
        targetHealthAfter: 0,
        message: '',
      },
      { speedTimestamp: 0.2, type: 'combatant_defeat', actorId: 'a', targetId: 'b', message: '' },
    ];

    const cues = scheduleResolutionCues(result(events), before);
    const healthIndex = cues.findIndex((c) => c.kind === 'health');
    const defeatIndex = cues.findIndex((c) => c.kind === 'defeat');

    expect(cues[defeatIndex]).toEqual({ kind: 'defeat', atMs: 200, combatantId: 'b' });
    expect(healthIndex).toBeLessThan(defeatIndex);
  });

  it('plays a Disrupted Block as a knocked-aside guard with the DISRUPTED badge at its actor', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_disrupted', badge: 'DISRUPTED', actorId: 'b', actionId: 'block', message: 'b knocked aside' },
    ];

    const cues = scheduleResolutionCues(result(events), before);

    expect(ofKind(cues, 'badge')).toEqual([
      { kind: 'badge', atMs: 0, badge: 'DISRUPTED', tile: { x: 2, y: 1 } },
    ]);
    expect(ofKind(cues, 'guard_disrupted')).toEqual([
      { kind: 'guard_disrupted', atMs: 100, combatantId: 'b' },
    ]);
    expect(ofKind(cues, 'guard')).toEqual([]);
    expect(ofKind(cues, 'log')).toEqual([{ kind: 'log', atMs: 100, message: 'b knocked aside' }]);
  });

  it('turns a combatant whose Facing changed, even without moving', () => {
    const updated = { ...before, b: { ...warrior('b'), position: { x: 2, y: 1 }, facing: 'N' as const } };
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_whiff', badge: 'WHIFF', actorId: 'b', actionId: 'block', message: '' },
    ];

    const turns = ofKind(scheduleResolutionCues(result(events, updated), before), 'turn');

    expect(turns).toEqual([{ kind: 'turn', atMs: 0, combatantId: 'b', facing: 'N' }]);
  });

  it('schedules nothing past the end of the Combat Cycle, and settles last', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 1.9, type: 'step_move', actorId: 'a', fromPosition: { x: 1, y: 1 }, toPosition: { x: 1, y: 2 }, message: '' },
      { speedTimestamp: 2.4, type: 'strike_disrupted', badge: 'DISRUPTED', actorId: 'b', actionId: 'strike_heavy', message: '' },
    ];

    const cues = scheduleResolutionCues(result(events), before);

    expect(cues.every((c) => c.atMs >= 0 && c.atMs <= COMBAT_CYCLE_MS)).toBe(true);
    expect(cues.at(-1)).toEqual({ kind: 'settle', atMs: COMBAT_CYCLE_MS });
  });

  it('orders cues by time and settles once the last cue has had time to play', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.35, type: 'step_move', actorId: 'a', fromPosition: { x: 1, y: 1 }, toPosition: { x: 1, y: 2 }, message: 'a moved' },
    ];

    const cues = scheduleResolutionCues(result(events), before);
    const times = cues.map((c) => c.atMs);

    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(ofKind(cues, 'move')).toEqual([
      { kind: 'move', atMs: 180, combatantId: 'a', to: { x: 1, y: 2 }, arriveAtMs: 350 },
    ]);
    expect(ofKind(cues, 'log')).toEqual([{ kind: 'log', atMs: 180, message: 'a moved' }]);
    expect(cues.at(-1)).toEqual({ kind: 'settle', atMs: 610 });
  });
});
