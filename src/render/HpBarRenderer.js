import * as THREE from 'three';
import { PLANET_RADIUS } from '../constants.js';

const MAX_BARS = 2200;
const BAR_W = 4.5;
const BAR_H = 0.7;
const BG_PAD_W = 0.5;
const BG_PAD_H = 0.35;
const ABOVE_OFFSET = 3.0;
const FG_DEPTH_OFFSET = 0.20;   // distance toward camera to avoid z-fighting

export class HpBarRenderer {
  constructor(scene) {
    // FG: anchored at left edge so scale.x grows rightward
    const fgGeo = new THREE.PlaneGeometry(BAR_W, BAR_H);
    fgGeo.translate(BAR_W / 2, 0, 0);
    // Both materials TRANSPARENT so they render in the same pass (Three.js separates opaque/transparent)
    const fgMat = new THREE.MeshBasicMaterial({
      vertexColors: false, side: THREE.DoubleSide,
      transparent: true, opacity: 1.0,
      depthTest: true, depthWrite: false,
    });
    this.fgMesh = new THREE.InstancedMesh(fgGeo, fgMat, MAX_BARS);
    this.fgMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * 3), 3);
    this.fgMesh.frustumCulled = false;
    this.fgMesh.count = 0;
    this.fgMesh.renderOrder = 11;     // BG=10, FG=11 (FG on top within transparent pass)
    scene.add(this.fgMesh);

    const bgGeo = new THREE.PlaneGeometry(BAR_W + BG_PAD_W, BAR_H + BG_PAD_H);
    bgGeo.translate(BAR_W / 2, 0, 0);
    const bgMat = new THREE.MeshBasicMaterial({
      color: 0x000000, side: THREE.DoubleSide,
      transparent: true, opacity: 0.7,
      depthTest: true, depthWrite: false,
    });
    this.bgMesh = new THREE.InstancedMesh(bgGeo, bgMat, MAX_BARS);
    this.bgMesh.frustumCulled = false;
    this.bgMesh.count = 0;
    this.bgMesh.renderOrder = 10;
    scene.add(this.bgMesh);

    this._tmpColor = new THREE.Color();
    this._bgMat    = new THREE.Matrix4();
    this._fgMat    = new THREE.Matrix4();
    this._scaleMat = new THREE.Matrix4();
    this._right    = new THREE.Vector3();
    this._up       = new THREE.Vector3();
    this._toCam    = new THREE.Vector3();
    this._anchor   = new THREE.Vector3();
    this._bgPos    = new THREE.Vector3();
    this._fgPos    = new THREE.Vector3();
  }

  update(animals, animalSize, camera, alpha = 1) {
    if (!camera) return;
    const camUp = camera.up;
    const cullDistSq = 1100 * 1100;
    let i = 0;
    for (const a of animals) {
      if (a.isDead || i >= MAX_BARS) continue;
      if (camera.position.distanceToSquared(a.worldPos) > cullDistSq) continue;
      const renderNormal = a.getInterpNormal ? a.getInterpNormal(alpha) : a.surfaceNormal;
      const sizeGene = a.genome?.genes.size ?? 1;
      const altitude = a.flightAltitude ?? a.config.flightAltitude ?? 0;
      // Use per-cell visual height so HP bar sits above the actual rendered animal
      // (which itself sits on the elevated terrain), not at the flat sphere radius.
      const cellRadius = a._world?.cells?.[a.cellIdx]?.visualHeight ?? PLANET_RADIUS;
      const offset = cellRadius + animalSize * sizeGene + altitude + ABOVE_OFFSET;

      // Anchor above the animal (interpolated for smooth movement)
      this._anchor.copy(renderNormal).multiplyScalar(offset);

      // Full billboard: bar plane perpendicular to camera direction
      this._toCam.copy(camera.position).sub(this._anchor).normalize();
      this._right.crossVectors(camUp, this._toCam).normalize();
      if (this._right.lengthSq() < 0.01) this._right.set(1, 0, 0);
      this._up.crossVectors(this._toCam, this._right).normalize();

      // BG centered on anchor (shifted left so the FG extends rightward from center)
      this._bgPos.copy(this._anchor).addScaledVector(this._right, -BAR_W / 2);
      this._bgMat.makeBasis(this._right, this._up, this._toCam);
      this._bgMat.setPosition(this._bgPos);
      this.bgMesh.setMatrixAt(i, this._bgMat);

      // FG offset TOWARD camera (along toCam) to win the depth test
      this._fgPos.copy(this._bgPos).addScaledVector(this._toCam, FG_DEPTH_OFFSET);
      this._fgMat.makeBasis(this._right, this._up, this._toCam);
      this._fgMat.setPosition(this._fgPos);
      const hpFrac = Math.max(0, Math.min(1, a.hp / a.maxHp));
      this._scaleMat.makeScale(hpFrac, 1, 1);
      this._fgMat.multiply(this._scaleMat);
      this.fgMesh.setMatrixAt(i, this._fgMat);

      if (hpFrac > 0.6)      this._tmpColor.setRGB(0.25, 0.95, 0.20);
      else if (hpFrac > 0.3) this._tmpColor.setRGB(1.0,  0.82, 0.08);
      else                   this._tmpColor.setRGB(1.0,  0.18, 0.10);
      this.fgMesh.setColorAt(i, this._tmpColor);

      i++;
    }
    this.bgMesh.count = i;
    this.fgMesh.count = i;
    this.bgMesh.instanceMatrix.needsUpdate = true;
    this.fgMesh.instanceMatrix.needsUpdate = true;
    if (this.fgMesh.instanceColor) this.fgMesh.instanceColor.needsUpdate = true;
  }
}
