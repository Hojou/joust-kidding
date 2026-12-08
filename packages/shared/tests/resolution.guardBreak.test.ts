import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  BLOCK_ACTION,
  FAST_STRIKE_ACTION,
  HEAVY_STRIKE_ACTION,
} from '../src/config/actions.js';
import { resolveTurn } from '../src/engine/resolution.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  RoundResolutionResult,
} from '../src/types.js';

// Guard Break (ADR 0007): a strike flagged `breaksGuard` lands through a frontal Block
// for full damage, and the Block's `broken` outcome Staggers the blocker.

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

function resolve(combatants: Combatant[], actions: QueuedAction[]): RoundResolutionResult {
  return resolveTurn(
    1,
    Object.fromEntries(combatants.map((c) => [c.id, c])),
    Object.fromEntries(actions.map((a) => [a.combatantId, a])),
    7,
    7
  );
}

/** `a` stands west of `b`, facing each other. */
const a = () => warrior('a', { x: 3, y: 3 }, 'E');
const b = (health = 100) => warrior('b', { x: 4, y: 3 }, 'W', health);

describe('Guard Break (ADR 0007)', () => {
  it('sets breaksGuard only on Heavy Strike', () => {
    const breakers = Object.values(ACTIONS).filter((action) => action.breaksGuard);
    expect(breakers.map((action) => action.id)).toEqual([HEAVY_STRIKE_ACTION.id]);
  });

  it('lands a Heavy Strike through a frontal Block for full damage, with a GUARD BREAK badge', () => {
    const result = resolve([a(), b()], [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')]);

    expect(result.updatedCombatants.b?.health).toBe(100 - HEAVY_STRIKE_ACTION.damage);
    const guardBreak = result.events.find((e) => e.type === 'strike_guard_break');
    expect(guardBreak).toMatchObject({
      badge: 'GUARD BREAK',
      actorId: 'a',
      targetId: 'b',
      damage: HEAVY_STRIKE_ACTION.damage,
      speedTimestamp: HEAVY_STRIKE_ACTION.baseSpeed,
    });
    expect(result.events.map((e) => e.type)).not.toContain('strike_blocked');
  });

  it('Staggers the blocker by Block’s broken amount, and the striker by its hit amount', () => {
    const result = resolve([a(), b()], [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')]);

    expect(BLOCK_ACTION.staggerByOutcome.broken).toBeGreaterThan(0);
    expect(result.updatedCombatants.b?.stagger).toBe(BLOCK_ACTION.staggerByOutcome.broken);
    expect(result.updatedCombatants.a?.stagger).toBe(HEAVY_STRIKE_ACTION.staggerByOutcome.hit ?? 0);
  });

  it('shows no Block whiff for a broken Block', () => {
    const result = resolve([a(), b()], [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')]);

    expect(result.events.map((e) => e.type)).not.toContain('block_whiff');
  });

  it('defeats a blocker the Guard Break brings to 0 health', () => {
    const result = resolve(
      [a(), b(HEAVY_STRIKE_ACTION.damage)],
      [act('a', 'strike_heavy', 'E'), act('b', 'block', 'W')]
    );

    expect(result.updatedCombatants.b?.isAlive).toBe(false);
    expect(result.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['strike_guard_break', 'combatant_defeat'])
    );
    expect(result.winnerId).toBe('a');
  });

  it('still Blocks a Fast Strike into a frontal Block', () => {
    const result = resolve([a(), b()], [act('a', 'strike_fast', 'E'), act('b', 'block', 'W')]);

    expect(result.updatedCombatants.b?.health).toBe(100);
    expect(result.events.find((e) => e.type === 'strike_blocked')?.badge).toBe('BLOCKED');
    expect(result.events.map((e) => e.type)).not.toContain('strike_guard_break');
    expect(result.updatedCombatants.a?.stagger).toBe(FAST_STRIKE_ACTION.staggerByOutcome.blocked);
  });

  it('is an ordinary hit, not a Guard Break, from the Block’s flank', () => {
    const blocker = warrior('b', { x: 4, y: 3 }, 'N');
    const result = resolve([a(), blocker], [act('a', 'strike_heavy', 'E'), act('b', 'block', 'N')]);

    expect(result.events.find((e) => e.type === 'strike_hit')?.badge).toBe('HIT');
    expect(result.events.map((e) => e.type)).not.toContain('strike_guard_break');
    expect(result.updatedCombatants.b?.stagger).toBe(BLOCK_ACTION.staggerByOutcome.whiff);
  });
});
