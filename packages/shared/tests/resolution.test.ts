import { describe, expect, it } from 'vitest';
import { resolveTurn } from '../src/engine/resolution.js';
import { Combatant, QueuedAction } from '../src/types.js';

describe('Resolution Pipeline', () => {
  const warriorA: Combatant = {
    id: 'p1',
    name: 'Bjorn',
    classId: 'warrior',
    position: { x: 2, y: 3 },
    facing: 'E',
    health: 100,
    maxHealth: 100,
    pushPower: 2,
    isAlive: true,
  };

  const warriorB: Combatant = {
    id: 'p2',
    name: 'Ragnar',
    classId: 'warrior',
    position: { x: 4, y: 3 },
    facing: 'W',
    health: 100,
    maxHealth: 100,
    pushPower: 2,
    isAlive: true,
  };

  it('triggers a mutual bounce when two equal-power combatants contest tile (3, 3)', () => {
    const combatants = { p1: { ...warriorA }, p2: { ...warriorB } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'step', direction: 'E' }, // moves to (3, 3)
      p2: { combatantId: 'p2', actionId: 'step', direction: 'W' }, // moves to (3, 3)
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // Both should bounce back to original positions
    expect(result.updatedCombatants.p1.position).toEqual({ x: 2, y: 3 });
    expect(result.updatedCombatants.p2.position).toEqual({ x: 4, y: 3 });
    expect(result.events.some((e) => e.type === 'mutual_bounce')).toBe(true);
  });

  it('triggers a sumo push when one combatant has higher push power', () => {
    const heavyA = { ...warriorA, pushPower: 5 };
    const combatants = { p1: heavyA, p2: { ...warriorB } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'step', direction: 'E' }, // moves to (3, 3)
      p2: { combatantId: 'p2', actionId: 'step', direction: 'W' }, // moves to (3, 3)
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // Heavy warrior A wins tile (3, 3), warrior B is bounced back to (4, 3)
    expect(result.updatedCombatants.p1.position).toEqual({ x: 3, y: 3 });
    expect(result.updatedCombatants.p2.position).toEqual({ x: 4, y: 3 });
    expect(result.events.some((e) => e.type === 'sumo_push')).toBe(true);
  });

  it('deals 35 damage when Heavy Strike hits an enemy standing on the target tile', () => {
    // Combatants adjacent: A at (3, 3), B at (4, 3)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_heavy', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'step', direction: 'STAY' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p2.health).toBe(65);
    expect(result.events.some((e) => e.type === 'strike_hit')).toBe(true);
  });

  it('misses a Heavy Strike if the target steps away in the movement step', () => {
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_heavy', direction: 'E' }, // attacks (4, 3) at 0.50s
      p2: { combatantId: 'p2', actionId: 'step', direction: 'E' }, // steps away to (5, 3) at 0.35s
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // B took 0 damage and dodged to (5, 3)
    expect(result.updatedCombatants.p2.health).toBe(100);
    expect(result.updatedCombatants.p2.position).toEqual({ x: 5, y: 3 });
    expect(result.events.some((e) => e.type === 'strike_miss')).toBe(true);
  });

  it('disrupts a slower heavy strike when hit by a faster strike', () => {
    // Combatants adjacent: A at (3, 3), B at (4, 3)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // 0.20s, 15 dmg
      p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'W' }, // 0.50s, 35 dmg
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // p1 lands first and interrupts p2
    expect(result.updatedCombatants.p2.health).toBe(85); // 100 - 15
    expect(result.updatedCombatants.p1.health).toBe(100); // 0 damage received
    expect(result.events.some((e) => e.badge === 'DISRUPTED')).toBe(true);
    expect(result.updatedCombatants.p2.isStaggered).toBe(true);
  });

  it('blocks an incoming frontal attack and awards Advantage to defender', () => {
    // Combatants adjacent: A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' }, // guarding West towards p1
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // B took 0 damage and gained Advantage
    expect(result.updatedCombatants.p2.health).toBe(100);
    expect(result.updatedCombatants.p2.hasAdvantage).toBe(true);
    expect(result.events.some((e) => e.badge === 'BLOCKED')).toBe(true);
  });

  it('bypasses block when attacked from an unguarded flank', () => {
    // A is at (3, 3) facing E, B is at (4, 3) facing North (guarding North)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'N' },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // hits B from West
      p2: { combatantId: 'p2', actionId: 'block', direction: 'N' }, // guarding North
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // Flank attack penetrates guard!
    expect(result.updatedCombatants.p2.health).toBe(85);
    expect(result.events.some((e) => e.badge === 'HIT')).toBe(true);
  });

  it('inflicts Stagger penalty when a player whiffs a block against nothing', () => {
    // A steps away while B blocks
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'step', direction: 'W' }, // steps away
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' }, // blocks empty air
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.events.some((e) => e.badge === 'WHIFF')).toBe(true);
    expect(result.updatedCombatants.p2.isStaggered).toBe(true);
  });

  it('triggers a CLASH when two identical speed attacks meet', () => {
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'strike_fast', direction: 'W' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1.health).toBe(100);
    expect(result.updatedCombatants.p2.health).toBe(100);
    expect(result.events.some((e) => e.badge === 'CLASH')).toBe(true);
  });

  it('reads facing direction for block when no direction or STAY direction is issued', () => {
    // A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' as const },
    };
    // p1 attacks facing E without specifying direction (or with STAY)
    // p2 blocks facing W without specifying direction (or with STAY)
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'STAY' },
      p2: { combatantId: 'p2', actionId: 'block' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // p2's block reads facing 'W', successfully blocking p1's frontal strike
    expect(result.updatedCombatants.p2.health).toBe(100);
    expect(result.updatedCombatants.p2.hasAdvantage).toBe(true);
    expect(result.events.some((e) => e.badge === 'BLOCKED')).toBe(true);
  });

  it('reads facing direction for attack when only action is invoked', () => {
    // A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' as const },
    };
    // p1 attacks with no direction given; p2 does not block
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast' },
      p2: { combatantId: 'p2', actionId: 'step', direction: 'STAY' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // p1's attack reads facing 'E', striking (4, 3) where p2 is standing
    expect(result.updatedCombatants.p2.health).toBe(85);
    expect(result.events.some((e) => e.badge === 'HIT')).toBe(true);
  });

  it('allows a solo combatant to step and move without declaring a premature winner', () => {
    const combatants = { p1: { ...warriorA } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'step', direction: 'N' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1.position).toEqual({ x: 2, y: 2 });
    expect(result.winnerId).toBeUndefined();
    expect(result.events.some((e) => e.type === 'step_move')).toBe(true);
  });

  it('records whiff and stagger when a solo combatant attacks or blocks empty space', () => {
    const combatants = { p1: { ...warriorA } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1.isStaggered).toBe(true);
    expect(result.events.some((e) => e.badge === 'WHIFF')).toBe(true);
  });

  it('guarantees Fast Strike hits a stationary Training Dummy, dealing 15 damage and granting Advantage', () => {
    const dummy: Combatant = {
      id: 'dummy_1',
      name: 'Training Dummy',
      classId: 'warrior',
      position: { x: 3, y: 3 },
      facing: 'W',
      health: 100,
      maxHealth: 100,
      pushPower: 2,
      isAlive: true,
      isDummy: true,
    };
    const player = { ...warriorA, position: { x: 2, y: 3 }, facing: 'E' as const };

    const combatants = { p1: player, dummy_1: dummy };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      dummy_1: { combatantId: 'dummy_1', actionId: 'step', direction: 'STAY' },
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.dummy_1.health).toBe(85);
    expect(result.updatedCombatants.p1.hasAdvantage).toBe(true);
    const hitEvent = result.events.find((e) => e.type === 'strike_hit');
    expect(hitEvent).toBeDefined();
    expect(hitEvent?.damage).toBe(15);
  });

  it('sorts resolution events in strict chronological order by speed timestamp', () => {
    // p1 at (2, 3), p2 at (3, 3)
    // p1 does block (0.10s), p2 does heavy strike (0.50s), and a third player steps at (0.35s)
    const p3: Combatant = {
      id: 'p3',
      name: 'Stepper',
      classId: 'warrior',
      position: { x: 0, y: 0 },
      facing: 'E',
      health: 100,
      maxHealth: 100,
      pushPower: 2,
      isAlive: true,
    };
    const combatants = {
      p1: { ...warriorA, position: { x: 2, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 3, y: 3 }, facing: 'W' as const },
      p3,
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'block', direction: 'E' }, // 0.10s
      p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'W' }, // 0.50s
      p3: { combatantId: 'p3', actionId: 'step', direction: 'E' }, // 0.35s
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    // Verify chronological order: block (0.10s) <= step (0.35s) <= strike_blocked (0.50s)
    for (let i = 0; i < result.events.length - 1; i++) {
      const current = result.events[i].speedTimestamp ?? 0;
      const next = result.events[i + 1].speedTimestamp ?? 0;
      expect(current).toBeLessThanOrEqual(next);
    }
  });

  it('allows Fast Strike (0.20s) to hit before a Staggered Block (0.30s) activates', () => {
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' as const, isStaggered: true },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // 0.20s
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' }, // 0.10 + 0.20 = 0.30s
    };

    const result = resolveTurn(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p2.health).toBe(85);
    expect(result.events.some((e) => e.type === 'strike_hit' && e.actionId === 'strike_fast')).toBe(true);
    expect(result.events.some((e) => e.type === 'strike_blocked')).toBe(false);
  });

  it('applies Advantage and Stagger to Step movement speed against strikes', () => {
    // Advantaged Step (0.25s) escapes Staggered Fast Strike (0.35s)
    const fastEscape = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E', hasAdvantage: true },
        p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W', isStaggered: true },
      },
      {
        p1: { combatantId: 'p1', actionId: 'step', direction: 'W' }, // 0.35 - 0.10 = 0.25s
        p2: { combatantId: 'p2', actionId: 'strike_fast', direction: 'W' }, // 0.20 + 0.20 = 0.40s
      },
      7,
      7
    );
    expect(fastEscape.updatedCombatants.p1.health).toBe(100);
    expect(fastEscape.updatedCombatants.p1.position).toEqual({ x: 2, y: 3 });
    expect(fastEscape.events.some((e) => e.badge === 'WHIFF')).toBe(true);

    // Staggered Step (0.55s) gets caught by Heavy Strike (0.50s) before moving
    const slowStepCaught = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E', isStaggered: true },
        p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' },
      },
      {
        p1: { combatantId: 'p1', actionId: 'step', direction: 'W' }, // 0.35 + 0.20 = 0.55s
        p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'W' }, // 0.50s
      },
      7,
      7
    );
    expect(slowStepCaught.updatedCombatants.p1.health).toBe(65);
    expect(slowStepCaught.updatedCombatants.p1.position).toEqual({ x: 2, y: 3 });
  });

  it('displaces a stationary weaker combatant without tile overlap and bounces when pinned', () => {
    // Open displacement: heavy A (power 5) steps onto stationary B (power 2), pushing B back 1 tile
    const pushed = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 2, y: 3 }, pushPower: 5 },
        p2: { ...warriorB, position: { x: 3, y: 3 }, pushPower: 2 },
      },
      {
        p1: { combatantId: 'p1', actionId: 'step', direction: 'E' },
        p2: { combatantId: 'p2', actionId: 'step', direction: 'STAY' },
      },
      7,
      7
    );
    expect(pushed.updatedCombatants.p1.position).toEqual({ x: 3, y: 3 });
    expect(pushed.updatedCombatants.p2.position).toEqual({ x: 4, y: 3 });
    expect(pushed.events.some((e) => e.type === 'sumo_push')).toBe(true);

    // Pinned against arena wall at x=6: A bounces back and zero overlap occurs
    const pinned = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 5, y: 3 }, pushPower: 5 },
        p2: { ...warriorB, position: { x: 6, y: 3 }, pushPower: 2 },
      },
      {
        p1: { combatantId: 'p1', actionId: 'step', direction: 'E' },
        p2: { combatantId: 'p2', actionId: 'step', direction: 'STAY' },
      },
      7,
      7
    );
    expect(pinned.updatedCombatants.p1.position).toEqual({ x: 5, y: 3 });
    expect(pinned.updatedCombatants.p2.position).toEqual({ x: 6, y: 3 });
    expect(pinned.events.some((e) => e.type === 'mutual_bounce')).toBe(true);
  });

  it('resolves 3-combatant chain collisions with zero overlapping tiles', () => {
    const p3: Combatant = {
      ...warriorA,
      id: 'p3',
      name: 'Ivar',
      position: { x: 4, y: 3 },
      pushPower: 2,
    };
    const result = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 2, y: 3 }, pushPower: 5 },
        p2: { ...warriorB, position: { x: 3, y: 3 }, pushPower: 2 },
        p3,
      },
      {
        p1: { combatantId: 'p1', actionId: 'step', direction: 'E' },
        p2: { combatantId: 'p2', actionId: 'step', direction: 'STAY' },
        p3: { combatantId: 'p3', actionId: 'step', direction: 'STAY' },
      },
      7,
      7
    );

    const positions = Object.values(result.updatedCombatants).map(
      (c) => `${c.position.x},${c.position.y}`
    );
    expect(new Set(positions).size).toBe(3);
  });

  it('prevents a combatant killed at 0.20s from executing a queued Step at 0.35s or whiffing a Block', () => {
    const result = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' },
        p2: { ...warriorB, position: { x: 4, y: 3 }, health: 10 },
      },
      {
        p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // kills p2 at 0.20s
        p2: { combatantId: 'p2', actionId: 'step', direction: 'E' }, // queued for 0.35s
      },
      7,
      7
    );

    expect(result.updatedCombatants.p2.isAlive).toBe(false);
    expect(result.updatedCombatants.p2.position).toEqual({ x: 4, y: 3 });
    expect(result.events.some((e) => e.actorId === 'p2' && e.type === 'step_move')).toBe(false);
    expect(result.events.some((e) => e.type === 'combatant_defeat' && e.targetId === 'p2')).toBe(true);
  });

  it('carries data-driven bonusOnSuccess and penaltyOnFail values into next turn speed', () => {
    // Turn 1: p1 whiffs Heavy Strike (penaltyOnFail = 0.25), p2 blocks p3's Fast Strike (bonusOnSuccess = 0.15)
    const p3: Combatant = {
      ...warriorA,
      id: 'p3',
      name: 'Leif',
      position: { x: 4, y: 2 },
      facing: 'S',
    };
    const turn1 = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 0, y: 0 }, facing: 'E' },
        p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'N' },
        p3,
      },
      {
        p1: { combatantId: 'p1', actionId: 'strike_heavy', direction: 'E' }, // whiff -> +0.25s stagger
        p2: { combatantId: 'p2', actionId: 'block', direction: 'N' }, // blocks p3 -> -0.15s advantage
        p3: { combatantId: 'p3', actionId: 'strike_fast', direction: 'S' },
      },
      7,
      7
    );

    expect(turn1.updatedCombatants.p1.isStaggered).toBe(true);
    expect(turn1.updatedCombatants.p1.staggerPenalty).toBe(0.25);
    expect(turn1.updatedCombatants.p2.hasAdvantage).toBe(true);
    expect(turn1.updatedCombatants.p2.advantageBonus).toBe(0.15);

    // Turn 2: verify scheduledActions use numeric carry-over modifiers
    const turn2 = resolveTurn(
      2,
      turn1.updatedCombatants,
      {
        p1: { combatantId: 'p1', actionId: 'block', direction: 'E' }, // 0.10 + 0.25 = 0.35s
        p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'N' }, // 0.50 - 0.15 = 0.35s
        p3: { combatantId: 'p3', actionId: 'step', direction: 'STAY' },
      },
      7,
      7
    );

    expect(turn2.scheduledActions?.p1.effectiveSpeed).toBe(0.35);
    expect(turn2.scheduledActions?.p2.effectiveSpeed).toBe(0.35);
  });

  it('populates actionId, targetHealthAfter, and scheduledActions metadata', () => {
    const result = resolveTurn(
      1,
      {
        p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' },
        p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' },
      },
      {
        p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
        p2: { combatantId: 'p2', actionId: 'block', direction: 'W' },
      },
      7,
      7
    );

    expect(result.scheduledActions?.p1).toMatchObject({
      actorId: 'p1',
      actionId: 'strike_fast',
      direction: 'E',
      effectiveSpeed: 0.2,
    });
    const blkEvent = result.events.find((e) => e.type === 'strike_blocked');
    expect(blkEvent?.actionId).toBe('strike_fast');
  });

  it('preserves strict determinism and grid/health invariants over 200 randomized turns', () => {
    // Simple deterministic Mulberry32 PRNG
    let seed = 0xdeadbeef;
    const rand = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const actionIds = ['step', 'strike_fast', 'strike_heavy', 'block'];
    const dirs = ['N', 'S', 'E', 'W', 'STAY'] as const;

    for (let run = 0; run < 200; run++) {
      const count = 2 + Math.floor(rand() * 7); // 2 to 8 combatants
      const usedTiles = new Set<string>();
      const combatants: Record<string, Combatant> = {};
      const actions: Record<string, QueuedAction> = {};

      for (let i = 0; i < count; i++) {
        let x = 0;
        let y = 0;
        do {
          x = Math.floor(rand() * 7);
          y = Math.floor(rand() * 7);
        } while (usedTiles.has(`${x},${y}`));
        usedTiles.add(`${x},${y}`);

        const id = `c${i}`;
        const hp = 10 + Math.floor(rand() * 91);
        combatants[id] = {
          id,
          name: `Warrior_${i}`,
          classId: 'warrior',
          position: { x, y },
          facing: dirs[Math.floor(rand() * 4)],
          health: hp,
          maxHealth: 100,
          pushPower: 1 + Math.floor(rand() * 5),
          isAlive: true,
          hasAdvantage: rand() < 0.25,
          isStaggered: rand() < 0.25,
        };
        actions[id] = {
          combatantId: id,
          actionId: actionIds[Math.floor(rand() * actionIds.length)],
          direction: dirs[Math.floor(rand() * dirs.length)],
        };
      }

      const resA = resolveTurn(run + 1, combatants, actions, 7, 7);
      const resB = resolveTurn(run + 1, combatants, actions, 7, 7);
      expect(resA).toEqual(resB);

      const alivePositions = new Set<string>();
      for (const c of Object.values(resA.updatedCombatants)) {
        expect(c.position.x).toBeGreaterThanOrEqual(0);
        expect(c.position.x).toBeLessThan(7);
        expect(c.position.y).toBeGreaterThanOrEqual(0);
        expect(c.position.y).toBeLessThan(7);
        expect(c.health).toBeGreaterThanOrEqual(0);
        expect(c.health).toBeLessThanOrEqual(c.maxHealth);
        expect(c.isAlive).toBe(c.health > 0);
        if (c.isAlive) {
          const key = `${c.position.x},${c.position.y}`;
          expect(alivePositions.has(key)).toBe(false);
          alivePositions.add(key);
        }
      }

      for (let i = 0; i < resA.events.length - 1; i++) {
        expect(resA.events[i].speedTimestamp ?? 0).toBeLessThanOrEqual(
          resA.events[i + 1].speedTimestamp ?? 0
        );
      }
    }
  });
});
