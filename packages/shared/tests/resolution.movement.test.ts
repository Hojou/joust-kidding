import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../src/engine/resolution.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  RoundResolutionResult,
} from '../src/types.js';

// Movement resolution rules from ADR 0007: Weight (still `pushPower` in code, see #34)
// only settles contests for an empty tile, and nobody is pushed off a tile they stand on.

function warrior(id: string, position: Position, weight = 2): Combatant {
  return {
    id,
    name: id,
    classId: 'warrior',
    position,
    facing: 'E',
    health: 100,
    maxHealth: 100,
    pushPower: weight,
    isAlive: true,
  };
}

function step(combatantId: string, direction: Direction): QueuedAction {
  return { combatantId, actionId: 'step', direction };
}

function resolve(combatants: Combatant[], actions: QueuedAction[]): RoundResolutionResult {
  return resolveTurn(
    1,
    Object.fromEntries(combatants.map((c) => [c.id, c])),
    Object.fromEntries(actions.map((a) => [a.combatantId, a])),
    7,
    7
  );
}

function positionOf(result: RoundResolutionResult, id: string): Position | undefined {
  return result.updatedCombatants[id]?.position;
}

/** Each bounce as `actor->combatant it bounced off`, sorted. */
function bounces(result: RoundResolutionResult): string[] {
  return result.events
    .filter((e) => e.type === 'step_bounce')
    .map((e) => `${e.actorId}->${e.targetId ?? 'wall'}`)
    .sort();
}

function movers(result: RoundResolutionResult): string[] {
  return result.events
    .filter((e) => e.type === 'step_move')
    .map((e) => e.actorId)
    .sort();
}

describe('Movement resolution (ADR 0007)', () => {
  it('bounces a heavier Step into a combatant standing still', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }, 5), warrior('b', { x: 3, y: 3 }, 2)],
      [step('a', 'E'), step('b', 'STAY')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 3, y: 3 });
    expect(bounces(result)).toEqual(['a->b']);
    expect(movers(result)).toEqual([]);
  });

  it('bounces a Step into the origin of a combatant whose own Step bounced (chain bounce)', () => {
    const result = resolve(
      [warrior('c', { x: 1, y: 3 }), warrior('b', { x: 2, y: 3 }), warrior('d', { x: 4, y: 3 })],
      [step('c', 'E'), step('b', 'E'), step('d', 'W')]
    );

    expect(positionOf(result, 'c')).toEqual({ x: 1, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'd')).toEqual({ x: 4, y: 3 });
    expect(bounces(result)).toEqual(['b->d', 'c->b', 'd->b']);
    expect(movers(result)).toEqual([]);
  });

  it('bounces both sides of a head-on swap, whatever the Weight', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }, 5), warrior('b', { x: 3, y: 3 }, 2)],
      [step('a', 'E'), step('b', 'W')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 3, y: 3 });
    expect(bounces(result)).toEqual(['a->b', 'b->a']);
    expect(movers(result)).toEqual([]);
  });

  it('lets the heaviest Step enter a contested empty tile and bounces the rest', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }, 5), warrior('b', { x: 4, y: 3 }, 2), warrior('e', { x: 3, y: 4 }, 3)],
      [step('a', 'E'), step('b', 'W'), step('e', 'N')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 3, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 4, y: 3 });
    expect(positionOf(result, 'e')).toEqual({ x: 3, y: 4 });
    expect(bounces(result)).toEqual(['b->a', 'e->a']);
    expect(movers(result)).toEqual(['a']);
  });

  it('bounces everyone from a contested empty tile when the heaviest Weight is tied', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }), warrior('b', { x: 4, y: 3 })],
      [step('a', 'E'), step('b', 'W')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 4, y: 3 });
    expect(bounces(result)).toEqual(['a->b', 'b->a']);
    expect(movers(result)).toEqual([]);
  });

  it('bounces a lighter contender too when the two heaviest tie', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }, 5), warrior('b', { x: 4, y: 3 }, 5), warrior('e', { x: 3, y: 4 }, 1)],
      [step('a', 'E'), step('b', 'W'), step('e', 'N')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 4, y: 3 });
    expect(positionOf(result, 'e')).toEqual({ x: 3, y: 4 });
    expect(movers(result)).toEqual([]);
    expect(bounces(result)).toHaveLength(3);
  });

  it('names the occupant, not the contest winner, when the occupant of a contested tile stays', () => {
    // o tries to leave (3,3) but loses (4,3) to the heavier x, so o keeps (3,3).
    // a would have beaten b for (3,3), but both are kept out by o.
    const result = resolve(
      [
        warrior('o', { x: 3, y: 3 }, 2),
        warrior('x', { x: 5, y: 3 }, 5),
        warrior('a', { x: 2, y: 3 }, 5),
        warrior('b', { x: 3, y: 4 }, 2),
      ],
      [step('o', 'E'), step('x', 'W'), step('a', 'E'), step('b', 'N')]
    );

    expect(positionOf(result, 'o')).toEqual({ x: 3, y: 3 });
    expect(positionOf(result, 'x')).toEqual({ x: 4, y: 3 });
    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 3, y: 4 });
    expect(bounces(result)).toEqual(['a->o', 'b->o', 'o->x']);
    expect(movers(result)).toEqual(['x']);
  });

  it('moves a conga line: a Step into a tile its occupant successfully leaves', () => {
    const result = resolve(
      [warrior('c', { x: 1, y: 3 }), warrior('b', { x: 2, y: 3 })],
      [step('c', 'E'), step('b', 'E')]
    );

    expect(positionOf(result, 'c')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 3, y: 3 });
    expect(bounces(result)).toEqual([]);
    expect(movers(result)).toEqual(['b', 'c']);
  });

  it('bounces a Step into an arena wall without naming a combatant', () => {
    const result = resolve([warrior('a', { x: 0, y: 3 })], [step('a', 'W')]);

    expect(positionOf(result, 'a')).toEqual({ x: 0, y: 3 });
    expect(bounces(result)).toEqual(['a->wall']);
    expect(movers(result)).toEqual([]);
  });
});
