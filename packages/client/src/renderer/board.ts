import * as THREE from 'three';

export class BoardRenderer {
  public group: THREE.Group;
  public tileMeshes: THREE.Mesh[][] = [];
  private width: number;
  private height: number;

  constructor(scene: THREE.Scene, width = 7, height = 7) {
    this.width = width;
    this.height = height;
    this.group = new THREE.Group();

    // Stone tile material
    const tileMaterial = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.8,
      metalness: 0.1,
      flatShading: true,
    });

    const altTileMaterial = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.85,
      metalness: 0.1,
      flatShading: true,
    });

    const tileGeo = new THREE.BoxGeometry(0.92, 0.4, 0.92);

    // Create 7x7 grid of tiles
    for (let x = 0; x < width; x++) {
      this.tileMeshes[x] = [];
      for (let y = 0; y < height; y++) {
        const mat = (x + y) % 2 === 0 ? tileMaterial : altTileMaterial;
        const tile = new THREE.Mesh(tileGeo, mat);
        tile.position.set(x, -0.2, y);
        tile.receiveShadow = true;
        this.group.add(tile);
        this.tileMeshes[x][y] = tile;
      }
    }

    // Floating base / pedestal under board
    const baseGeo = new THREE.BoxGeometry(width + 0.4, 0.6, height + 0.4);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.9,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.set((width - 1) / 2, -0.6, (height - 1) / 2);
    baseMesh.receiveShadow = true;
    this.group.add(baseMesh);

    // Highlight mesh pool by key (e.g. 'player', 'combat')
    this.highlights = new Map();
    this.createHighlightMesh('default', 0x60a5fa);

    // Dynamic Board Move Telegraph System
    this.initTelegraphMeshes();

    scene.add(this.group);
  }

  private highlights: Map<string, THREE.Mesh>;

  // Target Tile Telegraph Reticle & Trajectory Arrow
  private telegraphCanvas!: HTMLCanvasElement;
  private telegraphCtx!: CanvasRenderingContext2D;
  private telegraphTexture!: THREE.CanvasTexture;
  private telegraphReticleMesh!: THREE.Mesh;
  private telegraphArrowMesh!: THREE.Mesh;
  private telegraphMat!: THREE.MeshBasicMaterial;

  private initTelegraphMeshes() {
    this.telegraphCanvas = document.createElement('canvas');
    this.telegraphCanvas.width = 256;
    this.telegraphCanvas.height = 256;
    this.telegraphCtx = this.telegraphCanvas.getContext('2d')!;
    this.telegraphTexture = new THREE.CanvasTexture(this.telegraphCanvas);
    this.telegraphTexture.minFilter = THREE.LinearFilter;

    this.telegraphMat = new THREE.MeshBasicMaterial({
      map: this.telegraphTexture,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
    });

    const reticleGeo = new THREE.PlaneGeometry(0.96, 0.96);
    this.telegraphReticleMesh = new THREE.Mesh(reticleGeo, this.telegraphMat);
    this.telegraphReticleMesh.rotation.x = -Math.PI / 2;
    this.telegraphReticleMesh.position.set(0, 0.025, 0);
    this.telegraphReticleMesh.visible = false;
    this.group.add(this.telegraphReticleMesh);

    // Directional chevron conduit line between origin and target
    const arrowGeo = new THREE.PlaneGeometry(0.35, 0.85);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.telegraphArrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    this.telegraphArrowMesh.rotation.x = -Math.PI / 2;
    this.telegraphArrowMesh.position.set(0, 0.028, 0);
    this.telegraphArrowMesh.visible = false;
    this.group.add(this.telegraphArrowMesh);
  }

  public setTargetTelegraph(
    originX: number,
    originY: number,
    targetX: number,
    targetY: number,
    actionId: string,
    dir: string,
    windUpTime = 0.15
  ) {
    if (!this.telegraphCtx) return;
    const ctx = this.telegraphCtx;
    ctx.clearRect(0, 0, 256, 256);

    let mainColor = '#f59e0b';
    let hexColor = 0xf59e0b;
    let actionTitle = 'FAST STRIKE';
    let icon = '⚡';

    if (actionId === 'strike_fast') {
      mainColor = '#f59e0b';
      hexColor = 0xf59e0b;
      actionTitle = 'FAST STRIKE';
      icon = '⚡';
    } else if (actionId === 'strike_heavy') {
      mainColor = '#ef4444';
      hexColor = 0xef4444;
      actionTitle = 'HEAVY STRIKE';
      icon = '💥';
    } else if (actionId === 'block') {
      mainColor = '#06b6d4';
      hexColor = 0x06b6d4;
      actionTitle = 'BLOCK';
      icon = '🛡️';
    } else {
      mainColor = '#3b82f6';
      hexColor = 0x3b82f6;
      actionTitle = 'STEP';
      icon = '🚶';
    }

    // 1. Draw glowing corner brackets and target ring
    ctx.save();
    ctx.strokeStyle = mainColor;
    ctx.lineWidth = 8;
    ctx.shadowColor = mainColor;
    ctx.shadowBlur = 12;

    const pad = 14;
    const len = 44;
    const w = 256;
    const h = 256;

    // Top-Left corner
    ctx.beginPath();
    ctx.moveTo(pad, pad + len);
    ctx.lineTo(pad, pad);
    ctx.lineTo(pad + len, pad);
    ctx.stroke();

    // Top-Right corner
    ctx.beginPath();
    ctx.moveTo(w - pad - len, pad);
    ctx.lineTo(w - pad, pad);
    ctx.lineTo(w - pad, pad + len);
    ctx.stroke();

    // Bottom-Left corner
    ctx.beginPath();
    ctx.moveTo(pad, h - pad - len);
    ctx.lineTo(pad, h - pad);
    ctx.lineTo(pad + len, h - pad);
    ctx.stroke();

    // Bottom-Right corner
    ctx.beginPath();
    ctx.moveTo(w - pad - len, h - pad);
    ctx.lineTo(w - pad, h - pad);
    ctx.lineTo(w - pad, h - pad - len);
    ctx.stroke();

    // Center circular reticle
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 60, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.stroke();

    // Semi-transparent center fill
    ctx.fillStyle = `${mainColor}22`;
    ctx.fill();

    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(w / 2, pad + 10);
    ctx.lineTo(w / 2, pad + 35);
    ctx.moveTo(w / 2, h - pad - 35);
    ctx.lineTo(w / 2, h - pad - 10);
    ctx.moveTo(pad + 10, h / 2);
    ctx.lineTo(pad + 35, h / 2);
    ctx.moveTo(w - pad - 35, h / 2);
    ctx.lineTo(w - pad - 10, h / 2);
    ctx.stroke();

    // Center Action Icon & Title
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'black';
    ctx.shadowBlur = 8;
    ctx.fillText(icon, w / 2, h / 2 - 14);

    ctx.font = '900 20px system-ui, sans-serif';
    ctx.fillStyle = mainColor;
    ctx.fillText(actionTitle, w / 2, h / 2 + 30);

    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`[${dir}] • WIND-UP: ${windUpTime.toFixed(2)}s`, w / 2, h / 2 + 50);

    ctx.restore();
    this.telegraphTexture.needsUpdate = true;

    // Position target reticle
    this.telegraphReticleMesh.position.set(targetX, 0.025, targetY);
    this.telegraphReticleMesh.visible = true;

    // Position trajectory conduit between origin and target
    if (targetX !== originX || targetY !== originY) {
      const midX = (originX + targetX) / 2;
      const midY = (originY + targetY) / 2;
      this.telegraphArrowMesh.position.set(midX, 0.028, midY);
      (this.telegraphArrowMesh.material as THREE.MeshBasicMaterial).color.setHex(hexColor);

      // Rotate towards target
      const angle = Math.atan2(targetX - originX, targetY - originY);
      this.telegraphArrowMesh.rotation.z = angle;
      this.telegraphArrowMesh.visible = true;
    } else {
      this.telegraphArrowMesh.visible = false;
    }
  }

  public clearTargetTelegraph() {
    if (this.telegraphReticleMesh) {
      this.telegraphReticleMesh.visible = false;
    }
    if (this.telegraphArrowMesh) {
      this.telegraphArrowMesh.visible = false;
    }
  }

  public update(time: number) {
    if (this.telegraphReticleMesh && this.telegraphReticleMesh.visible) {
      const pulse = 0.8 + Math.sin(time * 0.006) * 0.2;
      this.telegraphMat.opacity = pulse;
    }
  }

  private createHighlightMesh(key: string, color: number): THREE.Mesh {
    const highlightGeo = new THREE.PlaneGeometry(0.92, 0.92);
    const highlightMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(highlightGeo, highlightMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, 0.02, 0);
    mesh.visible = false;
    this.group.add(mesh);
    this.highlights.set(key, mesh);
    return mesh;
  }

  public setHighlight(x: number, y: number, color = 0x60a5fa, key = 'default') {
    if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
      let mesh = this.highlights.get(key);
      if (!mesh) {
        mesh = this.createHighlightMesh(key, color);
      }
      mesh.position.set(x, 0.02, y);
      (mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
      mesh.visible = true;
    } else {
      this.clearHighlight(key);
    }
  }

  public clearHighlight(key = 'default') {
    const mesh = this.highlights.get(key);
    if (mesh) {
      mesh.visible = false;
    }
  }

  public clearAllHighlights() {
    for (const mesh of this.highlights.values()) {
      mesh.visible = false;
    }
    this.clearTargetTelegraph();
  }
}
