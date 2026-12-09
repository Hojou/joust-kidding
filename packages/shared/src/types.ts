export interface Position {
  x: number;
  y: number;
}

/** A cardinal direction. Standing still is the Hold Action, not a direction. */
export type Direction = 'N' | 'S' | 'E' | 'W';

/**
 * How an Action turned out for its own actor (ADR 0007). Strikes: hit, blocked, whiff,
 * disrupted, clash. Block: intercepted, broken (by a Guard Break), whiff, disrupted.
 * Step: moved, bounced.
 */
export type ActionOutcome =
  | 'hit'
  | 'blocked'
  | 'whiff'
  | 'disrupted'
  | 'clash'
  | 'intercepted'
  | 'broken'
  | 'moved'
  | 'bounced';

/** Width and height of the Map, in tiles. */
export interface MapSize {
  width: number;
  height: number;
}

export type TimingPreset = 'normal' | 'blitz';

export interface TimingConfig {
  preset: TimingPreset;
  minPlanningMs: number;
  maxPlanningMs: number;
  earlySettleMs: number;
  resolutionMs: number;
  jitterMarginMs: number;
  maxLagGraceMs: number;
}

/**
 * How an Action plays out on the Speed timeline. The engine reads it instead of
 * matching Action ids, so a new strike or Reflex (e.g. Parry) is data only.
 *
 * - `hold`: stands still on its own tile.
 * - `step`: moves one tile in its direction. Never Disrupted.
 * - `strike`: hits the tile in its direction. Disrupted if a faster strike hits its actor first.
 * - `reflex`: guards against strikes from its direction, from its Speed on. Disrupted
 *   like a strike.
 */
export type ActionKind = 'hold' | 'step' | 'strike' | 'reflex';

export interface ActionDefinition {
  id: string;
  name: string;
  description: string;
  kind: ActionKind;
  baseSpeed: number; // in seconds (e.g. 0.10, 0.20, 0.35, 0.50)
  windUpTime: number; // in seconds (e.g. 0.05, 0.15, 0.35)
  range: number;
  damage: number;
  /**
   * A strike that lands through a frontal Block (Guard Break) for full damage, breaking
   * it. An explicit flag, never inferred from Speed (ADR 0007).
   */
  breaksGuard?: boolean;
  /** Whether Stagger delays this Action. Off for Reflexes (ADR 0007). */
  staggerApplies: boolean;
  /** Stagger (seconds) each outcome gives this Action's own actor on its next Action. A missing entry means 0. */
  staggerByOutcome: Partial<Record<ActionOutcome, number>>;
}

export interface CharacterClassDefinition {
  id: string;
  name: string;
  description: string;
  maxHealth: number;
  basePushPower: number;
  availableActionIds: string[];
}

export interface Combatant {
  id: string;
  name: string;
  classId: string;
  position: Position;
  facing: Direction;
  health: number;
  maxHealth: number;
  pushPower: number;
  isAlive: boolean;
  isBot?: boolean;
  isDummy?: boolean;
  /** Stagger (seconds) on this combatant's next Action, 0 for none. Lasts one Combat Cycle. */
  stagger: number;
}

/**
 * A player's choice of Action before it is checked: an action id plus an optional
 * direction. A missing direction is filled in from the combatant's Facing.
 */
export interface ActionChoice {
  actionId: string;
  direction?: Direction;
}

/**
 * A Lock-In as sent over the wire. Every Action except Hold names its direction, so the
 * server never fills one in.
 */
export type QueuedAction =
  | { combatantId: string; actionId: 'hold' }
  | { combatantId: string; actionId: string; direction: Direction };

export type PhaseType = 'waiting' | 'planning' | 'resolution' | 'round_over';

export interface GameConfig {
  gridWidth: number;
  gridHeight: number;
  planningDurationSeconds: number;
  resolutionDurationSeconds: number;
}

// Combat outcome badge types
export type CombatBadgeType = 'HIT' | 'BLOCKED' | 'WHIFF' | 'CLASH' | 'DISRUPTED' | 'GUARD BREAK';

// Resolution Events for animations and FX
export type ResolutionEventType = 
  | 'step_move'
  | 'step_bounce' // a failed Step; targetId names the combatant it bounced off
  | 'strike_hit'
  | 'strike_miss'
  | 'strike_blocked'
  | 'strike_guard_break' // a hit through a frontal Block; targetId names the blocker
  | 'strike_clash'
  | 'strike_disrupted'
  | 'block_guard'
  | 'block_whiff'
  | 'block_disrupted' // a Reflex hit by a faster strike before it came up
  | 'combatant_defeat';

export interface ScheduledActionSummary {
  actorId: string;
  actionId: string;
  direction: Direction;
  effectiveSpeed: number;
  windUpTime: number;
}

export interface ResolutionEvent {
  speedTimestamp?: number;
  type: ResolutionEventType;
  actionId?: string;
  direction?: Direction;
  badge?: CombatBadgeType;
  actorId: string;
  targetId?: string;
  fromPosition?: Position;
  toPosition?: Position;
  damage?: number;
  targetHealthAfter?: number;
  message: string;
}

export interface RoundResolutionResult {
  turnNumber: number;
  events: ResolutionEvent[];
  updatedCombatants: Record<string, Combatant>;
  scheduledActions?: Record<string, ScheduledActionSummary>;
  winnerId?: string;
}

export interface GameState {
  roomCode: string;
  phase: PhaseType;
  turnNumber: number;
  phaseTimeRemaining: number;
  gridWidth: number;
  gridHeight: number;
  combatants: Record<string, Combatant>;
  lockedInPlayers: string[];
  recentEvents: ResolutionEvent[];
  timingConfig?: TimingConfig;
  winnerId?: string;
}

// Client -> Server network messages
export type ClientMessage = 
  | { type: 'join'; playerName: string; classId?: string }
  | { type: 'lock_in'; action: QueuedAction }
  | { type: 'cancel_action' }
  | { type: 'ping'; clientTime: number }
  | { type: 'set_timing_preset'; preset: TimingPreset }
  | { type: 'add_bot'; isDummy?: boolean }
  | { type: 'start_round' };

// Server -> Client network messages
export type ServerMessage = 
  | { type: 'state_sync'; state: GameState }
  | {
      type: 'phase_change';
      phase: PhaseType;
      durationSeconds: number;
      turnNumber: number;
      minDurationSeconds?: number;
      serverTime?: number;
    }
  | { type: 'resolution_results'; results: RoundResolutionResult }
  | { type: 'pong'; clientTime: number; serverTime: number; rttMs?: number }
  | { type: 'player_joined'; playerId: string; name: string }
  | { type: 'player_left'; playerId: string }
  | { type: 'welcome'; playerId: string };
