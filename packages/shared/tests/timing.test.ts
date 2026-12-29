import { describe, expect, it } from 'vitest';
import { ACTIONS, COMBAT_CYCLE_MS, planningCountdownMs } from '../src/index.js';

describe('Combat Cycle timing', () => {
  it('fits the slowest Action with the most Stagger in one Combat Cycle', () => {
    const actions = Object.values(ACTIONS);
    const mostStagger = Math.max(...actions.flatMap((a) => Object.values(a.staggerByOutcome)));
    const slowestMs = Math.max(
      ...actions.map((a) => (a.baseSpeed + (a.staggerApplies ? mostStagger : 0)) * 1000)
    );

    expect(mostStagger).toBeGreaterThan(0);
    expect(slowestMs).toBeLessThan(COMBAT_CYCLE_MS);
  });

  it('never gives a negative countdown', () => {
    expect(planningCountdownMs(100, 350)).toBe(0);
  });
});
