import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  BLOCK_ACTION,
  FAST_STRIKE_ACTION,
  HEAVY_STRIKE_ACTION,
  STEP_ACTION,
} from '../src/config/actions.js';
import { resolveCombatCycle } from '../src/engine/resolution.js';
import {
  ActionOutcome,
  CombatCycleResult,
  Combatant,
  Direction,
  Position,
  QueuedAction,
  ResolutionEventType,
} from '../src/types.js';

// Stagger rules from ADR 0007: each Action's data sets the Stagger its own actor gets
// for each outcome. Stagger lasts one Combat Cycle, never stacks, and nothing is faster
// than its base Speed.

function warrior(id: string, position: Position, facing: Direction, stagger = 0): Combatant {
  return {
    id,
    name: id,
    classId: 'warrior',
    position,
    facing,
    health: 100,
    maxHealth: 100,
    weight: 2,
    isAlive: true,
    stagger,
  };
}

function act(combatantId: string, actionId: string, direction: Direction): QueuedAction {
  return { combatantId, actionId, direction };
}

function hold(combatantId: string): QueuedAction {
  return { combatantId, actionId: 'hold' };
}

function resolve(combatants: Combatant[], actions: QueuedAction[]): CombatCycleResult {
  return resolveCombatCycle(
    1,
    Object.fromEntries(combatants.map((c) => [c.id, c])),
    Object.fromEntries(actions.map((a) => [a.combatantId, a])),
    7,
    7
  );
}

/** `a` stands west of `b`, facing each other. */
const a = (stagger = 0) => warrior('a', { x: 3, y: 3 }, 'E', stagger);
const b = (stagger = 0) => warrior('b', { x: 4, y: 3 }, 'W', stagger);
const bFarAway = () => warrior('b', { x: 6, y: 6 }, 'W');

interface OutcomeCase {
  name: string;
  actionId: string;
  outcome: ActionOutcome;
  /** The event the outcome shows up as, to prove the scenario reached it. */
  event: ResolutionEventType;
  combatants: () => Combatant[];
  actions: QueuedAction[];
  /** Whose outcome this is; `a` unless stated. */
  actor?: string;
}

const outcomeCases: OutcomeCase[] = [
  ...[FAST_STRIKE_ACTION, HEAVY_STRIKE_ACTION].flatMap((strike): OutcomeCase[] => [
    {
      name: `${strike.name} hit`,
      actionId: strike.id,
      outcome: 'hit',
      event: 'strike_hit',
      combatants: () => [a(), b()],
      actions: [act('a', strike.id, 'E'), hold('b')],
    },
    {
      name: `${strike.name} whiff`,
      actionId: strike.id,
      outcome: 'whiff',
      event: 'strike_whiff',
      combatants: () => [a(), bFarAway()],
      actions: [act('a', strike.id, 'E'), hold('b')],
    },
    {
      name: `${strike.name} clash`,
      actionId: strike.id,
      outcome: 'clash',
      event: 'strike_clash',
      combatants: () => [a(), b()],
      actions: [act('a', strike.id, 'E'), act('b', strike.id, 'W')],
    },
  ]),
  {
    name: 'Heavy Strike countered',
    actionId: HEAVY_STRIKE_ACTION.id,
    outcome: 'countered',
    event: 'strike_countered',
    combatants: () => [a(), b()],
    actions: [act('a', 'strike_heavy', 'E'), act('b', 'strike_fast', 'W')],
  },
  {
    // A Staggered Fast Strike is slow enough for an un-Staggered one to Counter it.
    name: 'Fast Strike countered',
    actionId: FAST_STRIKE_ACTION.id,
    outcome: 'countered',
    event: 'strike_countered',
    combatants: () => [a(0.15), b()],
    actions: [act('a', 'strike_fast', 'E'), act('b', 'strike_fast', 'W')],
  },
  {
    // Heavy Strike breaks a Block instead (Guard Break), so only Fast Strike is Blocked.
    name: 'Fast Strike blocked',
    actionId: FAST_STRIKE_ACTION.id,
    outcome: 'blocked',
    event: 'strike_blocked',
    combatants: () => [a(), b()],
    actions: [act('a', 'strike_fast', 'E'), act('b', 'block', 'W')],
  },
  {
    name: 'Heavy Strike guard break',
    actionId: HEAVY_STRIKE_ACTION.id,
    outcome: 'hit',
    event: 'strike_guard_break',
    combatants: () => [a(), b()],
    actions: [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')],
  },
  {
    name: 'Block intercepted',
    actionId: BLOCK_ACTION.id,
    outcome: 'intercepted',
    event: 'strike_blocked',
    combatants: () => [a(), b()],
    actions: [act('a', 'strike_fast', 'E'), act('b', 'block', 'W')],
    actor: 'b',
  },
  {
    name: 'Block whiff',
    actionId: BLOCK_ACTION.id,
    outcome: 'whiff',
    event: 'block_whiff',
    combatants: () => [a(), b()],
    actions: [hold('a'), act('b', 'block', 'W')],
    actor: 'b',
  },
  {
    name: 'Block broken',
    actionId: BLOCK_ACTION.id,
    outcome: 'broken',
    event: 'strike_guard_break',
    combatants: () => [a(), b()],
    actions: [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')],
    actor: 'b',
  },
  // Block `countered` needs a strike faster than Block: see resolution.timeline.test.ts.
  {
    name: 'Step moved',
    actionId: STEP_ACTION.id,
    outcome: 'moved',
    event: 'step_move',
    combatants: () => [a(), b()],
    actions: [act('a', 'step', 'N'), hold('b')],
  },
  {
    name: 'Step bounced',
    actionId: STEP_ACTION.id,
    outcome: 'bounced',
    event: 'step_bounce',
    combatants: () => [a(), b()],
    actions: [act('a', 'step', 'E'), hold('b')],
  },
];

describe('Stagger from Action outcomes (ADR 0007)', () => {
  it.each(outcomeCases)(
    '$name Staggers its own actor by that Action’s amount',
    ({ actionId, outcome, event, combatants, actions, actor = 'a' }) => {
      const result = resolve(combatants(), actions);

      expect(result.events.map((e) => e.type)).toContain(event);
      expect(result.updatedCombatants[actor]?.stagger).toBe(
        ACTIONS[actionId]?.staggerByOutcome[outcome] ?? 0
      );
    }
  );

  it('replaces an earlier Stagger with the new one instead of adding to it', () => {
    const result = resolve(
      [a(HEAVY_STRIKE_ACTION.staggerByOutcome.whiff), bFarAway()],
      [act('a', 'strike_fast', 'E'), hold('b')]
    );

    expect(result.updatedCombatants.a?.stagger).toBe(FAST_STRIKE_ACTION.staggerByOutcome.whiff);
  });

  it('gives nobody a Speed bonus after winning an exchange', () => {
    // a hits b; c's strike is intercepted by d's Block.
    const first = resolve(
      [a(), b(), warrior('c', { x: 1, y: 1 }, 'E'), warrior('d', { x: 2, y: 1 }, 'W')],
      [
        act('a', 'strike_fast', 'E'),
        hold('b'),
        act('c', 'strike_fast', 'E'),
        act('d', 'block', 'W'),
      ]
    );
    expect(first.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['strike_hit', 'strike_blocked'])
    );

    const second = resolveCombatCycle(
      2,
      first.updatedCombatants,
      {
        a: act('a', 'strike_fast', 'E'),
        b: hold('b'),
        c: hold('c'),
        d: act('d', 'block', 'W'),
      },
      7,
      7
    );

    const speedOf = (actorId: string, type: ResolutionEventType) =>
      second.events.find((e) => e.actorId === actorId && e.type === type)?.speedTimestamp;
    expect(speedOf('a', 'strike_hit')).toBe(FAST_STRIKE_ACTION.baseSpeed);
    expect(speedOf('d', 'block_guard')).toBe(BLOCK_ACTION.baseSpeed);
  });

  it('keeps the mirror match: a Fast Strike with the largest Stagger still Counters a Heavy Strike', () => {
    const largestStagger = Math.max(
      ...Object.values(ACTIONS).flatMap((action) => Object.values(action.staggerByOutcome))
    );

    const result = resolve(
      [a(largestStagger), b()],
      [act('a', 'strike_fast', 'E'), act('b', 'strike_heavy', 'W')]
    );

    expect(result.events.find((e) => e.type === 'strike_countered')?.actorId).toBe('b');
    expect(result.updatedCombatants.a?.health).toBe(100);
    expect(result.updatedCombatants.b?.health).toBe(100 - FAST_STRIKE_ACTION.damage);
  });
});
