import {
  ActionChoice,
  Combatant,
  Direction,
  GameState,
  getNeighbor,
  HOLD,
  isWithinBounds,
  normalizeAction,
  NormalizedAction,
  PhaseType,
  QueuedAction,
  resolveCombatCycle,
  ServerMessage,
  TIMING_PRESETS,
  TimingConfig,
  TimingPreset,
  toQueuedAction,
  WARRIOR_CLASS,
} from '@game/shared';
import { decideBotAction } from './bot.js';

export interface PlayerTransport {
  readonly readyState: number;
  send(data: string): void;
}

const SOCKET_OPEN = 1;

const OPPOSITE: Record<Direction, Direction> = { N: 'S', S: 'N', E: 'W', W: 'E' };

const STARTING_SPAWNS: Array<{ pos: { x: number; y: number }; facing: Direction }> = [
  { pos: { x: 1, y: 3 }, facing: 'E' },
  { pos: { x: 5, y: 3 }, facing: 'W' },
  { pos: { x: 3, y: 1 }, facing: 'S' },
  { pos: { x: 3, y: 5 }, facing: 'N' },
  { pos: { x: 1, y: 1 }, facing: 'E' },
  { pos: { x: 5, y: 5 }, facing: 'W' },
  { pos: { x: 5, y: 1 }, facing: 'W' },
  { pos: { x: 1, y: 5 }, facing: 'E' },
  { pos: { x: 2, y: 1 }, facing: 'S' },
  { pos: { x: 4, y: 5 }, facing: 'N' },
  { pos: { x: 1, y: 2 }, facing: 'E' },
  { pos: { x: 5, y: 4 }, facing: 'W' },
];

export class GameRoom {
  public roomCode: string;
  public gridWidth = 7;
  public gridHeight = 7;
  public phase: PhaseType = 'waiting';
  public cycleNumber = 0;
  public timing: TimingConfig = { ...TIMING_PRESETS.normal };

  private combatants: Record<string, Combatant> = {};
  private playerSockets: Map<string, PlayerTransport> = new Map();
  private playerRttMs: Map<string, number> = new Map();
  private queuedActions: Record<string, QueuedAction> = {};
  private lockedInPlayers: Set<string> = new Set();
  private humanCommitted: Set<string> = new Set();
  /** The Warrior who asked for each Training Dummy, so it stands next to them. */
  private dummyRequesters: Map<string, string> = new Map();

  private planningStartTime = 0;
  private hardDeadlineAt = 0;
  private hardDeadlineTimeout: NodeJS.Timeout | null = null;
  private earlyResolveTimeout: NodeJS.Timeout | null = null;
  private resolutionTimeout: NodeJS.Timeout | null = null;

  private winnerId: string | undefined = undefined;
  private isResolving = false;

  constructor(roomCode: string) {
    this.roomCode = roomCode;
  }

  private findFreeSpawn(
    preferred: Array<{ pos: { x: number; y: number }; facing: Direction }>,
    occupied: Set<string>
  ): { pos: { x: number; y: number }; facing: Direction } {
    for (const candidate of preferred) {
      const key = `${candidate.pos.x},${candidate.pos.y}`;
      if (!occupied.has(key)) {
        return { pos: { ...candidate.pos }, facing: candidate.facing };
      }
    }
    for (let y = 0; y < this.gridHeight; y++) {
      for (let x = 0; x < this.gridWidth; x++) {
        const key = `${x},${y}`;
        if (!occupied.has(key)) {
          return { pos: { x, y }, facing: 'E' };
        }
      }
    }
    return { pos: { x: 0, y: 0 }, facing: 'E' };
  }

  /**
   * A free tile next to the requesting Warrior, the one their Facing points at first,
   * with the Training Dummy facing back at them. Undefined if the requester is gone or boxed in.
   */
  private spawnBesideRequester(
    requesterId: string | undefined,
    occupied: Set<string>
  ): { pos: { x: number; y: number }; facing: Direction } | undefined {
    const requester = requesterId ? this.combatants[requesterId] : undefined;
    if (!requester) return undefined;

    const sides: Direction[] = [requester.facing, 'N', 'E', 'S', 'W'];
    for (const side of sides) {
      const pos = getNeighbor(requester.position, side);
      if (!isWithinBounds(pos, this.gridWidth, this.gridHeight)) continue;
      if (occupied.has(`${pos.x},${pos.y}`)) continue;
      return { pos, facing: OPPOSITE[side] };
    }
    return undefined;
  }

  public recordPlayerRtt(playerId: string, rttMs: number): void {
    const sample = Math.max(0, Math.min(1000, rttMs));
    const prev = this.playerRttMs.get(playerId);
    const next = prev === undefined ? sample : prev * 0.7 + sample * 0.3;
    this.playerRttMs.set(playerId, next);

    // If a high-RTT measurement arrives during an active planning window, extend hard deadline fairly
    if (this.phase === 'planning' && !this.isResolving) {
      const newHardDeadline =
        this.planningStartTime + this.timing.maxPlanningMs + this.computeRoomGraceMs();
      if (newHardDeadline > this.hardDeadlineAt) {
        this.hardDeadlineAt = newHardDeadline;
        if (this.hardDeadlineTimeout) {
          clearTimeout(this.hardDeadlineTimeout);
        }
        const remaining = Math.max(0, this.hardDeadlineAt - Date.now());
        this.hardDeadlineTimeout = setTimeout(() => this.executeResolution(), remaining);
      }
    }
  }

  public getPlayerRtt(playerId: string): number {
    return Math.round(this.playerRttMs.get(playerId) ?? 0);
  }

  public setTimingPreset(preset: TimingPreset): void {
    this.timing = { ...TIMING_PRESETS[preset] };
    this.syncState();
  }

  private computePlayerGraceMs(playerId: string): number {
    const rtt = this.playerRttMs.get(playerId) ?? 0;
    return Math.min(
      this.timing.maxLagGraceMs,
      Math.ceil(rtt + this.timing.jitterMarginMs)
    );
  }

  private computeRoomGraceMs(): number {
    let maxAliveHumanRtt = 0;
    for (const c of Object.values(this.combatants)) {
      if (!c.isBot && c.isAlive) {
        const rtt = this.playerRttMs.get(c.id) ?? 0;
        if (rtt > maxAliveHumanRtt) {
          maxAliveHumanRtt = rtt;
        }
      }
    }
    return Math.min(
      this.timing.maxLagGraceMs,
      Math.ceil(maxAliveHumanRtt + this.timing.jitterMarginMs)
    );
  }

  public addPlayer(socket: PlayerTransport, playerName: string): string {
    const playerId = `player_${Math.random().toString(36).substring(2, 7)}`;
    this.playerSockets.set(playerId, socket);

    const occupied = new Set(
      Object.values(this.combatants).map((c) => `${c.position.x},${c.position.y}`)
    );
    const existingCount = Object.keys(this.combatants).length;
    const spawn = this.findFreeSpawn(STARTING_SPAWNS, occupied);

    const combatant: Combatant = {
      id: playerId,
      name: playerName || `Warrior ${existingCount + 1}`,
      classId: WARRIOR_CLASS.id,
      position: spawn.pos,
      facing: spawn.facing,
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      weight: WARRIOR_CLASS.baseWeight,
      isAlive: true,
      stagger: 0,
      isBot: false,
    };
    this.combatants[playerId] = combatant;

    // Give a newly joined player breathing room if a planning phase is already underway
    if (this.phase === 'planning' && this.earlyResolveTimeout) {
      clearTimeout(this.earlyResolveTimeout);
      this.earlyResolveTimeout = null;
    }

    this.broadcast({
      type: 'player_joined',
      playerId,
      name: combatant.name,
    });

    this.syncState();

    // Auto-start if at least 1 combatant and waiting (supports solo practice)
    if (Object.keys(this.combatants).length >= 1 && this.phase === 'waiting') {
      this.startRound();
    }

    return playerId;
  }

  /** `requesterId` is the Warrior who asked; a Training Dummy is placed next to them. */
  public addBot(isDummy = false, requesterId?: string): string {
    const botId = `bot_${Math.random().toString(36).substring(2, 7)}`;
    const botNum = Object.values(this.combatants).filter((c) => c.isBot).length + 1;

    const occupied = new Set(
      Object.values(this.combatants).map((c) => `${c.position.x},${c.position.y}`)
    );
    const candidateSpawns: Array<{ pos: { x: number; y: number }; facing: Direction }> = isDummy
      ? [
          { pos: { x: 2, y: 3 }, facing: 'W' },
          { pos: { x: 3, y: 3 }, facing: 'W' },
          { pos: { x: 1, y: 4 }, facing: 'N' },
          { pos: { x: 1, y: 2 }, facing: 'S' },
          { pos: { x: 5, y: 3 }, facing: 'W' },
          ...STARTING_SPAWNS,
        ]
      : [
          { pos: { x: 5, y: 3 }, facing: 'W' },
          { pos: { x: 5, y: 5 }, facing: 'W' },
          { pos: { x: 3, y: 5 }, facing: 'N' },
          { pos: { x: 3, y: 1 }, facing: 'S' },
          { pos: { x: 1, y: 5 }, facing: 'E' },
          ...STARTING_SPAWNS,
        ];
    const spawn =
      (isDummy ? this.spawnBesideRequester(requesterId, occupied) : undefined) ??
      this.findFreeSpawn(candidateSpawns, occupied);

    const botCombatant: Combatant = {
      id: botId,
      name: isDummy ? `Training Dummy ${botNum}` : `Sparring Bot ${botNum}`,
      classId: WARRIOR_CLASS.id,
      position: spawn.pos,
      facing: spawn.facing,
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      weight: WARRIOR_CLASS.baseWeight,
      isAlive: true,
      stagger: 0,
      isBot: true,
      isDummy,
    };
    this.combatants[botId] = botCombatant;
    if (isDummy && requesterId) {
      this.dummyRequesters.set(botId, requesterId);
    }

    if (this.phase === 'planning') {
      this.lockInBot(botCombatant);
    }

    this.syncState();

    if (this.phase === 'waiting') {
      this.startRound();
    }

    return botId;
  }

  public removePlayer(playerId: string) {
    this.playerSockets.delete(playerId);
    this.playerRttMs.delete(playerId);
    delete this.combatants[playerId];
    delete this.queuedActions[playerId];
    this.lockedInPlayers.delete(playerId);
    this.humanCommitted.delete(playerId);

    this.broadcast({ type: 'player_left', playerId });
    this.syncState();

    const hasHumans = Object.values(this.combatants).some((c) => !c.isBot);
    if (!hasHumans && this.phase !== 'waiting') {
      this.clearAllTimers();
      this.isResolving = false;
      this.phase = 'waiting';
      this.combatants = {};
      this.dummyRequesters.clear();
      this.queuedActions = {};
      this.lockedInPlayers.clear();
      this.humanCommitted.clear();
      this.syncState();
      return;
    }

    if (this.phase === 'planning' && !this.isResolving) {
      this.maybeScheduleEarlyResolution(Date.now());
    }
  }

  public handleLockIn(playerId: string, action: QueuedAction) {
    if (this.phase !== 'planning' || this.isResolving) return;

    const combatant = this.combatants[playerId];
    if (!combatant || !combatant.isAlive || combatant.isBot) return;

    const now = Date.now();
    const playerDeadline =
      this.planningStartTime +
      this.timing.maxPlanningMs +
      this.computePlayerGraceMs(playerId);

    if (now > playerDeadline) {
      return; // Late packet past this player's fair deadline
    }

    if (!this.lockIn(playerId, action)) return;
    this.humanCommitted.add(playerId);

    this.maybeScheduleEarlyResolution(now);
  }

  public handleCancel(playerId: string) {
    if (this.phase !== 'planning' || this.isResolving) return;

    delete this.queuedActions[playerId];
    this.lockedInPlayers.delete(playerId);
    this.humanCommitted.delete(playerId);

    if (this.earlyResolveTimeout) {
      clearTimeout(this.earlyResolveTimeout);
      this.earlyResolveTimeout = null;
    }
  }

  private maybeScheduleEarlyResolution(now: number) {
    const aliveHumans = Object.values(this.combatants).filter(
      (c) => !c.isBot && c.isAlive
    );
    if (aliveHumans.length === 0) return;

    const allHumansCommitted = aliveHumans.every((c) =>
      this.humanCommitted.has(c.id)
    );
    if (!allHumansCommitted) return;

    if (this.earlyResolveTimeout) {
      clearTimeout(this.earlyResolveTimeout);
      this.earlyResolveTimeout = null;
    }

    const fireAt = Math.max(
      this.planningStartTime + this.timing.minPlanningMs,
      now + this.timing.earlySettleMs
    );

    if (fireAt < this.hardDeadlineAt) {
      const delay = Math.max(0, fireAt - now);
      this.earlyResolveTimeout = setTimeout(() => {
        this.executeResolution();
      }, delay);
    }
  }

  /**
   * Records a combatant's Lock-In if it is legal. A rejected one is logged and leaves the
   * combatant's previous Lock-In for this Combat Cycle, or Hold if there was none.
   * Returns whether it was accepted.
   */
  private lockIn(combatantId: string, action: QueuedAction): boolean {
    const combatant = this.combatants[combatantId];
    if (!combatant) return false;

    const result = this.checkLockIn(combatant, action);
    if (!result.accepted) {
      console.warn(
        `[Room ${this.roomCode}] Rejected Lock-In from ${combatantId} (${action.actionId}): ${result.reason}`
      );
      return false;
    }
    this.queuedActions[combatantId] = toQueuedAction(combatantId, result.action);
    this.lockedInPlayers.add(combatantId);
    return true;
  }

  /** On the wire every Action except Hold names its direction; the server never fills one in. */
  private checkLockIn(
    combatant: Combatant,
    action: QueuedAction
  ): NormalizedAction | { accepted: false; reason: 'missing_direction' } {
    const choice: ActionChoice = action;
    if (choice.actionId !== HOLD.actionId && choice.direction === undefined) {
      return { accepted: false, reason: 'missing_direction' };
    }
    return normalizeAction(combatant, choice, { width: this.gridWidth, height: this.gridHeight });
  }

  /** A Training Dummy always Holds; a Sparring Bot decides, through the same checks as a player. */
  private lockInBot(bot: Combatant) {
    this.lockIn(
      bot.id,
      bot.isDummy
        ? { combatantId: bot.id, actionId: 'hold' }
        : decideBotAction(bot, this.combatants)
    );
  }

  public startRound() {
    this.clearAllTimers();
    this.isResolving = false;
    this.phase = 'planning';
    this.cycleNumber = 1;
    this.winnerId = undefined;
    this.queuedActions = {};
    this.lockedInPlayers.clear();
    this.humanCommitted.clear();

    const occupied = new Set<string>();
    const allCombatants = Object.values(this.combatants);
    const nonDummies = allCombatants.filter((c) => !c.isDummy);
    const dummies = allCombatants.filter((c) => c.isDummy);

    // Reset health, status, and non-overlapping spawns
    for (const [i, c] of nonDummies.entries()) {
      c.health = c.maxHealth;
      c.isAlive = true;
      c.stagger = 0;

      const slot = STARTING_SPAWNS[i];
      const preferred = slot ? [slot, ...STARTING_SPAWNS] : STARTING_SPAWNS;
      const spawn = this.findFreeSpawn(preferred, occupied);
      occupied.add(`${spawn.pos.x},${spawn.pos.y}`);
      c.position = spawn.pos;
      c.facing = spawn.facing;
    }

    for (const c of dummies) {
      c.health = c.maxHealth;
      c.isAlive = true;
      c.stagger = 0;

      const preferred: Array<{ pos: { x: number; y: number }; facing: Direction }> = [
        { pos: { x: 2, y: 3 }, facing: 'W' },
        { pos: { x: 3, y: 3 }, facing: 'W' },
        ...STARTING_SPAWNS,
      ];
      const spawn =
        this.spawnBesideRequester(this.dummyRequesters.get(c.id), occupied) ??
        this.findFreeSpawn(preferred, occupied);
      occupied.add(`${spawn.pos.x},${spawn.pos.y}`);
      c.position = spawn.pos;
      c.facing = spawn.facing;
    }

    this.startPlanningTimer();
  }

  private startPlanningTimer() {
    this.clearAllTimers();
    this.isResolving = false;
    this.phase = 'planning';
    this.planningStartTime = Date.now();
    this.queuedActions = {};
    this.lockedInPlayers.clear();
    this.humanCommitted.clear();

    // Pre-decide bot actions (bots never block human early resolution)
    for (const combatant of Object.values(this.combatants)) {
      if (combatant.isBot && combatant.isAlive) {
        this.lockInBot(combatant);
      }
    }

    const graceMs = this.computeRoomGraceMs();
    this.hardDeadlineAt = this.planningStartTime + this.timing.maxPlanningMs + graceMs;

    this.broadcast({
      type: 'phase_change',
      phase: 'planning',
      durationSeconds: this.timing.maxPlanningMs / 1000,
      minDurationSeconds: this.timing.minPlanningMs / 1000,
      cycleNumber: this.cycleNumber,
      serverTime: this.planningStartTime,
    });
    this.syncState();

    this.hardDeadlineTimeout = setTimeout(() => {
      this.executeResolution();
    }, this.timing.maxPlanningMs + graceMs);
  }

  private executeResolution() {
    if (this.isResolving) return;
    this.isResolving = true;
    this.clearAllTimers();

    this.phase = 'resolution';

    // Execute deterministic resolution pipeline; anyone without a Lock-In Holds
    const result = resolveCombatCycle(
      this.cycleNumber,
      this.combatants,
      this.queuedActions,
      this.gridWidth,
      this.gridHeight
    );

    this.combatants = result.updatedCombatants;
    this.winnerId = result.winnerId;

    this.broadcast({
      type: 'phase_change',
      phase: 'resolution',
      durationSeconds: this.timing.resolutionMs / 1000,
      cycleNumber: this.cycleNumber,
      serverTime: Date.now(),
    });

    // Broadcast events without an immediate post-resolution state_sync so HP/status isn't spoiled before impact frames
    this.broadcast({
      type: 'resolution_results',
      results: result,
    });

    const totalCombatants = Object.keys(this.combatants).length;
    const aliveCombatants = Object.values(this.combatants).filter((c) => c.isAlive);
    const isRoundOver =
      totalCombatants > 1
        ? this.winnerId !== undefined || aliveCombatants.length <= 1
        : aliveCombatants.length === 0;

    this.resolutionTimeout = setTimeout(() => {
      if (isRoundOver) {
        this.phase = 'round_over';
        this.isResolving = false;
        this.syncState();
        return;
      }

      this.cycleNumber += 1;
      this.startPlanningTimer();
    }, this.timing.resolutionMs);
  }

  private clearAllTimers() {
    if (this.hardDeadlineTimeout) {
      clearTimeout(this.hardDeadlineTimeout);
      this.hardDeadlineTimeout = null;
    }
    if (this.earlyResolveTimeout) {
      clearTimeout(this.earlyResolveTimeout);
      this.earlyResolveTimeout = null;
    }
    if (this.resolutionTimeout) {
      clearTimeout(this.resolutionTimeout);
      this.resolutionTimeout = null;
    }
  }

  public getGameState(): GameState {
    const remainingSeconds =
      this.phase === 'planning'
        ? Math.min(
            this.timing.maxPlanningMs / 1000,
            Math.max(0, (this.hardDeadlineAt - Date.now()) / 1000)
          )
        : this.phase === 'resolution'
        ? this.timing.resolutionMs / 1000
        : 0;

    return {
      roomCode: this.roomCode,
      phase: this.phase,
      cycleNumber: this.cycleNumber,
      phaseTimeRemaining: remainingSeconds,
      gridWidth: this.gridWidth,
      gridHeight: this.gridHeight,
      combatants: this.combatants,
      lockedInPlayers: Array.from(this.lockedInPlayers),
      recentEvents: [],
      timingConfig: { ...this.timing },
      winnerId: this.winnerId,
    };
  }

  public syncState() {
    this.broadcast({
      type: 'state_sync',
      state: this.getGameState(),
    });
  }

  public broadcast(msg: ServerMessage) {
    const payload = JSON.stringify(msg);
    for (const socket of this.playerSockets.values()) {
      if (socket.readyState === SOCKET_OPEN) {
        socket.send(payload);
      }
    }
  }
}
