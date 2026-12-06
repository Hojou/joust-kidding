export interface Position {
  x: number;
  y: number;
}

export type Direction = 'N' | 'S' | 'E' | 'W' | 'STAY';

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
  advantageBonus?: number; // Numeric speed reduction bonus (seconds)
  staggerPenalty?: number; // Numeric speed delay penalty (seconds)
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
