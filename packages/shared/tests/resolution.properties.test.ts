import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ACTIONS } from '../src/config/actions.js';
import { ActionCatalogue, CATALOGUE } from '../src/config/catalogue.js';
import { manhattanDistance } from '../src/engine/grid.js';
import { resolveCombatCycle } from '../src/engine/resolution.js';
import { normalizeAction } from '../src/engine/actionChoice.js';
import {
  ActionChoice,
  ActionDefinition,
  CombatCycleResult,
  Combatant,
  Direction,
} from '../src/types.js';
import { TEST_CATALOGUE } from './testCatalogue.js';

// Invariants of `resolveCombatCycle` over random setups. Add one `it` per rule next to these
// (e.g. #28, #29, #36), all drawing from the shared `cycleArb` generator.
// On failure fast-check prints the seed and the shrunk counterexample.

interface Cycle {
  catalogue: ActionCatalogue;
  combatants: Record<string, Combatant>;
  actions: Record<string, ActionChoice>;
  gridWidth: number;
  gridHeight: number;
}

/** Every Stagger amount any outcome in `ACTIONS` can give, plus 0 for none. */
const STAGGER_AMOUNTS = [
  ...new Set([0, ...Object.values(ACTIONS).flatMap((a) => Object.values(a.staggerByOutcome))]),
];
const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];

const combatantTraitsArb = (catalogue: ActionCatalogue) => fc.record({
  facing: fc.constantFrom(...DIRECTIONS),
  weight: fc.integer({ min: 1, max: 5 }),
  health: fc.integer({ min: 1, max: 100 }),
  stagger: fc.constantFrom(...STAGGER_AMOUNTS),
  actionId: fc.constantFrom(...Object.keys(catalogue.actions)),
  // No direction means "use my Facing", as the client sends it.
  direction: fc.option(fc.constantFrom(...DIRECTIONS), { nil: undefined }),
});

/**
 * 2–6 living combatants on distinct tiles of a small Map, each with a random Action from
 * the catalogue.
 */
const cycleArbOf = (catalogue: ActionCatalogue): fc.Arbitrary<Cycle> => fc
  .record({
    gridWidth: fc.integer({ min: 3, max: 5 }),
    gridHeight: fc.integer({ min: 3, max: 5 }),
  })
  .chain(({ gridWidth, gridHeight }) =>
    fc
      .uniqueArray(fc.integer({ min: 0, max: gridWidth * gridHeight - 1 }), {
        minLength: 2,
        maxLength: 6,
      })
      .chain((tiles) =>
        fc.tuple(...tiles.map(() => combatantTraitsArb(catalogue))).map((traits): Cycle => {
          const combatants: Record<string, Combatant> = {};
          const actions: Record<string, ActionChoice> = {};
          traits.forEach((t, i) => {
            const tile = tiles[i] ?? 0;
            const id = `p${i}`;
            combatants[id] = {
              id,
              name: id,
              classId: 'warrior',
              position: { x: tile % gridWidth, y: Math.floor(tile / gridWidth) },
              facing: t.facing,
              health: t.health,
              maxHealth: 100,
              weight: t.weight,
              isAlive: true,
              stagger: t.stagger,
            };
            actions[id] = { actionId: t.actionId, direction: t.direction };
          });
          return { catalogue, combatants, actions, gridWidth, gridHeight };
        })
      )
  );

const cycleArb = cycleArbOf(CATALOGUE);

function run(cycle: Cycle): CombatCycleResult {
  return resolveCombatCycle(
    1,
    cycle.combatants,
    cycle.actions,
    cycle.gridWidth,
    cycle.gridHeight,
    cycle.catalogue
  );
}

/** The Action a combatant really takes: its choice, or Hold if the choice is illegal. */
function actionOf(cycle: Cycle, id: string): ActionDefinition {
  const combatant = cycle.combatants[id];
  const choice = cycle.actions[id];
  if (!combatant || !choice) throw new Error(`no combatant or choice for ${id}`);
  const map = { width: cycle.gridWidth, height: cycle.gridHeight };
  const normalized = normalizeAction(combatant, choice, map, cycle.catalogue);
  const action = cycle.catalogue.actions[normalized.accepted ? normalized.action.actionId : 'hold'];
  if (!action) throw new Error(`no Action for ${id}`);
  return action;
}

describe('resolveCombatCycle properties', () => {
  it('never leaves two living combatants on one tile', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        const living = Object.values(run(cycle).updatedCombatants).filter((c) => c.isAlive);
        const tiles = living.map((c) => `${c.position.x},${c.position.y}`);
        expect(new Set(tiles).size).toBe(tiles.length);
      })
    );
  });

  it('never moves a combatant off the Map (#30)', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const c of Object.values(run(cycle).updatedCombatants)) {
          expect(c.position.x).toBeGreaterThanOrEqual(0);
          expect(c.position.x).toBeLessThan(cycle.gridWidth);
          expect(c.position.y).toBeGreaterThanOrEqual(0);
          expect(c.position.y).toBeLessThan(cycle.gridHeight);
        }
      })
    );
  });

  it('moves every combatant at most one tile', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const after of Object.values(run(cycle).updatedCombatants)) {
          const before = cycle.combatants[after.id];
          expect(before).toBeDefined();
          if (before) {
            expect(manhattanDistance(before.position, after.position)).toBeLessThanOrEqual(1);
          }
        }
      })
    );
  });

  it('never delays a Reflex by Stagger: its guard is raised at its base Speed (#28)', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const e of run(cycle).events.filter((ev) => ev.type === 'block_guard')) {
          const def = actionOf(cycle, e.actorId);
          expect(def.staggerApplies).toBe(false);
          expect(e.speedTimestamp).toBe(def.baseSpeed);
        }
      })
    );
  });

  it('never makes an Action faster than its base Speed (#29)', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const e of run(cycle).events) {
          expect(e.speedTimestamp).toBeGreaterThanOrEqual(actionOf(cycle, e.actorId).baseSpeed);
        }
      })
    );
  });

  it("leaves each combatant's Stagger at one of its Action's outcome values (#29)", () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const c of Object.values(run(cycle).updatedCombatants)) {
          const allowed = [0, ...Object.values(actionOf(cycle, c.id).staggerByOutcome)];
          expect(allowed).toContain(c.stagger);
        }
      })
    );
  });

  it('lands each Step at its own Speed, so Steps land in Speed order (#29)', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        const stepEvents = run(cycle).events.filter(
          (e) => e.type === 'step_move' || e.type === 'step_bounce'
        );
        for (const e of stepEvents) {
          const stagger = cycle.combatants[e.actorId]?.stagger ?? 0;
          expect(e.speedTimestamp).toBeCloseTo(actionOf(cycle, e.actorId).baseSpeed + stagger, 9);
        }
      })
    );
  });

  it('lands a breaksGuard strike through a frontal Block for full damage and Staggers the blocker (#36)', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        const result = run(cycle);
        for (const e of result.events) {
          if (!actionOf(cycle, e.actorId).breaksGuard) continue;
          expect(e.type).not.toBe('strike_blocked');
          if (e.type !== 'strike_guard_break' || e.targetId === undefined) continue;
          expect(e.damage).toBe(actionOf(cycle, e.actorId).damage);
          const blocker = result.updatedCombatants[e.targetId];
          if (blocker?.isAlive) {
            expect(blocker.stagger).toBe(actionOf(cycle, e.targetId).staggerByOutcome.broken);
          }
        }
      }),
      // About 1 random cycle in 80 has a Guard Break, so run enough to reach ~25 of them.
      { numRuns: 2000 }
    );
  });

  it('counts a Reflex only if it comes up in time (#31)', () => {
    fc.assert(
      // Test-only Actions put Reflexes before, at and after the strikes' Speeds.
      fc.property(cycleArbOf(TEST_CATALOGUE), (cycle) => {
        const { events } = run(cycle);
        const guardRaisedAt = (id: string) =>
          events.find((e) => e.type === 'block_guard' && e.actorId === id)?.speedTimestamp;
        for (const e of events) {
          if (e.type !== 'strike_blocked' && e.type !== 'strike_guard_break') continue;
          const raisedAt = e.targetId === undefined ? undefined : guardRaisedAt(e.targetId);
          expect(raisedAt).toBeDefined();
          expect(raisedAt).toBeLessThanOrEqual(e.speedTimestamp ?? 0);
        }
        for (const e of events.filter((ev) => ev.type === 'block_countered')) {
          expect(guardRaisedAt(e.actorId)).toBeUndefined();
        }
      }),
      { numRuns: 2000 }
    );
  });

  it('keeps health between 0 and its maximum', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        for (const c of Object.values(run(cycle).updatedCombatants)) {
          expect(c.health).toBeGreaterThanOrEqual(0);
          expect(c.health).toBeLessThanOrEqual(c.maxHealth);
        }
      })
    );
  });
});
