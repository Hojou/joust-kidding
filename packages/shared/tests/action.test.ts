import { describe, expect, it } from 'vitest';
import { planAction } from '../src/engine/action.js';
import { Combatant, Direction } from '../src/types.js';

const MAP = { width: 7, height: 7 };

const warrior: Combatant = {
  id: 'p1',
  name: 'Bjorn',
  classId: 'warrior',
  position: { x: 3, y: 3 },
  facing: 'E',
  health: 100,
  maxHealth: 100,
  pushPower: 2,
  isAlive: true,
};

describe('planAction', () => {
  it('carries out an Action without a direction in the current Facing', () => {
    const result = planAction(warrior, { actionId: 'strike_fast' }, MAP);

    expect(result).toEqual({
      ok: true,
      action: { actionId: 'strike_fast', direction: 'E', targetTile: { x: 4, y: 3 }, speed: 0.2 },
    });
  });

  it('carries out an Action in a newly chosen direction, which becomes the new Facing', () => {
    const result = planAction(warrior, { actionId: 'step', direction: 'N' }, MAP);

    expect(result).toEqual({
      ok: true,
      action: { actionId: 'step', direction: 'N', targetTile: { x: 3, y: 2 }, speed: 0.35 },
    });
  });

  it('rejects an Action that does not exist instead of turning it into a Step', () => {
    expect(planAction(warrior, { actionId: 'fireball', direction: 'N' }, MAP)).toEqual({
      ok: false,
      reason: 'unknown_action',
    });
  });

  it('rejects a direction that is not N, S, E or W (Lock-Ins arrive as untrusted JSON)', () => {
    const fromOldClient = { actionId: 'step', direction: 'STAY' as Direction };

    expect(planAction(warrior, fromOldClient, MAP)).toEqual({ ok: false, reason: 'unknown_direction' });
  });

  it("rejects an Action that is not in the combatant's class", () => {
    const stranger = { ...warrior, classId: 'no_such_class' };

    expect(planAction(stranger, { actionId: 'strike_fast', direction: 'N' }, MAP)).toEqual({
      ok: false,
      reason: 'not_in_class',
    });
  });

  it('lets any living combatant Hold, keeping its tile and Facing', () => {
    const stranger = { ...warrior, classId: 'no_such_class', facing: 'S' as const };

    const result = planAction(stranger, { actionId: 'hold' }, MAP);

    expect(result).toMatchObject({
      ok: true,
      action: { actionId: 'hold', direction: 'S', targetTile: { x: 3, y: 3 } },
    });
  });

  it('does not turn a combatant that Holds, even if a direction is given', () => {
    const result = planAction(warrior, { actionId: 'hold', direction: 'N' }, MAP);

    expect(result).toMatchObject({ ok: true, action: { actionId: 'hold', direction: 'E' } });
  });

  it('rejects a Step off the Map, but allows a Strike toward the edge', () => {
    const atEdge = { ...warrior, position: { x: 3, y: 0 } };

    expect(planAction(atEdge, { actionId: 'step', direction: 'N' }, MAP)).toEqual({
      ok: false,
      reason: 'tile_unenterable',
    });
    expect(planAction(atEdge, { actionId: 'strike_heavy', direction: 'N' }, MAP)).toMatchObject({
      ok: true,
      action: { actionId: 'strike_heavy', direction: 'N', targetTile: { x: 3, y: -1 } },
    });
  });

  it('makes the Action faster with Advantage and slower with Stagger', () => {
    const plannedSpeed = (c: Combatant, actionId: string) => {
      const result = planAction(c, { actionId, direction: 'E' }, MAP);
      return result.ok ? result.action.speed : undefined;
    };

    expect(plannedSpeed({ ...warrior, hasAdvantage: true }, 'strike_heavy')).toBe(0.4);
    expect(plannedSpeed({ ...warrior, isStaggered: true }, 'block')).toBe(0.3);
    // Advantage never makes an Action instant.
    expect(plannedSpeed({ ...warrior, hasAdvantage: true }, 'block')).toBe(0.05);
  });

  it('rejects every Action, including Hold, from a defeated combatant', () => {
    const defeated = { ...warrior, health: 0, isAlive: false };

    expect(planAction(defeated, { actionId: 'block', direction: 'N' }, MAP)).toEqual({
      ok: false,
      reason: 'defeated',
    });
    expect(planAction(defeated, { actionId: 'hold' }, MAP)).toEqual({
      ok: false,
      reason: 'defeated',
    });
  });
});
