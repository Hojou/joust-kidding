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
  ResolutionEvent,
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
                charMesh.updateFacing(c.facing);
              }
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
    const startTime = performance.now();
    this.board.clearAllHighlights();

    const disruptedActors = new Set(
      results.events.filter((e) => e.type === 'strike_disrupted').map((e) => e.actorId)
    );

    if (results.scheduledActions) {
      for (const sa of Object.values(results.scheduledActions)) {
        const charMesh = this.characters.get(sa.actorId);
        if (!charMesh) continue;

        const isSelf = sa.actorId === this.myPlayerId;
        charMesh.updateFacing(sa.direction);
        if (isSelf) {
          charMesh.hidePlanningTelegraph();
        } else {
          charMesh.clearPlanningIntent();
        }

        if (sa.actionId === 'strike_fast' || sa.actionId === 'strike_heavy') {
          const isFast = sa.actionId === 'strike_fast';
          const impactMs = sa.effectiveSpeed * 1000;
          if (disruptedActors.has(sa.actorId)) {
            charMesh.animateWindUpHold(sa.actionId, impactMs);
          } else {
            void charMesh.animateStrikeAt(isFast, impactMs, isSelf);
          }
        }
      }
    }

    const entries: TimelineEntry[] = [];
    let maxTsMs = 0;

    const addEntry = (triggerAtMs: number, run: () => void) => {
      entries.push({ triggerAtMs: Math.max(0, triggerAtMs), fired: false, run });
    };

    for (const ev of results.events) {
      const tsMs = (ev.speedTimestamp ?? 0) * 1000;
      if (tsMs > maxTsMs) maxTsMs = tsMs;
      this.enqueueEventEntries(ev, tsMs, runId, addEntry);
    }

    entries.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    const endAtMs = Math.max(maxTsMs + 260, 600);

    this.activeTimeline = {
      runId,
      startTime,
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

  private enqueueEventEntries(
    ev: ResolutionEvent,
    tsMs: number,
    runId: number,
    addEntry: (triggerAtMs: number, run: () => void) => void
  ) {
    const isCurrentRun = () => runId === this.resolutionRunId;

    if (ev.type === 'step_move' && ev.toPosition) {
      const startMs = Math.max(0, tsMs - 170);
      const targetPos = ev.toPosition;
      const highlightKey = `combat_step_${ev.actorId}`;

      addEntry(startMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        if (actorMesh) {
          actorMesh.showCombatNotification('🚶 Step', 'action', 700);
          this.board.setHighlight(targetPos.x, targetPos.y, 0x3b82f6, highlightKey);
          void actorMesh.animateStep(targetPos, 190);
        }
      });
      addEntry(tsMs + 80, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    if (ev.type === 'block_guard') {
      const highlightKey = `combat_guard_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        if (actorMesh) {
          actorMesh.showCombatNotification('🛡️ Guard', 'blocked', 950);
          void actorMesh.animateBlock();
        }
        if (ev.toPosition) {
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0x06b6d4, highlightKey);
        }
      });
      addEntry(tsMs + 320, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    // A Guard Break is a hit through a frontal Block.
    if (ev.type === 'strike_hit' || ev.type === 'strike_guard_break') {
      const isGuardBreak = ev.type === 'strike_guard_break';
      const highlightKey = `combat_hit_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : undefined;
        const isFast =
          ev.actionId === 'strike_fast' || (ev.damage !== undefined && ev.damage < 25);

        actorMesh?.showCombatNotification(
          isFast ? '⚡ Fast Strike' : '💥 Heavy Strike',
          'action',
          950
        );

        if (ev.toPosition) {
          this.effects.spawnHitSparks(ev.toPosition.x, ev.toPosition.y);
          if (ev.damage) {
            this.effects.spawnDamageText(ev.toPosition.x, ev.toPosition.y, ev.damage);
          }
          this.effects.spawnCombatBadge(
            ev.toPosition.x,
            ev.toPosition.y,
            isGuardBreak ? 'GUARD BREAK' : 'HIT'
          );
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0xef4444, highlightKey);
        }
        if (isGuardBreak) this.audio.guardBreak();

        if (targetMesh && ev.targetId) {
          if (isGuardBreak) {
            targetMesh.showCombatNotification(`🔨 GUARD BROKEN -${ev.damage ?? 0} HP`, 'guard_break', 1200);
          } else {
            targetMesh.showCombatNotification(`💥 HIT -${ev.damage ?? 0} HP`, 'hit', 1050);
          }
          targetMesh.animateHitFlash();
          void targetMesh.animateBounce();

          const localTarget = this.localCombatants[ev.targetId];
          if (localTarget) {
            const nextHp =
              ev.targetHealthAfter ??
              Math.max(0, localTarget.health - (ev.damage ?? 0));
            localTarget.health = nextHp;
            targetMesh.updateHealth(nextHp, localTarget.maxHealth);
            this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
          }
        }

        this.scene.triggerShake(isFast ? 0.09 : 0.22, isFast ? 95 : 165);
      });
      addEntry(tsMs + 240, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    if (ev.type === 'strike_blocked') {
      const highlightKey = `combat_blk_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : undefined;

        actorMesh?.showCombatNotification('🛡️ Blocked!', 'action', 900);
        if (targetMesh) {
          targetMesh.showCombatNotification('🛡️ BLOCKED!', 'blocked', 1100);
          void targetMesh.animateBlock();
        }
        if (ev.toPosition) {
          this.effects.spawnHitSparks(ev.toPosition.x, ev.toPosition.y);
          this.effects.spawnCombatBadge(ev.toPosition.x, ev.toPosition.y, 'BLOCKED');
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0x06b6d4, highlightKey);
        }
        this.scene.triggerShake(0.07, 80);
      });
      addEntry(tsMs + 240, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    if (ev.type === 'strike_clash') {
      const highlightKey = `combat_clash_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : undefined;

        if (actorMesh) {
          actorMesh.showCombatNotification('⚔️ CLASH!', 'clash', 1100);
          void actorMesh.animateBounce();
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('⚔️ CLASH!', 'clash', 1100);
          void targetMesh.animateBounce();
        }
        if (ev.toPosition) {
          this.effects.spawnHitSparks(ev.toPosition.x, ev.toPosition.y);
          this.effects.spawnCombatBadge(ev.toPosition.x, ev.toPosition.y, 'CLASH');
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0xa855f7, highlightKey);
        }
        this.scene.triggerShake(0.16, 130);
      });
      addEntry(tsMs + 260, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    if (ev.type === 'strike_disrupted') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        if (actorMesh) {
          actorMesh.showCombatNotification('⚠️ DISRUPTED!', 'disrupted', 1150);
          void actorMesh.animateBounce();
          this.effects.spawnCombatBadge(
            actorMesh.combatant.position.x,
            actorMesh.combatant.position.y,
            'DISRUPTED'
          );
        }
        this.scene.triggerShake(0.09, 95);
      });
      return;
    }

    if (ev.type === 'strike_miss') {
      const highlightKey = `combat_miss_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        actorMesh?.showCombatNotification('💨 WHIFF', 'whiff', 950);
        if (ev.toPosition) {
          this.effects.spawnCombatBadge(ev.toPosition.x, ev.toPosition.y, 'WHIFF');
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0x64748b, highlightKey);
        }
      });
      addEntry(tsMs + 200, () => {
        if (!isCurrentRun()) return;
        this.board.clearHighlight(highlightKey);
      });
      return;
    }

    if (ev.type === 'block_whiff') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        if (actorMesh) {
          actorMesh.showCombatNotification('💨 GUARD WHIFF', 'whiff', 950);
          void actorMesh.animateBounce();
          this.effects.spawnCombatBadge(
            actorMesh.combatant.position.x,
            actorMesh.combatant.position.y,
            'WHIFF'
          );
        }
      });
      return;
    }

    // Bounce: a failed Step. The combatant it bounced off didn't move, so only the actor recoils.
    if (ev.type === 'step_bounce') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        if (actorMesh) {
          actorMesh.showCombatNotification('🌀 BOUNCE', 'whiff', 850);
          void actorMesh.animateBounce();
        }
        this.scene.triggerShake(0.08, 90);
      });
      return;
    }

    if (ev.type === 'combatant_defeat') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : undefined;
        if (targetMesh) {
          targetMesh.showCombatNotification('💀 DEFEATED', 'hit', 1800);
          targetMesh.animateDefeat();
        }
        const localTarget = ev.targetId ? this.localCombatants[ev.targetId] : undefined;
        if (localTarget) {
          localTarget.isAlive = false;
          localTarget.health = 0;
          this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
        }
        if (ev.targetId === this.myPlayerId) {
          this.inputState.clearBuffer();
          this.board.clearHighlight('player');
          this.board.clearTargetTelegraph();
          this.hud.resetSelection();
          this.hud.setCommitted(false, 'DEFEATED');
        }
      });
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
