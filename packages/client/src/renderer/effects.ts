import * as THREE from 'three';

export class EffectsManager {
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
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
