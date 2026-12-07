import {
  ActionChoice,
  Combatant,
  GameState,
  HOLD,
  normalizeAction,
  NormalizedAction,
  PhaseType,
  QueuedAction,
  resolveTurn,
  ServerMessage,
  toQueuedAction,
  WARRIOR_CLASS,
} from '@game/shared';
import { WebSocket } from 'ws';
import { decideBotAction } from './bot.js';

export class GameRoom {
  public roomCode: string;
  public gridWidth = 7;
  public gridHeight = 7;
  public phase: PhaseType = 'waiting';
  public turnNumber = 0;
  public phaseTimeRemaining = 3;

  private combatants: Record<string, Combatant> = {};
  private playerSockets: Map<string, WebSocket> = new Map();
  private queuedActions: Record<string, QueuedAction> = {};
  private lockedInPlayers: Set<string> = new Set();
  private timerInterval: NodeJS.Timeout | null = null;
  private phaseTimeout: NodeJS.Timeout | null = null;
  private winnerId: string | undefined = undefined;
  private isResolving = false;

  constructor(roomCode: string) {
    this.roomCode = roomCode;
  }

  public addPlayer(socket: WebSocket, playerName: string): string {
    const playerId = `player_${Math.random().toString(36).substring(2, 7)}`;
    this.playerSockets.set(playerId, socket);

    // Initial position on opposite sides
    const existingCount = Object.keys(this.combatants).length;
    const initialPos =
      existingCount === 0
        ? { x: 1, y: 3 }
        : existingCount === 1
        ? { x: 5, y: 3 }
        : { x: Math.floor(Math.random() * 5) + 1, y: Math.floor(Math.random() * 5) + 1 };

    this.combatants[playerId] = {
      id: playerId,
      name: playerName || `Warrior ${existingCount + 1}`,
      classId: WARRIOR_CLASS.id,
      position: initialPos,
      facing: existingCount === 0 ? 'E' : 'W',
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      pushPower: WARRIOR_CLASS.basePushPower,
      isAlive: true,
      stagger: 0,
      isBot: false,
    };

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

    // Pick a spawn location not occupied by an existing combatant
    const occupied = new Set(
      Object.values(this.combatants).map((c) => `${c.position.x},${c.position.y}`)
    );
    // If it's a dummy, prioritize spawning adjacent or close to player (x: 2, y: 3) for immediate testing
    const candidateSpawns = isDummy
      ? [
          { x: 2, y: 3 },
          { x: 3, y: 3 },
          { x: 1, y: 4 },
          { x: 1, y: 2 },
          { x: 5, y: 3 },
        ]
      : [
          { x: 5, y: 3 },
          { x: 5, y: 5 },
          { x: 3, y: 5 },
          { x: 3, y: 1 },
          { x: 1, y: 5 },
        ];
    const spawnPos = candidateSpawns.find((s) => !occupied.has(`${s.x},${s.y}`)) || { x: 5, y: 3 };

    this.combatants[botId] = {
      id: botId,
      name: isDummy ? `Training Dummy ${botNum}` : `Sparring Bot ${botNum}`,
      classId: WARRIOR_CLASS.id,
      position: spawnPos,
      facing: 'W',
      health: WARRIOR_CLASS.maxHealth,
      maxHealth: WARRIOR_CLASS.maxHealth,
      pushPower: WARRIOR_CLASS.basePushPower,
      isAlive: true,
      stagger: 0,
      isBot: true,
      isDummy,
    };

    if (this.phase === 'planning') {
      this.lockInBot(this.combatants[botId]);
    }

    this.syncState();

    if (this.phase === 'waiting') {
      this.startRound();
    }

    return botId;
  }

  public removePlayer(playerId: string) {
    this.playerSockets.delete(playerId);
    delete this.combatants[playerId];
    delete this.queuedActions[playerId];
    this.lockedInPlayers.delete(playerId);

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
      this.syncState();
    }
  }

  public handleLockIn(playerId: string, action: QueuedAction) {
    if (this.phase !== 'planning' || this.isResolving) return;
    this.lockIn(playerId, action);

    this.syncState();
    // Fixed 3.0s countdown: do not fast-forward early, letting the steady rhythm play out
  }

  /**
   * Records a combatant's Lock-In if it is legal. A rejected one is logged and leaves the
   * combatant's previous Lock-In for this Combat Cycle, or Hold if there was none.
   */
  private lockIn(combatantId: string, action: QueuedAction) {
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
        : decideBotAction(bot, this.combatants)
    );
  }

  public startRound() {
    this.clearAllTimers();
    this.isResolving = false;
    this.phase = 'planning';
    this.turnNumber = 1;
    this.phaseTimeRemaining = 3;
    this.winnerId = undefined;
    this.queuedActions = {};
    this.lockedInPlayers.clear();

    // Reset health and status
    const STARTING_SPAWNS: Array<{ pos: { x: number; y: number }; facing: 'N' | 'S' | 'E' | 'W' }> = [
      { pos: { x: 1, y: 3 }, facing: 'E' },
      { pos: { x: 5, y: 3 }, facing: 'W' },
      { pos: { x: 3, y: 1 }, facing: 'S' },
      { pos: { x: 3, y: 5 }, facing: 'N' },
    ];

    for (const [i, c] of Object.values(this.combatants).entries()) {
      c.health = c.maxHealth;
      c.isAlive = true;
      c.stagger = 0;
      const spawn = c.isDummy
        ? { pos: { x: 2, y: 3 }, facing: 'W' as const }
        : (STARTING_SPAWNS[i] || {
            pos: { x: Math.min(this.gridWidth - 1, i + 1), y: 3 },
            facing: 'E' as const,
          });
      c.position = { ...spawn.pos };
      c.facing = spawn.facing;
    }

    this.startPlanningTimer();
    this.syncState();
  }

  private startPlanningTimer() {
    this.clearAllTimers();
    this.isResolving = false;
    this.phase = 'planning';
    this.phaseTimeRemaining = 3;
    this.queuedActions = {};
    this.lockedInPlayers.clear();

    // Pre-decide bot actions
    for (const combatant of Object.values(this.combatants)) {
      if (combatant.isBot && combatant.isAlive) {
        this.lockInBot(combatant);
      }
    }

    this.broadcast({
      type: 'phase_change',
      phase: 'planning',
      durationSeconds: 3,
      turnNumber: this.turnNumber,
    });
    this.syncState();

    this.timerInterval = setInterval(() => {
      this.phaseTimeRemaining -= 1;
      this.syncState();

      if (this.phaseTimeRemaining <= 0) {
        this.clearAllTimers();
        this.executeResolution();
      }
    }, 1000);
  }

  private executeResolution() {
    if (this.isResolving) return;
    this.isResolving = true;
    this.clearAllTimers();

    this.phase = 'resolution';
    this.phaseTimeRemaining = 2;

    this.broadcast({
      type: 'phase_change',
      phase: 'resolution',
      durationSeconds: 2.0,
      turnNumber: this.turnNumber,
    });

    // Execute deterministic resolution pipeline; anyone without a Lock-In Holds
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
      type: 'resolution_results',
      results: result,
    });

    this.syncState();

    // Check if match won or round ended
    const totalCombatants = Object.keys(this.combatants).length;
    const aliveCombatants = Object.values(this.combatants).filter((c) => c.isAlive);

    // In multiplayer (2+ combatants), end round when there is a winner or <=1 alive.
    // In solo play (1 combatant), only end round if the player dies (0 alive).
    const isRoundOver =
      totalCombatants > 1
        ? (this.winnerId !== undefined || aliveCombatants.length <= 1)
        : aliveCombatants.length === 0;

    if (isRoundOver) {
      this.phaseTimeout = setTimeout(() => {
        this.phase = 'round_over';
        this.isResolving = false;
        this.syncState();
      }, 1500);
      return;
    }

    // Advance to next planning phase in 2.0s (giving resolution animations ample time to finish)
    this.phaseTimeout = setTimeout(() => {
      this.turnNumber += 1;
      this.startPlanningTimer();
    }, 2000);
  }

  private clearAllTimers() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.phaseTimeout) {
      clearTimeout(this.phaseTimeout);
      this.phaseTimeout = null;
    }
  }

  public getGameState(): GameState {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      turnNumber: this.turnNumber,
      phaseTimeRemaining: Math.max(0, this.phaseTimeRemaining),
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
    const payload = JSON.stringify(msg);
    for (const socket of this.playerSockets.values()) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(payload);
      }
    }
  }
}
