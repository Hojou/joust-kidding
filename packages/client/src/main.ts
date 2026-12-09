import {
  ACTIONS,
  Combatant,
  Direction,
  getDirectionTowards,
  HOLD,
  MapSize,
  NormalizedAction,
  normalizeAction,
  PhaseType,
  Position,
  RoundResolutionResult,
  ServerMessage,
  TIMING_PRESETS,
  TimingConfig,
  toQueuedAction,
} from '@game/shared';
import * as THREE from 'three';
import { AudioCues } from './audio.js';
import {
  BufferedInput,
  choiceFromSelection,
  formatActionSummary,
  getInputMode,
  InputMode,
  InputResult,
  PlanningInputState,
} from './inputState.js';
import { NetworkManager } from './network.js';
import { ResolutionCue, scheduleResolutionCues } from './resolutionCues.js';
import { BoardRenderer } from './renderer/board.js';
import { CharacterMesh } from './renderer/character.js';
import { EffectsManager } from './renderer/effects.js';
import { GameScene } from './renderer/scene.js';
import { HudManager } from './ui/hud.js';

interface TimelineEntry {
  triggerAtMs: number;
  fired: boolean;
  run: () => void;
}

interface ActiveResolutionTimeline {
  runId: number;
  startTime: number;
  entries: TimelineEntry[];
  endAtMs: number;
  finished: boolean;
  onFinish: () => void;
}

class GameApp {
  private scene: GameScene;
  private board: BoardRenderer;
  private effects: EffectsManager;
  private audio = new AudioCues();
  private hud: HudManager;
  private network: NetworkManager;

  private characters: Map<string, CharacterMesh> = new Map();
  private localCombatants: Record<string, Combatant> = {};
  private myPlayerId: string | null = null;

  private inputState = new PlanningInputState();
  private mapSize: MapSize = { width: 7, height: 7 };
  private isResolvingPhase = false;
  private inputLocked = false;
  private awaitingResolutionResults = false;
  private currentPhase: PhaseType = 'waiting';
  private combatantCount = 1;
  private currentTiming: TimingConfig = { ...TIMING_PRESETS.normal };

  // Continuous smooth timer tracking
  private phaseStartTime = performance.now();
  private phaseDurationMs = TIMING_PRESETS.normal.maxPlanningMs;

  // Concurrent timeline playback
  private resolutionRunId = 0;
  private activeTimeline: ActiveResolutionTimeline | null = null;

  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  // Gamepad button debounce
  private lastGamepadButtons: boolean[] = [];

  constructor() {
    this.scene = new GameScene('canvas-container');
    this.board = new BoardRenderer(this.scene.scene, 7, 7);
    this.effects = new EffectsManager(this.scene.scene);

    this.hud = new HudManager({
      onActionSelect: (actionId) => this.handleActionInput(actionId),
      onDirectionSelect: (dir) => this.handleDirectionInput(dir),
      onCancel: () => this.handleCancelInput(),
      onKeyDown: (key) =>
        this.applyInputResult(this.inputState.pressKey(key, this.currentInputMode())),
      onKeyUp: (key) => {
        this.inputState.releaseKey(key);
        this.refreshQueuedPreview();
      },
      onKeysReleased: () => {
        this.inputState.releaseAllKeys();
        this.refreshQueuedPreview();
      },
      onAddBot: (isDummy?: boolean) => {
        this.network.send({ type: 'add_bot', isDummy: isDummy ?? false });
      },
      onRestart: () => {
        this.activeTimeline = null;
        this.resolutionRunId++;
        this.isResolvingPhase = false;
        this.inputLocked = false;
        this.awaitingResolutionResults = false;
        this.inputState.resetAll();
        this.board.clearAllHighlights();
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.network.send({ type: 'start_round' });
      },
      onTogglePace: () => {
        const nextPreset = this.currentTiming.preset === 'normal' ? 'blitz' : 'normal';
        this.network.send({ type: 'set_timing_preset', preset: nextPreset });
      },
    });

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsHost = window.location.hostname || 'localhost';
    const wsUrl = `${wsProto}//${wsHost}:3001`;

    this.network = new NetworkManager(wsUrl, this.handleServerMessage.bind(this));

    window.addEventListener('mousemove', this.onMouseMove.bind(this));
    window.addEventListener('click', this.onMouseClick.bind(this));

    this.animate();
  }

  private currentInputMode(): InputMode {
    if (!this.myPlayerId) return 'disabled';
    const isAlive = this.localCombatants[this.myPlayerId]?.isAlive ?? false;
    return getInputMode(this.currentPhase, this.inputLocked, isAlive);
  }

  private canPreviewBufferedAction(): boolean {
    return (
      this.isResolvingPhase &&
      !this.awaitingResolutionResults &&
      (this.activeTimeline === null || this.activeTimeline.finished)
    );
  }

  private finalizeActiveTimelineIfPending(): void {
    if (this.activeTimeline && !this.activeTimeline.finished) {
      this.activeTimeline.finished = true;
      this.activeTimeline.onFinish();
    }
  }

  private actionHighlightColor(actionId: string): number {
    if (actionId === 'strike_fast') return 0xf59e0b;
    if (actionId === 'strike_heavy') return 0xef4444;
    if (actionId === 'block') return 0x06b6d4;
    return 0x3b82f6;
  }

  private applyBufferedFeedback(buffer: BufferedInput): void {
    this.hud.setAction(buffer.action);
    this.hud.setDirection(buffer.direction);
    this.hud.setQueued(formatActionSummary(buffer.action, buffer.direction));
    this.updateBufferedTargetHighlight();
  }

  private updateBufferedTargetHighlight(): void {
    if (!this.myPlayerId || !this.canPreviewBufferedAction()) return;

    const buffered = this.inputState.nextInput;
    const myChar = this.characters.get(this.myPlayerId);
    if (!buffered || !myChar || !myChar.combatant.isAlive) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      return;
    }

    const planned = normalizeAction(
      myChar.combatant,
      choiceFromSelection(buffered.action, buffered.direction),
      this.mapSize
    );
    if (!planned.accepted) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      this.hud.setCommitted(
        false,
        `CANNOT ${formatActionSummary(buffered.action, buffered.direction)}`
      );
      return;
    }

    const { actionId, direction: effectiveDir, target: targetPos } = planned.action;
    if (actionId !== HOLD.actionId && buffered.direction === undefined) {
      this.hud.setDirection(effectiveDir);
    }
    this.hud.setQueued(
      formatActionSummary(actionId, actionId === HOLD.actionId ? undefined : effectiveDir)
    );

    const actionDef = ACTIONS[actionId];
    if (!actionDef || actionId === HOLD.actionId) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      return;
    }

    // Draw only the board projection so post-resolution facing and combat badges stay intact.
    this.board.setTargetTelegraph(
      myChar.combatant.position.x,
      myChar.combatant.position.y,
      targetPos.x,
      targetPos.y,
      actionId,
      effectiveDir,
      actionDef.windUpTime,
      true
    );
    this.board.setHighlight(targetPos.x, targetPos.y, this.actionHighlightColor(actionId), 'player');
  }

  private handleActionInput(actionId: string) {
    this.applyInputResult(this.inputState.selectAction(actionId, this.currentInputMode()));
  }

  private handleDirectionInput(dir: Direction | undefined) {
    this.applyInputResult(this.inputState.selectDirection(dir, this.currentInputMode()));
  }

  private applyInputResult(result: InputResult) {
    switch (result.kind) {
      case 'ignored':
        return;
      case 'planning':
        this.hud.setAction(result.selection.action);
        this.hud.setDirection(result.selection.direction);
        this.showPlannedDirection();
        this.updateTargetHighlight();
        this.autoCommitAction();
        return;
      case 'buffered':
        this.applyBufferedFeedback(result.buffer);
        return;
    }
  }

  /** While queuing the next cycle, shows what it will start with: a queued Plan or the held keys. */
  private refreshQueuedPreview() {
    if (this.currentInputMode() !== 'buffering') return;
    const next = this.inputState.nextInput;
    if (next) {
      this.applyBufferedFeedback(next);
      return;
    }
    this.board.clearHighlight('player');
    this.board.clearTargetTelegraph();
    this.hud.resetSelection();
    this.hud.setCommitted(
      false,
      this.isResolvingPhase ? 'RESOLVING — QUEUE NEXT' : 'LOCKED — QUEUE NEXT'
    );
  }

  private handleCancelInput() {
    const result = this.inputState.cancel(this.currentInputMode());
    switch (result.kind) {
      case 'ignored':
        return;
      case 'cancelled_planning': {
        this.board.clearHighlight('player');
        this.board.clearTargetTelegraph();
        const myChar = this.myPlayerId ? this.characters.get(this.myPlayerId) : undefined;
        if (myChar) myChar.clearPlanningIntent();
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.network.send({ type: 'cancel_action' });
        return;
      }
      case 'cancelled_buffer':
        this.board.clearHighlight('player');
        this.board.clearTargetTelegraph();
        this.hud.resetSelection();
        this.hud.setCommitted(
          false,
          this.isResolvingPhase ? 'RESOLVING — QUEUE NEXT' : 'LOCKED — QUEUE NEXT'
        );
        return;
    }
  }

  private handleServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'state_sync': {
        if (msg.state.timingConfig) {
          this.currentTiming = msg.state.timingConfig;
          this.hud.updateTimingConfig(this.currentTiming);
        }
        this.currentPhase = msg.state.phase;
        this.mapSize = { width: msg.state.gridWidth, height: msg.state.gridHeight };
        this.combatantCount = Object.keys(msg.state.combatants).length;
        this.isResolvingPhase = msg.state.phase === 'resolution';

        if (msg.state.phase === 'round_over' || msg.state.phase === 'waiting') {
          this.awaitingResolutionResults = false;
          this.inputState.clearBuffer();
          this.board.clearHighlight('player');
          this.board.clearTargetTelegraph();
        }

        if (this.isResolvingPhase && this.activeTimeline && !this.activeTimeline.finished) {
          for (const [id, c] of Object.entries(msg.state.combatants)) {
            if (!this.localCombatants[id]) {
              this.localCombatants[id] = JSON.parse(JSON.stringify(c)) as Combatant;
            }
          }
        } else {
          this.localCombatants = JSON.parse(
            JSON.stringify(msg.state.combatants)
          ) as Record<string, Combatant>;
        }

        this.syncCombatants(this.localCombatants);
        this.hud.updatePhase(
          msg.state.phase,
          msg.state.phaseTimeRemaining,
          msg.state.turnNumber,
          this.combatantCount
        );
        this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
        if (this.canPreviewBufferedAction()) {
          this.updateBufferedTargetHighlight();
        }

        if (!this.isResolvingPhase && msg.state.phase === 'planning') {
          const now = performance.now();
          const currentRemaining = Math.max(
            0,
            (this.phaseDurationMs - (now - this.phaseStartTime)) / 1000
          );
          if (Math.abs(currentRemaining - msg.state.phaseTimeRemaining) > 0.8) {
            this.phaseDurationMs = Math.max(500, msg.state.phaseTimeRemaining * 1000);
            this.phaseStartTime = now;
          }
        }
        break;
      }
      case 'welcome': {
        this.myPlayerId = msg.playerId;
        for (const [id, char] of this.characters.entries()) {
          char.setIsSelf(id === this.myPlayerId);
        }
        break;
      }
      case 'pong': {
        const liveRtt = Math.round(performance.now() - msg.clientTime);
        this.hud.updatePing(liveRtt);
        break;
      }
      case 'phase_change': {
        this.currentPhase = msg.phase;
        this.phaseStartTime = performance.now();
        this.phaseDurationMs = msg.durationSeconds * 1000;
        this.hud.updatePhase(
          msg.phase,
          msg.durationSeconds,
          msg.turnNumber,
          this.combatantCount
        );

        switch (msg.phase) {
          case 'planning': {
            this.finalizeActiveTimelineIfPending();
            this.activeTimeline = null;
            this.resolutionRunId++;
            this.isResolvingPhase = false;
            this.inputLocked = false;
            this.awaitingResolutionResults = false;
            this.board.clearAllHighlights();
            this.board.clearTargetTelegraph();
            for (const char of this.characters.values()) {
              char.clearPlanningIntent();
            }

            const { flushed, selection } = this.inputState.beginPlanningPhase();
            this.hud.resetSelection();
            this.hud.setCommitted(false);

            if (flushed) {
              this.hud.setAction(selection.action);
              this.hud.setDirection(selection.direction);
              this.showPlannedDirection();
              this.updateTargetHighlight();
              this.autoCommitAction();
            } else {
              this.updateTargetHighlight();
            }

            this.hud.logTicker(`--- Turn ${msg.turnNumber} Planning Started ---`);
            break;
          }
          case 'resolution': {
            this.isResolvingPhase = true;
            this.inputLocked = true;
            this.awaitingResolutionResults = true;
            this.board.clearTargetTelegraph();
            this.board.clearHighlight('player');
            for (const [id, char] of this.characters.entries()) {
              if (id === this.myPlayerId) {
                char.hidePlanningTelegraph();
              } else {
                char.clearPlanningIntent();
              }
            }

            const buffered = this.inputState.nextInput;
            if (buffered) {
              this.hud.setAction(buffered.action);
              this.hud.setDirection(buffered.direction);
              this.hud.setQueued(formatActionSummary(buffered.action, buffered.direction));
            } else {
              this.hud.resetSelection();
              this.hud.setCommitted(false, 'RESOLVING — QUEUE NEXT');
            }
            break;
          }
          case 'round_over':
          case 'waiting': {
            this.finalizeActiveTimelineIfPending();
            this.activeTimeline = null;
            this.resolutionRunId++;
            this.isResolvingPhase = false;
            this.inputLocked = false;
            this.awaitingResolutionResults = false;
            this.inputState.resetAll();
            this.board.clearHighlight('player');
            this.board.clearTargetTelegraph();
            this.hud.resetSelection();
            this.hud.setCommitted(false);
            break;
          }
        }
        break;
      }
      case 'resolution_results': {
        this.scheduleResolutionTimeline(msg.results);
        break;
      }
      case 'player_joined': {
        this.hud.logTicker(`${msg.name} entered the arena.`);
        if (!this.myPlayerId && msg.playerId.startsWith('player_')) {
          this.myPlayerId = msg.playerId;
        }
        break;
      }
      case 'player_left':
        break;
    }
  }

  private syncCombatants(combatants: Record<string, Combatant>) {
    if (!this.myPlayerId) {
      const firstHuman = Object.values(combatants).find((c) => !c.isBot);
      if (firstHuman) {
        this.myPlayerId = firstHuman.id;
      }
    }

    for (const c of Object.values(combatants)) {
      let charMesh = this.characters.get(c.id);
      const isSelf = c.id === this.myPlayerId;
      if (!charMesh) {
        charMesh = new CharacterMesh(this.scene.scene, c, isSelf);
        this.characters.set(c.id, charMesh);
      } else {
        const wasDead = !charMesh.combatant.isAlive;
        charMesh.combatant = c;
        charMesh.setIsSelf(isSelf);
        if (c.isAlive) {
          if (wasDead) {
            charMesh.resetAlive(c);
          } else {
            charMesh.updateHealth(c.health, c.maxHealth);
            if (!this.isResolvingPhase) {
              if (
                charMesh.group.position.x !== c.position.x ||
                charMesh.group.position.z !== c.position.y
              ) {
                charMesh.group.position.set(c.position.x, 0, c.position.y);
              }
              // A combatant can turn in place, so Facing is redrawn even when it didn't move.
              charMesh.updateFacing(c.facing);
            }
          }
        } else {
          charMesh.updateHealth(c.health, c.maxHealth);
          charMesh.animateDefeat();
        }
      }
    }

    for (const [id, charMesh] of this.characters.entries()) {
      if (!combatants[id]) {
        this.scene.scene.remove(charMesh.group);
        this.characters.delete(id);
      }
    }

    if (!this.isResolvingPhase) {
      this.updateTargetHighlight();
    }
  }

  private scheduleResolutionTimeline(results: RoundResolutionResult) {
    this.awaitingResolutionResults = false;
    const runId = ++this.resolutionRunId;
    this.board.clearAllHighlights();

    const entries: TimelineEntry[] = [];
    const at = (triggerAtMs: number, run: () => void) => {
      entries.push({
        triggerAtMs,
        fired: false,
        run: () => {
          if (runId === this.resolutionRunId) run();
        },
      });
    };

    let endAtMs = 0;
    for (const cue of scheduleResolutionCues(results, this.localCombatants)) {
      if (cue.kind === 'settle') {
        endAtMs = cue.atMs;
      } else {
        this.enqueueCue(cue, at);
      }
    }
    // A stable sort keeps same-time cues in schedule order (a health change before its defeat).
    entries.sort((a, b) => a.triggerAtMs - b.triggerAtMs);

    this.activeTimeline = {
      runId,
      startTime: performance.now(),
      entries,
      endAtMs,
      finished: false,
      onFinish: () => {
        if (runId !== this.resolutionRunId) return;
        this.board.clearAllHighlights();
        this.localCombatants = JSON.parse(
          JSON.stringify(results.updatedCombatants)
        ) as Record<string, Combatant>;
        for (const c of Object.values(this.localCombatants)) {
          const charMesh = this.characters.get(c.id);
          if (charMesh) {
            charMesh.combatant = c;
            if (c.isAlive) {
              charMesh.group.position.set(c.position.x, 0, c.position.y);
              charMesh.updateFacing(c.facing);
              charMesh.updateHealth(c.health, c.maxHealth);
            } else {
              charMesh.animateDefeat();
            }
          }
        }
        this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
        this.updateBufferedTargetHighlight();

        const winner = results.winnerId
          ? results.updatedCombatants[results.winnerId]
          : undefined;
        if (winner) {
          this.hud.logTicker(`🏆 ${winner.name} is the Victor!`);
        }
      },
    };
  }

  /** Plays one cue on the Three.js scene and HUD, plus any follow-up (e.g. clearing a tile highlight). */
  private enqueueCue(cue: ResolutionCue, at: (triggerAtMs: number, run: () => void) => void) {
    const mesh = (id: string | undefined) => (id ? this.characters.get(id) : undefined);
    const highlight = (tile: Position | undefined, color: number, key: string, forMs: number) => {
      if (!tile) return;
      this.board.setHighlight(tile.x, tile.y, color, key);
      at(cue.atMs + forMs, () => this.board.clearHighlight(key));
    };

    switch (cue.kind) {
      case 'turn':
        at(cue.atMs, () => mesh(cue.combatantId)?.updateFacing(cue.facing));
        return;
      case 'wind_up':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          const leadMs = cue.impactAtMs - cue.atMs;
          if (cue.disrupted) {
            actor?.animateWindUpHold(cue.actionId, leadMs);
          } else {
            const isSelf = cue.combatantId === this.myPlayerId;
            void actor?.animateStrikeAt(cue.actionId === 'strike_fast', leadMs, isSelf);
          }
        });
        return;
      case 'badge':
        at(cue.atMs, () => this.effects.spawnCombatBadge(cue.tile.x, cue.tile.y, cue.badge));
        return;
      case 'log':
        at(cue.atMs, () => this.hud.logTicker(cue.message));
        return;
      case 'move':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          if (!actor) return;
          actor.showCombatNotification('🚶 Step', 'action', 700);
          highlight(cue.to, 0x3b82f6, `combat_step_${cue.combatantId}`, cue.arriveAtMs - cue.atMs + 80);
          void actor.animateStep(cue.to, Math.max(120, cue.arriveAtMs - cue.atMs + 20));
        });
        return;
      case 'bounce':
        // A failed Step. The combatant it bounced off didn't move, so only the actor recoils.
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          actor?.showCombatNotification('🌀 BOUNCE', 'whiff', 850);
          void actor?.animateBounce();
          this.scene.triggerShake(0.08, 90);
        });
        return;
      case 'guard':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          actor?.showCombatNotification('🛡️ Guard', 'blocked', 950);
          void actor?.animateBlock();
          highlight(cue.tile, 0x06b6d4, `combat_guard_${cue.combatantId}`, 320);
        });
        return;
      case 'guard_whiff':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          actor?.showCombatNotification('💨 GUARD WHIFF', 'whiff', 950);
          void actor?.animateBounce();
        });
        return;
      case 'guard_disrupted':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          actor?.showCombatNotification('⚠️ GUARD DISRUPTED!', 'disrupted', 1150);
          void actor?.animateBounce();
          this.scene.triggerShake(0.09, 95);
        });
        return;
      case 'strike':
        at(cue.atMs, () => this.playStrike(cue, mesh(cue.combatantId), mesh(cue.targetId), highlight));
        return;
      case 'health':
        at(cue.atMs, () => {
          const local = this.localCombatants[cue.combatantId];
          if (!local) return;
          local.health = cue.health;
          mesh(cue.combatantId)?.updateHealth(cue.health, local.maxHealth);
          this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
        });
        return;
      case 'defeat':
        at(cue.atMs, () => {
          const target = mesh(cue.combatantId);
          target?.showCombatNotification('💀 DEFEATED', 'hit', 1800);
          target?.animateDefeat();
          const local = this.localCombatants[cue.combatantId];
          if (local) {
            local.isAlive = false;
            local.health = 0;
            this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
          }
          if (cue.combatantId === this.myPlayerId) {
            this.inputState.clearBuffer();
            this.board.clearHighlight('player');
            this.board.clearTargetTelegraph();
            this.hud.resetSelection();
            this.hud.setCommitted(false, 'DEFEATED');
          }
        });
        return;
      case 'settle':
        return;
    }
  }

  private playStrike(
    cue: Extract<ResolutionCue, { kind: 'strike' }>,
    actor: CharacterMesh | undefined,
    target: CharacterMesh | undefined,
    highlight: (tile: Position | undefined, color: number, key: string, forMs: number) => void
  ) {
    const isFast = cue.actionId === 'strike_fast';
    const tile = cue.tile;
    switch (cue.outcome) {
      case 'hit':
      case 'guard_break': {
        // A Guard Break is a hit through a frontal Block.
        const isGuardBreak = cue.outcome === 'guard_break';
        actor?.showCombatNotification(isFast ? '⚡ Fast Strike' : '💥 Heavy Strike', 'action', 950);
        if (tile) {
          this.effects.spawnHitSparks(tile.x, tile.y);
          if (cue.damage) this.effects.spawnDamageText(tile.x, tile.y, cue.damage);
        }
        highlight(tile, 0xef4444, `combat_hit_${cue.combatantId}`, 240);
        if (isGuardBreak) this.audio.guardBreak();
        if (target) {
          if (isGuardBreak) {
            target.showCombatNotification(`🔨 GUARD BROKEN -${cue.damage ?? 0} HP`, 'guard_break', 1200);
          } else {
            target.showCombatNotification(`💥 HIT -${cue.damage ?? 0} HP`, 'hit', 1050);
          }
          target.animateHitFlash();
          void target.animateBounce();
        }
        this.scene.triggerShake(isFast ? 0.09 : 0.22, isFast ? 95 : 165);
        return;
      }
      case 'blocked':
        actor?.showCombatNotification('🛡️ Blocked!', 'action', 900);
        target?.showCombatNotification('🛡️ BLOCKED!', 'blocked', 1100);
        void target?.animateBlock();
        if (tile) this.effects.spawnHitSparks(tile.x, tile.y);
        highlight(tile, 0x06b6d4, `combat_blk_${cue.combatantId}`, 240);
        this.scene.triggerShake(0.07, 80);
        return;
      case 'clash':
        for (const side of [actor, target]) {
          side?.showCombatNotification('⚔️ CLASH!', 'clash', 1100);
          void side?.animateBounce();
        }
        if (tile) this.effects.spawnHitSparks(tile.x, tile.y);
        highlight(tile, 0xa855f7, `combat_clash_${cue.combatantId}`, 260);
        this.scene.triggerShake(0.16, 130);
        return;
      case 'whiff':
        actor?.showCombatNotification('💨 WHIFF', 'whiff', 950);
        highlight(tile, 0x64748b, `combat_miss_${cue.combatantId}`, 200);
        return;
      case 'disrupted':
        actor?.showCombatNotification('⚠️ DISRUPTED!', 'disrupted', 1150);
        void actor?.animateBounce();
        this.scene.triggerShake(0.09, 95);
        return;
    }
  }

  /** The current choice run through the shared rules, so the telegraph matches the engine. */
  private plannedAction(): NormalizedAction | undefined {
    const myChar = this.myPlayerId ? this.characters.get(this.myPlayerId) : undefined;
    if (!myChar) return undefined;
    return normalizeAction(myChar.combatant, this.inputState.currentChoice, this.mapSize);
  }

  /** Lights the D-pad button for the direction the planned Action will use. */
  private showPlannedDirection() {
    const planned = this.plannedAction();
    if (planned?.accepted && planned.action.actionId !== HOLD.actionId) {
      this.hud.setDirection(planned.action.direction);
    }
  }

  private updateTargetHighlight() {
    if (!this.myPlayerId) return;
    const myChar = this.characters.get(this.myPlayerId);
    if (!myChar || !myChar.combatant.isAlive) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      return;
    }

    // Hold and rejected choices (e.g. a Step off the Map) show no telegraph.
    const planned = this.plannedAction();
    const actionDef = planned?.accepted ? ACTIONS[planned.action.actionId] : undefined;
    if (!planned?.accepted || !actionDef || planned.action.actionId === HOLD.actionId) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      myChar.clearPlanningIntent();
      return;
    }

    const { actionId, direction: effectiveDir, target: targetPos } = planned.action;
    const windUp = actionDef.windUpTime;

    myChar.setPlanningIntent(actionId, effectiveDir, windUp);

    this.board.setTargetTelegraph(
      myChar.combatant.position.x,
      myChar.combatant.position.y,
      targetPos.x,
      targetPos.y,
      actionId,
      effectiveDir,
      windUp
    );

    this.board.setHighlight(targetPos.x, targetPos.y, this.actionHighlightColor(actionId), 'player');
    myChar.updateFacing(effectiveDir);
  }

  private autoCommitAction() {
    if (!this.myPlayerId || this.currentInputMode() !== 'planning') return;
    const planned = this.plannedAction();
    if (!planned) return;
    // A rejected choice is never sent; the previous Lock-In stands. Showing why is #33.
    if (!planned.accepted) {
      console.info(`[Client] Choice not locked in: ${planned.reason}`);
      return;
    }
    const { action } = planned;
    this.network.send({ type: 'lock_in', action: toQueuedAction(this.myPlayerId, action) });

    const summary = formatActionSummary(
      action.actionId,
      action.actionId === HOLD.actionId ? undefined : action.direction
    );
    this.hud.setCommitted(true, summary);
  }

  private onMouseMove(event: MouseEvent) {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
  }

  private onMouseClick(event: MouseEvent) {
    if (!this.myPlayerId) return;
    if ((event.target as HTMLElement).closest('.interactive')) return;

    this.raycaster.setFromCamera(this.mouse, this.scene.camera);
    const intersects = this.raycaster.intersectObjects(this.board.group.children);

    const [firstHit] = intersects;
    if (firstHit) {
      const hitTile = firstHit.point;
      const tx = Math.round(hitTile.x);
      const ty = Math.round(hitTile.z);

      const myChar = this.characters.get(this.myPlayerId);
      if (myChar && myChar.combatant.isAlive) {
        const dir = getDirectionTowards(myChar.combatant.position, { x: tx, y: ty });
        if (dir) {
          this.handleDirectionInput(dir);
        }
      }
    }
  }

  // Web Gamepad Support
  private pollGamepad() {
    const gamepads = navigator.getGamepads();
    const gp = gamepads[0];
    if (!gp || !gp.connected) return;

    const deadzone = 0.45;
    let dir: Direction | null = null;
    if ((gp.axes[1] ?? 0) < -deadzone || gp.buttons[12]?.pressed) dir = 'N';
    else if ((gp.axes[1] ?? 0) > deadzone || gp.buttons[13]?.pressed) dir = 'S';
    else if ((gp.axes[0] ?? 0) < -deadzone || gp.buttons[14]?.pressed) dir = 'W';
    else if ((gp.axes[0] ?? 0) > deadzone || gp.buttons[15]?.pressed) dir = 'E';

    const mode = this.currentInputMode();
    if (dir && dir !== this.inputState.activeDirection(mode)) {
      this.handleDirectionInput(dir);
    }

    if (gp.buttons[2]?.pressed && !this.lastGamepadButtons[2]) {
      this.handleActionInput('strike_fast');
    }
    if (gp.buttons[3]?.pressed && !this.lastGamepadButtons[3]) {
      this.handleActionInput('strike_heavy');
    }
    if (gp.buttons[1]?.pressed && !this.lastGamepadButtons[1]) {
      this.handleActionInput('block');
    }
    if (gp.buttons[0]?.pressed && !this.lastGamepadButtons[0]) {
      this.handleCancelInput();
    }

    this.lastGamepadButtons = gp.buttons.map((b) => b.pressed);
  }

  private stepTimeline(now: number) {
    const timeline = this.activeTimeline;
    if (!timeline || timeline.runId !== this.resolutionRunId) return;

    const elapsed = now - timeline.startTime;
    for (const entry of timeline.entries) {
      if (!entry.fired && elapsed >= entry.triggerAtMs) {
        entry.fired = true;
        entry.run();
      }
    }

    if (!timeline.finished && elapsed >= timeline.endAtMs) {
      timeline.finished = true;
      timeline.onFinish();
    }
  }

  private animate() {
    requestAnimationFrame(this.animate.bind(this));
    this.pollGamepad();

    const now = performance.now();
    this.stepTimeline(now);

    if (this.currentPhase === 'waiting') {
      this.hud.updateSmoothTimer(1, 0);
    } else {
      const elapsed = now - this.phaseStartTime;
      const remaining = Math.max(0, this.phaseDurationMs - elapsed);
      const ratio = this.phaseDurationMs > 0 ? remaining / this.phaseDurationMs : 0;
      this.hud.updateSmoothTimer(ratio, remaining / 1000);

      if (this.currentPhase === 'planning' && remaining <= 0 && !this.inputLocked) {
        this.inputLocked = true;
        if (!this.inputState.nextInput) {
          this.hud.setCommitted(false, 'LOCKED — QUEUE NEXT');
        }
      }
    }

    this.board.update(now);

    for (const char of this.characters.values()) {
      char.update(this.scene.camera);
    }
    this.scene.render();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameApp();
});
