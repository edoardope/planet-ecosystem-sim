import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';

const ANIMAL_SIZE = 2.4;

// ===================================================================
// SpriteInstancePool — one InstancedMesh per state glyph.
// ~6 draw calls instead of one per sprite. Camera-facing per instance.
// ===================================================================
class SpriteInstancePool {
  constructor(scene, glyph, color, maxCount, size) {
    const canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = color;
    ctx.font = 'bold 56px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, 48, 52);

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;

    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);

    this._max = maxCount;
    this._n = 0;
    this._mat = new THREE.Matrix4();
    this._tx  = new THREE.Vector3();
    this._ty  = new THREE.Vector3();
    this._tz  = new THREE.Vector3();
    this._up  = new THREE.Vector3(0, 1, 0);
  }

  beginFrame() { this._n = 0; }

  add(position, camera) {
    if (this._n >= this._max) return;
    this._tz.copy(camera.position).sub(position).normalize();
    this._tx.crossVectors(this._up, this._tz).normalize();
    if (this._tx.lengthSq() < 0.01) this._tx.set(1, 0, 0);
    this._ty.crossVectors(this._tz, this._tx).normalize();
    this._mat.makeBasis(this._tx, this._ty, this._tz);
    this._mat.setPosition(position);
    this.mesh.setMatrixAt(this._n++, this._mat);
  }

  endFrame() {
    this.mesh.count = this._n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class AnimalRenderer {
  constructor(scene, speciesConfigs) {
    this.scene = scene;
    this.instancedMeshes = {};
    this.maxPerSpecies = {};
    this.instanceToAnimal = {};
    this._timeAcc = 0;

    const geo = new THREE.SphereGeometry(ANIMAL_SIZE, 5, 4);

    for (const cfg of speciesConfigs) {
      const max = 3500;
      const mat = new THREE.MeshLambertMaterial({ color: cfg.color, vertexColors: false });
      const mesh = new THREE.InstancedMesh(geo, mat, max);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      this.instancedMeshes[cfg.name] = mesh;
      this.maxPerSpecies[cfg.name]   = max;
      this.instanceToAnimal[cfg.name] = [];
    }
    this._dummy = new THREE.Object3D();
    this._tmpColor  = new THREE.Color();
    this._spritePos = new THREE.Vector3();

    // Sprite pools (state indicators)
    this.sleepPool  = new SpriteInstancePool(scene, 'z',  '#ffffff', 1200, 3.5);
    this.fleePool   = new SpriteInstancePool(scene, 'rr', '#ff8866', 600,  3.2);
    this.matePool   = new SpriteInstancePool(scene, 'm',  '#ff7eb6', 400,  3.2);
    this.foodPool   = new SpriteInstancePool(scene, 'f',  '#ffd966', 800,  3.2);
    this.waterPool  = new SpriteInstancePool(scene, 'd',  '#6bcff0', 600,  3.2);
    this.wanderPool = new SpriteInstancePool(scene, 'w',  '#aaaaaa', 2500, 2.6);
    this.climatePool = new SpriteInstancePool(scene, 'c', '#5dd8c7', 600,  3.2);  // climate seek
  }

  update(animals, dt = 0, camera = null, alpha = 1) {
    this._timeAcc += dt;
    const bob = Math.sin(this._timeAcc * 2.5) * 0.4;

    for (const mesh of Object.values(this.instancedMeshes)) mesh.count = 0;
    for (const name of Object.keys(this.instanceToAnimal)) this.instanceToAnimal[name].length = 0;

    const counters = {};
    for (const name of Object.keys(this.instancedMeshes)) counters[name] = 0;

    // Begin sprite pools
    this.sleepPool.beginFrame();
    this.fleePool.beginFrame();
    this.matePool.beginFrame();
    this.foodPool.beginFrame();
    this.waterPool.beginFrame();
    this.wanderPool.beginFrame();
    this.climatePool.beginFrame();

    for (const animal of animals) {
      if (animal.isDead) continue;
      const mesh = this.instancedMeshes[animal.species];
      if (!mesh) continue;
      const i = counters[animal.species];
      if (i >= this.maxPerSpecies[animal.species]) continue;

      const sizeGene = animal.genome?.genes.size ?? 1;
      const altitude = animal.flightAltitude ?? animal.config.flightAltitude ?? 0;
      // Use the cell's visual height (cosmetic 3D relief) so land animals sit
      // on mountains and don't clip through the terrain. Falls back to PLANET_RADIUS
      // for animals that haven't yet been placed in a cell.
      const cellRadius = animal._world?.cells?.[animal.cellIdx]?.visualHeight ?? PLANET_RADIUS;
      const surfaceOffset = cellRadius + ANIMAL_SIZE * sizeGene + altitude;
      const renderNormal = animal.getInterpNormal ? animal.getInterpNormal(alpha) : animal.surfaceNormal;
      this._dummy.position.copy(renderNormal).multiplyScalar(surfaceOffset);
      this._dummy.scale.setScalar(sizeGene);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.updateMatrix();
      mesh.setMatrixAt(i, this._dummy.matrix);

      const baseColor = mesh.material.color;
      const g = animal.genome?.genes;
      if (g) {
        this._tmpColor.setRGB(
          Math.min(1, baseColor.r * g.colorR),
          Math.min(1, baseColor.g * g.colorG),
          Math.min(1, baseColor.b * g.colorB),
        );
        mesh.setColorAt(i, this._tmpColor);
      }

      this.instanceToAnimal[animal.species][i] = animal;
      counters[animal.species]++;

      // Sprite indicator (only if camera available)
      if (camera) {
        const off = cellRadius + ANIMAL_SIZE * sizeGene + altitude + 3.2 + bob * 0.5;
        this._spritePos.copy(renderNormal).multiplyScalar(off);
        const state = animal.fsm?.current;
        let pool = null;
        if      (state === 'SLEEPING')     pool = this.sleepPool;
        else if (state === 'FLEEING')      pool = this.fleePool;
        else if (state === 'SEEKING_MATE') pool = this.matePool;
        else if (state === 'HUNGRY' || state === 'HUNTING') pool = this.foodPool;
        else if (state === 'THIRSTY')          pool = this.waterPool;
        else if (state === 'SEEKING_CLIMATE')  pool = this.climatePool;
        else if (state === 'WANDERING')        pool = this.wanderPool;
        if (pool) pool.add(this._spritePos, camera);
      }
    }

    for (const [name, mesh] of Object.entries(this.instancedMeshes)) {
      mesh.count = counters[name];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.sleepPool.endFrame();
    this.fleePool.endFrame();
    this.matePool.endFrame();
    this.foodPool.endFrame();
    this.waterPool.endFrame();
    this.wanderPool.endFrame();
    this.climatePool.endFrame();
  }

  getMeshes() {
    return Object.values(this.instancedMeshes).filter(Boolean);
  }

  animalFromIntersection(intersection) {
    if (!intersection || intersection.instanceId === undefined) return null;
    for (const [name, mesh] of Object.entries(this.instancedMeshes)) {
      if (mesh === intersection.object) {
        return this.instanceToAnimal[name][intersection.instanceId] ?? null;
      }
    }
    return null;
  }
}
