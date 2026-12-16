import { describe, expect, it } from 'vitest';
import { resolveCombatCycle } from '../src/engine/resolution.js';
import { ActionChoice, Combatant, QueuedAction } from '../src/types.js';

describe('Resolution Pipeline', () => {
  const warriorA: Combatant = {
    id: 'p1',
    name: 'Bjorn',
    classId: 'warrior',
    position: { x: 2, y: 3 },
    facing: 'E',
    health: 100,
    maxHealth: 100,
    weight: 2,
    isAlive: true,
    stagger: 0,
  };

  const warriorB: Combatant = {
    id: 'p2',
    name: 'Ragnar',
    classId: 'warrior',
    position: { x: 4, y: 3 },
    facing: 'W',
    health: 100,
    maxHealth: 100,
    weight: 2,
    isAlive: true,
    stagger: 0,
  };

  it('deals 35 damage when Heavy Strike hits an enemy standing on the target tile', () => {
    // Combatants adjacent: A at (3, 3), B at (4, 3)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_heavy', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'hold' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p2?.health).toBe(65);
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

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // B took 0 damage and dodged to (5, 3)
    expect(result.updatedCombatants.p2?.health).toBe(100);
    expect(result.updatedCombatants.p2?.position).toEqual({ x: 5, y: 3 });
    expect(result.events.some((e) => e.type === 'strike_whiff')).toBe(true);
  });

  it('Counters a slower Heavy Strike when hit by a faster strike', () => {
    // Combatants adjacent: A at (3, 3), B at (4, 3)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // 0.20s, 15 dmg
      p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'W' }, // 0.50s, 35 dmg
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // p1 lands first and interrupts p2
    expect(result.updatedCombatants.p2?.health).toBe(85); // 100 - 15
    expect(result.updatedCombatants.p1?.health).toBe(100); // 0 damage received
    expect(result.events.some((e) => e.type === 'strike_countered')).toBe(true);
    expect(result.updatedCombatants.p2?.stagger).toBeGreaterThan(0);
  });

  it('blocks an incoming frontal attack and Staggers the blocked attacker', () => {
    // Combatants adjacent: A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 } },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' }, // guarding West towards p1
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // B took 0 damage; A's blocked strike Staggers A
    expect(result.updatedCombatants.p2?.health).toBe(100);
    expect(result.updatedCombatants.p1?.stagger).toBeGreaterThan(0);
    expect(result.events.some((e) => e.type === 'strike_blocked')).toBe(true);
  });

  it('raises a Staggered Block at its base Speed, since Stagger never applies to Reflexes', () => {
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 }, stagger: 0.2 },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p2?.health).toBe(100);
    const guardIndex = result.events.findIndex((e) => e.type === 'block_guard');
    const blockedIndex = result.events.findIndex((e) => e.type === 'strike_blocked');
    expect(result.events[guardIndex]?.speedTimestamp).toBe(0.1);
    expect(result.events[blockedIndex]?.speedTimestamp).toBe(0.2);
    expect(guardIndex).toBeLessThan(blockedIndex);
  });

  it('uses up Stagger on a Block that stops a strike, though the Block ignored it', () => {
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 }, stagger: 0.2 },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'block', direction: 'W' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.events.some((e) => e.type === 'strike_blocked')).toBe(true);
    expect(result.updatedCombatants.p2?.stagger).toBe(0);
  });

  it('bypasses block when attacked from an unguarded flank', () => {
    // A is at (3, 3) facing E, B is at (4, 3) facing North (guarding North)
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 } },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'N' as const },
    };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' }, // hits B from West
      p2: { combatantId: 'p2', actionId: 'block', direction: 'N' }, // guarding North
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // Flank attack penetrates guard!
    expect(result.updatedCombatants.p2?.health).toBe(85);
    expect(result.events.some((e) => e.type === 'strike_hit')).toBe(true);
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

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.events.some((e) => e.type === 'block_whiff')).toBe(true);
    expect(result.updatedCombatants.p2?.stagger).toBeGreaterThan(0);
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

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1?.health).toBe(100);
    expect(result.updatedCombatants.p2?.health).toBe(100);
    expect(result.events.some((e) => e.type === 'strike_clash')).toBe(true);
  });

  it('reads facing direction for strike and block when no direction is issued', () => {
    // A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' as const },
    };
    // p1 attacks facing E and p2 blocks facing W, neither specifying a direction
    const actions: Record<string, ActionChoice> = {
      p1: { actionId: 'strike_fast' },
      p2: { actionId: 'block' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // p2's block reads facing 'W', successfully blocking p1's frontal strike
    expect(result.updatedCombatants.p2?.health).toBe(100);
    expect(result.updatedCombatants.p1?.stagger).toBeGreaterThan(0);
    expect(result.events.some((e) => e.type === 'strike_blocked')).toBe(true);
  });

  it('reads facing direction for attack when only action is invoked', () => {
    // A at (3, 3) facing E, B at (4, 3) facing W
    const combatants = {
      p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' as const },
      p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' as const },
    };
    // p1 attacks with no direction given; p2 does not block
    const actions: Record<string, ActionChoice> = {
      p1: { actionId: 'strike_fast' },
      p2: { actionId: 'hold' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // p1's attack reads facing 'E', striking (4, 3) where p2 is standing
    expect(result.updatedCombatants.p2?.health).toBe(85);
    expect(result.events.some((e) => e.type === 'strike_hit')).toBe(true);
  });

  it('allows a solo combatant to step and move without declaring a premature winner', () => {
    const combatants = { p1: { ...warriorA } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'step', direction: 'N' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1?.position).toEqual({ x: 2, y: 2 });
    expect(result.winnerId).toBeUndefined();
    expect(result.events.some((e) => e.type === 'step_move')).toBe(true);
  });

  it('records whiff and stagger when a solo combatant attacks or blocks empty space', () => {
    const combatants = { p1: { ...warriorA } };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.p1?.stagger).toBeGreaterThan(0);
    expect(result.events.some((e) => e.type === 'strike_whiff')).toBe(true);
  });

  it('guarantees Fast Strike hits a stationary Training Dummy, dealing 15 damage', () => {
    const dummy: Combatant = {
      id: 'dummy_1',
      name: 'Training Dummy',
      classId: 'warrior',
      position: { x: 3, y: 3 },
      facing: 'W',
      health: 100,
      maxHealth: 100,
      weight: 2,
      isAlive: true,
      stagger: 0,
      isDummy: true,
    };
    const player = { ...warriorA, position: { x: 2, y: 3 }, facing: 'E' as const };

    const combatants = { p1: player, dummy_1: dummy };
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      dummy_1: { combatantId: 'dummy_1', actionId: 'hold' },
    };

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    expect(result.updatedCombatants.dummy_1?.health).toBe(85);
    expect(result.updatedCombatants.p1?.stagger).toBe(0);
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
      weight: 2,
      isAlive: true,
      stagger: 0,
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

    const result = resolveCombatCycle(1, combatants, actions, 7, 7);

    // Verify chronological order: block (0.10s) <= step (0.35s) <= strike_blocked (0.50s)
    const timestamps = result.events.map((e) => e.speedTimestamp ?? 0);
    expect(timestamps).toEqual([...timestamps].sort((a, b) => a - b));
  });
  it('tells the client what each combatant played, so it can animate them all at once', () => {
    const actions: Record<string, QueuedAction> = {
      p1: { combatantId: 'p1', actionId: 'strike_fast', direction: 'E' },
      p2: { combatantId: 'p2', actionId: 'strike_heavy', direction: 'W' },
    };
    const result = resolveCombatCycle(
      1,
      {
        p1: { ...warriorA, position: { x: 3, y: 3 }, facing: 'E' },
        p2: { ...warriorB, position: { x: 4, y: 3 }, facing: 'W' },
      },
      actions,
      7,
      7
    );

    expect(result.scheduledActions?.p1).toMatchObject({
      actorId: 'p1',
      actionId: 'strike_fast',
      direction: 'E',
      effectiveSpeed: 0.2,
      windUpTime: 0.15,
    });
    expect(result.scheduledActions?.p2?.actionId).toBe('strike_heavy');

    const hit = result.events.find((e) => e.type === 'strike_hit');
    expect(hit).toMatchObject({ actionId: 'strike_fast', direction: 'E', targetHealthAfter: 85 });
    const countered = result.events.find((e) => e.type === 'strike_countered');
    expect(countered).toMatchObject({ actorId: 'p2', actionId: 'strike_heavy', direction: 'W' });
  });
});
