import {
  ActionChoice,
  COMBAT_CYCLE_MS,
  Combatant,
  CombatCycleResult,
  Direction,
  GameState,
  getNeighbor,
  HOLD,
  isWithinBounds,
  normalizeAction,
  NormalizedAction,
  PhaseType,
  planningCountdownMs,
  QueuedAction,
  resolveCombatCycle,
  ServerMessage,
  toQueuedAction,
  WARRIOR_CLASS,
} from '@game/shared';
import { decideBotAction } from './bot.js';
import { Clock, realClock } from './clock.js';
import { Random } from './random.js';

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

  private combatants: Record<string, Combatant> = {};
  private playerSockets: Map<string, PlayerTransport> = new Map();
  private playerRttMs: Map<string, number> = new Map();
  private queuedActions: Record<string, QueuedAction> = {};
  private lockedInPlayers: Set<string> = new Set();
  /** The Warrior who asked for each Training Dummy, so it stands next to them. */
  private dummyRequesters: Map<string, string> = new Map();

  private readonly clock: Clock;
  private readonly random: Random;

  /** When the current Combat Cycle resolves, on the room's clock. */
  private resolveAt = 0;
  private cancelResolve: (() => void) | null = null;

  private winnerId: string | undefined = undefined;

  /** Runs on real time and real randomness unless told otherwise. */
  constructor(roomCode: string, options: { clock?: Clock; random?: Random } = {}) {
    this.roomCode = roomCode;
    this.clock = options.clock ?? realClock;
    this.random = options.random ?? Math.random;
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
  }

  public getPlayerRtt(playerId: string): number {
    return Math.round(this.playerRttMs.get(playerId) ?? 0);
  }

  public addPlayer(socket: PlayerTransport, playerName: string): string {
    const playerId = `player_${this.random().toString(36).substring(2, 7)}`;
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

    this.broadcast({
      type: 'player_joined',
      playerId,
      name: combatant.name,
    });

    this.syncState();
    if (this.phase === 'planning') {
      this.sendCycleStart(playerId, socket);
    }

    // Auto-start if at least 1 combatant and waiting (supports solo practice)
    if (Object.keys(this.combatants).length >= 1 && this.phase === 'waiting') {
      this.startRound();
    }

    return playerId;
  }

  /** `requesterId` is the Warrior who asked; a Training Dummy is placed next to them. */
  public addBot(isDummy = false, requesterId?: string): string {
    const botId = `bot_${this.random().toString(36).substring(2, 7)}`;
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

    this.broadcast({ type: 'player_left', playerId });
    this.syncState();

    const hasHumans = Object.values(this.combatants).some((c) => !c.isBot);
    if (!hasHumans && this.phase !== 'waiting') {
      this.stopCycles();
      this.phase = 'waiting';
      this.combatants = {};
      this.dummyRequesters.clear();
      this.queuedActions = {};
      this.lockedInPlayers.clear();
      this.syncState();
    }
  }

  /** The newest Plan that arrives before the server resolves counts (ADR 0010). */
  public handleLockIn(playerId: string, cycleNumber: number, action: QueuedAction) {
    if (!this.isCurrentCycle(cycleNumber)) return;

    const combatant = this.combatants[playerId];
    if (!combatant || !combatant.isAlive || combatant.isBot) return;

    this.lockIn(playerId, action);
  }

  public handleCancel(playerId: string, cycleNumber: number) {
    if (!this.isCurrentCycle(cycleNumber)) return;

    delete this.queuedActions[playerId];
    this.lockedInPlayers.delete(playerId);
  }

  /** Whether a message for this Combat Cycle still counts; one that has resolved never does. */
  private isCurrentCycle(cycleNumber: number): boolean {
    return this.phase === 'planning' && cycleNumber === this.cycleNumber;
  }

  /**
   * Records a combatant's Lock-In if it is legal. A rejected one is logged and leaves the
   * combatant's previous Lock-In for this Combat Cycle, or Hold if there was none.
   */
  private lockIn(combatantId: string, action: QueuedAction): void {
    const combatant = this.combatants[combatantId];
    if (!combatant) return;

    const result = this.checkLockIn(combatant, action);
    if (!result.accepted) {
      console.warn(
        `[Room ${this.roomCode}] Rejected Lock-In from ${combatantId} (${action.actionId}): ${result.reason}`
      );
      return;
    }
    this.queuedActions[combatantId] = toQueuedAction(combatantId, result.action);
    this.lockedInPlayers.add(combatantId);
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
        : decideBotAction(bot, this.combatants, this.random)
    );
  }

  public startRound() {
    this.stopCycles();
    this.phase = 'planning';
    this.cycleNumber = 1;
    this.winnerId = undefined;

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

    this.syncState();
    this.startCycle(this.clock.now());
  }

  /**
   * Starts a Combat Cycle that was due at `dueAt`. The timer that got us here fires a little
   * off; counting from when it was due keeps those delays from adding up.
   */
  private startCycle(dueAt: number, outcome?: CombatCycleResult) {
    this.queuedActions = {};
    this.lockedInPlayers.clear();
    for (const combatant of Object.values(this.combatants)) {
      if (combatant.isBot && combatant.isAlive) {
        this.lockInBot(combatant);
      }
    }

    // After a stall of whole Combat Cycles (e.g. the machine slept), skip the missed ones
    // instead of resolving them in a burst nobody can plan for.
    const now = this.clock.now();
    const missedCycles = Math.max(0, Math.floor((now - dueAt) / COMBAT_CYCLE_MS));
    this.resolveAt = dueAt + (missedCycles + 1) * COMBAT_CYCLE_MS;
    this.cancelResolve = this.clock.runAt(this.resolveAt, () => this.resolveCycle());

    for (const [playerId, socket] of this.playerSockets) {
      this.sendCycleStart(playerId, socket, outcome);
    }
  }

  /** Each player gets their own countdown, so a lagging player pays for their own lag only. */
  private sendCycleStart(playerId: string, socket: PlayerTransport, outcome?: CombatCycleResult) {
    const rttMs = this.playerRttMs.get(playerId) ?? 0;
    this.send(socket, {
      type: 'cycle_start',
      cycleNumber: this.cycleNumber,
      countdownMs: planningCountdownMs(this.resolveAt - this.clock.now(), rttMs),
      outcome,
    });
  }

  private resolveCycle() {
    // Deterministic; anyone without a Plan Holds
    const outcome = resolveCombatCycle(
      this.cycleNumber,
      this.combatants,
      this.queuedActions,
      this.gridWidth,
      this.gridHeight
    );
    this.combatants = outcome.updatedCombatants;
    this.winnerId = outcome.winnerId;

    if (this.isRoundOver()) {
      this.phase = 'round_over';
      this.broadcast({ type: 'round_over', outcome });
      return;
    }

    this.cycleNumber += 1;
    this.startCycle(this.resolveAt, outcome);
  }

  private isRoundOver(): boolean {
    const all = Object.values(this.combatants);
    const alive = all.filter((c) => c.isAlive);
    return all.length > 1
      ? this.winnerId !== undefined || alive.length <= 1
      : alive.length === 0;
  }

  private stopCycles() {
    this.cancelResolve?.();
    this.cancelResolve = null;
  }

  public getGameState(): GameState {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      cycleNumber: this.cycleNumber,
      gridWidth: this.gridWidth,
      gridHeight: this.gridHeight,
      combatants: this.combatants,
      lockedInPlayers: Array.from(this.lockedInPlayers),
      recentEvents: [],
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
    for (const socket of this.playerSockets.values()) {
      this.send(socket, msg);
    }
  }

  private send(socket: PlayerTransport, msg: ServerMessage) {
    if (socket.readyState === SOCKET_OPEN) {
      socket.send(JSON.stringify(msg));
    }
  }
}
