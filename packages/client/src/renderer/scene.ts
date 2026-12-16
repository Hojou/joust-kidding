import * as THREE from 'three';
import { requireElement } from '../ui/dom.js';

export class GameScene {
  public scene: THREE.Scene;
  public camera: THREE.OrthographicCamera;
  public renderer: THREE.WebGLRenderer;
  private container: HTMLElement;

  private baseCameraPos = new THREE.Vector3(12, 14, 12);
  private lookTarget = new THREE.Vector3(3, 0, 3);
  private shakeIntensity = 0;
  private shakeEndTime = 0;
  private shakeDuration = 1;

  constructor(containerId: string) {
    this.container = requireElement(containerId);

    // 1. Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f172a);
    this.scene.fog = new THREE.FogExp2(0x0f172a, 0.035);

    // 2. Isometric Camera
    const aspect = window.innerWidth / window.innerHeight;
    const frustumSize = 11;
    this.camera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.1,
      100
    );

    // Position camera for true isometric angle (45 deg yaw, ~35.264 deg pitch)
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.lookTarget); // center of the 7x7 Map

    // 3. Renderer with antialiasing and shadow support
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // 4. Lighting
    this.setupLighting();

    // 5. Handle Resize
    window.addEventListener('resize', this.onWindowResize.bind(this));
  }

  private setupLighting() {
    // Ambient fill
    const ambient = new THREE.AmbientLight(0xcfd8dc, 0.9);
    this.scene.add(ambient);

    // Directional Sun
    const sun = new THREE.DirectionalLight(0xfff7ed, 1.6);
    sun.position.set(10, 20, 15);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 40;
    const d = 8;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // Soft rim light
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.6);
    rimLight.position.set(-10, 8, -10);
    this.scene.add(rimLight);
  }

  private onWindowResize() {
    const aspect = window.innerWidth / window.innerHeight;
    const frustumSize = 11;
    this.camera.left = (-frustumSize * aspect) / 2;
    this.camera.right = (frustumSize * aspect) / 2;
    this.camera.top = frustumSize / 2;
    this.camera.bottom = -frustumSize / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  public triggerShake(intensity = 0.16, durationMs = 140) {
    const now = performance.now();
    if (now >= this.shakeEndTime || intensity >= this.shakeIntensity) {
      this.shakeIntensity = intensity;
    }
    this.shakeDuration = Math.max(1, durationMs);
    this.shakeEndTime = Math.max(this.shakeEndTime, now + durationMs);
  }

  public render() {
    const now = performance.now();
    if (now < this.shakeEndTime && this.shakeIntensity > 0) {
      const remainingRatio = (this.shakeEndTime - now) / this.shakeDuration;
      const mag = this.shakeIntensity * Math.max(0, Math.min(1, remainingRatio));
      this.camera.position.set(
        this.baseCameraPos.x + (Math.random() - 0.5) * 2 * mag,
        this.baseCameraPos.y + (Math.random() - 0.5) * 2 * mag,
        this.baseCameraPos.z + (Math.random() - 0.5) * 2 * mag
      );
      this.camera.lookAt(this.lookTarget);
    } else if (!this.camera.position.equals(this.baseCameraPos)) {
      this.camera.position.copy(this.baseCameraPos);
      this.camera.lookAt(this.lookTarget);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
