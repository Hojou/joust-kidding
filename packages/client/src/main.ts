import {
  ActionPlan,
  ActionRejection,
  ACTIONS,
  Combatant,
  Direction,
  getDirectionTowards,
  HOLD_ACTION,
  LockInAction,
  planAction,
  RoundResolutionResult,
  ServerMessage,
  STEP_ACTION,
} from '@game/shared';
import * as THREE from 'three';
import { NetworkManager } from './network.js';
import { BoardRenderer } from './renderer/board.js';
import { CharacterMesh } from './renderer/character.js';
import { EffectsManager } from './renderer/effects.js';
import { GameScene } from './renderer/scene.js';
import { HudManager } from './ui/hud.js';

class GameApp {
  private scene: GameScene;
  private board: BoardRenderer;
  private effects: EffectsManager;
  private hud: HudManager;
  private network: NetworkManager;

  private characters: Map<string, CharacterMesh> = new Map();
  private myPlayerId: string | null = null;

  // The staged Action. Without a direction, it uses the current Facing.
  private selectedAction = HOLD_ACTION.id;
  private selectedDirection: Direction | undefined = undefined;
  private isResolvingPhase = false;
  private currentPhase = 'waiting';
  private combatantCount = 1;

  // Continuous smooth timer tracking
  private phaseStartTime = performance.now();
  private phaseDurationMs = 3000;

  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  // Gamepad button debounce
  private lastGamepadButtons: boolean[] = [];

  constructor() {
    this.scene = new GameScene('canvas-container');
    this.board = new BoardRenderer(this.scene.scene, 7, 7);
    this.effects = new EffectsManager(this.scene.scene);

    this.hud = new HudManager({
      onActionSelect: (actionId) => {
        this.trySelect(actionId, this.selectedDirection);
      },
      onDirectionSelect: (dir) => {
        this.selectDirection(dir);
      },
      onCancel: () => {
        this.trySelect(HOLD_ACTION.id, undefined);
      },
      onAddBot: (isDummy?: boolean) => {
        this.network.send({ type: 'add_bot', isDummy: isDummy ?? false });
      },
      onRestart: () => {
        this.isResolvingPhase = false;
        this.board.clearAllHighlights();
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
        this.selectedAction = HOLD_ACTION.id;
        this.selectedDirection = undefined;
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.network.send({ type: 'start_round' });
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

  private handleServerMessage(msg: ServerMessage) {
    if (msg.type === 'state_sync') {
      this.currentPhase = msg.state.phase;
      this.combatantCount = Object.keys(msg.state.combatants).length;
      this.isResolvingPhase = msg.state.phase === 'resolution';
      this.syncCombatants(msg.state.combatants);
      this.hud.updatePhase(
        msg.state.phase,
        msg.state.phaseTimeRemaining,
        msg.state.turnNumber,
        this.combatantCount
      );
      this.hud.updateCombatants(msg.state.combatants, this.myPlayerId);

      // Re-anchor smooth timer if drift is significant
      const now = performance.now();
      const currentRemaining = Math.max(0, (this.phaseDurationMs - (now - this.phaseStartTime)) / 1000);
      if (Math.abs(currentRemaining - msg.state.phaseTimeRemaining) > 0.8) {
        this.phaseDurationMs = Math.max(1000, msg.state.phaseTimeRemaining * 1000);
        this.phaseStartTime = now;
      }
    } else if (msg.type === 'welcome') {
      this.myPlayerId = msg.playerId;
      for (const [id, char] of this.characters.entries()) {
        char.setIsSelf(id === this.myPlayerId);
      }
    } else if (msg.type === 'phase_change') {
      this.currentPhase = msg.phase;
      this.phaseStartTime = performance.now();
      this.phaseDurationMs = msg.durationSeconds * 1000;

      if (msg.phase === 'planning') {
        this.isResolvingPhase = false;
        this.board.clearAllHighlights();
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
        this.selectedAction = HOLD_ACTION.id;
        this.selectedDirection = undefined;
        this.hud.resetSelection();
        this.hud.setCommitted(false);
        this.updateTargetHighlight();
        this.hud.logTicker(`--- Turn ${msg.turnNumber} Planning Started ---`);
      } else if (msg.phase === 'resolution') {
        this.isResolvingPhase = true;
        this.board.clearTargetTelegraph();
        for (const char of this.characters.values()) {
          char.clearPlanningIntent();
        }
      }
    } else if (msg.type === 'resolution_results') {
      this.playResolutionSequence(msg.results).catch((err: unknown) => {
        console.error('[Client] Resolution playback failed', err);
      });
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
              // Ensure position and facing match server if drifted or reset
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

  private async playResolutionSequence(results: RoundResolutionResult) {
    for (const event of results.events) {
      this.hud.logTicker(event.message);

      const actorMesh = event.actorId ? this.characters.get(event.actorId) : null;
      const targetMesh = event.targetId ? this.characters.get(event.targetId) : null;

      // 1. Step Movement
      if (event.type === 'step_move' && actorMesh && event.toPosition) {
        actorMesh.showCombatNotification('🚶 Step', 'action', 800);
        this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0x3b82f6, 'combat');
        await actorMesh.animateStep(event.toPosition, 260);
        this.board.clearHighlight('combat');
      } 
      // 2. Mutual Bounce / Sumo Push
      else if (event.type === 'mutual_bounce') {
        if (actorMesh) {
          actorMesh.showCombatNotification('🌀 BOUNCE', 'whiff', 900);
          void actorMesh.animateBounce();
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('🌀 BOUNCE', 'whiff', 900);
          void targetMesh.animateBounce();
        }
        await new Promise((r) => setTimeout(r, 220));
      } else if (event.type === 'sumo_push') {
        if (actorMesh) {
          actorMesh.showCombatNotification('💥 PUSH!', 'action', 900);
          void actorMesh.animateStrike();
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('💫 PUSHED!', 'whiff', 900);
          void targetMesh.animateBounce();
        }
        await new Promise((r) => setTimeout(r, 240));
      } 
      // 3. Block Guard
      else if (event.type === 'block_guard' && actorMesh) {
        actorMesh.showCombatNotification('🛡️ Shield Guard', 'blocked', 1200);
        if (event.toPosition) {
          this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0x06b6d4, 'combat');
        }
        await actorMesh.animateBlock();
      } 
      // 4. Strike Blocked
      else if (event.type === 'strike_blocked' && actorMesh) {
        actorMesh.showCombatNotification('⚔️ Strike Blocked!', 'action', 1200);
        if (event.toPosition) {
          this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0x06b6d4, 'combat');
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('🛡️ BLOCKED! ✨ Advantage', 'blocked', 1400);
          void targetMesh.animateBlock();
        }
        const isFast = event.damage !== undefined ? event.damage < 25 : false;
        await actorMesh.animateStrike(isFast, () => {
          if (event.toPosition) {
            this.effects.spawnHitSparks(event.toPosition.x, event.toPosition.y);
            this.effects.spawnCombatBadge(event.toPosition.x, event.toPosition.y, 'BLOCKED');
          }
        });
        await new Promise((r) => setTimeout(r, 260));
        this.board.clearHighlight('combat');
      } 
      // 5. Strike Clash
      else if (event.type === 'strike_clash') {
        if (actorMesh) {
          actorMesh.showCombatNotification('⚔️ CLASH! (0 DMG)', 'clash', 1300);
        }
        if (targetMesh) {
          targetMesh.showCombatNotification('⚔️ CLASH! (0 DMG)', 'clash', 1300);
        }
        if (event.toPosition) {
          this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0xa855f7, 'combat');
        }
        const animA = actorMesh?.animateFastStrike(() => {
          if (event.toPosition) {
            this.effects.spawnHitSparks(event.toPosition.x, event.toPosition.y);
            this.effects.spawnCombatBadge(event.toPosition.x, event.toPosition.y, 'CLASH');
          }
        });
        const animB = targetMesh?.animateFastStrike();
        await Promise.all([animA, animB]);
        if (actorMesh) void actorMesh.animateBounce();
        if (targetMesh) void targetMesh.animateBounce();
        await new Promise((r) => setTimeout(r, 280));
        this.board.clearHighlight('combat');
      } 
      // 6. Strike Disrupted
      else if (event.type === 'strike_disrupted' && actorMesh) {
        actorMesh.showCombatNotification('⚠️ DISRUPTED!', 'disrupted', 1400);
        await actorMesh.animateBounce();
      } 
      // 7. Strike Hit
      else if (event.type === 'strike_hit' && actorMesh) {
        const isFast = event.damage !== undefined && event.damage < 25;
        const strikeTitle = isFast ? '⚡ Fast Strike (0.15s wind-up)' : '💥 Heavy Strike (0.35s wind-up)';
        actorMesh.showCombatNotification(strikeTitle, 'action', 1200);

        if (event.toPosition) {
          this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0xef4444, 'combat');
        }

        // Two-stage strike: sparks, badges, and damage impact fire right at the execute frame!
        await actorMesh.animateStrike(isFast, () => {
          if (event.toPosition && event.damage) {
            this.effects.spawnHitSparks(event.toPosition.x, event.toPosition.y);
            this.effects.spawnDamageText(event.toPosition.x, event.toPosition.y, event.damage);
            this.effects.spawnCombatBadge(event.toPosition.x, event.toPosition.y, 'HIT');
          }
          if (targetMesh) {
            targetMesh.showCombatNotification(`💥 HIT -${event.damage} HP`, 'hit', 1300);
            void targetMesh.animateBounce();
          }
          const updatedTarget = event.targetId
            ? results.updatedCombatants[event.targetId]
            : undefined;
          if (targetMesh && updatedTarget) {
            targetMesh.updateHealth(updatedTarget.health, updatedTarget.maxHealth);
          }
          this.hud.updateCombatants(results.updatedCombatants, this.myPlayerId);
        });

        await new Promise((r) => setTimeout(r, 260));
        this.board.clearHighlight('combat');
      } 
      // 8. Whiffs
      else if (event.type === 'strike_miss' && actorMesh) {
        actorMesh.showCombatNotification('💨 WHIFF (Staggered)', 'whiff', 1100);
        if (event.toPosition) {
          this.board.setHighlight(event.toPosition.x, event.toPosition.y, 0x64748b, 'combat');
          this.effects.spawnCombatBadge(event.toPosition.x, event.toPosition.y, 'WHIFF');
        }
        await actorMesh.animateFastStrike();
        await new Promise((r) => setTimeout(r, 180));
        this.board.clearHighlight('combat');
      } else if (event.type === 'block_whiff' && actorMesh) {
        actorMesh.showCombatNotification('💨 WHIFF (Staggered)', 'whiff', 1200);
        await actorMesh.animateBounce();
      } else if (event.type === 'combatant_defeat' && targetMesh) {
        targetMesh.showCombatNotification('💀 DEFEATED', 'hit', 2000);
        targetMesh.animateDefeat();
      }
    }

    const winner = results.winnerId ? results.updatedCombatants[results.winnerId] : undefined;
    if (winner) {
      this.hud.logTicker(`🏆 ${winner.name} is the Victor!`);
    }
  }

  /** Plans a choice for the local combatant, or undefined before we have one. */
  private planChoice(actionId: string, direction: Direction | undefined): ActionPlan | undefined {
    if (!this.myPlayerId) return undefined;
    const myChar = this.characters.get(this.myPlayerId);
    if (!myChar) return undefined;
    return planAction(
      myChar.combatant,
      direction ? { actionId, direction } : { actionId },
      { width: this.board.width, height: this.board.height }
    );
  }

  /** A direction alone means "Step that way" until a Strike or Block is chosen (ADR 0005). */
  private selectDirection(dir: Direction) {
    const actionId = this.selectedAction === HOLD_ACTION.id ? STEP_ACTION.id : this.selectedAction;
    this.trySelect(actionId, dir);
  }

  /**
   * Stages a new Action if it is legal and locks it in. A rejected choice is never sent:
   * the player sees why, and the previously staged Action stays.
   */
  private trySelect(actionId: string, direction: Direction | undefined) {
    if (this.isResolvingPhase) {
      this.syncHudSelection();
      return;
    }
    const plan = this.planChoice(actionId, direction);
    if (plan && !plan.ok) {
      this.hud.flashRejected(describeRejection(plan.reason));
      this.syncHudSelection();
      return;
    }
    this.selectedAction = actionId;
    this.selectedDirection = actionId === HOLD_ACTION.id ? undefined : direction;
    this.syncHudSelection();
    this.updateTargetHighlight();
    this.autoCommitAction();
  }

  private syncHudSelection() {
    const plan = this.planChoice(this.selectedAction, this.selectedDirection);
    const isHold = this.selectedAction === HOLD_ACTION.id;
    this.hud.setAction(this.selectedAction);
    this.hud.setDirection(isHold ? undefined : plan?.ok ? plan.action.direction : this.selectedDirection);
  }

  private updateTargetHighlight() {
    if (!this.myPlayerId) return;
    const myChar = this.characters.get(this.myPlayerId);
    const plan = this.planChoice(this.selectedAction, this.selectedDirection);
    if (!myChar || !plan?.ok || plan.action.actionId === HOLD_ACTION.id) {
      this.board.clearHighlight('player');
      this.board.clearTargetTelegraph();
      myChar?.clearPlanningIntent();
      return;
    }

    const { actionId, direction, targetTile } = plan.action;
    const windUp = ACTIONS[actionId]?.windUpTime ?? STEP_ACTION.windUpTime;

    // 1. Telegraph directly on Character (Wind-Up Ready Stance & Overhead Billboard)
    myChar.setPlanningIntent(actionId, direction, windUp);

    // 2. Telegraph directly on Board (Target Reticle & Directional Trajectory Arrow)
    this.board.setTargetTelegraph(
      myChar.combatant.position.x,
      myChar.combatant.position.y,
      targetTile.x,
      targetTile.y,
      actionId,
      direction,
      windUp
    );

    // Color code per action for ground square fallback
    let color = 0x3b82f6; // Blue for Step
    if (actionId === 'strike_fast') color = 0xf59e0b; // Amber for Fast
    else if (actionId === 'strike_heavy') color = 0xef4444; // Red for Heavy
    else if (actionId === 'block') color = 0x06b6d4; // Cyan for Block

    this.board.setHighlight(targetTile.x, targetTile.y, color, 'player');
    myChar.updateFacing(direction);
  }

  private autoCommitAction() {
    if (!this.myPlayerId || this.isResolvingPhase) return;
    const plan = this.planChoice(this.selectedAction, this.selectedDirection);
    if (!plan?.ok) return;

    const { actionId, direction } = plan.action;
    const action: LockInAction =
      actionId === HOLD_ACTION.id ? { actionId: 'hold' } : { actionId, direction };
    this.network.send({ type: 'lock_in', action });

    const actionName = (ACTIONS[actionId]?.name ?? actionId).toUpperCase();
    this.hud.setCommitted(true, actionId === HOLD_ACTION.id ? actionName : `${actionName} → ${direction}`);
  }

  private onMouseMove(event: MouseEvent) {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
  }

  private onMouseClick(event: MouseEvent) {
    if (!this.myPlayerId || this.isResolvingPhase) return;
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
        // Use getDirectionTowards so clicking on enemies/tiles in that direction cleanly aims & commits!
        const dir = getDirectionTowards(myChar.combatant.position, { x: tx, y: ty });
        if (dir) {
          this.selectDirection(dir);
        }
      }
    }
  }

  // Web Gamepad Support
  private pollGamepad() {
    // Feature check: the Gamepad API is absent in some browsers and insecure (http) contexts.
    if (!('getGamepads' in navigator)) return;
    const [gp] = navigator.getGamepads();
    if (!gp || !gp.connected) return;

    // D-Pad / Left Stick Direction
    const deadzone = 0.45;
    const [axisX = 0, axisY = 0] = gp.axes;
    let dir: Direction | null = null;
    if (axisY < -deadzone || gp.buttons[12]?.pressed) dir = 'N';
    else if (axisY > deadzone || gp.buttons[13]?.pressed) dir = 'S';
    else if (axisX < -deadzone || gp.buttons[14]?.pressed) dir = 'W';
    else if (axisX > deadzone || gp.buttons[15]?.pressed) dir = 'E';

    if (dir && dir !== this.selectedDirection && !this.isResolvingPhase) {
      this.selectDirection(dir);
    }

    // Face Buttons (debounced)
    // Button 2 (X / West): Fast Strike
    if (gp.buttons[2]?.pressed && !this.lastGamepadButtons[2] && !this.isResolvingPhase) {
      this.trySelect('strike_fast', this.selectedDirection);
    }
    // Button 3 (Y / North): Heavy Strike
    if (gp.buttons[3]?.pressed && !this.lastGamepadButtons[3] && !this.isResolvingPhase) {
      this.trySelect('strike_heavy', this.selectedDirection);
    }
    // Button 1 (B / East): Block
    if (gp.buttons[1]?.pressed && !this.lastGamepadButtons[1] && !this.isResolvingPhase) {
      this.trySelect('block', this.selectedDirection);
    }
    // Button 0 (A / South): Cancel
    if (gp.buttons[0]?.pressed && !this.lastGamepadButtons[0] && !this.isResolvingPhase) {
      this.trySelect(HOLD_ACTION.id, undefined);
    }

    this.lastGamepadButtons = gp.buttons.map((b) => b.pressed);
  }

  private animate() {
    requestAnimationFrame(this.animate.bind(this));
    this.pollGamepad();

    const now = performance.now();

    // Smooth continuous 60fps timer update
    if (this.currentPhase === 'waiting') {
      this.hud.updateSmoothTimer(1, 0);
    } else {
      const elapsed = now - this.phaseStartTime;
      const remaining = Math.max(0, this.phaseDurationMs - elapsed);
      const ratio = this.phaseDurationMs > 0 ? remaining / this.phaseDurationMs : 0;
      this.hud.updateSmoothTimer(ratio, remaining / 1000);
    }

    // Update board floor reticle pulse
    this.board.update(now);

    for (const char of this.characters.values()) {
      char.update(this.scene.camera);
    }
    this.scene.render();
  }
}

function describeRejection(reason: ActionRejection): string {
  switch (reason) {
    case 'tile_unenterable':
      return "Can't step off the Map";
    case 'defeated':
      return 'You are defeated';
    case 'unknown_action':
    case 'unknown_direction':
    case 'not_in_class':
      return 'Action not available';
  }
}

// Start application when DOM loaded
window.addEventListener('DOMContentLoaded', () => {
  new GameApp();
});
