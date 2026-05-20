import * as THREE from 'three';
import { PLANET_RADIUS, GRID_SIZE, BIOME } from '../constants.js';

const MAX_INSTANCES = 80000;

const WATER_BIOMES = new Set([BIOME.DEEP_OCEAN, BIOME.SHALLOW_OCEAN]);

/**
 * Renders a snow layer on frozen land cells and an ice layer on frozen water cells.
 * Updated periodically as climate state shifts (day/night, polar cooling).
 */
export class FrozenRenderer {
  constructor(scene) {
    // Compute CELL_SIZE at CONSTRUCTION time (not module load) so it picks
    // up the current PLANET_RADIUS for this simulation's world size.
    const CELL_SIZE = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE) * 1.7;
    const geo = new THREE.PlaneGeometry(CELL_SIZE, CELL_SIZE);

    const snowMat = new THREE.MeshLambertMaterial({
      color: 0xf8fcff, transparent: true, opacity: 0.93,
    });
    this.snowMesh = new THREE.InstancedMesh(geo, snowMat, MAX_INSTANCES);
    this.snowMesh.frustumCulled = false;
    this.snowMesh.count = 0;
    this.snowMesh.renderOrder = 1;
    scene.add(this.snowMesh);

    const iceMat = new THREE.MeshLambertMaterial({
      color: 0xc8e8f5, transparent: true, opacity: 0.88,
    });
    this.iceMesh = new THREE.InstancedMesh(geo, iceMat, MAX_INSTANCES);
    this.iceMesh.frustumCulled = false;
    this.iceMesh.count = 0;
    this.iceMesh.renderOrder = 1;
    scene.add(this.iceMesh);

    this._dummy = new THREE.Object3D();
    this._target = new THREE.Vector3();
  }

  update(cells) {
    let snowIdx = 0, iceIdx = 0;
    for (const cell of cells) {
      if (!cell.frozen) continue;
      // Position slightly above the cell's surface
      this._dummy.position.copy(cell.position).addScaledVector(cell.normal, 0.4);
      this._target.copy(this._dummy.position).add(cell.normal);
      this._dummy.lookAt(this._target);
      this._dummy.updateMatrix();

      if (WATER_BIOMES.has(cell.biome)) {
        if (iceIdx < MAX_INSTANCES) this.iceMesh.setMatrixAt(iceIdx++, this._dummy.matrix);
      } else {
        if (snowIdx < MAX_INSTANCES) this.snowMesh.setMatrixAt(snowIdx++, this._dummy.matrix);
      }
    }
    this.snowMesh.count = snowIdx;
    this.iceMesh.count  = iceIdx;
    this.snowMesh.instanceMatrix.needsUpdate = true;
    this.iceMesh.instanceMatrix.needsUpdate  = true;
  }
}
