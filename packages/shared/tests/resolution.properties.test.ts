import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ACTIONS } from '../src/config/actions.js';
import { manhattanDistance } from '../src/engine/grid.js';
import { resolveTurn } from '../src/engine/resolution.js';
import {
  ActionDefinition,
  Combatant,
  Direction,
  QueuedAction,
  RoundResolutionResult,
} from '../src/types.js';

// Invariants of `resolveTurn` over random setups. Add one `it` per rule next to these
// (e.g. #28, #29, #36), all drawing from the shared `cycleArb` generator.
// On failure fast-check prints the seed and the shrunk counterexample.

interface Cycle {
  combatants: Record<string, Combatant>;
  actions: Record<string, QueuedAction>;
  gridWidth: number;
  gridHeight: number;
}

const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W', 'STAY'];

/** Every Stagger amount any outcome in `ACTIONS` can give, plus 0 for none. */
const STAGGER_AMOUNTS = [
  ...new Set([0, ...Object.values(ACTIONS).flatMap((a) => Object.values(a.staggerByOutcome))]),
];
const FACINGS: Direction[] = ['N', 'S', 'E', 'W'];

const combatantTraitsArb = fc.record({
  facing: fc.constantFrom(...FACINGS),
  pushPower: fc.integer({ min: 1, max: 5 }),
  health: fc.integer({ min: 1, max: 100 }),
  stagger: fc.constantFrom(...STAGGER_AMOUNTS),
  actionId: fc.constantFrom(...Object.keys(ACTIONS)),
  direction: fc.constantFrom(...DIRECTIONS),
});

/** 2–6 living combatants on distinct tiles of a small Map, each with a random Action. */
const cycleArb: fc.Arbitrary<Cycle> = fc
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
        fc.tuple(...tiles.map(() => combatantTraitsArb)).map((traits): Cycle => {
          const combatants: Record<string, Combatant> = {};
          const actions: Record<string, QueuedAction> = {};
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
              pushPower: t.pushPower,
              isAlive: true,
              stagger: t.stagger,
            };
            actions[id] = { combatantId: id, actionId: t.actionId, direction: t.direction };
          });
          return { combatants, actions, gridWidth, gridHeight };
        })
      )
  );

function run(cycle: Cycle): RoundResolutionResult {
  return resolveTurn(1, cycle.combatants, cycle.actions, cycle.gridWidth, cycle.gridHeight);
}

function actionOf(cycle: Cycle, id: string): ActionDefinition {
  const action = ACTIONS[cycle.actions[id]?.actionId ?? ''];
  if (!action) throw new Error(`no Action for ${id}`);
  return action;
}

describe('resolveTurn properties', () => {
  it('never leaves two living combatants on one tile', () => {
    fc.assert(
      fc.property(cycleArb, (cycle) => {
        const living = Object.values(run(cycle).updatedCombatants).filter((c) => c.isAlive);
        const tiles = living.map((c) => `${c.position.x},${c.position.y}`);
        expect(new Set(tiles).size).toBe(tiles.length);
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
          const actionId = cycle.actions[e.actorId]?.actionId ?? '';
          const def = ACTIONS[actionId];
          expect(def?.staggerApplies).toBe(false);
          expect(e.speedTimestamp).toBe(def?.baseSpeed);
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
