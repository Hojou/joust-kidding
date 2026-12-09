import { HOLD } from '@game/shared';
import { describe, expect, it } from 'vitest';
import {
  choiceFromSelection,
  formatActionSummary,
  getInputMode,
  PlanningInputState,
} from '../src/inputState.js';

describe('getInputMode', () => {
  it('allows buffering throughout the entire Resolution Phase for alive players', () => {
    expect(getInputMode('resolution', true, true)).toBe('buffering');
    expect(getInputMode('resolution', false, true)).toBe('buffering');
  });

  it('allows buffering during the end-of-Planning lock window', () => {
    expect(getInputMode('planning', false, true)).toBe('planning');
    expect(getInputMode('planning', true, true)).toBe('buffering');
  });

  it('disables input when waiting, round_over, or defeated', () => {
    expect(getInputMode('waiting', false, true)).toBe('disabled');
    expect(getInputMode('round_over', false, true)).toBe('disabled');
    expect(getInputMode('planning', false, false)).toBe('disabled');
    expect(getInputMode('resolution', true, false)).toBe('disabled');
  });
});

describe('PlanningInputState buffering across Combat Cycles', () => {
  it('buffers an immediate Step direction during Resolution and flushes it on next Planning', () => {
    const state = new PlanningInputState();

    // User presses East right after seeing their previous Step resolve during Resolution
    const res = state.selectDirection('E', getInputMode('resolution', true, true));
    expect(res).toEqual({
      kind: 'buffered',
      buffer: { action: 'step', direction: 'E' },
      choice: { actionId: 'step', direction: 'E' },
    });

    const flushed = state.beginPlanningPhase();
    expect(flushed).toEqual({
      flushed: true,
      selection: { action: 'step', direction: 'E' },
      choice: { actionId: 'step', direction: 'E' },
    });
    expect(state.bufferedInput).toBeNull();
  });

  it('supports two-handed combo buffering, direction changes, and switching back to Step', () => {
    const state = new PlanningInputState();
    const mode = getInputMode('resolution', true, true);

    // Direction first, then heavy strike
    state.selectDirection('E', mode);
    const heavy = state.selectAction('strike_heavy', mode);
    expect(heavy).toEqual({
      kind: 'buffered',
      buffer: { action: 'strike_heavy', direction: 'E' },
      choice: { actionId: 'strike_heavy', direction: 'E' },
    });

    // Change direction and switch back to Step
    state.selectDirection('S', mode);
    const stepSouth = state.selectAction('step', mode);
    expect(stepSouth).toEqual({
      kind: 'buffered',
      buffer: { action: 'step', direction: 'S' },
      choice: { actionId: 'step', direction: 'S' },
    });

    // Action first, then direction
    state.clearBuffer();
    const fastOnly = state.selectAction('strike_fast', mode);
    expect(fastOnly).toEqual({
      kind: 'buffered',
      buffer: { action: 'strike_fast', direction: undefined },
      choice: { actionId: 'strike_fast', direction: undefined },
    });

    const fastNorth = state.selectDirection('N', mode);
    expect(fastNorth).toEqual({
      kind: 'buffered',
      buffer: { action: 'strike_fast', direction: 'N' },
      choice: { actionId: 'strike_fast', direction: 'N' },
    });
  });

  it('preserves directionless action buffer so Facing fills in after Resolution completes', () => {
    const state = new PlanningInputState();
    const mode = getInputMode('resolution', true, true);

    const res = state.selectAction('strike_fast', mode);
    expect(res).toEqual({
      kind: 'buffered',
      buffer: { action: 'strike_fast', direction: undefined },
      choice: { actionId: 'strike_fast', direction: undefined },
    });

    const flushed = state.beginPlanningPhase();
    expect(flushed).toEqual({
      flushed: true,
      selection: { action: 'strike_fast', direction: undefined },
      choice: { actionId: 'strike_fast', direction: undefined },
    });
  });

  it('buffers explicit Hold when centre D-pad button is pressed during Resolution', () => {
    const state = new PlanningInputState();
    const mode = getInputMode('resolution', true, true);

    state.selectDirection('E', mode);
    const stay = state.selectDirection(undefined, mode);
    expect(stay).toEqual({
      kind: 'buffered',
      buffer: { action: 'step', direction: undefined },
      choice: HOLD,
    });

    expect(state.beginPlanningPhase()).toEqual({
      flushed: true,
      selection: { action: 'step', direction: undefined },
      choice: HOLD,
    });
  });

  it('clears the buffer when Cancel is pressed during Resolution without cancelling Planning', () => {
    const state = new PlanningInputState();
    const mode = getInputMode('resolution', true, true);

    state.selectDirection('W', mode);
    state.selectAction('block', mode);

    const cancel = state.cancel(mode);
    expect(cancel).toEqual({ kind: 'cancelled_buffer', hadBuffer: true });
    expect(state.bufferedInput).toBeNull();

    // Pressing cancel again reports hadBuffer: false
    expect(state.cancel(mode)).toEqual({ kind: 'cancelled_buffer', hadBuffer: false });

    const flushed = state.beginPlanningPhase();
    expect(flushed).toEqual({
      flushed: false,
      selection: { action: 'step', direction: undefined },
      choice: HOLD,
    });
  });

  it('buffers during locked Planning and carries that buffer into Resolution and next Planning', () => {
    const state = new PlanningInputState();

    // Locked-in choice during Planning Turn 1
    state.selectDirection('E', getInputMode('planning', false, true));
    expect(state.selection).toEqual({ action: 'step', direction: 'E' });

    // Local timer hits 0s -> inputLocked=true while waiting for server phase_change('resolution')
    const lockedBuf = state.selectDirection('N', getInputMode('planning', true, true));
    expect(lockedBuf).toEqual({
      kind: 'buffered',
      buffer: { action: 'step', direction: 'N' },
      choice: { actionId: 'step', direction: 'N' },
    });
    // Current planning selection stays untouched for the resolving turn
    expect(state.selection).toEqual({ action: 'step', direction: 'E' });

    // Buffer survives into Resolution and accepts further refinement
    const updatedInRes = state.selectAction('strike_fast', getInputMode('resolution', true, true));
    expect(updatedInRes).toEqual({
      kind: 'buffered',
      buffer: { action: 'strike_fast', direction: 'N' },
      choice: { actionId: 'strike_fast', direction: 'N' },
    });

    // Flushes on Turn 2 Planning
    expect(state.beginPlanningPhase()).toEqual({
      flushed: true,
      selection: { action: 'strike_fast', direction: 'N' },
      choice: { actionId: 'strike_fast', direction: 'N' },
    });
  });

  it('tracks activeDirection per mode so gamepad polling detects direction changes cleanly', () => {
    const state = new PlanningInputState();

    state.selectDirection('E', 'planning');
    expect(state.activeDirection('planning')).toBe('E');
    // Entering Resolution: no buffered direction yet, so pressing 'E' again is accepted!
    expect(state.activeDirection('buffering')).toBeUndefined();

    state.selectDirection('E', 'buffering');
    expect(state.activeDirection('buffering')).toBe('E');
    expect(state.activeDirection('planning')).toBe('E');
  });

  it('ignores all inputs when disabled and clears state on clearBuffer/resetAll', () => {
    const state = new PlanningInputState();

    expect(state.selectDirection('N', 'disabled')).toEqual({ kind: 'ignored' });
    expect(state.selectAction('block', 'disabled')).toEqual({ kind: 'ignored' });
    expect(state.cancel('disabled')).toEqual({ kind: 'ignored' });

    state.selectDirection('S', 'planning');
    state.selectDirection('W', 'buffering');
    expect(state.bufferedChoice).toEqual({ actionId: 'step', direction: 'W' });

    state.clearBuffer();
    expect(state.bufferedInput).toBeNull();
    expect(state.bufferedChoice).toBeNull();
    expect(state.selection).toEqual({ action: 'step', direction: 'S' });

    state.selectDirection('N', 'buffering');
    state.resetAll();
    expect(state.bufferedInput).toBeNull();
    expect(state.selection).toEqual({ action: 'step', direction: undefined });
    expect(state.currentChoice).toEqual(HOLD);
  });
});

describe('choiceFromSelection and formatActionSummary', () => {
  it('formats Hold, directional actions, and directionless actions consistently', () => {
    expect(choiceFromSelection('step', undefined)).toEqual(HOLD);
    expect(choiceFromSelection('strike_fast', undefined)).toEqual({
      actionId: 'strike_fast',
      direction: undefined,
    });

    expect(formatActionSummary('hold', undefined)).toBe('HOLD');
    expect(formatActionSummary('step', undefined)).toBe('HOLD');
    expect(formatActionSummary('step', 'E')).toBe('STEP → E');
    expect(formatActionSummary('strike_fast', 'N')).toBe('FAST STRIKE → N');
    expect(formatActionSummary('strike_fast', undefined)).toBe('FAST STRIKE');
    expect(formatActionSummary('strike_heavy', 'W')).toBe('HEAVY STRIKE → W');
    expect(formatActionSummary('block', 'S')).toBe('BLOCK → S');
  });
});
