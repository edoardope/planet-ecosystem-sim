import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';

const ANIMAL_BASE_SIZE = 6.0;   // base sprite side length in world units (size gene scales this)

// ===================================================================
// SpriteInstancePool — one InstancedMesh of camera-facing planes,
// each instance rendering a chunk of a shared texture.
// ===================================================================
class SpriteInstancePool {
  constructor(scene, texture, maxCount, size, renderOrder = 10) {
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      alphaTest: 0.05,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = renderOrder;
    scene.add(this.mesh);

    this._max = maxCount;
    this._n   = 0;
    this._mat = new THREE.Matrix4();
    this._tx  = new THREE.Vector3();
    this._ty  = new THREE.Vector3();
    this._tz  = new THREE.Vector3();
    this._up  = new THREE.Vector3(0, 1, 0);
    this._scl = new THREE.Vector3(1, 1, 1);
  }

  beginFrame() { this._n = 0; }

  /** Place an instance at `position`, billboarded toward `camera`, scaled by `scale`. */
  addScaled(position, camera, scale) {
    if (this._n >= this._max) return;
    this._tz.copy(camera.position).sub(position).normalize();
    this._tx.crossVectors(this._up, this._tz).normalize();
    if (this._tx.lengthSq() < 0.01) this._tx.set(1, 0, 0);
    this._ty.crossVectors(this._tz, this._tx).normalize();
    this._scl.set(scale, scale, scale);
    this._mat.compose(position, _quatFromBasis(this._tx, this._ty, this._tz), this._scl);
    this.mesh.setMatrixAt(this._n++, this._mat);
  }

  add(position, camera) { this.addScaled(position, camera, 1); }

  endFrame() {
    this.mesh.count = this._n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// Cache: avoid building a fresh quaternion every instance per frame
const _tmpQuat   = new THREE.Quaternion();
const _basisMat  = new THREE.Matrix4();
function _quatFromBasis(tx, ty, tz) {
  _basisMat.makeBasis(tx, ty, tz);
  _tmpQuat.setFromRotationMatrix(_basisMat);
  return _tmpQuat;
}

/** Build a high-res emoji texture for a species icon.
 *  Uses native browser emoji rendering (multi-color) — no manual coloring,
 *  the OS/font handles it. Result: crisp recognisable icons at any zoom.
 *
 *  Optional `sexBadge` ∈ {null, '♂', '♀'} draws a small symbol in the corner
 *  and tints the canvas slightly blue (male) or pink (female) for at-a-glance
 *  sex identification. */
function buildEmojiTexture(emoji, size = 256, sexBadge = null) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  // NOTE: previously a full-canvas tint wash was applied for sex identification,
  // but the alpha (0.15) was above the material's alphaTest threshold (0.05),
  // making the entire square plane visible as a semi-transparent box around
  // every animal. The corner ♂/♀ badge below is enough to distinguish sexes.

  // Slight shadow so the icon pops against the planet background
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur  = size * 0.06;
  ctx.shadowOffsetY = size * 0.02;
  ctx.font = `${Math.floor(size * 0.82)}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, size / 2, size / 2 + size * 0.05);

  // Sex badge in the lower-right corner: a small colored circle with ♂/♀ symbol.
  // High contrast (white symbol on colored bg, dark outline) so it reads at distance.
  if (sexBadge === '♂' || sexBadge === '♀') {
    ctx.shadowColor = 'transparent';
    const cx = size * 0.78, cy = size * 0.78, r = size * 0.18;
    ctx.fillStyle = sexBadge === '♂' ? 'rgba(50, 110, 220, 0.95)' : 'rgba(220, 60, 130, 0.95)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = size * 0.018;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.floor(r * 1.6)}px Arial,sans-serif`;
    ctx.fillText(sexBadge, cx, cy + r * 0.05);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** State-indicator texture: emoji inside a white circle "speech bubble" with
 *  dark outline. Reads clearly against any background — planet, ocean, sky.
 *  Optional `ringColor` tints the outline (e.g. red for danger, pink for love). */
function buildIndicatorTexture(emoji, ringColor = 'rgba(40, 40, 50, 0.85)', size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  // Soft outer glow for visibility against dark planet/space background
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur  = size * 0.10;
  ctx.shadowOffsetY = size * 0.02;
  // White circle background (semi-opaque so it doesn't dominate)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  ctx.fill();
  // Outline ring
  ctx.shadowColor = 'transparent';   // ring without extra shadow
  ctx.strokeStyle = ringColor;
  ctx.lineWidth   = size * 0.04;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  // Emoji centred
  ctx.font = `${Math.floor(size * 0.58)}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, size / 2, size / 2 + size * 0.04);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

export class AnimalRenderer {
  constructor(scene, speciesConfigs) {
    this.scene = scene;
    this._timeAcc = 0;

    // ── Per-species sprite pools (emoji-textured camera-facing planes) ──
    // 2 pools per species (male + female) so each carries its own ♂/♀ badge
    // texture. Animals are routed by `animal.sex` (0=F, 1=M).
    this.speciesPools     = {};   // species → { M: pool, F: pool }
    this.maxPerSpeciesSex = {};   // species → cap per sex pool
    this.instanceToAnimal = {};   // species → { M: [], F: [] }
    for (const cfg of speciesConfigs) {
      const max = 2200;   // per sex; sized so M+F together ≥ any realistic species count
      const texM = buildEmojiTexture(cfg.icon ?? '?', 256, '♂');
      const texF = buildEmojiTexture(cfg.icon ?? '?', 256, '♀');
      const poolM = new SpriteInstancePool(scene, texM, max, ANIMAL_BASE_SIZE, 5);
      const poolF = new SpriteInstancePool(scene, texF, max, ANIMAL_BASE_SIZE, 5);
      this.speciesPools[cfg.name]     = { M: poolM, F: poolF };
      this.maxPerSpeciesSex[cfg.name] = max;
      this.instanceToAnimal[cfg.name] = { M: [], F: [] };
    }

    // Reusable scratch
    this._pos       = new THREE.Vector3();
    this._spritePos = new THREE.Vector3();

    // ── State-indicator sprite pools (emoji-in-bubble, above the animal) ──
    // Each pool's ring color hints at the state's nature: red=alarm, pink=love,
    // amber=food, blue=water, etc. Sized larger than the old text glyphs (4.5
    // vs 3.2 units) so they stay legible at typical viewing distances.
    const IND_SIZE = 4.5;
    // Capacities sized for busy scenes: sleep + flee + climate-seek can each
    // hit thousands of animals simultaneously during night, predator scares,
    // or seasonal migrations.
    this.sleepPool   = new SpriteInstancePool(scene, buildIndicatorTexture('💤', 'rgba(100,160,255,0.85)'), 3500, IND_SIZE, 20);
    this.fleePool    = new SpriteInstancePool(scene, buildIndicatorTexture('⚠️', 'rgba(240,80,60,0.95)'),   2000, IND_SIZE, 20);
    this.matePool    = new SpriteInstancePool(scene, buildIndicatorTexture('💕', 'rgba(255,120,180,0.90)'),  800, IND_SIZE, 20);
    this.foodPool    = new SpriteInstancePool(scene, buildIndicatorTexture('🍴', 'rgba(240,180,60,0.90)'),  1200, IND_SIZE, 20);
    this.waterPool   = new SpriteInstancePool(scene, buildIndicatorTexture('💧', 'rgba(80,170,235,0.90)'),  1200, IND_SIZE, 20);
    this.climatePool = new SpriteInstancePool(scene, buildIndicatorTexture('🌡️', 'rgba(120,210,180,0.90)'), 2000, IND_SIZE, 20);
    // (no wanderPool / dot indicator anymore — keeps the planet uncluttered for the majority state)
  }

  update(animals, dt = 0, camera = null, alpha = 1) {
    this._timeAcc += dt;

    // Reset all pools (both M/F sub-pools per species)
    for (const pair of Object.values(this.speciesPools)) {
      pair.M.beginFrame();
      pair.F.beginFrame();
    }
    for (const slot of Object.values(this.instanceToAnimal)) {
      slot.M.length = 0;
      slot.F.length = 0;
    }
    this.sleepPool.beginFrame();
    this.fleePool.beginFrame();
    this.matePool.beginFrame();
    this.foodPool.beginFrame();
    this.waterPool.beginFrame();
    this.climatePool.beginFrame();

    if (!camera) {
      // Without a camera we can't billboard. Hide everything.
      for (const pair of Object.values(this.speciesPools)) { pair.M.endFrame(); pair.F.endFrame(); }
      this.sleepPool.endFrame(); this.fleePool.endFrame(); this.matePool.endFrame();
      this.foodPool.endFrame();  this.waterPool.endFrame();
      this.climatePool.endFrame();
      return;
    }

    for (const animal of animals) {
      if (animal.isDead) continue;
      const pair = this.speciesPools[animal.species];
      if (!pair) continue;
      const sexKey = animal.sex === 1 ? 'M' : 'F';
      const pool   = pair[sexKey];
      const counter = pool._n;
      if (counter >= this.maxPerSpeciesSex[animal.species]) continue;

      const sizeGene = animal.genome?.genes.size ?? 1;
      const altitude = animal.flightAltitude ?? animal.config.flightAltitude ?? 0;
      const cellRadius = animal._world?.cells?.[animal.cellIdx]?.visualHeight ?? PLANET_RADIUS;

      // Soft per-animal bob (vertical wobble) — keyed off animal.id so a herd
      // isn't perfectly synchronised. Scaled to the sprite size.
      const phase = (animal.id ?? 0) * 0.37;
      const bob   = Math.sin(this._timeAcc * 3 + phase) * 0.4 * sizeGene;

      const halfSpriteVisual = ANIMAL_BASE_SIZE * 0.5 * sizeGene;   // sprite center sits this high above the cell surface
      const surfaceOffset = cellRadius + halfSpriteVisual + altitude + bob;
      const renderNormal = animal.getInterpNormal ? animal.getInterpNormal(alpha) : animal.surfaceNormal;
      this._pos.copy(renderNormal).multiplyScalar(surfaceOffset);

      pool.addScaled(this._pos, camera, sizeGene);
      this.instanceToAnimal[animal.species][sexKey][counter] = animal;

      // ── State indicator (clearly above the sprite with a generous gap) ──
      // Indicator center sits at: top of sprite + indicator half + gap, so
      // even with a slight bob it never overlaps the animal.
      const INDICATOR_HALF = 2.25;   // matches IND_SIZE/2 (4.5/2)
      const INDICATOR_GAP  = 1.5;
      const indicatorOff = surfaceOffset + halfSpriteVisual + INDICATOR_HALF + INDICATOR_GAP;
      this._spritePos.copy(renderNormal).multiplyScalar(indicatorOff);
      const state = animal.fsm?.current;
      let indicator = null;
      if      (state === 'SLEEPING')                     indicator = this.sleepPool;
      else if (state === 'FLEEING')                      indicator = this.fleePool;
      else if (state === 'SEEKING_MATE')                 indicator = this.matePool;
      else if (state === 'HUNGRY' || state === 'HUNTING')indicator = this.foodPool;
      else if (state === 'THIRSTY')                      indicator = this.waterPool;
      else if (state === 'SEEKING_CLIMATE')              indicator = this.climatePool;
      // (no indicator for WANDERING — keeps the screen clean for the majority state)
      if (indicator) indicator.add(this._spritePos, camera);
    }

    for (const pair of Object.values(this.speciesPools)) {
      pair.M.endFrame();
      pair.F.endFrame();
    }
    this.sleepPool.endFrame();
    this.fleePool.endFrame();
    this.matePool.endFrame();
    this.foodPool.endFrame();
    this.waterPool.endFrame();
    this.climatePool.endFrame();
  }

  /** Used by SimRunner click-picking — returns all species meshes (M + F) so raycaster can hit them. */
  getMeshes() {
    const meshes = [];
    for (const pair of Object.values(this.speciesPools)) {
      if (pair.M?.mesh) meshes.push(pair.M.mesh);
      if (pair.F?.mesh) meshes.push(pair.F.mesh);
    }
    return meshes;
  }

  /** Resolve a raycaster hit on an instance back to its Animal. */
  animalFromIntersection(intersection) {
    if (!intersection || intersection.instanceId === undefined) return null;
    for (const [name, pair] of Object.entries(this.speciesPools)) {
      if (pair.M?.mesh === intersection.object) return this.instanceToAnimal[name].M[intersection.instanceId] ?? null;
      if (pair.F?.mesh === intersection.object) return this.instanceToAnimal[name].F[intersection.instanceId] ?? null;
    }
    return null;
  }
}
