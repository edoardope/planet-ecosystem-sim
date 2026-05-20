import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';

const MAX_CARCASSES = 400;
const CARCASS_SIZE = 1.5;

export class CarcassRenderer {
  /**
   * @param {THREE.Scene} scene
   * @param {Array} cells   world cells, needed to look up per-cell visualHeight
   *                        so carcasses sit on the visible terrain instead of
   *                        floating above mountains or sinking into them.
   */
  constructor(scene, cells = null) {
    this.cells = cells;
    const geo = new THREE.SphereGeometry(CARCASS_SIZE, 6, 5);
    const mat = new THREE.MeshLambertMaterial({ color: 0x5a2c1e });   // dark blood-brown
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_CARCASSES);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this._dummy = new THREE.Object3D();
  }

  update(carcasses) {
    const n = Math.min(carcasses.length, MAX_CARCASSES);
    for (let i = 0; i < n; i++) {
      const c = carcasses[i];
      // Shrink as it gets eaten
      const scale = 0.5 + 0.7 * (c.remainingFood / c.maxFood);
      const cellRadius = this.cells?.[c.cellIdx]?.visualHeight ?? PLANET_RADIUS;
      this._dummy.position.copy(c.surfaceNormal).multiplyScalar(cellRadius + CARCASS_SIZE * scale * 0.5);
      this._dummy.scale.setScalar(scale);
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
