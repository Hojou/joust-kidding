import { CombatBadgeType } from '@game/shared';
import * as THREE from 'three';
import { roundRectPath } from './canvas.js';

export class EffectsManager {
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  // Floating 3D overhead combat badge (HIT, BLOCKED, WHIFF, CLASH, DISRUPTED, GUARD BREAK)
  public spawnCombatBadge(x: number, y: number, badge: CombatBadgeType) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;

    let bgColor = 'rgba(15, 23, 42, 0.9)';
    let borderColor = '#94a3b8';
    let textColor = '#ffffff';
    let badgeText: string = badge;
    let fontSize = 30;

    switch (badge) {
      case 'HIT':
        bgColor = 'rgba(185, 28, 28, 0.95)';
        borderColor = '#ef4444';
        textColor = '#fee2e2';
        badgeText = '💥 HIT';
        break;
      case 'BLOCKED':
        bgColor = 'rgba(14, 116, 144, 0.95)';
        borderColor = '#06b6d4';
        textColor = '#cffafe';
        badgeText = '🛡️ BLOCKED';
        break;
      case 'WHIFF':
        bgColor = 'rgba(51, 65, 85, 0.92)';
        borderColor = '#94a3b8';
        textColor = '#cbd5e1';
        badgeText = '💨 WHIFF';
        break;
      case 'CLASH':
        bgColor = 'rgba(126, 34, 206, 0.95)';
        borderColor = '#a855f7';
        textColor = '#f3e8ff';
        badgeText = '⚔️ CLASH!';
        break;
      case 'DISRUPTED':
        bgColor = 'rgba(217, 119, 6, 0.95)';
        borderColor = '#f59e0b';
        textColor = '#fef3c7';
        badgeText = '⚠️ DISRUPTED';
        break;
      case 'GUARD BREAK':
        bgColor = 'rgba(194, 65, 12, 0.95)';
        borderColor = '#fb923c';
        textColor = '#ffedd5';
        badgeText = '🔨 GUARD BREAK';
        fontSize = 24;
        break;
    }

    // Pill background
    ctx.save();
    ctx.beginPath();
    roundRectPath(ctx, 8, 8, 240, 64, 16);
    ctx.fillStyle = bgColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 4;
    ctx.fill();
    ctx.stroke();

    // Text
    ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 6;
    ctx.fillText(badgeText, 128, 40);
    ctx.restore();

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(1.6, 0.5, 1);
    sprite.position.set(x, 1.85, y);

    this.scene.add(sprite);

    const startTime = performance.now();
    const duration = 900;

    const animate = (time: number) => {
      const elapsed = time - startTime;
      const t = Math.min(1, elapsed / duration);

      // Bounce up and float
      sprite.position.y = 1.85 + Math.sin(t * Math.PI * 0.5) * 0.6;
      if (t > 0.6) {
        spriteMat.opacity = 1 - (t - 0.6) / 0.4;
      }

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this.scene.remove(sprite);
        texture.dispose();
        spriteMat.dispose();
      }
    };
    requestAnimationFrame(animate);
  }

  // Floating 3D combat damage text
  public spawnDamageText(x: number, y: number, damage: number) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;

    ctx.font = 'bold 36px Arial';
    ctx.fillStyle = '#ef4444';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'black';
    ctx.shadowBlur = 4;
    ctx.fillText(`-${damage}`, 64, 32);

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(1.2, 0.6, 1);
    sprite.position.set(x, 1.5, y);

    this.scene.add(sprite);

    const startTime = performance.now();
    const duration = 800;

    const animate = (time: number) => {
      const elapsed = time - startTime;
      const t = Math.min(1, elapsed / duration);

      sprite.position.y = 1.5 + t * 0.8;
      spriteMat.opacity = 1 - t;

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this.scene.remove(sprite);
        texture.dispose();
        spriteMat.dispose();
      }
    };
    requestAnimationFrame(animate);
  }

  // Spark burst on sword hit
  public spawnHitSparks(x: number, y: number) {
    const particleCount = 12;
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const velocities: THREE.Vector3[] = [];

    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = x;
      positions[i * 3 + 1] = 0.5;
      positions[i * 3 + 2] = y;

      const angle = Math.random() * Math.PI * 2;
      const speed = 0.05 + Math.random() * 0.08;
      velocities.push(
        new THREE.Vector3(
          Math.cos(angle) * speed,
          0.04 + Math.random() * 0.06,
          Math.sin(angle) * speed
        )
      );
    }

    const positionAttr = new THREE.BufferAttribute(positions, 3);
    geom.setAttribute('position', positionAttr);
    const mat = new THREE.PointsMaterial({
      color: 0xf59e0b,
      size: 0.15,
      transparent: true,
      opacity: 1,
    });

    const points = new THREE.Points(geom, mat);
    this.scene.add(points);

    const startTime = performance.now();
    const duration = 400;

    const animate = (time: number) => {
      const elapsed = time - startTime;
      const t = Math.min(1, elapsed / duration);

      for (const [i, v] of velocities.entries()) {
        positionAttr.setXYZ(
          i,
          positionAttr.getX(i) + v.x,
          positionAttr.getY(i) + v.y,
          positionAttr.getZ(i) + v.z
        );
        v.y -= 0.003; // gravity
      }
      positionAttr.needsUpdate = true;
      mat.opacity = 1 - t;

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this.scene.remove(points);
        geom.dispose();
        mat.dispose();
      }
    };
    requestAnimationFrame(animate);
  }
}
