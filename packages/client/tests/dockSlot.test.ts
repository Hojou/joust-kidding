import { BLOCK_ACTION, FAST_STRIKE_ACTION, HEAVY_STRIKE_ACTION, STEP_ACTION } from '@game/shared';
import { describe, expect, it } from 'vitest';
import { dockSlotDetail } from '../src/ui/dockSlot.js';

describe('dockSlotDetail', () => {
  it("shows each Action's Speed from its data, with damage for strikes", () => {
    expect(dockSlotDetail(STEP_ACTION)).toBe('Speed 0.35s');
    expect(dockSlotDetail(FAST_STRIKE_ACTION)).toBe('Speed 0.20s • 15 DMG');
    expect(dockSlotDetail(HEAVY_STRIKE_ACTION)).toBe('Speed 0.50s • 35 DMG • Breaks Block');
    expect(dockSlotDetail(BLOCK_ACTION)).toBe('Speed 0.10s');
  });

  it('follows the Action data when it changes', () => {
    const tuned = { ...FAST_STRIKE_ACTION, baseSpeed: 0.25, damage: 20 };
    expect(dockSlotDetail(tuned)).toBe('Speed 0.25s • 20 DMG');
  });
});
