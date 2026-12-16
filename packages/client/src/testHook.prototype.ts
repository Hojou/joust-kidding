/**
 * PROTOTYPE (#17), throwaway: a read-only window into the client for Playwright tests and
 * agents, so they assert on game state rather than pixels.
 *
 * `window.__joust.state()` returns a fresh copy of what the client currently believes and
 * shows. Mutating the copy changes nothing; there are no commands. Tests drive the real UI
 * (see the `data-testid`s on the HUD) and read the outcome here.
 *
 * main.ts calls `installTestHook` only when `import.meta.env.DEV` or `VITE_TEST_HOOK=1`. This
 * module has no import side effects, so a normal production build drops it entirely.
 */
import type {
  CombatCycleResult,
  Combatant,
  Direction,
  PhaseType,
  Position,
  ResolutionEvent,
  TimingConfig,
} from '@game/shared';
import { OutcomeCallout, outcomeCallouts } from './outcomeCallouts.js';
import type { PlanStatus, PlanTelegraph, PlanView } from './planMachine.js';

/** What main.ts hands the hook: live references, read on every `state()` call. */
export interface TestHookSource {
  connection: () => 'connecting' | 'open' | 'closed';
  selfId: () => string | null;
  phase: () => PhaseType;
  combatCycle: () => number;
  timing: () => TimingConfig;
  /** The combatants as drawn: during outcome playback this lags the server. */
  combatants: () => Record<string, Combatant>;
  plan: () => PlanView;
  planLocked: () => boolean;
  /** Whether the last Resolution Phase outcome is still playing on screen. */
  outcomePlaying: () => boolean;
  lastResult: () => CombatCycleResult | null;
  /** Server messages handled so far. */
  messageCount: () => number;
}

export interface TestCombatant {
  id: string;
  name: string;
  kind: 'player' | 'bot' | 'dummy';
  isSelf: boolean;
  position: Position;
  facing: Direction;
  health: number;
  maxHealth: number;
  isAlive: boolean;
  stagger: number;
}

export interface TestPlan {
  /** `planning`, `buffering` (after the countdown: queueing the next Plan) or `disabled`. */
  mode: PlanView['mode'];
  /** The Action slot lit on the dock. */
  action: string;
  /** The D-pad direction lit; `null` is the centre button. */
  direction: Direction | null;
  status: PlanStatus;
  telegraph: PlanTelegraph | null;
  /** The local countdown ran out (the Locked Moment or the Resolution Phase). */
  locked: boolean;
}

export interface TestOutcome {
  combatCycle: number;
  /** The local player's Outcome Callouts, as the HUD shows them. */
  callouts: OutcomeCallout[];
  events: ResolutionEvent[];
  winnerId: string | null;
}

export interface JoustTestState {
  /** Bumped on any breaking change to this shape. */
  version: 1;
  connection: 'connecting' | 'open' | 'closed';
  selfId: string | null;
  phase: PhaseType;
  combatCycle: number;
  timingPreset: TimingConfig['preset'];
  /** True from the Resolution Phase start until its outcome has finished playing. */
  outcomePlaying: boolean;
  combatants: TestCombatant[];
  plan: TestPlan | null;
  lastOutcome: TestOutcome | null;
  messageCount: number;
}

export interface JoustTestHook {
  version: 1;
  state: () => JoustTestState;
}

declare global {
  interface Window {
    __joust?: JoustTestHook;
  }
}

export function installTestHook(source: TestHookSource): void {
  const state = (): JoustTestState => {
    const selfId = source.selfId();
    const result = source.lastResult();
    const plan = selfId ? source.plan() : null;
    return structuredClone({
      version: 1,
      connection: source.connection(),
      selfId,
      phase: source.phase(),
      combatCycle: source.combatCycle(),
      timingPreset: source.timing().preset,
      outcomePlaying: source.outcomePlaying(),
      combatants: Object.values(source.combatants()).map((c) => toTestCombatant(c, selfId)),
      plan: plan && {
        mode: plan.mode,
        action: plan.action,
        direction: plan.direction ?? null,
        status: plan.status,
        telegraph: plan.telegraph,
        locked: source.planLocked(),
      },
      lastOutcome: result && {
        combatCycle: result.cycleNumber,
        callouts: outcomeCallouts(result, selfId),
        events: result.events,
        winnerId: result.winnerId ?? null,
      },
      messageCount: source.messageCount(),
    });
  };
  window.__joust = Object.freeze({ version: 1, state });
}

function toTestCombatant(c: Combatant, selfId: string | null): TestCombatant {
  return {
    id: c.id,
    name: c.name,
    kind: c.isDummy ? 'dummy' : c.isBot ? 'bot' : 'player',
    isSelf: c.id === selfId,
    position: { ...c.position },
    facing: c.facing,
    health: c.health,
    maxHealth: c.maxHealth,
    isAlive: c.isAlive,
    stagger: c.stagger,
  };
}
