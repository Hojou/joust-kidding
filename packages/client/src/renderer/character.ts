import { Combatant, Direction, Position } from '@game/shared';
import * as THREE from 'three';

const DIR_YAW: Record<Direction, number> = {
  N: Math.PI,
  S: 0,
  E: Math.PI / 2,
  W: -Math.PI / 2,
  STAY: 0,
};

export class CharacterMesh {
  public group: THREE.Group;
  public modelGroup: THREE.Group;
  public overheadGroup: THREE.Group;
  public combatant: Combatant;

  private healthBarFill!: THREE.Mesh;
  private isSelf: boolean;
  private auraMesh!: THREE.Mesh;
  private staggerRingMesh!: THREE.Mesh;
  private shieldMesh!: THREE.Mesh;
  private rightArm!: THREE.Mesh;
  private leftArm!: THREE.Mesh;
  private swordGroup!: THREE.Group;
  private bladeMesh!: THREE.Mesh;
  private flashMaterials: THREE.MeshStandardMaterial[] = [];
  private hitFlashUntil = 0;
  private animToken = 0;

  // Overhead canvas label badge
  private labelCanvas!: HTMLCanvasElement;
  private labelCtx!: CanvasRenderingContext2D;
  private labelTexture!: THREE.CanvasTexture;
  private labelMesh!: THREE.Mesh;

  // Floating Action Notification Billboard
  private notifyCanvas!: HTMLCanvasElement;
  private notifyCtx!: CanvasRenderingContext2D;
  private notifyTexture!: THREE.CanvasTexture;
  private notifyMesh!: THREE.Mesh;
  private notifyHideTime = 0;

  // Real-time Planning Telegraph Billboard (Visible directly on character during planning)
  private telegraphCanvas!: HTMLCanvasElement;
  private telegraphCtx!: CanvasRenderingContext2D;
  private telegraphTexture!: THREE.CanvasTexture;
  private telegraphMesh!: THREE.Mesh;

  constructor(scene: THREE.Scene, combatant: Combatant, isSelf = false) {
    this.combatant = combatant;
    this.isSelf = isSelf;

    this.group = new THREE.Group();
    this.modelGroup = new THREE.Group();
    this.overheadGroup = new THREE.Group();

    this.buildLowPolyModel(isSelf);
    this.buildHealthBar();
    this.buildAura();
    this.buildActionNotification();
    this.buildPlanningTelegraph();

    this.group.add(this.modelGroup);
    this.group.add(this.overheadGroup);

    this.group.position.set(combatant.position.x, 0, combatant.position.y);
    this.modelGroup.rotation.y = DIR_YAW[combatant.facing] || 0;

    scene.add(this.group);
  }

  private buildLowPolyModel(isSelf: boolean) {
    // Colors
    const armorColor = isSelf ? 0x2563eb : 0xd97706; // Blue for player, Orange/Gold for opponent/bot
    const metalColor = 0x94a3b8;
    const trimColor = 0xf59e0b;

    const armorMat = new THREE.MeshStandardMaterial({
      color: armorColor,
      roughness: 0.5,
      metalness: 0.3,
      flatShading: true,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: metalColor,
      roughness: 0.3,
      metalness: 0.8,
      flatShading: true,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: trimColor,
      roughness: 0.4,
      metalness: 0.5,
      flatShading: true,
    });
    this.flashMaterials = [armorMat, metalMat, trimMat];

    // 1. Torso / Breastplate
    const torsoGeo = new THREE.BoxGeometry(0.36, 0.45, 0.28);
    const torso = new THREE.Mesh(torsoGeo, armorMat);
    torso.position.y = 0.45;
    torso.castShadow = true;
    this.modelGroup.add(torso);

    // 2. Head / Helmet
    const headGeo = new THREE.BoxGeometry(0.26, 0.28, 0.26);
    const head = new THREE.Mesh(headGeo, metalMat);
    head.position.y = 0.78;
    head.castShadow = true;
    this.modelGroup.add(head);

    // Visor slit
    const visorGeo = new THREE.BoxGeometry(0.2, 0.06, 0.04);
    const visorMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.78, 0.13);
    this.modelGroup.add(visor);

    // Helmet Crest / Plume
    const crestGeo = new THREE.BoxGeometry(0.06, 0.12, 0.24);
    const crest = new THREE.Mesh(crestGeo, trimMat);
    crest.position.set(0, 0.94, 0);
    this.modelGroup.add(crest);

    // 3. Legs
    const legGeo = new THREE.BoxGeometry(0.12, 0.25, 0.12);
    const leftLeg = new THREE.Mesh(legGeo, metalMat);
    leftLeg.position.set(-0.1, 0.125, 0);
    leftLeg.castShadow = true;
    this.modelGroup.add(leftLeg);

    const rightLeg = new THREE.Mesh(legGeo, metalMat);
    rightLeg.position.set(0.1, 0.125, 0);
    rightLeg.castShadow = true;
    this.modelGroup.add(rightLeg);

    // 4. Arms & Shield (Left)
    const armGeo = new THREE.BoxGeometry(0.1, 0.3, 0.1);
    this.leftArm = new THREE.Mesh(armGeo, armorMat);
    this.leftArm.position.set(-0.24, 0.42, 0);
    this.modelGroup.add(this.leftArm);

    const shieldGeo = new THREE.BoxGeometry(0.08, 0.35, 0.26);
    const shield = new THREE.Mesh(shieldGeo, trimMat);
    shield.position.set(-0.3, 0.42, 0.08);
    shield.castShadow = true;
    this.shieldMesh = shield;
    this.modelGroup.add(shield);

    // 5. Sword (Right hand)
    this.rightArm = new THREE.Mesh(armGeo, armorMat);
    this.rightArm.position.set(0.24, 0.42, 0);
    this.modelGroup.add(this.rightArm);

    this.swordGroup = new THREE.Group();
    this.swordGroup.position.set(0.24, 0.35, 0.1);

    const bladeGeo = new THREE.BoxGeometry(0.04, 0.45, 0.08);
    this.bladeMesh = new THREE.Mesh(bladeGeo, metalMat);
    this.bladeMesh.position.y = 0.22;
    this.bladeMesh.castShadow = true;
    this.swordGroup.add(this.bladeMesh);

    const crossguardGeo = new THREE.BoxGeometry(0.06, 0.04, 0.18);
    const crossguard = new THREE.Mesh(crossguardGeo, trimMat);
    crossguard.position.y = 0.02;
    this.swordGroup.add(crossguard);

    this.modelGroup.add(this.swordGroup);
  }

  private buildHealthBar() {
    this.overheadGroup.position.set(0, 1.38, 0);

    // 1. Text badge canvas sprite
    this.labelCanvas = document.createElement('canvas');
    this.labelCanvas.width = 256;
    this.labelCanvas.height = 64;
    this.labelCtx = this.labelCanvas.getContext('2d')!;
    this.labelTexture = new THREE.CanvasTexture(this.labelCanvas);
    this.labelTexture.minFilter = THREE.LinearFilter;

    const labelMat = new THREE.MeshBasicMaterial({
      map: this.labelTexture,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const labelGeo = new THREE.PlaneGeometry(0.85, 0.22);
    this.labelMesh = new THREE.Mesh(labelGeo, labelMat);
    this.labelMesh.position.set(0, 0.16, 0.01);
    this.overheadGroup.add(this.labelMesh);

    // 2. Outer Bezel / Border (Dark charcoal backing)
    const bezelGeo = new THREE.PlaneGeometry(0.92, 0.15);
    const bezelMat = new THREE.MeshBasicMaterial({
      color: 0x090d16,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const bezel = new THREE.Mesh(bezelGeo, bezelMat);
    bezel.position.set(0, 0, 0);
    this.overheadGroup.add(bezel);

    // 3. Track (Dark slate empty bar)
    const trackGeo = new THREE.PlaneGeometry(0.88, 0.11);
    const trackMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const track = new THREE.Mesh(trackGeo, trackMat);
    track.position.set(0, 0, 0.002);
    this.overheadGroup.add(track);

    // 4. Fill Bar
    const fillGeo = new THREE.PlaneGeometry(0.86, 0.09);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.healthBarFill = new THREE.Mesh(fillGeo, fillMat);
    this.healthBarFill.position.set(0, 0, 0.004);
    this.overheadGroup.add(this.healthBarFill);

    // 5. Strike Notches (4 hit segments -> 3 divider lines at 25%, 50%, 75%)
    const notchGeo = new THREE.PlaneGeometry(0.016, 0.11);
    const notchMat = new THREE.MeshBasicMaterial({
      color: 0x090d16,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const notchOffsets = [-0.215, 0, 0.215];
    for (const off of notchOffsets) {
      const notch = new THREE.Mesh(notchGeo, notchMat);
      notch.position.set(off, 0, 0.006);
      this.overheadGroup.add(notch);
    }

    this.drawLabel(this.combatant.health, this.combatant.maxHealth);
  }

  private buildAura() {
    // Glowing radiant aura ring around character base for Advantage
    const auraGeo = new THREE.RingGeometry(0.38, 0.58, 32);
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    this.auraMesh = new THREE.Mesh(auraGeo, auraMat);
    this.auraMesh.rotation.x = -Math.PI / 2;
    this.auraMesh.position.y = 0.04;
    this.auraMesh.visible = false;
    this.group.add(this.auraMesh);

    // Jagged orange-red ring around character base for Stagger
    const staggerGeo = new THREE.RingGeometry(0.41, 0.56, 6);
    const staggerMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    this.staggerRingMesh = new THREE.Mesh(staggerGeo, staggerMat);
    this.staggerRingMesh.rotation.x = -Math.PI / 2;
    this.staggerRingMesh.position.y = 0.045;
    this.staggerRingMesh.visible = false;
    this.group.add(this.staggerRingMesh);
  }

  private buildActionNotification() {
    this.notifyCanvas = document.createElement('canvas');
    this.notifyCanvas.width = 384;
    this.notifyCanvas.height = 80;
    this.notifyCtx = this.notifyCanvas.getContext('2d')!;
    this.notifyTexture = new THREE.CanvasTexture(this.notifyCanvas);
    this.notifyTexture.minFilter = THREE.LinearFilter;

    const mat = new THREE.MeshBasicMaterial({
      map: this.notifyTexture,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const geo = new THREE.PlaneGeometry(1.2, 0.28);
    this.notifyMesh = new THREE.Mesh(geo, mat);
    this.notifyMesh.position.set(0, 0.44, 0.02);
    this.notifyMesh.visible = false;
    this.overheadGroup.add(this.notifyMesh);
  }

  private buildPlanningTelegraph() {
    this.telegraphCanvas = document.createElement('canvas');
    this.telegraphCanvas.width = 384;
    this.telegraphCanvas.height = 96;
    this.telegraphCtx = this.telegraphCanvas.getContext('2d')!;
    this.telegraphTexture = new THREE.CanvasTexture(this.telegraphCanvas);
    this.telegraphTexture.minFilter = THREE.LinearFilter;

    const mat = new THREE.MeshBasicMaterial({
      map: this.telegraphTexture,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const geo = new THREE.PlaneGeometry(1.3, 0.32);
    this.telegraphMesh = new THREE.Mesh(geo, mat);
    this.telegraphMesh.position.set(0, 0.44, 0.03);
    this.telegraphMesh.visible = false;
    this.overheadGroup.add(this.telegraphMesh);
  }

  public setPlanningIntent(actionId: string, dir: Direction, windUpTime = 0.15) {
    if (dir !== 'STAY') {
      this.updateFacing(dir);
    }

    // Apply Real-time Wind-Up Telegraph Stance on 3D character model
    if (actionId === 'strike_fast') {
      // Coiled ready-to-jab stance: drawn back tight, sword leveled forward horizontally
      this.modelGroup.position.y = -0.04;
      this.modelGroup.rotation.x = 0.16;
      if (this.rightArm) {
        this.rightArm.rotation.x = -0.7;
        this.rightArm.position.set(0.24, 0.42, -0.08);
      }
      if (this.swordGroup) {
        this.swordGroup.rotation.x = 1.4;
        this.swordGroup.position.set(0.24, 0.40, 0.06);
      }
      if (this.shieldMesh) {
        this.shieldMesh.position.set(-0.28, 0.40, 0.04);
        this.shieldMesh.rotation.y = 0;
      }
    } else if (actionId === 'strike_heavy') {
      // Powerful overhead wind-up stance: sword held high with arched back
      this.modelGroup.position.y = 0.02;
      this.modelGroup.rotation.x = -0.20;
      if (this.rightArm) {
        this.rightArm.rotation.x = -1.6;
        this.rightArm.position.set(0.22, 0.62, 0.04);
      }
      if (this.swordGroup) {
        this.swordGroup.rotation.x = -1.8;
        this.swordGroup.position.set(0.22, 0.65, 0.0);
      }
      if (this.shieldMesh) {
        this.shieldMesh.position.set(-0.28, 0.38, 0.04);
        this.shieldMesh.rotation.y = 0;
      }
    } else if (actionId === 'block') {
      // Braced turtle guard: shield locked directly in front of torso
      this.modelGroup.position.y = -0.04;
      this.modelGroup.rotation.x = 0.08;
      if (this.shieldMesh) {
        this.shieldMesh.position.set(-0.16, 0.44, 0.28);
        this.shieldMesh.rotation.y = -0.22;
      }
      if (this.rightArm) {
        this.rightArm.rotation.x = -0.3;
      }
      if (this.swordGroup) {
        this.swordGroup.rotation.x = 0.4;
        this.swordGroup.position.set(0.24, 0.35, 0.05);
      }
    } else if (actionId === 'step' && dir !== 'STAY') {
      // Sprinter anticipation lean forward
      this.modelGroup.position.y = -0.02;
      this.modelGroup.rotation.x = 0.22;
      if (this.rightArm) this.rightArm.rotation.x = 0.2;
      if (this.swordGroup) this.swordGroup.rotation.x = 0.1;
      if (this.shieldMesh) {
        this.shieldMesh.position.set(-0.3, 0.42, 0.08);
        this.shieldMesh.rotation.y = 0;
      }
    } else {
      this.resetIdlePose();
    }

    // Overhead Telegraph Billboard (directly over character so player never has to look down at buttons)
    if (this.isSelf && this.telegraphCtx) {
      const ctx = this.telegraphCtx;
      const w = this.telegraphCanvas.width;
      const h = this.telegraphCanvas.height;
      ctx.clearRect(0, 0, w, h);

      let actionName = 'FAST STRIKE';
      let icon = '⚡';
      let bgColor = 'rgba(217, 119, 6, 0.95)';
      let borderColor = '#f59e0b';
      let textColor = '#fef3c7';

      if (actionId === 'strike_fast') {
        actionName = 'FAST STRIKE';
        icon = '⚡';
        bgColor = 'rgba(180, 83, 9, 0.96)';
        borderColor = '#f59e0b';
        textColor = '#fef3c7';
      } else if (actionId === 'strike_heavy') {
        actionName = 'HEAVY STRIKE';
        icon = '💥';
        bgColor = 'rgba(185, 28, 28, 0.96)';
        borderColor = '#ef4444';
        textColor = '#fee2e2';
      } else if (actionId === 'block') {
        actionName = 'DEFENSIVE BLOCK';
        icon = '🛡️';
        bgColor = 'rgba(14, 116, 144, 0.96)';
        borderColor = '#06b6d4';
        textColor = '#cffafe';
      } else if (actionId === 'step') {
        actionName = dir === 'STAY' ? 'HOLD POSITION' : 'STEP MOVE';
        icon = dir === 'STAY' ? '⏸️' : '🚶';
        bgColor = 'rgba(30, 58, 138, 0.96)';
        borderColor = '#3b82f6';
        textColor = '#eff6ff';
      }

      ctx.save();
      ctx.beginPath();
      const radius = 14;
      const padX = 8;
      const padY = 6;
      const pillW = w - padX * 2;
      const pillH = h - padY * 2;
      if (ctx.roundRect) {
        ctx.roundRect(padX, padY, pillW, pillH, radius);
      } else {
        ctx.rect(padX, padY, pillW, pillH);
      }
      ctx.fillStyle = bgColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 4;
      ctx.shadowColor = borderColor;
      ctx.shadowBlur = 10;
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 5;

      const dirStr = dir === 'STAY' ? 'STAY' : `[${dir}]`;
      ctx.font = '900 24px system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${icon} ${actionName} → ${dirStr}`, w / 2, h / 2 - 12);

      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.fillStyle = textColor;
      ctx.fillText(`WIND-UP: ${windUpTime.toFixed(2)}s • LOCKED IN`, w / 2, h / 2 + 16);
      ctx.restore();

      this.telegraphTexture.needsUpdate = true;
      this.telegraphMesh.visible = true;
    }
  }

  public clearPlanningIntent() {
    this.cancelAnimations();
    this.resetIdlePose();
    if (this.telegraphMesh) {
      this.telegraphMesh.visible = false;
    }
  }

  public hidePlanningTelegraph() {
    if (this.telegraphMesh) {
      this.telegraphMesh.visible = false;
    }
  }

  public cancelAnimations() {
    this.animToken++;
  }

  public animateHitFlash(durationMs = 110) {
    this.hitFlashUntil = performance.now() + durationMs;
  }

  public resetIdlePose() {
    this.modelGroup.position.set(0, 0, 0);
    this.modelGroup.rotation.x = 0;
    this.modelGroup.rotation.z = 0;
    if (this.rightArm) {
      this.rightArm.position.set(0.24, 0.42, 0);
      this.rightArm.rotation.set(0, 0, 0);
    }
    if (this.leftArm) {
      this.leftArm.position.set(-0.24, 0.42, 0);
      this.leftArm.rotation.set(0, 0, 0);
    }
    if (this.swordGroup) {
      this.swordGroup.position.set(0.24, 0.35, 0.1);
      this.swordGroup.rotation.set(0, 0, 0);
    }
    if (this.shieldMesh) {
      this.shieldMesh.position.set(-0.3, 0.42, 0.08);
      this.shieldMesh.rotation.set(0, 0, 0);
    }
  }

  public showCombatNotification(
    text: string,
    type: 'action' | 'hit' | 'blocked' | 'whiff' | 'clash' | 'disrupted' = 'action',
    durationMs = 1500
  ) {
    if (!this.notifyCtx) return;
    const w = this.notifyCanvas.width;
    const h = this.notifyCanvas.height;
    this.notifyCtx.clearRect(0, 0, w, h);

    let bgColor = 'rgba(15, 23, 42, 0.94)';
    let borderColor = '#38bdf8';
    let textColor = '#ffffff';

    switch (type) {
      case 'action':
        bgColor = 'rgba(30, 58, 138, 0.96)';
        borderColor = '#60a5fa';
        textColor = '#f8fafc';
        break;
      case 'hit':
        bgColor = 'rgba(185, 28, 28, 0.96)';
        borderColor = '#ef4444';
        textColor = '#fef2f2';
        break;
      case 'blocked':
        bgColor = 'rgba(14, 116, 144, 0.96)';
        borderColor = '#06b6d4';
        textColor = '#cffafe';
        break;
      case 'whiff':
        bgColor = 'rgba(51, 65, 85, 0.92)';
        borderColor = '#94a3b8';
        textColor = '#cbd5e1';
        break;
      case 'clash':
        bgColor = 'rgba(126, 34, 206, 0.96)';
        borderColor = '#c084fc';
        textColor = '#faf5ff';
        break;
      case 'disrupted':
        bgColor = 'rgba(217, 119, 6, 0.96)';
        borderColor = '#f59e0b';
        textColor = '#fef3c7';
        break;
    }

    this.notifyCtx.save();
    this.notifyCtx.beginPath();
    const radius = 14;
    const padX = 10;
    const padY = 8;
    const pillW = w - padX * 2;
    const pillH = h - padY * 2;

    if (this.notifyCtx.roundRect) {
      this.notifyCtx.roundRect(padX, padY, pillW, pillH, radius);
    } else {
      this.notifyCtx.rect(padX, padY, pillW, pillH);
    }

    this.notifyCtx.fillStyle = bgColor;
    this.notifyCtx.strokeStyle = borderColor;
    this.notifyCtx.lineWidth = 4;
    this.notifyCtx.shadowColor = borderColor;
    this.notifyCtx.shadowBlur = 10;
    this.notifyCtx.fill();
    this.notifyCtx.stroke();

    this.notifyCtx.textAlign = 'center';
    this.notifyCtx.textBaseline = 'middle';
    this.notifyCtx.font = '900 28px system-ui, sans-serif';
    this.notifyCtx.fillStyle = textColor;
    this.notifyCtx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    this.notifyCtx.shadowBlur = 6;
    this.notifyCtx.fillText(text, w / 2, h / 2);
    this.notifyCtx.restore();

    this.notifyTexture.needsUpdate = true;
    this.notifyMesh.visible = true;
    this.notifyMesh.scale.set(1.2, 1.2, 1.2);
    this.notifyHideTime = performance.now() + durationMs;
  }

  private drawLabel(hp: number, maxHp: number) {
    if (!this.labelCtx) return;
    const w = this.labelCanvas.width;
    const h = this.labelCanvas.height;
    this.labelCtx.clearRect(0, 0, w, h);

    const isCritical = hp <= 35 && hp > 0;
    const isDead = hp <= 0;

    // Draw background pill
    this.labelCtx.save();
    this.labelCtx.beginPath();
    const radius = 12;
    const padX = 14;
    const padY = 8;
    const pillW = w - padX * 2;
    const pillH = h - padY * 2;

    if (this.labelCtx.roundRect) {
      this.labelCtx.roundRect(padX, padY, pillW, pillH, radius);
    } else {
      this.labelCtx.rect(padX, padY, pillW, pillH);
    }

    if (isDead) {
      this.labelCtx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      this.labelCtx.strokeStyle = '#475569';
    } else if (isCritical) {
      this.labelCtx.fillStyle = 'rgba(185, 28, 28, 0.95)';
      this.labelCtx.strokeStyle = '#ef4444';
    } else if (this.isSelf) {
      this.labelCtx.fillStyle = 'rgba(30, 58, 138, 0.90)';
      this.labelCtx.strokeStyle = '#60a5fa';
    } else {
      this.labelCtx.fillStyle = 'rgba(30, 41, 59, 0.90)';
      this.labelCtx.strokeStyle = '#94a3b8';
    }

    this.labelCtx.lineWidth = 3;
    this.labelCtx.fill();
    this.labelCtx.stroke();

    // Text
    this.labelCtx.textAlign = 'center';
    this.labelCtx.textBaseline = 'middle';
    this.labelCtx.font = 'bold 22px system-ui, sans-serif';

    const tag = this.isSelf ? 'YOU' : this.combatant.name;
    const hpText = isDead ? 'DEFEATED' : `${Math.max(0, hp)}/${maxHp} HP`;

    if (isCritical) {
      this.labelCtx.fillStyle = '#fee2e2';
    } else if (this.isSelf) {
      this.labelCtx.fillStyle = '#ffffff';
    } else {
      this.labelCtx.fillStyle = '#f1f5f9';
    }

    this.labelCtx.fillText(`${tag} • ${hpText}`, w / 2, h / 2);
    this.labelCtx.restore();

    this.labelTexture.needsUpdate = true;
  }

  public setIsSelf(isSelf: boolean) {
    if (this.isSelf !== isSelf) {
      this.isSelf = isSelf;
      this.drawLabel(this.combatant.health, this.combatant.maxHealth);
    }
  }

  public updateFacing(dir: Direction) {
    if (dir !== 'STAY' && DIR_YAW[dir] !== undefined) {
      this.modelGroup.rotation.y = DIR_YAW[dir];
      this.combatant.facing = dir;
    }
  }

  // Reset when revived or restarted
  public resetAlive(c?: Combatant) {
    if (c) {
      this.combatant = c;
    }
    this.cancelAnimations();
    this.hitFlashUntil = 0;
    this.combatant.isAlive = true;
    this.modelGroup.rotation.x = 0;
    this.modelGroup.rotation.z = 0;
    this.modelGroup.rotation.y = DIR_YAW[this.combatant.facing] || 0;
    this.modelGroup.position.set(0, 0, 0);
    this.group.position.set(this.combatant.position.x, 0, this.combatant.position.y);
    this.overheadGroup.visible = true;
    if (this.notifyMesh) {
      this.notifyMesh.visible = false;
    }
    if (this.telegraphMesh) {
      this.telegraphMesh.visible = false;
    }
    this.resetIdlePose();
    this.updateHealth(this.combatant.health, this.combatant.maxHealth);
  }

  public update(camera: THREE.Camera) {
    const nowMs = performance.now();

    // Update impact hit-flash emissive pulse
    const isFlashing = nowMs < this.hitFlashUntil;
    for (const mat of this.flashMaterials) {
      if (isFlashing) {
        mat.emissive.setHex(0xff5544);
        mat.emissiveIntensity = 0.85;
      } else if (mat.emissiveIntensity !== 0) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }

    if (this.combatant.isAlive && this.combatant.health > 0) {
      this.overheadGroup.quaternion.copy(camera.quaternion);
      this.overheadGroup.visible = true;

      // Pulse Advantage glowing aura
      if (this.combatant.hasAdvantage) {
        this.auraMesh.visible = true;
        const now = nowMs * 0.005;
        const pulse = 0.65 + Math.sin(now) * 0.3;
        (this.auraMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
        this.auraMesh.scale.setScalar(0.95 + Math.sin(now) * 0.1);
      } else {
        this.auraMesh.visible = false;
      }

      // Pulse Stagger warning ring
      if (this.combatant.isStaggered) {
        this.staggerRingMesh.visible = true;
        const now = nowMs * 0.008;
        (this.staggerRingMesh.material as THREE.MeshBasicMaterial).opacity =
          0.55 + Math.sin(now * 1.7) * 0.3;
        this.staggerRingMesh.rotation.z = Math.sin(now * 2.2) * 0.28;
      } else {
        this.staggerRingMesh.visible = false;
      }

      // Planning telegraph billboard subtle breathing pulse
      if (this.telegraphMesh && this.telegraphMesh.visible) {
        const pulse = 1.0 + Math.sin(nowMs * 0.006) * 0.03;
        this.telegraphMesh.scale.set(pulse, pulse, 1);
      }

      // Action notification billboard auto-hide and scale decay
      if (this.notifyMesh && this.notifyMesh.visible) {
        if (nowMs > this.notifyHideTime) {
          this.notifyMesh.visible = false;
        } else {
          this.notifyMesh.scale.lerp(new THREE.Vector3(1, 1, 1), 0.1);
        }
      }
    } else {
      this.overheadGroup.visible = false;
      this.auraMesh.visible = false;
      this.staggerRingMesh.visible = false;
      if (this.telegraphMesh) {
        this.telegraphMesh.visible = false;
      }
    }
  }

  public updateHealth(hp: number, maxHp: number) {
    this.combatant.health = hp;
    this.combatant.maxHealth = maxHp;

    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    this.healthBarFill.scale.x = ratio;
    this.healthBarFill.position.x = -0.43 * (1 - ratio);

    const fillMat = this.healthBarFill.material as THREE.MeshBasicMaterial;
    if (ratio <= 0.35) {
      fillMat.color.setHex(0xef4444); // Critical red
    } else if (ratio <= 0.65) {
      fillMat.color.setHex(0xf59e0b); // Warning amber
    } else {
      fillMat.color.setHex(0x22c55e); // Healthy green
    }

    this.drawLabel(hp, maxHp);

    if (hp <= 0) {
      this.overheadGroup.visible = false;
    } else {
      this.overheadGroup.visible = true;
    }
  }

  // Snappy hop-step animation
  public animateStep(to: Position, duration = 200): Promise<void> {
    const token = ++this.animToken;
    return new Promise((resolve) => {
      const startX = this.group.position.x;
      const startZ = this.group.position.z;
      const startTime = performance.now();

      const animate = (time: number) => {
        if (token !== this.animToken) {
          resolve();
          return;
        }
        const elapsed = time - startTime;
        const t = Math.min(1, elapsed / duration);

        // Linear X/Z + parabolic Y hop
        this.group.position.x = startX + (to.x - startX) * t;
        this.group.position.z = startZ + (to.y - startZ) * t;
        this.group.position.y = Math.sin(t * Math.PI) * 0.35; // hop height

        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          this.group.position.set(to.x, 0, to.y);
          this.combatant.position = to;
          this.resetIdlePose();
          resolve();
        }
      };
      requestAnimationFrame(animate);
    });
  }

  // Smooth knockback slide for Sumo Push displacement
  public animatePushSlide(to: Position, duration = 200): Promise<void> {
    const token = ++this.animToken;
    return new Promise((resolve) => {
      const startX = this.group.position.x;
      const startZ = this.group.position.z;
      const startTime = performance.now();

      const animate = (time: number) => {
        if (token !== this.animToken) {
          resolve();
          return;
        }
        const elapsed = time - startTime;
        const t = Math.min(1, elapsed / duration);
        const eased = 1 - (1 - t) * (1 - t);

        this.group.position.x = startX + (to.x - startX) * eased;
        this.group.position.z = startZ + (to.y - startZ) * eased;
        this.group.position.y = 0;
        this.modelGroup.rotation.x = -0.22 * (1 - t);

        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          this.group.position.set(to.x, 0, to.y);
          this.combatant.position = to;
          this.resetIdlePose();
          resolve();
        }
      };
      requestAnimationFrame(animate);
    });
  }

  // Continuous wind-up hold for strikes that will be disrupted mid-swing
  public animateWindUpHold(actionId: string, durationMs = 500): void {
    const token = ++this.animToken;
    const isFast = actionId === 'strike_fast';
    const startTime = performance.now();
    const total = Math.max(120, durationMs);

    const animate = (time: number) => {
      if (token !== this.animToken) return;
      const subT = Math.min(1, (time - startTime) / total);

      if (isFast) {
        this.modelGroup.rotation.x = -0.15 * subT;
        if (this.rightArm) this.rightArm.rotation.x = -0.8 * subT;
        if (this.swordGroup) {
          this.swordGroup.rotation.x = 1.35 * subT;
          this.swordGroup.position.z = 0.1 - 0.18 * subT;
        }
      } else {
        this.modelGroup.rotation.x = -0.28 * subT;
        if (this.rightArm) {
          this.rightArm.rotation.x = -1.8 * subT;
          this.rightArm.position.y = 0.42 + 0.25 * subT;
        }
        if (this.swordGroup) {
          this.swordGroup.rotation.x = -1.9 * subT;
          this.swordGroup.position.y = 0.35 + 0.35 * subT;
        }
      }

      if (subT < 1) {
        requestAnimationFrame(animate);
      }
    };
    requestAnimationFrame(animate);
  }

  // Timeline-synchronized strike with ready-pose continuity
  public animateStrikeAt(
    isFast: boolean,
    impactDelayMs: number,
    fromReadyPose: boolean,
    onExecute?: () => void
  ): Promise<void> {
    const token = ++this.animToken;
    return new Promise((resolve) => {
      const startTime = performance.now();
      const impactMs = Math.max(85, impactDelayMs);
      const swingMs = Math.min(60, Math.floor(impactMs * 0.45));
      const raiseMs = impactMs - swingMs;
      const holdMs = isFast ? 45 : 65;
      const recoverMs = isFast ? 170 : 210;
      const totalMs = impactMs + holdMs + recoverMs;
      let executed = false;

      const animate = (time: number) => {
        if (token !== this.animToken) {
          resolve();
          return;
        }
        const elapsed = time - startTime;

        if (elapsed < raiseMs) {
          const subT = raiseMs > 0 ? elapsed / raiseMs : 1;
          if (isFast) {
            if (fromReadyPose) {
              this.modelGroup.position.y = -0.04;
              this.modelGroup.rotation.x = 0.16 - 0.20 * subT;
              if (this.rightArm) {
                this.rightArm.rotation.x = -0.7 - 0.2 * subT;
                this.rightArm.position.set(0.24, 0.42, -0.08);
              }
              if (this.swordGroup) {
                this.swordGroup.rotation.x = 1.4;
                this.swordGroup.position.set(0.24, 0.40, 0.06 - 0.14 * subT);
              }
            } else {
              this.modelGroup.rotation.x = -0.15 * subT;
              if (this.rightArm) this.rightArm.rotation.x = -0.8 * subT;
              if (this.swordGroup) {
                this.swordGroup.rotation.x = 1.35 * subT;
                this.swordGroup.position.z = 0.1 - 0.18 * subT;
              }
            }
          } else {
            if (fromReadyPose) {
              this.modelGroup.position.y = 0.02;
              this.modelGroup.rotation.x = -0.20 - 0.10 * subT;
              if (this.rightArm) {
                this.rightArm.rotation.x = -1.6 - 0.25 * subT;
                this.rightArm.position.set(0.22, 0.62 + 0.05 * subT, 0.04);
              }
              if (this.swordGroup) {
                this.swordGroup.rotation.x = -1.8 - 0.15 * subT;
                this.swordGroup.position.set(0.22, 0.65 + 0.05 * subT, 0);
              }
            } else {
              this.modelGroup.rotation.x = -0.28 * subT;
              if (this.rightArm) {
                this.rightArm.rotation.x = -1.8 * subT;
                this.rightArm.position.y = 0.42 + 0.25 * subT;
              }
              if (this.swordGroup) {
                this.swordGroup.rotation.x = -1.9 * subT;
                this.swordGroup.position.y = 0.35 + 0.35 * subT;
              }
            }
          }
        } else if (elapsed < impactMs) {
          const subT = swingMs > 0 ? (elapsed - raiseMs) / swingMs : 1;
          if (isFast) {
            this.modelGroup.position.y = 0;
            this.modelGroup.rotation.x = -0.04 + 0.40 * subT;
            if (this.rightArm) {
              this.rightArm.position.set(0.24, 0.42, 0);
              this.rightArm.rotation.x = -0.9 + 1.65 * subT;
            }
            if (this.swordGroup) {
              this.swordGroup.rotation.x = 1.55;
              this.swordGroup.position.set(0.24, 0.38, -0.08 + 0.44 * subT);
            }
          } else {
            this.modelGroup.position.y = 0;
            this.modelGroup.rotation.x = -0.30 + 0.70 * subT;
            if (this.rightArm) {
              this.rightArm.rotation.x = -1.85 + 2.45 * subT;
              this.rightArm.position.set(0.22, 0.67 - 0.35 * subT, 0);
            }
            if (this.swordGroup) {
              this.swordGroup.rotation.x = -1.95 + 2.75 * subT;
              this.swordGroup.position.set(0.22, 0.70 - 0.45 * subT, 0.1);
            }
          }
        } else if (elapsed < impactMs + holdMs) {
          if (!executed) {
            executed = true;
            onExecute?.();
          }
          if (isFast) {
            this.modelGroup.rotation.x = 0.36;
            if (this.rightArm) this.rightArm.rotation.x = 0.75;
            if (this.swordGroup) {
              this.swordGroup.rotation.x = 1.55;
              this.swordGroup.position.set(0.24, 0.38, 0.36);
            }
          } else {
            this.modelGroup.rotation.x = 0.40;
            if (this.rightArm) {
              this.rightArm.rotation.x = 0.60;
              this.rightArm.position.set(0.22, 0.32, 0);
            }
            if (this.swordGroup) {
              this.swordGroup.rotation.x = 0.80;
              this.swordGroup.position.set(0.22, 0.25, 0.1);
            }
          }
        } else {
          if (!executed) {
            executed = true;
            onExecute?.();
          }
          const subT = Math.min(1, (elapsed - impactMs - holdMs) / recoverMs);
          if (isFast) {
            this.modelGroup.rotation.x = 0.36 * (1 - subT);
            if (this.rightArm) this.rightArm.rotation.x = 0.75 * (1 - subT);
            if (this.swordGroup) {
              this.swordGroup.rotation.x = 1.55 * (1 - subT);
              this.swordGroup.position.z = 0.36 - 0.26 * subT;
            }
          } else {
            this.modelGroup.rotation.x = 0.40 * (1 - subT);
            if (this.rightArm) {
              this.rightArm.rotation.x = 0.60 * (1 - subT);
              this.rightArm.position.set(0.24, 0.32 + 0.1 * subT, 0);
            }
            if (this.swordGroup) {
              this.swordGroup.rotation.x = 0.80 * (1 - subT);
              this.swordGroup.position.set(0.24, 0.25 + 0.1 * subT, 0.1);
            }
          }
        }

        if (elapsed < totalMs) {
          requestAnimationFrame(animate);
        } else {
          if (!executed) onExecute?.();
          this.resetIdlePose();
          resolve();
        }
      };
      requestAnimationFrame(animate);
    });
  }

  // Two-Stage Fast Strike: Crisp 0.15s Wind-up pull-back, then 0.05s Lightning Jab execution
  public animateFastStrike(onExecute?: () => void): Promise<void> {
    return this.animateStrikeAt(true, 120, false, onExecute);
  }

  // Two-Stage Heavy Strike: Dramatic 0.35s Overhead Wind-up, then 0.15s Crashing Slam execution
  public animateHeavyStrike(onExecute?: () => void): Promise<void> {
    return this.animateStrikeAt(false, 250, false, onExecute);
  }

  // General strike animation dispatch
  public animateStrike(isFast = false, onExecute?: () => void): Promise<void> {
    if (isFast) {
      return this.animateFastStrike(onExecute);
    } else {
      return this.animateHeavyStrike(onExecute);
    }
  }

  // Firm shield thrust guard animation
  public animateBlock(onExecute?: () => void): Promise<void> {
    const token = ++this.animToken;
    return new Promise((resolve) => {
      if (!this.shieldMesh) return resolve();
      const origZ = 0.08;
      const startTime = performance.now();
      const duration = 280;
      let executed = false;

      const animate = (time: number) => {
        if (token !== this.animToken) {
          resolve();
          return;
        }
        const elapsed = time - startTime;
        const t = Math.min(1, elapsed / duration);

        if (t < 0.25) {
          const subT = t / 0.25;
          this.shieldMesh.position.z = origZ + 0.18 * subT;
          this.shieldMesh.rotation.y = -0.22 * subT;
        } else if (t < 0.70) {
          if (!executed) {
            executed = true;
            onExecute?.();
          }
          this.shieldMesh.position.z = origZ + 0.18;
          this.shieldMesh.rotation.y = -0.22;
        } else {
          const subT = (t - 0.70) / 0.30;
          this.shieldMesh.position.z = origZ + 0.18 * (1 - subT);
          this.shieldMesh.rotation.y = -0.22 * (1 - subT);
        }

        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          if (!executed) onExecute?.();
          this.resetIdlePose();
          resolve();
        }
      };
      requestAnimationFrame(animate);
    });
  }

  // Recoil wobble on hit / Sumo bounce / disruption
  public animateBounce(): Promise<void> {
    const token = ++this.animToken;
    return new Promise((resolve) => {
      const startTime = performance.now();
      const duration = 200;

      const animate = (time: number) => {
        if (token !== this.animToken) {
          resolve();
          return;
        }
        const elapsed = time - startTime;
        const t = Math.min(1, elapsed / duration);
        this.modelGroup.rotation.z = Math.sin(t * Math.PI * 4) * 0.22 * (1 - t);

        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          this.resetIdlePose();
          resolve();
        }
      };
      requestAnimationFrame(animate);
    });
  }

  // Defeat fall
  public animateDefeat() {
    this.cancelAnimations();
    this.combatant.isAlive = false;
    this.modelGroup.rotation.x = Math.PI / 2;
    this.modelGroup.rotation.z = 0;
    this.modelGroup.position.y = 0.1;
    this.overheadGroup.visible = false;
    this.auraMesh.visible = false;
    this.staggerRingMesh.visible = false;
    if (this.telegraphMesh) {
      this.telegraphMesh.visible = false;
    }
  }
}
