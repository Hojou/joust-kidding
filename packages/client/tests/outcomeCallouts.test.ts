import { resolveCombatCycle } from '@game/shared';
import type { CombatCycleResult, Combatant, ResolutionEvent } from '@game/shared';
import { describe, expect, it } from 'vitest';
import { MAX_OUTCOME_CALLOUTS, outcomeCallouts } from '../src/outcomeCallouts.js';

const ME = 'me';

function result(events: ResolutionEvent[]): CombatCycleResult {
  return { cycleNumber: 1, events, updatedCombatants: {} };
}

function hit(actorId: string, targetId: string, speed: number, damage: number): ResolutionEvent {
  return { speedTimestamp: speed, type: 'strike_hit', actorId, targetId, damage, message: '' };
}

function countered(actorId: string, speed: number, reflex = false): ResolutionEvent {
  return {
    speedTimestamp: speed,
    type: reflex ? 'block_countered' : 'strike_countered',
    actorId,
    message: '',
  };
}

describe('outcomeCallouts: your own Action', () => {
  it('your strike hits: HIT n green', () => {
    expect(outcomeCallouts(result([hit(ME, 'foe', 0.2, 15)]), ME)).toEqual([
      { word: 'HIT', colour: 'green', damage: 15 },
    ]);
  });

  it('your Guard Break through their Block counts as a hit: HIT n green', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.5, type: 'strike_guard_break', actorId: ME, targetId: 'foe', damage: 35, message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'HIT', colour: 'green', damage: 35 }]);
  });

  it('your Fast Strike is Blocked: BLOCKED red', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.2, type: 'strike_blocked', actorId: ME, targetId: 'foe', message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'BLOCKED', colour: 'red' }]);
  });

  it('your strike is Countered by a faster strike: COUNTERED n red, n the damage you took', () => {
    const events = [hit('foe', ME, 0.2, 15), countered(ME, 0.5)];
    expect(outcomeCallouts(result(events), ME)).toEqual([
      { word: 'COUNTERED', colour: 'red', damage: 15 },
    ]);
  });

  it('your Block is Countered by a faster strike: COUNTERED n red', () => {
    const events = [hit('foe', ME, 0.05, 15), countered(ME, 0.1, true)];
    expect(outcomeCallouts(result(events), ME)).toEqual([
      { word: 'COUNTERED', colour: 'red', damage: 15 },
    ]);
  });

  it('your strike Whiffs: WHIFF grey', () => {
    const events: ResolutionEvent[] = [{ speedTimestamp: 0.2, type: 'strike_whiff', actorId: ME, message: '' }];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'WHIFF', colour: 'grey' }]);
  });

  it('your Block Whiffs: WHIFF grey', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_guard', actorId: ME, message: '' },
      { speedTimestamp: 0.1, type: 'block_whiff', actorId: ME, message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'WHIFF', colour: 'grey' }]);
  });

  it('your strike Clashes, whichever side the event names you on: CLASH grey', () => {
    const asActor: ResolutionEvent = { speedTimestamp: 0.2, type: 'strike_clash', actorId: ME, targetId: 'foe', message: '' };
    const asTarget: ResolutionEvent = { ...asActor, actorId: 'foe', targetId: ME };
    expect(outcomeCallouts(result([asActor]), ME)).toEqual([{ word: 'CLASH', colour: 'grey' }]);
    expect(outcomeCallouts(result([asTarget]), ME)).toEqual([{ word: 'CLASH', colour: 'grey' }]);
  });

  it('your own Step Bounces: BOUNCE grey', () => {
    const events: ResolutionEvent[] = [{ speedTimestamp: 0.35, type: 'step_bounce', actorId: ME, targetId: 'foe', message: '' }];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'BOUNCE', colour: 'grey' }]);
  });

  it('someone bouncing off you gives you nothing', () => {
    const events: ResolutionEvent[] = [{ speedTimestamp: 0.35, type: 'step_bounce', actorId: 'foe', targetId: ME, message: '' }];
    expect(outcomeCallouts(result(events), ME)).toEqual([]);
  });
});

describe('outcomeCallouts: their strike on you', () => {
  it('their strike hits you: HIT n red', () => {
    expect(outcomeCallouts(result([hit('foe', ME, 0.2, 15)]), ME)).toEqual([
      { word: 'HIT', colour: 'red', damage: 15 },
    ]);
  });

  it('you Block their Fast Strike: BLOCKED green', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_guard', actorId: ME, message: '' },
      { speedTimestamp: 0.2, type: 'strike_blocked', actorId: 'foe', targetId: ME, message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'BLOCKED', colour: 'green' }]);
  });

  it('your faster strike Counters theirs: COUNTER n green, n the damage you dealt', () => {
    const events = [hit(ME, 'foe', 0.2, 15), countered('foe', 0.5)];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'COUNTER', colour: 'green', damage: 15 }]);
  });

  it('your faster strike Counters their Block: COUNTER n green', () => {
    const events = [hit(ME, 'foe', 0.05, 15), countered('foe', 0.1, true)];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'COUNTER', colour: 'green', damage: 15 }]);
  });

  it('their Heavy Strike breaks your Block: GUARD BROKEN n red', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_guard', actorId: ME, message: '' },
      { speedTimestamp: 0.5, type: 'strike_guard_break', actorId: 'foe', targetId: ME, damage: 35, message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([{ word: 'GUARD BROKEN', colour: 'red', damage: 35 }]);
  });
});

describe('outcomeCallouts: which exchanges', () => {
  it('an exchange between two other fighters gives no callout', () => {
    const events = [
      hit('a', 'b', 0.2, 15),
      countered('b', 0.5),
      { speedTimestamp: 0.2, type: 'strike_clash', actorId: 'c', targetId: 'd', message: '' } as ResolutionEvent,
      { speedTimestamp: 0.35, type: 'step_bounce', actorId: 'e', targetId: 'f', message: '' } as ResolutionEvent,
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([]);
  });

  it('a Counter gives one callout to each side, not a HIT plus a COUNTERED', () => {
    const events = [hit(ME, 'foe', 0.2, 15), countered('foe', 0.5)];
    expect(outcomeCallouts(result(events), ME)).toHaveLength(1);
    expect(outcomeCallouts(result(events), 'foe')).toEqual([
      { word: 'COUNTERED', colour: 'red', damage: 15 },
    ]);
  });

  it('a hit landing after your Countered Action would have triggered is a plain HIT', () => {
    // a Counters you at 0.2; b's slower strike at 0.5 lands on you after your Fast Strike was due.
    const events = [hit('a', ME, 0.05, 15), countered(ME, 0.2), hit('b', ME, 0.5, 35)];
    expect(outcomeCallouts(result(events), ME)).toEqual([
      { word: 'COUNTERED', colour: 'red', damage: 15 },
      { word: 'HIT', colour: 'red', damage: 35 },
    ]);
  });

  it('gives each exchange with several opponents its own callout, in Speed order', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.1, type: 'block_guard', actorId: ME, message: '' },
      { speedTimestamp: 0.2, type: 'strike_blocked', actorId: 'a', targetId: ME, message: '' },
      hit('b', ME, 0.5, 35),
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([
      { word: 'BLOCKED', colour: 'green' },
      { word: 'HIT', colour: 'red', damage: 35 },
    ]);
  });

  it(`shows at most ${MAX_OUTCOME_CALLOUTS}, the first ones in Speed order`, () => {
    const events = [
      hit('a', ME, 0.2, 15),
      hit('b', ME, 0.2, 15),
      hit('c', ME, 0.5, 35),
      hit('d', ME, 0.5, 35),
    ];
    const callouts = outcomeCallouts(result(events), ME);
    expect(callouts).toHaveLength(MAX_OUTCOME_CALLOUTS);
    expect(callouts.map((c) => c.damage)).toEqual([15, 15, 35]);
  });

  it('shows nothing for a Step that lands, a raised guard or a defeat on their own', () => {
    const events: ResolutionEvent[] = [
      { speedTimestamp: 0.35, type: 'step_move', actorId: ME, toPosition: { x: 1, y: 1 }, message: '' },
      { speedTimestamp: 0.1, type: 'block_guard', actorId: ME, message: '' },
      { speedTimestamp: 0.5, type: 'combatant_defeat', actorId: ME, targetId: 'foe', message: '' },
    ];
    expect(outcomeCallouts(result(events), ME)).toEqual([]);
  });

  it('shows nothing without a local player', () => {
    expect(outcomeCallouts(result([hit('a', 'b', 0.2, 15)]), null)).toEqual([]);
  });
});

describe('outcomeCallouts on a resolved Combat Cycle', () => {
  function warrior(id: string, x: number, facing: 'E' | 'W'): Combatant {
    return {
      id,
      name: id,
      classId: 'warrior',
      position: { x, y: 3 },
      facing,
      health: 100,
      maxHealth: 100,
      weight: 2,
      isAlive: true,
      stagger: 0,
    };
  }

  it('reads a Fast Strike beating a Heavy Strike as COUNTER for one side and COUNTERED for the other', () => {
    const resolved = resolveCombatCycle(
      1,
      { [ME]: warrior(ME, 3, 'E'), foe: warrior('foe', 4, 'W') },
      {
        [ME]: { actionId: 'strike_fast', direction: 'E' },
        foe: { actionId: 'strike_heavy', direction: 'W' },
      },
      7,
      7
    );

    expect(outcomeCallouts(resolved, ME)).toEqual([{ word: 'COUNTER', colour: 'green', damage: 15 }]);
    expect(outcomeCallouts(resolved, 'foe')).toEqual([{ word: 'COUNTERED', colour: 'red', damage: 15 }]);
  });
});
