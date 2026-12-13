import {
  AcceptedAction,
  ActionChoice,
  ACTIONS,
  ClientMessage,
  Combatant,
  Direction,
  getDirectionTowards,
  HOLD,
  MapSize,
  normalizeAction,
  NormalizedAction,
  PhaseType,
  Position,
  toQueuedAction,
} from '@game/shared';
import {
  choiceFromSelection,
  formatActionSummary,
  getInputMode,
  HeldKey,
  InputMode,
  InputResult,
  PlanningInputState,
} from './inputState.js';

/** What the Plan Machine reads from the rest of the client each time it needs it. */
export interface PlanWorld {
  /** The local player's combatant as the server last sent it; `undefined` before we know which it is. */
  self: Combatant | undefined;
  mapSize: MapSize;
  /**
   * Whether the previous Combat Cycle's outcome has finished playing, so `self` stands where
   * the next Plan starts. Until then, a Plan set during the Resolution Phase isn't previewed.
   */
  outcomeShown: boolean;
}

/**
 * Everything a player or the server can do to the Plan. Keyboard, HUD, gamepad and mouse
 * are adapters that translate raw input into these.
 */
export type PlanIntent =
  /** Pick a direction; `undefined` is the centre D-pad button (Hold, or the current Facing). */
  | { kind: 'direction'; direction: Direction | undefined }
  | { kind: 'action'; actionId: string }
  /** A keyboard key went down; it repeats into every new Planning Phase until `key_up`. */
  | { kind: 'key_down'; key: HeldKey }
  | { kind: 'key_up'; key: HeldKey }
  /** The window lost focus, so every held key counts as released. */
  | { kind: 'keys_released' }
  | { kind: 'cancel' }
  /** Point at a Map tile: picks the direction toward it. */
  | { kind: 'aim'; tile: Position }
  /** The server started a phase (`phase_change`). */
  | { kind: 'phase'; phase: PhaseType }
  /** A `state_sync` reported the current phase; nothing new starts. */
  | { kind: 'state_sync'; phase: PhaseType }
  /** The local countdown ran out: the Locked Moment begins. */
  | { kind: 'countdown_ended' }
  /** The player restarted the Round. */
  | { kind: 'reset' };

/** The status badge under the HUD. */
export type PlanStatus =
  /** This Plan reached the server (as far as we know) and will play out. */
  | { kind: 'set'; summary: string }
  /** The Plan for the next Combat Cycle. */
  | { kind: 'next'; summary: string }
  /** No Plan to show; `text` overrides the default hint. */
  | { kind: 'note'; text?: string };

/** The Plan drawn on the Map. */
export interface PlanTelegraph {
  actionId: string;
  direction: Direction;
  from: Position;
  target: Position;
  /** The Action's wind-up time, in seconds. */
  windUp: number;
  /** A preview of the next Combat Cycle's Plan, drawn on the Map only. */
  next: boolean;
}

export interface PlanView {
  mode: InputMode;
  /** The Action slot to light. */
  action: string;
  /** The D-pad button to light: the chosen direction, or the Facing it falls back to. */
  direction: Direction | undefined;
  status: PlanStatus;
  /** `null` draws no telegraph. */
  telegraph: PlanTelegraph | null;
}

export interface PlanUpdate {
  /** Messages to send to the server, in order. */
  send: ClientMessage[];
  view: PlanView;
}

/**
 * The one owner of the local player's Plan: the staged Action, the Facing fallback, what
 * was sent to the server, Cancel, and the Plan queued for the next Combat Cycle (ADR 0005).
 * Intents go in; `lock_in` / `cancel_action` messages and a view for the HUD and the
 * telegraph come out.
 */
export class PlanMachine {
  private readonly input = new PlanningInputState();
  private phase: PhaseType = 'waiting';
  private countdownEnded = false;
  /** The summary of the Plan last sent this Combat Cycle, if any. */
  private sent: string | null = null;
  /** The summary of the latest choice that wasn't legal, while it is still the selection. */
  private rejected: string | null = null;

  constructor(private readonly world: () => PlanWorld) {}

  /** Whether the local countdown has run out (the Locked Moment, or the Resolution Phase). */
  public get isLocked(): boolean {
    return this.countdownEnded;
  }

  public get mode(): InputMode {
    return getInputMode(this.phase, this.countdownEnded, this.world().self?.isAlive ?? false);
  }

  /** The direction input currently edits, so polled devices can tell when it changes. */
  public activeDirection(): Direction | undefined {
    return this.input.activeDirection(this.mode);
  }

  public handle(intent: PlanIntent): PlanUpdate {
    const send = this.apply(intent);
    return { send, view: this.view };
  }

  public get view(): PlanView {
    const mode = this.mode;
    switch (mode) {
      case 'disabled':
        return {
          mode,
          action: 'step',
          direction: undefined,
          status: this.world().self?.isAlive === false ? note('DEFEATED') : note(),
          telegraph: null,
        };
      case 'planning':
        return this.planningView();
      case 'buffering':
        return this.nextPlanView();
    }
  }

  private apply(intent: PlanIntent): ClientMessage[] {
    switch (intent.kind) {
      case 'direction':
        return this.route(this.input.selectDirection(intent.direction, this.mode));
      case 'action':
        return this.route(this.input.selectAction(intent.actionId, this.mode));
      case 'key_down':
        return this.route(this.input.pressKey(intent.key, this.mode));
      case 'key_up':
        this.input.releaseKey(intent.key);
        return [];
      case 'keys_released':
        this.input.releaseAllKeys();
        return [];
      case 'aim': {
        const self = this.world().self;
        if (this.mode === 'disabled' || !self) return [];
        const direction = getDirectionTowards(self.position, intent.tile);
        return direction ? this.apply({ kind: 'direction', direction }) : [];
      }
      case 'cancel':
        return this.cancel();
      case 'phase':
        return this.startPhase(intent.phase);
      case 'state_sync':
        this.phase = intent.phase;
        if (intent.phase === 'waiting' || intent.phase === 'round_over') this.input.clearBuffer();
        return [];
      case 'countdown_ended':
        if (this.phase === 'planning') this.countdownEnded = true;
        return [];
      case 'reset':
        this.input.resetAll();
        this.countdownEnded = false;
        this.forgetSent();
        return [];
    }
  }

  private route(result: InputResult): ClientMessage[] {
    return result.kind === 'planning' ? this.sendPlan() : [];
  }

  private cancel(): ClientMessage[] {
    const result = this.input.cancel(this.mode);
    if (result.kind !== 'cancelled_planning') return [];
    this.forgetSent();
    return [{ type: 'cancel_action' }];
  }

  private startPhase(phase: PhaseType): ClientMessage[] {
    this.phase = phase;
    switch (phase) {
      case 'planning': {
        this.countdownEnded = false;
        this.forgetSent();
        const { flushed } = this.input.beginPlanningPhase();
        return flushed && this.mode === 'planning' ? this.sendPlan() : [];
      }
      case 'resolution':
        this.countdownEnded = true;
        return [];
      case 'waiting':
      case 'round_over':
        this.countdownEnded = false;
        this.input.resetAll();
        this.forgetSent();
        return [];
    }
  }

  /** Sends the current selection if it is legal; an illegal one leaves the previous Plan. */
  private sendPlan(): ClientMessage[] {
    const { self } = this.world();
    const planned = this.normalize(this.input.currentChoice);
    if (!self || !planned) return [];
    if (!planned.accepted) {
      this.rejected = this.selectionSummary();
      return [];
    }
    this.rejected = null;
    this.sent = summarize(planned.action);
    return [{ type: 'lock_in', action: toQueuedAction(self.id, planned.action) }];
  }

  private forgetSent(): void {
    this.sent = null;
    this.rejected = null;
  }

  private planningView(): PlanView {
    const { action, direction } = this.input.selection;
    const planned = this.normalize(this.input.currentChoice);
    const shown = planned?.accepted && !isHold(planned.action) ? planned.action : undefined;
    return {
      mode: 'planning',
      action,
      direction: shown?.direction ?? direction,
      status: this.planningStatus(),
      telegraph: shown ? this.telegraphOf(shown, false) : null,
    };
  }

  private planningStatus(): PlanStatus {
    if (this.rejected !== null) {
      const kept = this.sent === null ? '' : ` · ${this.sent} STANDS`;
      return note(`CANNOT ${this.rejected}${kept}`);
    }
    return this.sent === null ? note() : { kind: 'set', summary: this.sent };
  }

  /** After the countdown: what the next Combat Cycle's Plan will be. */
  private nextPlanView(): PlanView {
    // During the Locked Moment the Plan on its way stays on the Map.
    const onItsWay = this.phase === 'planning' ? this.planningView().telegraph : null;
    const next = this.input.nextInput;
    if (!next) {
      return {
        mode: 'buffering',
        action: 'step',
        direction: undefined,
        status: note(this.phase === 'resolution' ? 'RESOLVING — QUEUE NEXT' : 'LOCKED — QUEUE NEXT'),
        telegraph: onItsWay,
      };
    }

    const raw: PlanView = {
      mode: 'buffering',
      action: next.action,
      direction: next.direction,
      status: { kind: 'next', summary: formatActionSummary(next.action, next.direction) },
      telegraph: onItsWay,
    };
    // The next Plan starts where the outcome leaves the combatant; preview it only once shown.
    if (this.phase !== 'resolution' || !this.world().outcomeShown) return raw;

    const planned = this.normalize(choiceFromSelection(next.action, next.direction));
    if (!planned) return raw;
    if (!planned.accepted) {
      return {
        ...raw,
        status: note(`CANNOT ${formatActionSummary(next.action, next.direction)}`),
        telegraph: null,
      };
    }
    const hold = isHold(planned.action);
    return {
      ...raw,
      direction: hold ? next.direction : planned.action.direction,
      status: { kind: 'next', summary: summarize(planned.action) },
      telegraph: hold ? null : this.telegraphOf(planned.action, true),
    };
  }

  private telegraphOf(action: AcceptedAction, next: boolean): PlanTelegraph | null {
    const self = this.world().self;
    const def = ACTIONS[action.actionId];
    if (!self || !def) return null;
    return {
      actionId: action.actionId,
      direction: action.direction,
      from: { ...self.position },
      target: { ...action.target },
      windUp: def.windUpTime,
      next,
    };
  }

  private normalize(choice: ActionChoice): NormalizedAction | undefined {
    const { self, mapSize } = this.world();
    return self ? normalizeAction(self, choice, mapSize) : undefined;
  }

  private selectionSummary(): string {
    const { action, direction } = this.input.selection;
    return formatActionSummary(action, direction);
  }
}

function note(text?: string): PlanStatus {
  return text === undefined ? { kind: 'note' } : { kind: 'note', text };
}

function isHold(action: AcceptedAction): boolean {
  return action.actionId === HOLD.actionId;
}

function summarize(action: AcceptedAction): string {
  return formatActionSummary(action.actionId, isHold(action) ? undefined : action.direction);
}
