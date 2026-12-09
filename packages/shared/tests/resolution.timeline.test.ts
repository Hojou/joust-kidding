import { describe, expect, it } from 'vitest';
import { BLOCK_ACTION, FAST_STRIKE_ACTION } from '../src/config/actions.js';
import { resolveTurn } from '../src/engine/resolution.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  RoundResolutionResult,
} from '../src/types.js';
import { PARRY, TEST_CATALOGUE } from './testCatalogue.js';

// Strikes, Reflexes and Steps on one Speed timeline (#31, ADR 0007):
// - a Reflex intercepts a strike only if its Speed is at or below the strike's;
// - a pending strike or Reflex is Disrupted if a faster strike hits its actor first;
// - strikes at the same Speed land together, so a strike is never cancelled by one
//   that isn't faster.
// Today's Actions can't reach the Reflex cases, so these tests use test-only Actions.

function warrior(id: string, position: Position, facing: Direction, health = 100): Combatant {
  return {
    id,
    name: id,
    classId: 'warrior',
    position,
    facing,
    health,
    maxHealth: 100,
    pushPower: 2,
    isAlive: true,
    stagger: 0,
  };
}

function act(combatantId: string, actionId: string, direction: Direction): QueuedAction {
  return { combatantId, actionId, direction };
}

function hold(combatantId: string): QueuedAction {
  return { combatantId, actionId: 'hold' };
}

function resolve(combatants: Combatant[], actions: QueuedAction[]): RoundResolutionResult {
  return resolveTurn(
    1,
    Object.fromEntries(combatants.map((c) => [c.id, c])),
    Object.fromEntries(actions.map((a) => [a.combatantId, a])),
    7,
    7,
    TEST_CATALOGUE
  );
}

/** `a` stands west of `b`, facing each other. */
const a = () => warrior('a', { x: 3, y: 3 }, 'E');
const b = (health = 100) => warrior('b', { x: 4, y: 3 }, 'W', health);

const typesOf = (result: RoundResolutionResult, actorId: string) =>
  result.events.filter((e) => e.actorId === actorId).map((e) => e.type);

describe('one Speed timeline for strikes, Reflexes and Steps (#31)', () => {
  it('lets a Reflex at the same Speed as a strike intercept it', () => {
    const result = resolve([a(), b()], [act('a', 'strike_fast', 'E'), act('b', 'parry', 'W')]);

    expect(typesOf(result, 'a')).toContain('strike_blocked');
    expect(result.updatedCombatants.b?.health).toBe(100);
    expect(result.updatedCombatants.b?.stagger).toBe(PARRY.staggerByOutcome.intercepted ?? 0);
  });

  it('lets a strike through a Reflex that comes up after it, and Disrupts that Reflex', () => {
    const result = resolve(
      [a(), b()],
      [act('a', 'strike_fast', 'E'), act('b', 'slow_guard', 'W')]
    );

    expect(typesOf(result, 'a')).toContain('strike_hit');
    expect(typesOf(result, 'b')).toEqual(['block_disrupted']);
    expect(result.updatedCombatants.b?.health).toBe(100 - FAST_STRIKE_ACTION.damage);
  });

  it('Staggers a Disrupted Block by its disrupted outcome, and never raises its guard', () => {
    const result = resolve([a(), b()], [act('a', 'jab', 'E'), act('b', 'block', 'W')]);

    const disrupted = result.events.find((e) => e.type === 'block_disrupted');
    expect(disrupted).toMatchObject({ actorId: 'b', badge: 'DISRUPTED', speedTimestamp: 0.1 });
    expect(typesOf(result, 'b')).not.toContain('block_guard');
    expect(typesOf(result, 'b')).not.toContain('block_whiff');
    expect(result.updatedCombatants.b?.stagger).toBe(BLOCK_ACTION.staggerByOutcome.disrupted);
  });

  it('lands a strike whose actor is defeated by another strike at the same Speed', () => {
    // a defeats b at 0.20s while b's own Fast Strike at 0.20s hits c.
    const result = resolve(
      [a(), b(FAST_STRIKE_ACTION.damage), warrior('c', { x: 4, y: 4 }, 'N')],
      [act('a', 'strike_fast', 'E'), act('b', 'strike_fast', 'S'), hold('c')]
    );

    expect(result.updatedCombatants.b?.isAlive).toBe(false);
    expect(result.updatedCombatants.c?.health).toBe(100 - FAST_STRIKE_ACTION.damage);
  });

  it('lands every strike at the same Speed on a combatant one of them defeats', () => {
    // a and c both Fast Strike b, which only has health for one.
    const result = resolve(
      [a(), b(FAST_STRIKE_ACTION.damage), warrior('c', { x: 4, y: 4 }, 'N')],
      [act('a', 'strike_fast', 'E'), hold('b'), act('c', 'strike_fast', 'N')]
    );

    expect(typesOf(result, 'a')).toContain('strike_hit');
    expect(typesOf(result, 'c')).toContain('strike_hit');
    expect(result.events.filter((e) => e.type === 'combatant_defeat')).toHaveLength(1);
    expect(result.updatedCombatants.b?.health).toBe(0);
    expect(result.updatedCombatants.c?.stagger).toBe(FAST_STRIKE_ACTION.staggerByOutcome.hit);
  });

  it('still Disrupts a slower strike whose actor a faster strike defeats', () => {
    const result = resolve(
      [a(), b(FAST_STRIKE_ACTION.damage)],
      [act('a', 'strike_fast', 'E'), act('b', 'strike_heavy', 'W')]
    );

    expect(result.updatedCombatants.b?.isAlive).toBe(false);
    expect(result.updatedCombatants.a?.health).toBe(100);
    expect(typesOf(result, 'b')).not.toContain('strike_hit');
  });
});
