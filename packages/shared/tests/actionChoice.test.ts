import { describe, expect, it } from 'vitest';
import {
  ActionRejectionReason,
  AcceptedAction,
  HOLD,
  normalizeAction,
  toQueuedAction,
} from '../src/engine/actionChoice.js';
import { ActionChoice, Combatant, Direction, MapSize } from '../src/types.js';

// Action normalization (#30): one place turns a choice into the direction, target tile
// and Speed the engine schedules, or rejects it with a reason.

const MAP: MapSize = { width: 7, height: 7 };

function warrior(overrides: Partial<Combatant> = {}): Combatant {
  return {
    id: 'a',
    name: 'a',
    classId: 'warrior',
    position: { x: 3, y: 3 },
    facing: 'E',
    health: 100,
    maxHealth: 100,
    pushPower: 2,
    isAlive: true,
    stagger: 0,
    ...overrides,
  };
}

interface AcceptCase {
  name: string;
  combatant?: Partial<Combatant>;
  choice: ActionChoice;
  expected: AcceptedAction;
}

const acceptCases: AcceptCase[] = [
  {
    name: 'Hold keeps the tile and Facing',
    combatant: { facing: 'N' },
    choice: HOLD,
    expected: { actionId: 'hold', direction: 'N', target: { x: 3, y: 3 }, speed: 0 },
  },
  {
    name: 'Hold ignores Stagger',
    combatant: { stagger: 0.25 },
    choice: HOLD,
    expected: { actionId: 'hold', direction: 'E', target: { x: 3, y: 3 }, speed: 0 },
  },
  {
    name: 'a Step moves to the neighbouring tile and turns',
    choice: { actionId: 'step', direction: 'N' },
    expected: { actionId: 'step', direction: 'N', target: { x: 3, y: 2 }, speed: 0.35 },
  },
  {
    name: 'a Step toward an occupied tile is legal (tile contests settle it)',
    choice: { actionId: 'step', direction: 'W' },
    expected: { actionId: 'step', direction: 'W', target: { x: 2, y: 3 }, speed: 0.35 },
  },
  {
    name: 'a strike without a direction uses Facing',
    combatant: { facing: 'S' },
    choice: { actionId: 'strike_fast' },
    expected: { actionId: 'strike_fast', direction: 'S', target: { x: 3, y: 4 }, speed: 0.2 },
  },
  {
    name: 'a Block without a direction uses Facing',
    combatant: { facing: 'W' },
    choice: { actionId: 'block' },
    expected: { actionId: 'block', direction: 'W', target: { x: 2, y: 3 }, speed: 0.1 },
  },
  {
    name: 'a Step without a direction steps toward Facing',
    choice: { actionId: 'step' },
    expected: { actionId: 'step', direction: 'E', target: { x: 4, y: 3 }, speed: 0.35 },
  },
  {
    name: 'a strike at the Map edge is legal and points off the Map',
    combatant: { position: { x: 0, y: 3 } },
    choice: { actionId: 'strike_heavy', direction: 'W' },
    expected: { actionId: 'strike_heavy', direction: 'W', target: { x: -1, y: 3 }, speed: 0.5 },
  },
  {
    name: 'Stagger delays a strike',
    combatant: { stagger: 0.15 },
    choice: { actionId: 'strike_heavy', direction: 'E' },
    expected: { actionId: 'strike_heavy', direction: 'E', target: { x: 4, y: 3 }, speed: 0.65 },
  },
  {
    name: 'Stagger delays a Step',
    combatant: { stagger: 0.25 },
    choice: { actionId: 'step', direction: 'S' },
    expected: { actionId: 'step', direction: 'S', target: { x: 3, y: 4 }, speed: 0.6 },
  },
  {
    name: 'Stagger never delays a Reflex',
    combatant: { stagger: 0.25 },
    choice: { actionId: 'block', direction: 'E' },
    expected: { actionId: 'block', direction: 'E', target: { x: 4, y: 3 }, speed: 0.1 },
  },
];

interface RejectCase {
  name: string;
  combatant?: Partial<Combatant>;
  choice: ActionChoice;
  reason: ActionRejectionReason;
}

const rejectCases: RejectCase[] = [
  {
    name: 'an unknown action id',
    choice: { actionId: 'fireball', direction: 'E' },
    reason: 'unknown_action',
  },
  {
    name: "an Action not in the combatant's class",
    combatant: { classId: 'unknown_class' },
    choice: { actionId: 'strike_fast', direction: 'E' },
    reason: 'not_in_class',
  },
  {
    name: 'any Action from a defeated combatant',
    combatant: { isAlive: false },
    choice: { actionId: 'strike_fast', direction: 'E' },
    reason: 'dead',
  },
  {
    name: 'Hold from a defeated combatant',
    combatant: { isAlive: false },
    choice: HOLD,
    reason: 'dead',
  },
  {
    name: 'a Step off the Map',
    combatant: { position: { x: 0, y: 3 } },
    choice: { actionId: 'step', direction: 'W' },
    reason: 'unenterable_tile',
  },
  {
    name: 'a Step off the Map toward Facing',
    combatant: { position: { x: 6, y: 3 }, facing: 'E' },
    choice: { actionId: 'step' },
    reason: 'unenterable_tile',
  },
  {
    name: 'a direction that is not N, S, E or W (untyped wire data)',
    // A malformed Lock-In from the wire, e.g. an old client still sending STAY.
    choice: { actionId: 'step', direction: 'STAY' as Direction },
    reason: 'invalid_direction',
  },
];

describe('normalizeAction', () => {
  it.each(acceptCases)('accepts $name', ({ combatant, choice, expected }) => {
    expect(normalizeAction(warrior(combatant), choice, MAP)).toEqual({
      accepted: true,
      action: expected,
    });
  });

  it.each(rejectCases)('rejects $name', ({ combatant, choice, reason }) => {
    expect(normalizeAction(warrior(combatant), choice, MAP)).toEqual({
      accepted: false,
      reason,
    });
  });

  it('accepts Hold from a combatant of an unknown class', () => {
    const result = normalizeAction(warrior({ classId: 'unknown_class' }), HOLD, MAP);
    expect(result.accepted).toBe(true);
  });
});

describe('toQueuedAction', () => {
  it('sends Hold without a direction', () => {
    const result = normalizeAction(warrior(), HOLD, MAP);
    if (!result.accepted) throw new Error('Hold rejected');
    expect(toQueuedAction('a', result.action)).toEqual({ combatantId: 'a', actionId: 'hold' });
  });

  it('sends every other Action with the direction it filled in', () => {
    const result = normalizeAction(warrior({ facing: 'N' }), { actionId: 'block' }, MAP);
    if (!result.accepted) throw new Error('Block rejected');
    expect(toQueuedAction('a', result.action)).toEqual({
      combatantId: 'a',
      actionId: 'block',
      direction: 'N',
    });
  });
});
