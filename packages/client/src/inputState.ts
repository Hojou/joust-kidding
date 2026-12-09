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

/** A key the player can hold down; held keys repeat into every new Planning Phase. */
export type HeldKey =
  | { kind: 'direction'; direction: Direction }
  | { kind: 'action'; actionId: string };

const KEY_LAYOUT: Readonly<Record<string, HeldKey>> = {
  w: { kind: 'direction', direction: 'N' },
  a: { kind: 'direction', direction: 'W' },
  s: { kind: 'direction', direction: 'S' },
  d: { kind: 'direction', direction: 'E' },
  u: { kind: 'action', actionId: 'strike_fast' },
  i: { kind: 'action', actionId: 'strike_heavy' },
  o: { kind: 'action', actionId: 'block' },
  // P is kept free for a 4th Action outside rock-paper-scissors.
};

/** WASD picks the direction, U/I/O the Action. `key` is a `KeyboardEvent.key`. */
export function heldKeyFor(key: string): HeldKey | undefined {
  return KEY_LAYOUT[key.toLowerCase()];
}

export function isCancelKey(key: string): boolean {
  return key === ' ' || key === 'Escape';
}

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
 * Owns the active Planning selection, the next-cycle buffered input and the held keys,
 * so all input sources (keyboard, mouse, HUD clicks, gamepad) stay consistent across
 * phases. Only the keyboard holds keys.
 */
export class PlanningInputState {
  private selectedAction = 'step';
  private selectedDirection: Direction | undefined = undefined;
  private buffered: BufferedInput | null = null;
  /** Held keys, oldest first; the latest-pressed of each kind wins. */
  private heldDirections: Direction[] = [];
  private heldActions: string[] = [];
  /** Set by Cancel: held keys stop repeating until any key is pressed again. */
  private repeatStopped = false;

  public get selection(): SelectionSnapshot {
    return { action: this.selectedAction, direction: this.selectedDirection };
  }

  public get bufferedInput(): BufferedInput | null {
    return this.buffered ? { ...this.buffered } : null;
  }

  public get currentChoice(): ActionChoice {
    return choiceFromSelection(this.selectedAction, this.selectedDirection);
  }

  /**
   * What the next Planning Phase will start with: a Plan set during Resolution wins,
   * otherwise the held keys build it. `null` means Hold.
   */
  public get nextInput(): BufferedInput | null {
    return this.buffered ? { ...this.buffered } : this.heldInput();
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
          direction: (this.buffered ?? this.heldInput())?.direction,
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
          action: (this.buffered ?? this.heldInput())?.action ?? 'step',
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

  /**
   * A key went down. It counts as held until `releaseKey`. Pressing the selected
   * Action's key again drops back to Step, and that key stops repeating.
   */
  public pressKey(key: HeldKey, mode: InputMode): InputResult {
    this.repeatStopped = false;
    if (key.kind === 'direction') {
      this.heldDirections = [...without(this.heldDirections, key.direction), key.direction];
      return this.selectDirection(key.direction, mode);
    }
    const selected =
      mode === 'planning' ? this.selectedAction : mode === 'buffering' ? this.buffered?.action : undefined;
    if (selected === key.actionId) {
      this.heldActions = without(this.heldActions, key.actionId);
      return this.selectAction('step', mode);
    }
    this.heldActions = [...without(this.heldActions, key.actionId), key.actionId];
    return this.selectAction(key.actionId, mode);
  }

  /** A key came up. The current Plan never changes; the key only stops repeating. */
  public releaseKey(key: HeldKey): void {
    if (key.kind === 'direction') {
      this.heldDirections = without(this.heldDirections, key.direction);
    } else {
      this.heldActions = without(this.heldActions, key.actionId);
    }
  }

  /** The window lost focus, so no key-up events will arrive. */
  public releaseAllKeys(): void {
    this.heldDirections = [];
    this.heldActions = [];
  }

  public cancel(mode: InputMode): CancelResult {
    if (mode !== 'disabled') this.repeatStopped = true;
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
    const next = this.nextInput;
    this.buffered = null;
    this.selectedAction = next?.action ?? 'step';
    this.selectedDirection = next?.direction;
    if (next) {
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

  /** Clears every Plan. Held keys stay held: they mirror the physical keyboard. */
  public resetAll(): void {
    this.selectedAction = 'step';
    this.selectedDirection = undefined;
    this.buffered = null;
    this.repeatStopped = false;
  }

  private heldInput(): BufferedInput | null {
    if (this.repeatStopped) return null;
    const action = this.heldActions.at(-1);
    const direction = this.heldDirections.at(-1);
    if (action === undefined && direction === undefined) return null;
    return { action: action ?? 'step', direction };
  }
}

function without<T>(items: readonly T[], item: T): T[] {
  return items.filter((other) => other !== item);
}
