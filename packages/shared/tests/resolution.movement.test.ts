import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../src/engine/resolution.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  ResolutionEventType,
  RoundResolutionResult,
} from '../src/types.js';

// Movement resolution rules from ADR 0007: Weight (still `pushPower` in code, see #34)
// only settles contests for an empty tile, nobody is pushed off a tile they stand on,
// and Steps land in Speed order (a Staggered Step arrives late).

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
    stagger: 0,
  };
}

function step(combatantId: string, direction: Direction): QueuedAction {
  return { combatantId, actionId: 'step', direction };
}

function hold(combatantId: string): QueuedAction {
  return { combatantId, actionId: 'hold' };
}

function staggered(combatant: Combatant, stagger: number): Combatant {
  return { ...combatant, stagger };
}

/** When each actor's event of this type happened, as `actor@speed`, sorted. */
function timings(result: RoundResolutionResult, type: ResolutionEventType): string[] {
  return result.events
    .filter((e) => e.type === type)
    .map((e) => `${e.actorId}@${e.speedTimestamp}`)
    .sort();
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
    .map((e) => `${e.actorId}->${e.targetId ?? 'nobody'}`)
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
      [step('a', 'E'), hold('b')]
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

  it('treats a Step off the Map as Hold: no bounce, no Stagger', () => {
    const result = resolve([staggered(warrior('a', { x: 0, y: 3 }), 0.15)], [step('a', 'W')]);

    expect(positionOf(result, 'a')).toEqual({ x: 0, y: 3 });
    expect(result.events).toEqual([]);
    expect(result.updatedCombatants.a?.stagger).toBe(0);
  });

  it('lands a Staggered Step at its own Speed', () => {
    const result = resolve([staggered(warrior('a', { x: 2, y: 3 }), 0.15)], [step('a', 'N')]);

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 2 });
    expect(timings(result, 'step_move')).toEqual(['a@0.5']);
  });

  it('lets an un-Staggered Step win an empty tile from a heavier Staggered Step', () => {
    const result = resolve(
      [staggered(warrior('a', { x: 2, y: 3 }, 5), 0.15), warrior('b', { x: 4, y: 3 }, 2)],
      [step('a', 'E'), step('b', 'W')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'b')).toEqual({ x: 3, y: 3 });
    expect(bounces(result)).toEqual(['a->b']);
    expect(timings(result, 'step_move')).toEqual(['b@0.35']);
    expect(timings(result, 'step_bounce')).toEqual(['a@0.5']);
  });

  it('bounces a Step into a tile whose occupant has not yet left it on a Staggered Step', () => {
    const result = resolve(
      [warrior('a', { x: 2, y: 3 }), staggered(warrior('o', { x: 3, y: 3 }), 0.15)],
      [step('a', 'E'), step('o', 'E')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 2, y: 3 });
    expect(positionOf(result, 'o')).toEqual({ x: 4, y: 3 });
    expect(bounces(result)).toEqual(['a->o']);
    expect(timings(result, 'step_bounce')).toEqual(['a@0.35']);
    expect(timings(result, 'step_move')).toEqual(['o@0.5']);
  });

  it('lets a Staggered Step into a tile an earlier Step already left', () => {
    const result = resolve(
      [staggered(warrior('a', { x: 2, y: 3 }), 0.15), warrior('o', { x: 3, y: 3 })],
      [step('a', 'E'), step('o', 'E')]
    );

    expect(positionOf(result, 'a')).toEqual({ x: 3, y: 3 });
    expect(positionOf(result, 'o')).toEqual({ x: 4, y: 3 });
    expect(timings(result, 'step_move')).toEqual(['a@0.5', 'o@0.35']);
  });

  it('hits a combatant whose Staggered Step lands after the strike', () => {
    const result = resolve(
      [warrior('a', { x: 3, y: 3 }), staggered(warrior('b', { x: 4, y: 3 }), 0.25)],
      [{ combatantId: 'a', actionId: 'strike_heavy', direction: 'E' }, step('b', 'E')]
    );

    expect(result.updatedCombatants.b?.health).toBe(65);
    expect(positionOf(result, 'b')).toEqual({ x: 5, y: 3 });
  });

  it('whiffs on a combatant whose Step lands at the same Speed as the strike', () => {
    const result = resolve(
      [warrior('a', { x: 3, y: 3 }), staggered(warrior('b', { x: 4, y: 3 }), 0.15)],
      [{ combatantId: 'a', actionId: 'strike_heavy', direction: 'E' }, step('b', 'E')]
    );

    expect(result.updatedCombatants.b?.health).toBe(100);
    expect(result.events.map((e) => e.type)).toContain('strike_miss');
  });
});
