export interface Position {
  x: number;
  y: number;
}

export type Direction = 'N' | 'S' | 'E' | 'W';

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
  bonusOnSuccess?: number; // Speed reduction bonus for next turn (Advantage)
  penaltyOnFail?: number; // Speed delay penalty for next turn (Stagger)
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
  hasAdvantage?: boolean; // Glowing aura + speed bonus
  isStaggered?: boolean;  // Speed delay penalty
}

/** A combatant's Action for this Combat Cycle. Without a direction, it uses the current Facing. */
export interface QueuedAction {
  combatantId: string;
  actionId: string;
  direction?: Direction;
}

/** The Action a client locks in: always complete, so the server never fills in a direction. */
export type LockInAction = { actionId: 'hold' } | { actionId: string; direction: Direction };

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
  | 'sumo_push'
  | 'mutual_bounce'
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
  | { type: 'lock_in'; action: LockInAction }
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
