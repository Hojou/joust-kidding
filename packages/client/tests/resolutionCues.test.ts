import { COMBAT_CYCLE_MS } from '@game/shared';
import type { CombatCycleResult, Combatant, ResolutionEvent } from '@game/shared';
import { describe, expect, it } from 'vitest';
import {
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
    weight: 1,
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
): CombatCycleResult {
  return { cycleNumber: 1, events, updatedCombatants: updated };
}

function ofKind<K extends ResolutionCue['kind']>(
  cues: ResolutionCue[],
  kind: K
): Extract<ResolutionCue, { kind: K }>[] {
  return cues.filter((c): c is Extract<ResolutionCue, { kind: K }> => c.kind === kind);
}

describe('scheduleResolutionCues', () => {
  it('yields one callouts cue at the start of the Combat Cycle, with only the local player\'s outcomes', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_whiff', actorId: 'b', actionId: 'block', message: '' },
      {
        speedTimestamp: 0.2,
        type: 'strike_hit',
        actorId: 'a',
        actionId: 'strike_fast',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        damage: 15,
        targetHealthAfter: 85,
        message: '',
      },
    ];

    const asA = ofKind(scheduleResolutionCues(result(events), before, 'a'), 'callouts');
    const asB = ofKind(scheduleResolutionCues(result(events), before, 'b'), 'callouts');

    expect(asA).toEqual([{ kind: 'callouts', atMs: 0, callouts: [{ word: 'HIT', colour: 'green', damage: 15 }] }]);
    expect(asB).toEqual([
      {
        kind: 'callouts',
        atMs: 0,
        callouts: [
          { word: 'WHIFF', colour: 'grey' },
          { word: 'HIT', colour: 'red', damage: 15 },
        ],
      },
    ]);
  });

  it('yields an empty callouts cue when the local player had no exchange, so the last ones clear', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.2, type: 'strike_whiff', actorId: 'a', actionId: 'strike_fast', message: '' },
    ];

    expect(ofKind(scheduleResolutionCues(result(events), before, 'b'), 'callouts')).toEqual([
      { kind: 'callouts', atMs: 0, callouts: [] },
    ]);
  });

  it('writes no outcome lines to the ticker', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_whiff', actorId: 'b', actionId: 'block', message: 'whiff' },
      { speedTimestamp: 0.2, type: 'strike_blocked', actorId: 'a', targetId: 'b', message: 'blocked' },
      { speedTimestamp: 0.2, type: 'strike_hit', actorId: 'a', targetId: 'b', damage: 15, message: 'hit' },
      { speedTimestamp: 0.2, type: 'strike_clash', actorId: 'a', targetId: 'b', message: 'clash' },
      { speedTimestamp: 0.2, type: 'strike_whiff', actorId: 'a', message: 'whiff' },
      { speedTimestamp: 0.5, type: 'strike_guard_break', actorId: 'a', targetId: 'b', damage: 35, message: 'break' },
      { speedTimestamp: 0.5, type: 'strike_countered', actorId: 'b', message: 'countered' },
      { speedTimestamp: 0.1, type: 'block_countered', actorId: 'b', message: 'countered' },
      { speedTimestamp: 0.35, type: 'step_bounce', actorId: 'a', message: 'bounce' },
    ];

    expect(ofKind(scheduleResolutionCues(result(events), before, 'a'), 'log')).toEqual([]);
  });

  it('lands a health change at its strike time', () => {
    const events: ResolutionEvent[] = [
      {
        speedTimestamp: 0.5,
        type: 'strike_guard_break',
       
        actorId: 'a',
        actionId: 'strike_heavy',
        targetId: 'b',
        toPosition: { x: 2, y: 1 },
        damage: 35,
        targetHealthAfter: 65,
        message: '',
      },
    ];

    const cues = scheduleResolutionCues(result(events), before, 'a');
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
      before,
      'a'
    );

    expect(ofKind(cues, 'strike')).toEqual([
      expect.objectContaining({ atMs: 200, actionId: 'strike_fast', outcome: 'blocked' }),
    ]);
    expect(ofKind(cues, 'wind_up')).toEqual([
      { kind: 'wind_up', atMs: 0, combatantId: 'a', actionId: 'strike_fast', impactAtMs: 200, countered: false },
    ]);
    expect(ofKind(cues, 'health')).toEqual([]);
  });

  it('schedules a defeat at its strike time, after the health change', () => {
    const events: ResolutionEvent[] = [
      {
        speedTimestamp: 0.2,
        type: 'strike_hit',
       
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

    const cues = scheduleResolutionCues(result(events), before, 'a');
    const healthIndex = cues.findIndex((c) => c.kind === 'health');
    const defeatIndex = cues.findIndex((c) => c.kind === 'defeat');

    expect(cues[defeatIndex]).toEqual({ kind: 'defeat', atMs: 200, combatantId: 'b' });
    expect(healthIndex).toBeLessThan(defeatIndex);
  });

  it('plays a Countered Block as a knocked-aside guard', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_countered', actorId: 'b', actionId: 'block', message: 'b knocked aside' },
    ];

    const cues = scheduleResolutionCues(result(events), before, 'b');

    expect(ofKind(cues, 'guard_countered')).toEqual([
      { kind: 'guard_countered', atMs: 100, combatantId: 'b' },
    ]);
    expect(ofKind(cues, 'guard')).toEqual([]);
  });

  it('turns a combatant whose Facing changed, even without moving', () => {
    const updated = { ...before, b: { ...warrior('b'), position: { x: 2, y: 1 }, facing: 'N' as const } };
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_whiff', actorId: 'b', actionId: 'block', message: '' },
    ];

    const turns = ofKind(scheduleResolutionCues(result(events, updated), before, 'a'), 'turn');

    expect(turns).toEqual([{ kind: 'turn', atMs: 0, combatantId: 'b', facing: 'N' }]);
  });

  it('schedules nothing past the end of the Combat Cycle, and settles last', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 1.9, type: 'step_move', actorId: 'a', fromPosition: { x: 1, y: 1 }, toPosition: { x: 1, y: 2 }, message: '' },
      { speedTimestamp: 2.4, type: 'strike_countered', actorId: 'b', actionId: 'strike_heavy', message: '' },
    ];

    const cues = scheduleResolutionCues(result(events), before, 'a');

    expect(cues.every((c) => c.atMs >= 0 && c.atMs <= COMBAT_CYCLE_MS)).toBe(true);
    expect(cues.at(-1)).toEqual({ kind: 'settle', atMs: COMBAT_CYCLE_MS });
  });

  it('orders cues by time and settles once the last cue has had time to play', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.35, type: 'step_move', actorId: 'a', fromPosition: { x: 1, y: 1 }, toPosition: { x: 1, y: 2 }, message: 'a moved' },
    ];

    const cues = scheduleResolutionCues(result(events), before, 'a');
    const times = cues.map((c) => c.atMs);

    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(ofKind(cues, 'move')).toEqual([
      { kind: 'move', atMs: 180, combatantId: 'a', to: { x: 1, y: 2 }, arriveAtMs: 350 },
    ]);
    expect(ofKind(cues, 'log')).toEqual([{ kind: 'log', atMs: 180, message: 'a moved' }]);
    expect(cues.at(-1)).toEqual({ kind: 'settle', atMs: 610 });
  });
});
