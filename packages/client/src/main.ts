import {
  CombatCycleResult,
  Direction,
  MapSize,
  PhaseType,
  Position,
  ServerMessage,
} from '@game/shared';
import * as THREE from 'three';
import { AudioCues } from './audio.js';
import { CombatantsView } from './combatantsView.js';
import { NetworkManager } from './network.js';
import { PlanIntent, PlanMachine, PlanView } from './planMachine.js';
import { ResolutionCue, scheduleResolutionCues } from './resolutionCues.js';
import { MapRenderer } from './renderer/map.js';
import { CharacterMesh } from './renderer/character.js';
import { EffectsManager } from './renderer/effects.js';
import { GameScene } from './renderer/scene.js';
import { HudManager } from './ui/hud.js';

interface TimelineEntry {
  triggerAtMs: number;
  fired: boolean;
  run: () => void;
}

interface OutcomeTimeline {
  startTime: number;
  entries: TimelineEntry[];
  endAtMs: number;
}

class GameApp {
  private scene: GameScene;
  private mapRenderer: MapRenderer;
  private effects: EffectsManager;
  private audio = new AudioCues();
  private hud: HudManager;
  private network: NetworkManager;

  private characters: Map<string, CharacterMesh> = new Map();
  private readonly combatants = new CombatantsView();
  private myPlayerId: string | null = null;

  private plan = new PlanMachine(() => ({
    self: this.myPlayerId ? this.combatants.actual[this.myPlayerId] : undefined,
    mapSize: this.mapSize,
    defeatShown:
      this.myPlayerId !== null && this.combatants.shown[this.myPlayerId]?.isAlive === false,
  }));
  private mapSize: MapSize = { width: 7, height: 7 };
  private currentPhase: PhaseType = 'waiting';
  private cycleNumber = 0;

  // This player's own countdown, from when `cycle_start` arrived.
  private countdownStartedAt = 0;
  private countdownMs = 0;

  /** The previous Combat Cycle's outcome while it plays; `null` once it has played out. */
  private timeline: OutcomeTimeline | null = null;

  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  // Gamepad button debounce
  private lastGamepadButtons: boolean[] = [];

  constructor() {
    this.scene = new GameScene('canvas-container');
    this.mapRenderer = new MapRenderer(this.scene.scene, 7, 7);
    this.effects = new EffectsManager(this.scene.scene);

    this.hud = new HudManager({
      onActionSelect: (actionId) => this.applyPlan({ kind: 'action', actionId }),
      onDirectionSelect: (direction) => this.applyPlan({ kind: 'direction', direction }),
      onCancel: () => this.applyPlan({ kind: 'cancel' }),
      onKeyDown: (key) => this.applyPlan({ kind: 'key_down', key }),
      onKeyUp: (key) => this.applyPlan({ kind: 'key_up', key }),
      onKeysReleased: () => this.applyPlan({ kind: 'keys_released' }),
      onAddBot: (isDummy?: boolean) => {
        this.network.send({ type: 'add_bot', isDummy: isDummy ?? false });
      },
      onRestart: () => {
        this.applyPlan({ kind: 'round_stopped' });
        this.network.send({ type: 'start_round' });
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

  private actionHighlightColor(actionId: string): number {
    if (actionId === 'strike_fast') return 0xf59e0b;
    if (actionId === 'strike_heavy') return 0xef4444;
    if (actionId === 'block') return 0x06b6d4;
    return 0x3b82f6;
  }

  /** Sends what an intent produced and shows the Plan. */
  private applyPlan(intent: PlanIntent) {
    const { send, view } = this.plan.handle(intent);
    for (const msg of send) this.network.send(msg);
    this.renderPlan(view);
  }

  /** Draws the Plan on the HUD, the Map and the local combatant. */
  private renderPlan(view: PlanView = this.plan.view) {
    this.hud.setAction(view.action);
    this.hud.setDirection(view.direction);
    switch (view.status.kind) {
      case 'set':
        this.hud.setCommitted(true, view.status.summary);
        break;
      case 'next':
        this.hud.setQueued(view.status.summary);
        break;
      case 'note':
        this.hud.setCommitted(false, view.status.text);
        break;
    }

    const myChar = this.myPlayerId ? this.characters.get(this.myPlayerId) : undefined;
    const telegraph = view.telegraph;
    if (!telegraph) {
      this.mapRenderer.clearHighlight('player');
      this.mapRenderer.clearTargetTelegraph();
      if (view.mode === 'planning' && !this.combatants.isPlaying) myChar?.clearPlanningIntent();
      return;
    }

    const { actionId, direction, from, target, windUp } = telegraph;
    // The Map shows the Plan at once; the Warrior takes its stance when the outcome has played.
    if (!this.combatants.isPlaying) myChar?.setPlanningIntent(actionId, direction, windUp);
    this.mapRenderer.setTargetTelegraph(from.x, from.y, target.x, target.y, actionId, direction, windUp);
    this.mapRenderer.setHighlight(target.x, target.y, this.actionHighlightColor(actionId), 'player');
  }

  private handleServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'state_sync': {
        this.currentPhase = msg.state.phase;
        this.cycleNumber = msg.state.cycleNumber;
        this.mapSize = { width: msg.state.gridWidth, height: msg.state.gridHeight };
        this.combatants.sync(msg.state.combatants);
        if (msg.state.phase !== 'planning') this.plan.handle({ kind: 'round_stopped' });
        this.syncCombatants();
        this.renderPlan();
        this.showPhase();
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
      case 'cycle_start': {
        this.currentPhase = 'planning';
        this.cycleNumber = msg.cycleNumber;
        this.countdownStartedAt = performance.now();
        this.countdownMs = msg.countdownMs;
        this.settleOutcome();
        if (msg.outcome) {
          this.playOutcome(msg.outcome);
        } else {
          this.hud.showOutcomeCallouts([]);
        }
        this.showPhase();
        this.applyPlan({ kind: 'cycle_start', cycleNumber: msg.cycleNumber });
        this.hud.logTicker(`--- Combat Cycle ${msg.cycleNumber} ---`);
        break;
      }
      case 'round_over': {
        this.settleOutcome();
        this.playOutcome(msg.outcome);
        this.currentPhase = 'round_over';
        this.countdownMs = 0;
        this.applyPlan({ kind: 'round_stopped' });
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

  /** Shows the phase, but never says the Round is over before its last outcome has played. */
  private showPhase() {
    if (this.currentPhase === 'round_over' && this.combatants.isPlaying) return;
    const count = Object.keys(this.combatants.actual).length;
    this.hud.updatePhase(this.currentPhase, this.cycleNumber, count);
  }

  /** Draws every combatant as the screen should show it now. */
  private syncCombatants() {
    const combatants = this.combatants.shown;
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
            if (!this.combatants.isPlaying) {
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

    this.hud.updateCombatants(combatants, this.myPlayerId);
  }

  /** Starts playing an outcome underneath the Planning Phase (ADR 0010). */
  private playOutcome(outcome: CombatCycleResult) {
    this.combatants.startOutcome(outcome.updatedCombatants);
    this.mapRenderer.clearAllHighlights();

    const entries: TimelineEntry[] = [];
    const at = (triggerAtMs: number, run: () => void) => {
      entries.push({ triggerAtMs, fired: false, run });
    };

    let endAtMs = 0;
    for (const cue of scheduleResolutionCues(outcome, this.combatants.shown, this.myPlayerId)) {
      if (cue.kind === 'settle') {
        endAtMs = cue.atMs;
      } else {
        this.enqueueCue(cue, at);
      }
    }
    // A stable sort keeps same-time cues in schedule order (a health change before its defeat).
    entries.sort((a, b) => a.triggerAtMs - b.triggerAtMs);

    const winner = outcome.winnerId ? outcome.updatedCombatants[outcome.winnerId] : undefined;
    if (winner) at(endAtMs, () => this.hud.logTicker(`🏆 ${winner.name} is the Victor!`));

    this.timeline = { startTime: performance.now(), entries, endAtMs };
  }

  /**
   * Ends any outcome still playing and shows the actual state, with nobody in a planning
   * stance. The caller draws the Plan, since the old one may no longer apply.
   */
  private settleOutcome() {
    this.timeline = null;
    this.combatants.settle();
    this.mapRenderer.clearAllHighlights();
    for (const char of this.characters.values()) {
      char.clearPlanningIntent();
    }
    this.syncCombatants();
    this.showPhase();
  }

  /** Plays one cue on the Three.js scene and HUD, plus any follow-up (e.g. clearing a tile highlight). */
  private enqueueCue(cue: ResolutionCue, at: (triggerAtMs: number, run: () => void) => void) {
    const mesh = (id: string | undefined) => (id ? this.characters.get(id) : undefined);
    const highlight = (tile: Position | undefined, color: number, key: string, forMs: number) => {
      if (!tile) return;
      this.mapRenderer.setHighlight(tile.x, tile.y, color, key);
      at(cue.atMs + forMs, () => this.mapRenderer.clearHighlight(key));
    };

    switch (cue.kind) {
      case 'turn':
        at(cue.atMs, () => mesh(cue.combatantId)?.updateFacing(cue.facing));
        return;
      case 'wind_up':
        at(cue.atMs, () => {
          const actor = mesh(cue.combatantId);
          const leadMs = cue.impactAtMs - cue.atMs;
          if (cue.countered) {
            actor?.animateWindUpHold(cue.actionId, leadMs);
          } else {
            const isSelf = cue.combatantId === this.myPlayerId;
            void actor?.animateStrikeAt(cue.actionId === 'strike_fast', leadMs, isSelf);
          }
        });
        return;
      case 'callouts':
        at(cue.atMs, () => this.hud.showOutcomeCallouts(cue.callouts));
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
          void mesh(cue.combatantId)?.animateBounce();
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
        at(cue.atMs, () => void mesh(cue.combatantId)?.animateBounce());
        return;
      case 'guard_countered':
        at(cue.atMs, () => {
          void mesh(cue.combatantId)?.animateBounce();
          this.scene.triggerShake(0.09, 95);
        });
        return;
      case 'strike':
        at(cue.atMs, () => this.playStrike(cue, mesh(cue.combatantId), mesh(cue.targetId), highlight));
        return;
      case 'health':
        at(cue.atMs, () => {
          const maxHealth = this.combatants.shown[cue.combatantId]?.maxHealth;
          if (maxHealth === undefined) return;
          this.combatants.showHealth(cue.combatantId, cue.health);
          mesh(cue.combatantId)?.updateHealth(cue.health, maxHealth);
          this.hud.updateCombatants(this.combatants.shown, this.myPlayerId);
        });
        return;
      case 'defeat':
        at(cue.atMs, () => {
          const target = mesh(cue.combatantId);
          target?.showCombatNotification('💀 DEFEATED', 'hit', 1800);
          target?.animateDefeat();
          this.combatants.showDefeat(cue.combatantId);
          this.hud.updateCombatants(this.combatants.shown, this.myPlayerId);
          if (cue.combatantId === this.myPlayerId) this.renderPlan();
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
        if (tile) this.effects.spawnHitSparks(tile.x, tile.y);
        highlight(tile, 0xef4444, `combat_hit_${cue.combatantId}`, 240);
        if (isGuardBreak) this.audio.guardBreak();
        if (target) {
          target.animateHitFlash();
          void target.animateBounce();
        }
        this.scene.triggerShake(isFast ? 0.09 : 0.22, isFast ? 95 : 165);
        return;
      }
      case 'blocked':
        void target?.animateBlock();
        if (tile) this.effects.spawnHitSparks(tile.x, tile.y);
        highlight(tile, 0x06b6d4, `combat_blk_${cue.combatantId}`, 240);
        this.scene.triggerShake(0.07, 80);
        return;
      case 'clash':
        for (const side of [actor, target]) void side?.animateBounce();
        if (tile) this.effects.spawnHitSparks(tile.x, tile.y);
        highlight(tile, 0xa855f7, `combat_clash_${cue.combatantId}`, 260);
        this.scene.triggerShake(0.16, 130);
        return;
      case 'whiff':
        highlight(tile, 0x64748b, `combat_whiff_${cue.combatantId}`, 200);
        return;
      case 'countered':
        void actor?.animateBounce();
        this.scene.triggerShake(0.09, 95);
        return;
    }
  }

  private onMouseMove(event: MouseEvent) {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
  }

  private onMouseClick(event: MouseEvent) {
    if (!this.myPlayerId) return;
    if ((event.target as HTMLElement).closest('.interactive')) return;

    this.raycaster.setFromCamera(this.mouse, this.scene.camera);
    const intersects = this.raycaster.intersectObjects(this.mapRenderer.group.children);

    const [firstHit] = intersects;
    if (firstHit) {
      const hitTile = firstHit.point;
      this.applyPlan({ kind: 'aim', tile: { x: Math.round(hitTile.x), y: Math.round(hitTile.z) } });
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

    if (dir && dir !== this.plan.activeDirection()) {
      this.applyPlan({ kind: 'direction', direction: dir });
    }

    if (gp.buttons[2]?.pressed && !this.lastGamepadButtons[2]) {
      this.applyPlan({ kind: 'action', actionId: 'strike_fast' });
    }
    if (gp.buttons[3]?.pressed && !this.lastGamepadButtons[3]) {
      this.applyPlan({ kind: 'action', actionId: 'strike_heavy' });
    }
    if (gp.buttons[1]?.pressed && !this.lastGamepadButtons[1]) {
      this.applyPlan({ kind: 'action', actionId: 'block' });
    }
    if (gp.buttons[0]?.pressed && !this.lastGamepadButtons[0]) {
      this.applyPlan({ kind: 'cancel' });
    }

    this.lastGamepadButtons = gp.buttons.map((b) => b.pressed);
  }

  private stepTimeline(now: number) {
    const timeline = this.timeline;
    if (!timeline) return;

    const elapsed = now - timeline.startTime;
    for (const entry of timeline.entries) {
      if (!entry.fired && elapsed >= entry.triggerAtMs) {
        entry.fired = true;
        entry.run();
      }
    }

    if (elapsed >= timeline.endAtMs) {
      this.settleOutcome();
      this.renderPlan();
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
      const remaining = Math.max(0, this.countdownMs - (now - this.countdownStartedAt));
      const ratio = this.countdownMs > 0 ? remaining / this.countdownMs : 0;
      this.hud.updateSmoothTimer(ratio, remaining / 1000);

      if (this.currentPhase === 'planning' && remaining <= 0 && !this.plan.isLocked) {
        this.applyPlan({ kind: 'countdown_ended' });
      }
    }

    this.mapRenderer.update(now);

    for (const char of this.characters.values()) {
      char.update(this.scene.camera);
    }
    this.scene.render();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameApp();
});
