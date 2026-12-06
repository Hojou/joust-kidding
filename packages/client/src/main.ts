import {
  ACTIONS,
  Combatant,
  Direction,
  getDirectionTowards,
  getNeighbor,
  QueuedAction,
  ResolutionEvent,
  RoundResolutionResult,
  ServerMessage,
  TIMING_PRESETS,
  TimingConfig,
} from '@game/shared';
import * as THREE from 'three';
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
  private hud: HudManager;
  private network: NetworkManager;

  private characters: Map<string, CharacterMesh> = new Map();
  private localCombatants: Record<string, Combatant> = {};
  private myPlayerId: string | null = null;

  private selectedAction = 'step';
  private selectedDirection: Direction = 'STAY';
  private isResolvingPhase = false;
  private inputLocked = false;
  private currentPhase = 'waiting';
  private combatantCount = 1;
  private currentTiming: TimingConfig = { ...TIMING_PRESETS.normal };
  private bufferedInput: { action?: string; direction?: Direction } | null = null;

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
      onCancel: () => {
        if (!this.canAcceptPlanningInput()) return;
        this.selectedDirection = 'STAY';
        this.selectedAction = 'step';
        this.board.clearHighlight('player');
        this.board.clearTargetTelegraph();
        const myChar = this.myPlayerId ? this.characters.get(this.myPlayerId) : null;
        if (myChar) myChar.clearPlanningIntent();
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.network.send({ type: 'cancel_action' });
      },
      onAddBot: (isDummy?: boolean) => {
        this.network.send({ type: 'add_bot', isDummy: isDummy ?? false });
      },
      onRestart: () => {
        this.activeTimeline = null;
        this.resolutionRunId++;
        this.isResolvingPhase = false;
        this.inputLocked = false;
        this.bufferedInput = null;
        this.board.clearAllHighlights();
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
        this.selectedAction = 'step';
        this.selectedDirection = 'STAY';
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.network.send({ type: 'start_round' });
      },
      onTogglePace: () => {
        const nextPreset = this.currentTiming.preset === 'normal' ? 'blitz' : 'normal';
        this.network.send({ type: 'set_timing_preset', preset: nextPreset });
      },
    });

    // Detect server host dynamically
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsHost = window.location.hostname || 'localhost';
    const wsUrl = `${wsProto}//${wsHost}:3001`;

    this.network = new NetworkManager(wsUrl, this.handleServerMessage.bind(this));

    // Mouse interaction with 3D board
    window.addEventListener('mousemove', this.onMouseMove.bind(this));
    window.addEventListener('click', this.onMouseClick.bind(this));

    // Render loop
    this.animate();
  }

  private canAcceptPlanningInput(): boolean {
    return !this.isResolvingPhase && !this.inputLocked && this.currentPhase === 'planning';
  }

  private canBufferNextTurnInput(now: number): boolean {
    if (!this.isResolvingPhase) return false;
    const remainingMs = this.phaseDurationMs - (now - this.phaseStartTime);
    return remainingMs <= 280;
  }

  private handleActionInput(actionId: string) {
    if (this.canAcceptPlanningInput()) {
      this.selectedAction = actionId;
      const effectiveDir = this.getEffectiveDirection();
      if (effectiveDir !== 'STAY') {
        this.hud.setDirection(effectiveDir);
      }
      this.updateTargetHighlight();
      this.autoCommitAction();
      return;
    }

    if (this.canBufferNextTurnInput(performance.now())) {
      this.bufferedInput = {
        ...this.bufferedInput,
        action: actionId,
      };
      this.hud.setCommitted(false, `QUEUED NEXT: ${actionId.toUpperCase()}`);
      return;
    }

    this.hud.setAction(this.selectedAction);
  }

  private handleDirectionInput(dir: Direction) {
    if (this.canAcceptPlanningInput()) {
      this.selectedDirection = dir;
      this.updateTargetHighlight();
      this.autoCommitAction();
      return;
    }

    if (this.canBufferNextTurnInput(performance.now())) {
      this.bufferedInput = {
        ...this.bufferedInput,
        direction: dir,
      };
      this.hud.setCommitted(false, `QUEUED NEXT → ${dir}`);
      return;
    }

    this.hud.setDirection(this.selectedDirection);
  }

  private handleServerMessage(msg: ServerMessage) {
    if (msg.type === 'state_sync') {
      if (msg.state.timingConfig) {
        this.currentTiming = msg.state.timingConfig;
        this.hud.updateTimingConfig(this.currentTiming);
      }
      this.currentPhase = msg.state.phase;
      this.combatantCount = Object.keys(msg.state.combatants).length;
      this.isResolvingPhase = msg.state.phase === 'resolution';

      if (this.isResolvingPhase && this.activeTimeline && !this.activeTimeline.finished) {
        // Avoid spoiling animated HP/positions if a player joins mid-resolution
        for (const [id, c] of Object.entries(msg.state.combatants)) {
          if (!this.localCombatants[id]) {
            this.localCombatants[id] = JSON.parse(JSON.stringify(c));
          }
        }
      } else {
        this.localCombatants = JSON.parse(JSON.stringify(msg.state.combatants));
      }
      this.syncCombatants(this.localCombatants);
      this.hud.updatePhase(
        msg.state.phase,
        msg.state.phaseTimeRemaining,
        msg.state.turnNumber,
        this.combatantCount
      );
      this.hud.updateCombatants(this.localCombatants, this.myPlayerId);

      // Re-anchor smooth timer if drift is significant outside resolution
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
    } else if (msg.type === 'welcome') {
      this.myPlayerId = msg.playerId;
      for (const [id, char] of this.characters.entries()) {
        char.setIsSelf(id === this.myPlayerId);
      }
    } else if (msg.type === 'pong') {
      const liveRtt = Math.round(performance.now() - msg.clientTime);
      this.hud.updatePing(liveRtt);
    } else if (msg.type === 'phase_change') {
      this.currentPhase = msg.phase;
      this.phaseStartTime = performance.now();
      this.phaseDurationMs = msg.durationSeconds * 1000;

      if (msg.phase === 'planning') {
        this.activeTimeline = null;
        this.resolutionRunId++;
        this.isResolvingPhase = false;
        this.inputLocked = false;
        this.board.clearAllHighlights();
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
        this.selectedAction = 'step';
        this.selectedDirection = 'STAY';
        this.hud.resetSelection();
        this.hud.setCommitted(false);

        if (this.bufferedInput) {
          if (this.bufferedInput.action) {
            this.selectedAction = this.bufferedInput.action;
            this.hud.setAction(this.bufferedInput.action);
          }
          if (this.bufferedInput.direction) {
            this.selectedDirection = this.bufferedInput.direction;
            this.hud.setDirection(this.bufferedInput.direction);
          }
          this.bufferedInput = null;
          this.updateTargetHighlight();
          this.autoCommitAction();
        } else {
          this.updateTargetHighlight();
        }

        this.hud.logTicker(`--- Turn ${msg.turnNumber} Planning Started ---`);
      } else if (msg.phase === 'resolution') {
        this.isResolvingPhase = true;
        this.inputLocked = true;
        this.board.clearTargetTelegraph();
        this.board.clearHighlight('player');
        for (const [id, char] of this.characters.entries()) {
          if (id === this.myPlayerId) {
            char.hidePlanningTelegraph();
          } else {
            char.clearPlanningIntent();
          }
        }
      }
    } else if (msg.type === 'resolution_results') {
      this.scheduleResolutionTimeline(msg.results);
    } else if (msg.type === 'player_joined') {
      this.hud.logTicker(`${msg.name} entered the arena.`);
      if (!this.myPlayerId && msg.playerId.startsWith('player_')) {
        this.myPlayerId = msg.playerId;
      }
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
    const runId = ++this.resolutionRunId;
    const startTime = performance.now();
    this.board.clearAllHighlights();

    const disruptedActors = new Set(
      results.events.filter((e) => e.type === 'strike_disrupted').map((e) => e.actorId)
    );

    // 1. Launch everyone's simultaneous action wind-ups at t = 0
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
            charMesh.animateStrikeAt(isFast, impactMs, isSelf);
          }
        }
      }
    }

    // 2. Schedule every event cleanly onto the single clock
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
        this.localCombatants = JSON.parse(JSON.stringify(results.updatedCombatants));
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

        if (results.winnerId && results.updatedCombatants[results.winnerId]) {
          const winner = results.updatedCombatants[results.winnerId];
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
          actorMesh.animateStep(targetPos, 190);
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
          actorMesh.animateBlock();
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

    if (ev.type === 'strike_hit') {
      const highlightKey = `combat_hit_${ev.actorId}`;
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;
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
          this.effects.spawnCombatBadge(ev.toPosition.x, ev.toPosition.y, 'HIT');
          this.board.setHighlight(ev.toPosition.x, ev.toPosition.y, 0xef4444, highlightKey);
        }

        if (targetMesh && ev.targetId) {
          targetMesh.showCombatNotification(`💥 HIT -${ev.damage ?? 0} HP`, 'hit', 1050);
          targetMesh.animateHitFlash();
          targetMesh.animateBounce();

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
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;

        actorMesh?.showCombatNotification('🛡️ Blocked!', 'action', 900);
        if (targetMesh) {
          targetMesh.showCombatNotification('🛡️ BLOCKED! ✨', 'blocked', 1100);
          targetMesh.animateBlock();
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
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;

        if (actorMesh) {
          actorMesh.showCombatNotification('⚔️ CLASH!', 'clash', 1100);
          actorMesh.animateBounce();
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('⚔️ CLASH!', 'clash', 1100);
          targetMesh.animateBounce();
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
          actorMesh.animateBounce();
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
          actorMesh.animateBounce();
          this.effects.spawnCombatBadge(
            actorMesh.combatant.position.x,
            actorMesh.combatant.position.y,
            'WHIFF'
          );
        }
      });
      return;
    }

    if (ev.type === 'sumo_push') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;

        actorMesh?.showCombatNotification('💥 PUSH!', 'action', 900);
        if (targetMesh) {
          targetMesh.showCombatNotification('💫 PUSHED!', 'whiff', 900);
          const displaced =
            ev.toPosition &&
            ev.fromPosition &&
            (ev.toPosition.x !== ev.fromPosition.x || ev.toPosition.y !== ev.fromPosition.y);
          if (displaced && ev.toPosition) {
            targetMesh.animatePushSlide(ev.toPosition, 200);
          } else {
            targetMesh.animateBounce();
          }
        }
        this.scene.triggerShake(0.10, 100);
      });
      return;
    }

    if (ev.type === 'mutual_bounce') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const actorMesh = this.characters.get(ev.actorId);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;
        if (actorMesh) {
          actorMesh.showCombatNotification('🌀 BOUNCE', 'whiff', 850);
          actorMesh.animateBounce();
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('🌀 BOUNCE', 'whiff', 850);
          targetMesh.animateBounce();
        }
        this.scene.triggerShake(0.08, 90);
      });
      return;
    }

    if (ev.type === 'combatant_defeat') {
      addEntry(tsMs, () => {
        if (!isCurrentRun()) return;
        this.hud.logTicker(ev.message);
        const targetMesh = ev.targetId ? this.characters.get(ev.targetId) : null;
        if (targetMesh) {
          targetMesh.showCombatNotification('💀 DEFEATED', 'hit', 1800);
          targetMesh.animateDefeat();
        }
        if (ev.targetId && this.localCombatants[ev.targetId]) {
          this.localCombatants[ev.targetId].isAlive = false;
          this.localCombatants[ev.targetId].health = 0;
          this.hud.updateCombatants(this.localCombatants, this.myPlayerId);
        }
      });
    }
  }

  private getEffectiveDirection(): Direction {
    if (!this.myPlayerId) return this.selectedDirection;
    const myChar = this.characters.get(this.myPlayerId);
    const facing =
      myChar?.combatant.facing && myChar.combatant.facing !== 'STAY'
        ? myChar.combatant.facing
        : 'E';

    if (this.selectedAction !== 'step' && this.selectedDirection === 'STAY') {
      return facing;
    }
    return this.selectedDirection;
  }

  private updateTargetHighlight() {
    if (!this.myPlayerId) return;
    const myChar = this.characters.get(this.myPlayerId);
    if (!myChar || !myChar.combatant.isAlive) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      return;
    }

    const effectiveDir = this.getEffectiveDirection();

    if (effectiveDir === 'STAY') {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      myChar.clearPlanningIntent();
      return;
    }

    const targetPos = getNeighbor(myChar.combatant.position, effectiveDir);
    const actionDef = ACTIONS[this.selectedAction] || ACTIONS['step'];
    const windUp = actionDef.windUpTime ?? 0.15;

    myChar.setPlanningIntent(this.selectedAction, effectiveDir, windUp);

    this.board.setTargetTelegraph(
      myChar.combatant.position.x,
      myChar.combatant.position.y,
      targetPos.x,
      targetPos.y,
      this.selectedAction,
      effectiveDir,
      windUp
    );

    let color = 0x3b82f6;
    if (this.selectedAction === 'strike_fast') color = 0xf59e0b;
    else if (this.selectedAction === 'strike_heavy') color = 0xef4444;
    else if (this.selectedAction === 'block') color = 0x06b6d4;

    this.board.setHighlight(targetPos.x, targetPos.y, color, 'player');
    myChar.updateFacing(effectiveDir);
  }

  private autoCommitAction() {
    if (!this.myPlayerId || !this.canAcceptPlanningInput()) return;
    const effectiveDir = this.getEffectiveDirection();

    const action: QueuedAction = {
      combatantId: this.myPlayerId,
      actionId: this.selectedAction,
      direction: effectiveDir,
    };
    this.network.send({ type: 'lock_in', action });

    let actionName = 'STEP';
    if (this.selectedAction === 'strike_fast') actionName = 'FAST STRIKE';
    else if (this.selectedAction === 'strike_heavy') actionName = 'HEAVY STRIKE';
    else if (this.selectedAction === 'block') actionName = 'BLOCK';

    const dirName = effectiveDir === 'STAY' ? 'STAY' : effectiveDir;
    this.hud.setCommitted(true, `${actionName} → ${dirName}`);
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

    if (intersects.length > 0) {
      const hitTile = intersects[0].point;
      const tx = Math.round(hitTile.x);
      const ty = Math.round(hitTile.z);

      const myChar = this.characters.get(this.myPlayerId);
      if (myChar && myChar.combatant.isAlive) {
        const dir = getDirectionTowards(myChar.combatant.position, { x: tx, y: ty });
        if (dir !== 'STAY') {
          if (this.canAcceptPlanningInput()) {
            this.hud.setDirection(dir);
          }
          this.handleDirectionInput(dir);
        }
      }
    }
  }

  // Web Gamepad Support
  private pollGamepad() {
    const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (!gamepads || gamepads.length === 0) return;
    const gp = gamepads[0];
    if (!gp || !gp.connected) return;

    const deadzone = 0.45;
    let dir: Direction | null = null;
    if (gp.axes[1] < -deadzone || gp.buttons[12]?.pressed) dir = 'N';
    else if (gp.axes[1] > deadzone || gp.buttons[13]?.pressed) dir = 'S';
    else if (gp.axes[0] < -deadzone || gp.buttons[14]?.pressed) dir = 'W';
    else if (gp.axes[0] > deadzone || gp.buttons[15]?.pressed) dir = 'E';

    if (dir && dir !== this.selectedDirection) {
      if (this.canAcceptPlanningInput()) {
        this.hud.setDirection(dir);
      }
      this.handleDirectionInput(dir);
    }

    if (gp.buttons[2]?.pressed && !this.lastGamepadButtons[2]) {
      if (this.canAcceptPlanningInput()) this.hud.setAction('strike_fast');
      this.handleActionInput('strike_fast');
    }
    if (gp.buttons[3]?.pressed && !this.lastGamepadButtons[3]) {
      if (this.canAcceptPlanningInput()) this.hud.setAction('strike_heavy');
      this.handleActionInput('strike_heavy');
    }
    if (gp.buttons[1]?.pressed && !this.lastGamepadButtons[1]) {
      if (this.canAcceptPlanningInput()) this.hud.setAction('block');
      this.handleActionInput('block');
    }
    if (gp.buttons[0]?.pressed && !this.lastGamepadButtons[0] && this.canAcceptPlanningInput()) {
      this.selectedDirection = 'STAY';
      this.selectedAction = 'step';
      this.hud.resetSelection();
      this.hud.setCommitted(false);
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      const myChar = this.myPlayerId ? this.characters.get(this.myPlayerId) : null;
      if (myChar) myChar.clearPlanningIntent();
      this.network.send({ type: 'cancel_action' });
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

    // Advance concurrent Resolution timeline
    this.stepTimeline(now);

    // Smooth continuous 60fps timer update & local fair deadline lock
    if (this.currentPhase === 'waiting') {
      this.hud.updateSmoothTimer(1, 0);
    } else {
      const elapsed = now - this.phaseStartTime;
      const remaining = Math.max(0, this.phaseDurationMs - elapsed);
      const ratio = this.phaseDurationMs > 0 ? remaining / this.phaseDurationMs : 0;
      this.hud.updateSmoothTimer(ratio, remaining / 1000);

      if (this.currentPhase === 'planning' && remaining <= 0 && !this.inputLocked) {
        this.inputLocked = true;
        this.hud.setCommitted(false, 'LOCKED — RESOLVING...');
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
