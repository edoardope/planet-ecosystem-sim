import * as THREE from 'three';
import { BIOME, PLANET_RADIUS } from '../constants.js';

const GRASS_BIOMES = new Set([BIOME.PLAINS]);   // BEACH excluded — sand is barren
const TREE_BIOMES  = new Set([BIOME.FOREST, BIOME.HILLS]);
const WATER_BIOMES = new Set([BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN]);

const GRASS_THRESHOLD = 0.30;
const TREE_THRESHOLD  = 0.25;
const ALGAE_THRESHOLD = 0.25;

export class PlantRenderer {
  constructor(scene, cells) {
    this.cells = cells;
    this.grassCells = cells.filter(c => GRASS_BIOMES.has(c.biome));
    this.treeCells  = cells.filter(c => TREE_BIOMES.has(c.biome));
    this.waterCells = cells.filter(c => WATER_BIOMES.has(c.biome));

    // GRASS: small bright green bushes
    const grassGeo = new THREE.IcosahedronGeometry(0.75, 0);
    const grassMat = new THREE.MeshLambertMaterial({ color: 0x6fc744 });
    this.grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, this.grassCells.length);
    this.grassMesh.frustumCulled = false;
    this.grassMesh.count = 0;
    scene.add(this.grassMesh);

    // TREES: taller dark-green cones pointing outward
    const treeGeo = new THREE.ConeGeometry(0.9, 3.2, 5);
    treeGeo.translate(0, 1.6, 0);   // pivot at base so it sits on the surface
    const treeMat = new THREE.MeshLambertMaterial({ color: 0x254d1c });
    this.treeMesh = new THREE.InstancedMesh(treeGeo, treeMat, this.treeCells.length);
    this.treeMesh.frustumCulled = false;
    this.treeMesh.count = 0;
    scene.add(this.treeMesh);

    // ALGAE: semi-transparent green-cyan blobs in water
    const waterGeo = new THREE.SphereGeometry(0.55, 5, 4);
    const waterMat = new THREE.MeshLambertMaterial({
      color: 0x55b893,
      transparent: true,
      opacity: 0.7,
    });
    this.waterMesh = new THREE.InstancedMesh(waterGeo, waterMat, this.waterCells.length);
    this.waterMesh.frustumCulled = false;
    this.waterMesh.count = 0;
    scene.add(this.waterMesh);

    this._dummy = new THREE.Object3D();
    this._upY = new THREE.Vector3(0, 1, 0);
    this._quat = new THREE.Quaternion();
  }

  update() {
    // GRASS — small bushes flat on ground
    let gi = 0;
    for (const cell of this.grassCells) {
      const g = cell.grassAmount;
      if (g < GRASS_THRESHOLD) continue;
      this._dummy.position.copy(cell.position).addScaledVector(cell.normal, 0.4);
      this._dummy.scale.setScalar(0.35 + g * 0.85);
      this._dummy.rotation.set(cell.idx * 0.31, cell.idx * 0.57, 0);
      this._dummy.updateMatrix();
      this.grassMesh.setMatrixAt(gi++, this._dummy.matrix);
    }
    this.grassMesh.count = gi;
    this.grassMesh.instanceMatrix.needsUpdate = true;

    // TREES — orient cone outward from planet center
    let ti = 0;
    for (const cell of this.treeCells) {
      const g = cell.grassAmount;
      if (g < TREE_THRESHOLD) continue;
      this._dummy.position.copy(cell.position);
      // Rotate cone so its Y axis aligns with surface normal
      this._quat.setFromUnitVectors(this._upY, cell.normal);
      this._dummy.quaternion.copy(this._quat);
      this._dummy.scale.setScalar(0.6 + g * 0.9);
      this._dummy.updateMatrix();
      this.treeMesh.setMatrixAt(ti++, this._dummy.matrix);
    }
    this.treeMesh.count = ti;
    this.treeMesh.instanceMatrix.needsUpdate = true;

    // ALGAE
    let wi = 0;
    for (const cell of this.waterCells) {
      const g = cell.grassAmount;
      if (g < ALGAE_THRESHOLD) continue;
      this._dummy.position.copy(cell.normal).multiplyScalar((cell.visualHeight ?? PLANET_RADIUS) + 0.3);
      this._dummy.scale.setScalar(0.4 + g * 0.7);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.quaternion.identity();
      this._dummy.updateMatrix();
      this.waterMesh.setMatrixAt(wi++, this._dummy.matrix);
    }
    this.waterMesh.count = wi;
    this.waterMesh.instanceMatrix.needsUpdate = true;
  }
}
