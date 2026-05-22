import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';
import { worldPosToCell } from '../planet/PlanetGeometry.js';

const MAX_SHADOWS = 500;
const SHADOW_SIZE = 90;         // base world-unit diameter (gets scaled by cloud size)
const SHADOW_LIFT = 1.2;        // tiny push above terrain to prevent z-fighting

/**
 * Renders a soft dark disc on the planet surface beneath each cloud — the
 * cosmetic "shadow" cast on the ground. Discs are oriented TANGENT to the
 * sphere (lying flat) rather than billboarded toward the camera, so they
 * sit cleanly on the terrain like real ground shadows.
 *
 * Shadows only appear on the day side: a per-instance color attribute
 * encodes opacity via `dot(cloudNormal, sunDir)` — night-side clouds cast
 * nothing (the ground is already dark there).
 */
export class CloudShadowRenderer {
  /**
   * @param {THREE.Scene} scene
   * @param {Array} cells  world cells — used to look up per-cell visualHeight so
   *                       each shadow disc sits ON the actual terrain rather
   *                       than at a fixed spherical altitude (which would be
   *                       buried inside mountains / peaks).
   */
  constructor(scene, cells = null) {
    this.scene = scene;
    this.cells = cells;
    const tex = buildShadowTexture(128);
    const geo = new THREE.PlaneGeometry(SHADOW_SIZE, SHADOW_SIZE);
    // InstancedMesh.instanceColor is multiplied in automatically — no
    // vertexColors flag needed (and enabling it would multiply by 0 because
    // PlaneGeometry has no per-vertex `color` attribute).
    // Normal alpha blending with a NEAR-BLACK tint. Standard alpha blend
    // formula: final = src·α + dst·(1−α). With src ≈ (0,0,0) and α set by
    // the texture's white falloff + instance modulation, dark terrain gets
    // genuinely darker (dark×0.6 + 0×0.4 < dark). MultiplyBlending was more
    // physically correct but stopped rendering at all in some scene-graph
    // combinations — alpha blending is bulletproof.
    const mat = new THREE.MeshBasicMaterial({
      map:          tex,
      color:        0x000000,         // pitch black; texture alpha controls disc shape
      transparent:  true,
      depthWrite:   false,
      depthTest:    true,
      side:         THREE.DoubleSide,
      opacity:      0.55,             // overall darkness of shadow
      polygonOffset: true,            // bias toward camera so disc isn't z-fought by terrain
      polygonOffsetFactor: -2,
      polygonOffsetUnits:  -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_SHADOWS);
    // With normal blending + black diffuse, instanceColor=(0,0,0) keeps
    // the shadow pure-black (the desired "no extra tint" default).
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHADOWS * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 8;   // render below clouds (15) but above terrain (default 0)
    scene.add(this.mesh);

    this._mat   = new THREE.Matrix4();
    this._pos   = new THREE.Vector3();
    this._scl   = new THREE.Vector3();
    this._quat  = new THREE.Quaternion();
    this._basis = new THREE.Matrix4();
    this._tx    = new THREE.Vector3();
    this._ty    = new THREE.Vector3();
    this._tz    = new THREE.Vector3();
    this._up    = new THREE.Vector3(0, 1, 0);
    this._upAlt = new THREE.Vector3(1, 0, 0);
  }

  update(clouds, sunDir = null) {
    const colorAttr = this.mesh.instanceColor;
    const n = Math.min(clouds.length, MAX_SHADOWS);
    let inst = 0;
    for (let i = 0; i < n; i++) {
      const cl = clouds[i];

      // Sun visibility on this cloud's surface point — night side gets no shadow
      let sunAmt = 1;
      if (sunDir) {
        const d = cl.normal.dot(sunDir);
        sunAmt = Math.max(0, (d + 0.05) / 1.05);   // smooth fade near terminator
      }
      if (sunAmt < 0.05) continue;                  // skip dark side

      // Project the disc onto the ACTUAL terrain height under the cloud.
      // Without this, mountains/peaks (height up to +80) bury shadow discs
      // sitting at PLANET_RADIUS+1.2 and you see nothing on elevated terrain.
      const cellIdx = worldPosToCell(cl.normal);
      const cell = this.cells?.[cellIdx];
      const terrainH = cell?.visualHeight ?? PLANET_RADIUS;
      this._pos.copy(cl.normal).multiplyScalar(terrainH + SHADOW_LIFT);

      // Orient TANGENT to sphere: the disc's normal must point outward (= cl.normal).
      // Build a basis where local Y axis = cl.normal (PlaneGeometry's default
      // normal is +Z, so we orient +Z toward radial outward).
      this._tz.copy(cl.normal);
      const upAxis = Math.abs(this._tz.y) < 0.99 ? this._up : this._upAlt;
      this._tx.crossVectors(upAxis, this._tz).normalize();
      this._ty.crossVectors(this._tz, this._tx).normalize();
      this._basis.makeBasis(this._tx, this._ty, this._tz);
      this._quat.setFromRotationMatrix(this._basis);

      // Shadow size proportional to cloud size (sqrt for diminishing returns).
      // Big storms drop big shadows.
      const sz = 0.7 + Math.sqrt(Math.max(0.5, cl.water)) * 0.55;
      this._scl.set(sz, sz, 1);

      this._mat.compose(this._pos, this._quat, this._scl);
      this.mesh.setMatrixAt(inst, this._mat);

      // With alpha blending + black material, instanceColor multiplies the
      // ALPHA channel as well as RGB (instanceColor.x effectively scales
      // shadow strength). Keep RGB low (so result stays dark) and use the
      // sun visibility to fade shadows near terminator.
      // Note: setting all components to 0 results in zero output → instead
      // we use a very small positive number so the cloud shadow texture's
      // alpha still drives visibility.
      // Three.js applies instanceColor by multiplying diffuse before blend.
      const sun = sunAmt;     // 0.05..1
      // We want full alpha on day side, slight fade near terminator.
      // instanceColor stays effectively (0,0,0) for color — alpha not used here.
      colorAttr.array[inst * 3 + 0] = 0;
      colorAttr.array[inst * 3 + 1] = 0;
      colorAttr.array[inst * 3 + 2] = sun * 0.05;   // sneak in a tiny blue night-side hint
      inst++;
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

/** Soft radial disc — alpha-based: high alpha at center, transparent at edge.
 *  Material is pitch black, so this texture controls how much of that black
 *  bleeds onto the terrain (alpha = shadow strength at that pixel). */
function buildShadowTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(size/2, size/2, size*0.02, size/2, size/2, size*0.50);
  grad.addColorStop(0.00, 'rgba(255, 255, 255, 0.95)');   // dense centre
  grad.addColorStop(0.40, 'rgba(255, 255, 255, 0.70)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.25)');
  grad.addColorStop(1.00, 'rgba(255, 255, 255, 0.00)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}
