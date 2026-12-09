import { ActionChoice, Direction, HOLD, PhaseType } from '@game/shared';

export type InputMode = 'disabled' | 'planning' | 'buffering';

export interface BufferedInput {
  action: string;
  direction: Direction | undefined;
}

export interface SelectionSnapshot {
  action: string;
  direction: Direction | undefined;
}

export type InputResult =
  | { kind: 'ignored' }
  | { kind: 'planning'; selection: SelectionSnapshot; choice: ActionChoice }
  | { kind: 'buffered'; buffer: BufferedInput; choice: ActionChoice };

export type CancelResult =
  | { kind: 'ignored' }
  | { kind: 'cancelled_planning' }
  | { kind: 'cancelled_buffer'; hadBuffer: boolean };

/**
 * Determines how player input should be routed for the current Combat Cycle state.
 * During Resolution (and the brief end-of-Planning lock window) living players can
 * buffer their next Combat Cycle action at any time.
 */
export function getInputMode(phase: PhaseType, inputLocked: boolean, isAlive: boolean): InputMode {
  if (!isAlive) return 'disabled';
  switch (phase) {
    case 'planning':
      return inputLocked ? 'buffering' : 'planning';
    case 'resolution':
      return 'buffering';
    case 'waiting':
    case 'round_over':
      return 'disabled';
  }
}

export function choiceFromSelection(
  action: string,
  direction: Direction | undefined
): ActionChoice {
  if (action === 'step' && direction === undefined) return HOLD;
  return { actionId: action, direction };
}

export function formatActionSummary(
  actionId: string,
  direction: Direction | undefined
): string {
  if (actionId === HOLD.actionId || (actionId === 'step' && direction === undefined)) {
    return 'HOLD';
  }
  const labels: Record<string, string> = {
    step: 'STEP',
    strike_fast: 'FAST STRIKE',
    strike_heavy: 'HEAVY STRIKE',
    block: 'BLOCK',
  };
  const label = labels[actionId] ?? actionId.toUpperCase();
  return direction ? `${label} → ${direction}` : label;
}

/**
 * Owns the active Planning selection and the next-cycle buffered input so all input
 * sources (keyboard, mouse, HUD clicks, gamepad) stay consistent across phases.
 */
export class PlanningInputState {
  private selectedAction = 'step';
  private selectedDirection: Direction | undefined = undefined;
  private buffered: BufferedInput | null = null;

  public get selection(): SelectionSnapshot {
    return { action: this.selectedAction, direction: this.selectedDirection };
  }

  public get bufferedInput(): BufferedInput | null {
    return this.buffered ? { ...this.buffered } : null;
  }

  public get currentChoice(): ActionChoice {
    return choiceFromSelection(this.selectedAction, this.selectedDirection);
  }

  public get bufferedChoice(): ActionChoice | null {
    return this.buffered
      ? choiceFromSelection(this.buffered.action, this.buffered.direction)
      : null;
  }

  public activeDirection(mode: InputMode): Direction | undefined {
    return mode === 'buffering' ? this.buffered?.direction : this.selectedDirection;
  }

  public selectAction(actionId: string, mode: InputMode): InputResult {
    switch (mode) {
      case 'disabled':
        return { kind: 'ignored' };
      case 'planning':
        this.selectedAction = actionId;
        return {
          kind: 'planning',
          selection: this.selection,
          choice: this.currentChoice,
        };
      case 'buffering': {
        const next: BufferedInput = {
          action: actionId,
          direction: this.buffered?.direction,
        };
        this.buffered = next;
        return {
          kind: 'buffered',
          buffer: { ...next },
          choice: choiceFromSelection(next.action, next.direction),
        };
      }
    }
  }

  public selectDirection(direction: Direction | undefined, mode: InputMode): InputResult {
    switch (mode) {
      case 'disabled':
        return { kind: 'ignored' };
      case 'planning':
        this.selectedDirection = direction;
        return {
          kind: 'planning',
          selection: this.selection,
          choice: this.currentChoice,
        };
      case 'buffering': {
        const next: BufferedInput = {
          action: this.buffered?.action ?? 'step',
          direction,
        };
        this.buffered = next;
        return {
          kind: 'buffered',
          buffer: { ...next },
          choice: choiceFromSelection(next.action, next.direction),
        };
      }
    }
  }

  public cancel(mode: InputMode): CancelResult {
    switch (mode) {
      case 'disabled':
        return { kind: 'ignored' };
      case 'planning':
        this.selectedAction = 'step';
        this.selectedDirection = undefined;
        return { kind: 'cancelled_planning' };
      case 'buffering': {
        const hadBuffer = this.buffered !== null;
        this.buffered = null;
        return { kind: 'cancelled_buffer', hadBuffer };
      }
    }
  }

  public beginPlanningPhase(): {
    flushed: boolean;
    selection: SelectionSnapshot;
    choice: ActionChoice;
  } {
    this.selectedAction = 'step';
    this.selectedDirection = undefined;
    if (this.buffered) {
      this.selectedAction = this.buffered.action;
      this.selectedDirection = this.buffered.direction;
      this.buffered = null;
      return {
        flushed: true,
        selection: this.selection,
        choice: this.currentChoice,
      };
    }
    return {
      flushed: false,
      selection: this.selection,
      choice: HOLD,
    };
  }

  public clearBuffer(): void {
    this.buffered = null;
  }

  public resetAll(): void {
    this.selectedAction = 'step';
    this.selectedDirection = undefined;
    this.buffered = null;
  }
}
