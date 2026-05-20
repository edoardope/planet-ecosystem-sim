import * as THREE from 'three';
import { createNoiseFunctions } from '../planet/TerrainNoise.js';
import { generatePlanet } from '../planet/PlanetGeometry.js';
import { PlanetRenderer } from '../planet/PlanetRenderer.js';

const DEFAULT_DURATION = 2.8;     // seconds for the full fly-through
const CAMERA_START_Z   = 15000;   // beyond the star shell at 7500..9000
const CAMERA_END_Z     = 1625;    // standard sim view

/**
 * IntroAnimation — cinematic intro that flies the camera from deep space
 * through the star shell onto an empty preview planet, then resolves.
 *
 * Renders its own preview planet (seed 1337, no animals). The runner can be
 * skipped at any moment with `skip()` (e.g. on user click).
 *
 * Usage:
 *   const intro = new IntroAnimation({ scene, camera, renderer, controls });
 *   await intro.play();
 *   // → automatically disposes the preview planet, resets controls,
 *   //   leaves the empty scene at camera z=CAMERA_END_Z ready for menu.
 */
export class IntroAnimation {
  constructor({ scene, camera, renderer, controls }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.controls = controls;
    this._sceneObjects = [];
    this._skipped = false;
    this._done = false;
    this._resolve = null;
    this._rafHandle = null;
    this._startTime = 0;
  }

  /** Generate the preview planet and add a fade-in opacity controller. */
  _buildPreviewPlanet() {
    const { heightNoise, moistureNoise, plantNoise, seaPlantNoise } =
      createNoiseFunctions(1337);
    const cells = generatePlanet(heightNoise, moistureNoise, plantNoise, seaPlantNoise);
    const pr = new PlanetRenderer(this.scene, cells);
    // Force the InstancedMesh material to be transparent so we can fade in
    if (pr.mesh?.material) {
      pr.mesh.material.transparent = true;
      pr.mesh.material.opacity = 0;
      pr.mesh.material.needsUpdate = true;
    }
    this._previewPlanet = pr;
    // Track BOTH the planet mesh AND its skirt so dispose() removes both.
    // (PlanetRenderer also adds an internal skirt sphere at PLANET_RADIUS-0.5;
    // forgetting it leaves a stale dark blue sphere in the scene that can
    // enclose smaller planets created later by a sim with radiusMul<1.)
    this._sceneObjects.push(pr.mesh);
    if (pr.skirt) this._sceneObjects.push(pr.skirt);
    return pr;
  }

  /** Slowly rotate the preview planet during the fly-through. */
  _spinPreviewPlanet(t) {
    if (this._previewPlanet?.mesh) {
      this._previewPlanet.mesh.rotation.y = t * 0.15;
    }
  }

  play(duration = DEFAULT_DURATION) {
    this._buildPreviewPlanet();

    // Camera setup
    this.camera.position.set(0, 0, CAMERA_START_Z);
    this.camera.lookAt(0, 0, 0);
    if (this.controls) this.controls.enabled = false;

    // Allow click/keypress to skip
    const onSkip = () => this.skip();
    window.addEventListener('pointerdown', onSkip, { once: true });
    window.addEventListener('keydown',      onSkip, { once: true });
    this._skipListeners = { onSkip };

    this._startTime = performance.now();
    return new Promise(resolve => {
      this._resolve = resolve;
      const animate = () => {
        if (this._done) return;
        this._rafHandle = requestAnimationFrame(animate);
        const elapsed = (performance.now() - this._startTime) / 1000;
        const t = Math.min(1, elapsed / duration);
        // Cubic ease-out for the camera distance
        const eased = 1 - Math.pow(1 - t, 3);
        this.camera.position.z = CAMERA_START_Z + (CAMERA_END_Z - CAMERA_START_Z) * eased;
        // Planet fade-in only after halfway through (when it becomes visible)
        if (this._previewPlanet?.mesh?.material) {
          const fadeT = Math.max(0, (t - 0.45) / 0.55);
          this._previewPlanet.mesh.material.opacity = Math.min(1, fadeT);
        }
        this._spinPreviewPlanet(elapsed);
        this.renderer.render(this.scene, this.camera);
        if (t >= 1) this._finish();
      };
      animate();
    });
  }

  /** Jump immediately to the end state. */
  skip() {
    if (this._done) return;
    this._skipped = true;
    this._finish();
  }

  _finish() {
    if (this._done) return;
    this._done = true;
    if (this._rafHandle != null) cancelAnimationFrame(this._rafHandle);
    this.camera.position.set(0, 0, CAMERA_END_Z);
    this.camera.lookAt(0, 0, 0);
    if (this._previewPlanet?.mesh?.material) {
      this._previewPlanet.mesh.material.opacity = 1;
    }
    if (this.controls) this.controls.enabled = true;
    this._resolve?.();
  }

  /** Free resources. The preview planet is removed so a new sim can replace it. */
  dispose() {
    for (const obj of this._sceneObjects) this.scene.remove(obj);
    this._sceneObjects = [];
    this._previewPlanet = null;
  }
}
