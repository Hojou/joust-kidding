import {
  Combatant,
  Direction,
  GameState,
  PhaseType,
  QueuedAction,
  resolveTurn,
  ServerMessage,
  TIMING_PRESETS,
  TimingConfig,
  TimingPreset,
  WARRIOR_CLASS,
} from '@game/shared';
import { decideBotAction } from './bot.js';

export interface PlayerTransport {
  readonly readyState: number;
  send(data: string): void;
}

const SOCKET_OPEN = 1;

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
  public turnNumber = 0;
  public timing: TimingConfig = { ...TIMING_PRESETS.normal };

  private combatants: Record<string, Combatant> = {};
  private playerSockets: Map<string, PlayerTransport> = new Map();
  private playerRttMs: Map<string, number> = new Map();
  private queuedActions: Record<string, QueuedAction> = {};
  private lockedInPlayers: Set<string> = new Set();
  private humanCommitted: Set<string> = new Set();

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

  public recordPlayerRtt(playerId: string, rttMs: number): void {
    const sample = Math.max(0, Math.min(1000, rttMs));
    const prev = this.playerRttMs.get(playerId);
    const next = prev === undefined ? sample : prev * 0.7 + sample * 0.3;
    this.playerRttMs.set(playerId, next);

    // If a high-RTT measurement arrives during an active planning window, extend hard deadline fairly
    if (this.phase === 'planning' && !this.isResolving) {
      const newHardDeadline = this.planningStartTime + this.timing.maxPlanningMs + this.computeRoomGraceMs();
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
    const nextConfig = TIMING_PRESETS[preset];
    if (!nextConfig) return;
    this.timing = { ...nextConfig };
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

    this.combatants[playerId] = {
      id: playerId,
      name: playerName || `Warrior ${existingCount + 1}`,
      classId: WARRIOR_CLASS.id,
      position: spawn.pos,
      facing: spawn.facing,
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      pushPower: WARRIOR_CLASS.basePushPower,
      isAlive: true,
      isBot: false,
    };

    // Give a newly joined player breathing room if a planning phase is already underway
    if (this.phase === 'planning' && this.earlyResolveTimeout) {
      clearTimeout(this.earlyResolveTimeout);
      this.earlyResolveTimeout = null;
    }

    this.broadcast({
      type: 'player_joined',
      playerId,
      name: this.combatants[playerId].name,
    });

    this.syncState();

    // Auto-start if at least 1 combatant and waiting (supports solo practice)
    if (Object.keys(this.combatants).length >= 1 && this.phase === 'waiting') {
      this.startRound();
    }

    return playerId;
  }

  public addBot(isDummy = false): string {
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
    const spawn = this.findFreeSpawn(candidateSpawns, occupied);

    this.combatants[botId] = {
      id: botId,
      name: isDummy ? `Training Dummy ${botNum}` : `Sparring Bot ${botNum}`,
      classId: WARRIOR_CLASS.id,
      position: spawn.pos,
      facing: spawn.facing,
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      pushPower: WARRIOR_CLASS.basePushPower,
      isAlive: true,
      isBot: true,
      isDummy,
    };

    if (this.phase === 'planning') {
      this.queuedActions[botId] = isDummy
        ? { combatantId: botId, actionId: 'step', direction: 'STAY' }
        : decideBotAction(
            this.combatants[botId],
            this.combatants,
            this.gridWidth,
            this.gridHeight
          );
      this.lockedInPlayers.add(botId);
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

    this.queuedActions[playerId] = {
      ...action,
      combatantId: playerId,
    };
    this.lockedInPlayers.add(playerId);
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

  public startRound() {
    this.clearAllTimers();
    this.isResolving = false;
    this.phase = 'planning';
    this.turnNumber = 1;
    this.winnerId = undefined;
    this.queuedActions = {};
    this.lockedInPlayers.clear();
    this.humanCommitted.clear();

    const occupied = new Set<string>();
    const allCombatants = Object.values(this.combatants);
    const nonDummies = allCombatants.filter((c) => !c.isDummy);
    const dummies = allCombatants.filter((c) => c.isDummy);

    // Reset health, status, and non-overlapping spawns
    for (let i = 0; i < nonDummies.length; i++) {
      const c = nonDummies[i];
      c.health = c.maxHealth;
      c.isAlive = true;
      c.hasAdvantage = false;
      c.isStaggered = false;
      c.advantageBonus = undefined;
      c.staggerPenalty = undefined;

      const preferred =
        i < STARTING_SPAWNS.length ? [STARTING_SPAWNS[i], ...STARTING_SPAWNS] : STARTING_SPAWNS;
      const spawn = this.findFreeSpawn(preferred, occupied);
      occupied.add(`${spawn.pos.x},${spawn.pos.y}`);
      c.position = spawn.pos;
      c.facing = spawn.facing;
    }

    for (const c of dummies) {
      c.health = c.maxHealth;
      c.isAlive = true;
      c.hasAdvantage = false;
      c.isStaggered = false;
      c.advantageBonus = undefined;
      c.staggerPenalty = undefined;

      const preferred: Array<{ pos: { x: number; y: number }; facing: Direction }> = [
        { pos: { x: 2, y: 3 }, facing: 'W' },
        { pos: { x: 3, y: 3 }, facing: 'W' },
        ...STARTING_SPAWNS,
      ];
      const spawn = this.findFreeSpawn(preferred, occupied);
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
        this.queuedActions[combatant.id] = combatant.isDummy
          ? { combatantId: combatant.id, actionId: 'step', direction: 'STAY' }
          : decideBotAction(
              combatant,
              this.combatants,
              this.gridWidth,
              this.gridHeight
            );
        this.lockedInPlayers.add(combatant.id);
      }
    }

    const graceMs = this.computeRoomGraceMs();
    this.hardDeadlineAt = this.planningStartTime + this.timing.maxPlanningMs + graceMs;

    this.broadcast({
      type: 'phase_change',
      phase: 'planning',
      durationSeconds: this.timing.maxPlanningMs / 1000,
      minDurationSeconds: this.timing.minPlanningMs / 1000,
      turnNumber: this.turnNumber,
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

    // Fill missing actions with STAY
    for (const c of Object.values(this.combatants)) {
      if (c.isAlive && !this.queuedActions[c.id]) {
        this.queuedActions[c.id] = {
          combatantId: c.id,
          actionId: 'step',
          direction: 'STAY',
        };
      }
    }

    // Execute deterministic resolution pipeline
    const result = resolveTurn(
      this.turnNumber,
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
      turnNumber: this.turnNumber,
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

      this.turnNumber += 1;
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
      turnNumber: this.turnNumber,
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
