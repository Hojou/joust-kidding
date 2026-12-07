export interface Position {
  x: number;
  y: number;
}

export type Direction = 'N' | 'S' | 'E' | 'W' | 'STAY';

/**
 * How an Action turned out for its own actor (ADR 0007). Strikes: hit, blocked, whiff,
 * disrupted, clash. Block: intercepted, whiff, disrupted. Step: moved, bounced.
 */
export type ActionOutcome =
  | 'hit'
  | 'blocked'
  | 'whiff'
  | 'disrupted'
  | 'clash'
  | 'intercepted'
  | 'moved'
  | 'bounced';

export interface ActionDefinition {
  id: string;
  name: string;
  description: string;
  baseSpeed: number; // in seconds (e.g. 0.10, 0.20, 0.35, 0.50)
  windUpTime: number; // in seconds (e.g. 0.05, 0.15, 0.35)
  executeTime: number; // in seconds (e.g. 0.05, 0.15, 0.20)
  range: number;
  targetType: 'self' | 'adjacent_orthogonal' | 'adjacent_all' | 'direction';
  damage: number;
  isReflex?: boolean;
  /** Whether Stagger delays this Action. Off for Reflexes (ADR 0007). */
  staggerApplies: boolean;
  /** Stagger (seconds) each outcome gives this Action's own actor on its next Action. A missing entry means 0. */
  staggerByOutcome: Partial<Record<ActionOutcome, number>>;
  pushPowerModifier?: number;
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

export interface QueuedAction {
  combatantId: string;
  actionId: string;
  direction?: Direction;
  targetPosition?: Position;
}

export type PhaseType = 'waiting' | 'planning' | 'resolution' | 'round_over';

export interface GameConfig {
  gridWidth: number;
  gridHeight: number;
  planningDurationSeconds: number;
  resolutionDurationSeconds: number;
}

// Combat outcome badge types
export type CombatBadgeType = 'HIT' | 'BLOCKED' | 'WHIFF' | 'CLASH' | 'DISRUPTED';

// Resolution Events for animations and FX
export type ResolutionEventType = 
  | 'step_move'
  | 'step_bounce' // a failed Step; targetId names the combatant it bounced off (none for a wall)
  | 'strike_hit'
  | 'strike_miss'
  | 'strike_blocked'
  | 'strike_clash'
  | 'strike_disrupted'
  | 'block_guard'
  | 'block_whiff'
  | 'combatant_defeat';

export interface ResolutionEvent {
  speedTimestamp?: number;
  type: ResolutionEventType;
  badge?: CombatBadgeType;
  actorId: string;
  targetId?: string;
  fromPosition?: Position;
  toPosition?: Position;
  damage?: number;
  message: string;
}

export interface RoundResolutionResult {
  turnNumber: number;
  events: ResolutionEvent[];
  updatedCombatants: Record<string, Combatant>;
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
  winnerId?: string;
}

// Client -> Server network messages
export type ClientMessage = 
  | { type: 'join'; playerName: string; classId?: string }
  | { type: 'lock_in'; action: QueuedAction }
  | { type: 'add_bot'; isDummy?: boolean }
  | { type: 'start_round' };

// Server -> Client network messages
export type ServerMessage = 
  | { type: 'state_sync'; state: GameState }
  | { type: 'phase_change'; phase: PhaseType; durationSeconds: number; turnNumber: number }
  | { type: 'resolution_results'; results: RoundResolutionResult }
  | { type: 'player_joined'; playerId: string; name: string }
  | { type: 'player_left'; playerId: string }
  | { type: 'welcome'; playerId: string };
