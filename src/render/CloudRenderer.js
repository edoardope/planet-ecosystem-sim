import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';

// Each logical cloud is rendered as a CLUSTER of sub-puffs in the tangent
// plane of its normal. Puff count + per-puff position/scale are derived
// deterministically from the cloud's `seed` so each cloud has a unique
// silhouette, while still being stable frame to frame.
const PUFFS_MIN = 4;             // tiny fresh evaporation
const PUFFS_MAX = 18;            // monster storm system
const MAX_LOGICAL_CLOUDS = 500;
const MAX_INSTANCES = MAX_LOGICAL_CLOUDS * PUFFS_MAX;
const CLOUD_SIZE = 55;           // base world units per puff sprite
// Clouds sit well above the terrain so they read as ATMOSPHERIC.
const CLOUD_ALTITUDE_OFFSET = 90;
// Tangent-plane spread per unit of "overall scale" — actual spread grows
// with cloud water cargo so really big systems sprawl across a huge arc.
const PUFF_SPREAD_BASE = 22;

/**
 * CloudRenderer — billboard sprites floating above the planet at every
 * cloud's position. Texture is a soft fluffy white blob built from a radial
 * gradient on a canvas (no emoji — emojis read too "icon-y" for atmospheric
 * effect at this scale).
 */
export class CloudRenderer {
  constructor(scene) {
    this.scene = scene;
    const tex = buildCloudTexture(256);
    const geo = new THREE.PlaneGeometry(CLOUD_SIZE, CLOUD_SIZE);
    // InstancedMesh.instanceColor is wired in automatically — DON'T enable
    // vertexColors (the PlaneGeometry has no per-vertex `color` attribute,
    // so vertexColors=true would multiply by (0,0,0) and clouds would appear
    // pitch black instead of tinted).
    const mat = new THREE.MeshBasicMaterial({
      map:          tex,
      transparent:  true,
      depthWrite:   false,
      depthTest:    true,
      side:         THREE.DoubleSide,
      alphaTest:    0.005,
      opacity:      0.85,        // more visible on dark sky backdrop
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
    // Initialise instanceColor to white so freshly-spawned instances aren't
    // black for a frame before update() runs.
    const initColors = new Float32Array(MAX_INSTANCES * 3);
    initColors.fill(1);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(initColors, 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 15;
    scene.add(this.mesh);

    this._mat   = new THREE.Matrix4();
    this._scl   = new THREE.Vector3(1, 1, 1);
    this._pos   = new THREE.Vector3();
    this._quat  = new THREE.Quaternion();
    this._basis = new THREE.Matrix4();
    this._tx    = new THREE.Vector3();
    this._ty    = new THREE.Vector3();
    this._tz    = new THREE.Vector3();
    this._tan1  = new THREE.Vector3();
    this._tan2  = new THREE.Vector3();
    this._up    = new THREE.Vector3(0, 1, 0);
    this._upAlt = new THREE.Vector3(1, 0, 0);
  }

  /** @param {Array} clouds list of `{normal, water, age, seed, aspect}` from HydroSystem
   *  @param {THREE.Camera} camera
   *  @param {THREE.Vector3} [sunDir] world.sunDirection — needed for sun/shadow lighting */
  update(clouds, camera, sunDir = null) {
    if (!camera) { this.mesh.count = 0; return; }
    const nClouds = Math.min(clouds.length, MAX_LOGICAL_CLOUDS);
    let inst = 0;
    const colorAttr = this.mesh.instanceColor;

    for (let i = 0; i < nClouds; i++) {
      const cl = clouds[i];
      const baseR = PLANET_RADIUS + CLOUD_ALTITUDE_OFFSET;

      // ── Per-cloud lighting based on sun angle ──
      // dot(cloud.normal, sunDir) ∈ [-1..+1]: facing sun = 1, opposite = -1.
      // Map to brightness 0.18 (deep shadow) .. 1.0 (full sun).
      // Pow softens the transition so dusk/dawn clouds glow rather than snap dark.
      let lit = 1;
      if (sunDir) {
        const d = cl.normal.dot(sunDir);
        lit = 0.18 + 0.82 * Math.pow(Math.max(0, (d + 0.25) / 1.25), 0.6);
        if (lit > 1) lit = 1;
      }
      // Slight blue tint when in shadow so dark clouds look "stormy" not flat grey
      const tintR = lit;
      const tintG = lit;
      const tintB = lit < 0.7 ? lit * 1.05 + 0.04 : lit;   // boost blue at low lit

      // Tangent frame at the cloud's surface normal
      const upAxis = Math.abs(cl.normal.y) < 0.99 ? this._up : this._upAlt;
      this._tan1.crossVectors(upAxis, cl.normal).normalize();
      this._tan2.crossVectors(cl.normal, this._tan1).normalize();

      // Overall size — sqrt for diminishing returns but uncapped so storms get HUGE.
      // water=2 → 1.55  | water=10 → 2.6  | water=50 → 5.0  | water=200 → 9.0
      const overall = 0.7 + Math.sqrt(Math.max(0.1, cl.water)) * 0.6;
      const spread  = PUFF_SPREAD_BASE * overall;

      // Puff count grows with cargo — small clouds get a few puffs, storms get many
      const puffCount = Math.min(
        PUFFS_MAX,
        Math.max(PUFFS_MIN, Math.ceil(Math.sqrt(cl.water * 2.5))),
      );

      // Cloud-specific shape parameters
      const seed   = cl.seed ?? 0.5;
      const aspect = cl.aspect ?? 1.0;
      // Rotation of the cloud's local ellipse in the tangent plane
      const rotBase = seed * Math.PI * 2;
      const cosR = Math.cos(rotBase), sinR = Math.sin(rotBase);

      // Generate puffs deterministically from (seed, p)
      for (let p = 0; p < puffCount && inst < MAX_INSTANCES; p++) {
        // Pseudo-random scalars in [0,1) keyed by (seed, p) — stable per cloud
        const r1 = hash01(seed * 13.37 + p * 1.79);
        const r2 = hash01(seed * 7.91  + p * 3.13);
        const r3 = hash01(seed * 41.7  + p * 11.5);
        const r4 = hash01(seed * 23.4  + p * 5.27);

        // Position within ellipse: polar coords (r in 0..1, angle 0..2π)
        const ang   = r1 * Math.PI * 2;
        // First puff acts as core (small radius, big size); others scatter outward
        const radial = (p === 0) ? 0 : (0.25 + r2 * 0.9);
        const uTan = Math.cos(ang) * radial;
        const vTan = Math.sin(ang) * radial * aspect;     // aspect squashes one axis

        // Rotate the ellipse so different clouds tilt differently
        const u =  uTan * cosR + vTan * sinR;
        const v = -uTan * sinR + vTan * cosR;

        this._pos.copy(cl.normal).multiplyScalar(baseR);
        this._pos.addScaledVector(this._tan1, u * spread);
        this._pos.addScaledVector(this._tan2, v * spread);

        // Billboard toward camera
        this._tz.copy(camera.position).sub(this._pos).normalize();
        this._tx.crossVectors(this._up, this._tz).normalize();
        if (this._tx.lengthSq() < 0.01) this._tx.set(1, 0, 0);
        this._ty.crossVectors(this._tz, this._tx).normalize();
        this._basis.makeBasis(this._tx, this._ty, this._tz);
        this._quat.setFromRotationMatrix(this._basis);

        // Puff size: core is biggest, satellites taper out
        const corePuff = (p === 0) ? 1.6 : (0.55 + r3 * 0.85);   // 0.55..1.40 for satellites
        // Edge-falloff: outer puffs shrink slightly so the cloud has a soft edge
        const edgeFade = 1.0 - radial * 0.15;
        const scale = overall * corePuff * edgeFade;
        this._scl.set(scale, scale, scale);
        this._mat.compose(this._pos, this._quat, this._scl);
        this.mesh.setMatrixAt(inst, this._mat);
        colorAttr.array[inst * 3 + 0] = tintR;
        colorAttr.array[inst * 3 + 1] = tintG;
        colorAttr.array[inst * 3 + 2] = tintB;
        inst++;
      }
    }
    this.mesh.count = inst;
    this.mesh.instanceMatrix.needsUpdate = true;
    colorAttr.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry?.dispose();
    this.mesh.material?.map?.dispose();
    this.mesh.material?.dispose();
  }
}

/** Stable pseudo-random in [0,1) from a float input. Used to derive per-puff
 *  positions deterministically from a cloud's seed so the shape is stable
 *  frame to frame and differs across clouds. */
function hash01(x) {
  const s = Math.sin(x * 12345.6789) * 43758.5453;
  return s - Math.floor(s);
}

/** Very soft white radial puff — designed to be OVERLAPPED with other puffs
 *  to build up cloud density. Each individual puff is gentle and diffuse so
 *  it never reads as a hard bright disc; together they blend into cumulus. */
function buildCloudTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  // Single large soft gradient — slowly rising alpha, gentle falloff.
  // Max alpha kept low (≈0.55) because PUFFS_PER_CLOUD=6 instances overlap.
  const grad = ctx.createRadialGradient(
    size/2, size/2, size*0.02,
    size/2, size/2, size*0.50,
  );
  grad.addColorStop(0.00, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(0.25, 'rgba(254, 254, 255, 0.58)');
  grad.addColorStop(0.55, 'rgba(248, 250, 255, 0.26)');
  grad.addColorStop(0.85, 'rgba(232, 240, 252, 0.06)');
  grad.addColorStop(1.00, 'rgba(220, 230, 250, 0.00)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}
