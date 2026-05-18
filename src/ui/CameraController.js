import * as THREE from 'three';

export const CAMERA_FOLLOW_CONFIG = {
  initialDistance: 22,        // start distance straight above
  minDistance:     6,         // closest zoom
  maxDistance:     120,       // furthest zoom while following
  zoomStep:        1.18,      // wheel zoom factor per notch
  exitOnEsc:       true,
};

/**
 * Top-down follow camera. Camera is positioned along the animal's surface
 * normal (the "outward" direction on the planet), looking straight down at it.
 * OrbitControls is disabled while following; wheel scroll adjusts distance.
 */
export class CameraController {
  constructor(camera, controls, canvas, config = CAMERA_FOLLOW_CONFIG) {
    this.camera   = camera;
    this.controls = controls;
    this.canvas   = canvas;
    this.cfg      = config;
    this.target   = null;
    this._distance = config.initialDistance;
    this._listeners = [];
    this._savedTarget = new THREE.Vector3();
    this._savedUp     = new THREE.Vector3();
    this._worldUp     = new THREE.Vector3(0, 1, 0);
    this._camUp       = new THREE.Vector3();
    this._installInputHooks();
  }

  follow(animal) {
    if (!animal) return;
    this.target = animal;
    this._distance = this.cfg.initialDistance;
    // Save state so we can restore on stop
    this._savedTarget.copy(this.controls.target);
    this._savedUp.copy(this.camera.up);
    this.controls.enabled = false;
    this._emit('follow', animal);
  }

  stop() {
    if (!this.target) return;
    const prev = this.target;
    this.target = null;
    // Restore the camera up vector and orbit target so OrbitControls picks up cleanly
    this.camera.up.copy(this._savedUp);
    this.controls.target.copy(this._savedTarget);
    this.controls.enabled = true;
    this.controls.update();
    this._emit('stop', prev);
  }

  isFollowing(animal = null) {
    if (!this.target) return false;
    return animal ? this.target === animal : true;
  }

  update() {
    if (!this.target) return;
    if (this.target.isDead) { this.stop(); return; }

    const a = this.target;
    // Position camera straight above the animal along the surface normal
    this.camera.position.copy(a.worldPos).addScaledVector(a.surfaceNormal, this._distance);

    // Stable view "up": project world-up onto the tangent plane.
    // At the poles, fall back to an arbitrary perpendicular axis.
    const dot = this._worldUp.dot(a.surfaceNormal);
    this._camUp.copy(this._worldUp).addScaledVector(a.surfaceNormal, -dot);
    if (this._camUp.lengthSq() < 0.01) this._camUp.set(1, 0, 0);
    this._camUp.normalize();
    this.camera.up.copy(this._camUp);

    this.camera.lookAt(a.worldPos);
    // Keep controls.target in sync so resuming feels natural
    this.controls.target.copy(a.worldPos);
  }

  on(event, fn) { this._listeners.push({ event, fn }); }
  _emit(event, payload) {
    for (const l of this._listeners) if (l.event === event) l.fn(payload);
  }

  _installInputHooks() {
    this.canvas.addEventListener('wheel', e => {
      if (!this.target) return; // only intercept while following
      e.preventDefault();
      const factor = e.deltaY > 0 ? this.cfg.zoomStep : 1 / this.cfg.zoomStep;
      this._distance = Math.max(this.cfg.minDistance, Math.min(this.cfg.maxDistance, this._distance * factor));
    }, { passive: false });

    if (this.cfg.exitOnEsc) {
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape' && this.target) this.stop();
      });
    }
  }
}
