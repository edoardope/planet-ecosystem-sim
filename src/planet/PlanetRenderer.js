import * as THREE from 'three';
import { BIOME_COLORS, PLANET_RADIUS, GRID_SIZE, BIOME } from '../constants.js';
import { fractalNoise } from './TerrainNoise.js';
import { assignBiome } from './BiomeMapper.js';

// Build one continuous mesh per cube face. Each cell = 1 quad (2 triangles).
// Each cell uses 4 UNIQUE vertices so it can have its own flat color and height.
// Vertices at cell edges are duplicated between neighbors, but positioned identically
// on the sphere — this gives perfect tiling AND clean voxel "steps" when heights differ.

// Must match PlanetGeometry.js exactly: u × v = n
const FACE_CONFIGS = [
  { u: [0,1,0],  v: [0,0,1],  n: [ 1, 0, 0] },  // +X
  { u: [0,1,0],  v: [0,0,-1], n: [-1, 0, 0] },  // -X
  { u: [0,0,1],  v: [1,0,0],  n: [ 0, 1, 0] },  // +Y
  { u: [0,0,-1], v: [1,0,0],  n: [ 0,-1, 0] },  // -Y
  { u: [1,0,0],  v: [0,1,0],  n: [ 0, 0, 1] },  // +Z
  { u: [-1,0,0], v: [0,1,0],  n: [ 0, 0,-1] },  // -Z
];

export class PlanetRenderer {
  constructor(scene, cells, heightNoise, moistureNoise) {
    this.scene = scene;
    this.cells = cells;
    this.heightNoise = heightNoise;
    this.moistureNoise = moistureNoise;
    this._build();
  }

  _build() {
    const N = GRID_SIZE;
    const cellsPerFace = N * N;

    // 4 vertices per cell, 6 indices per cell (2 triangles)
    const totalCells = 6 * cellsPerFace;
    const positions = new Float32Array(totalCells * 4 * 3);
    const colors    = new Float32Array(totalCells * 4 * 3);
    const indices   = new Uint32Array(totalCells * 6);

    let vIdx = 0, iIdx = 0, idxBase = 0;

    // For each face
    for (let face = 0; face < 6; face++) {
      const cfg = FACE_CONFIGS[face];

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const cellFlat = face * cellsPerFace + r * N + c;
          const cell = this.cells[cellFlat];
          const color = new THREE.Color(BIOME_COLORS[cell.biome]);

          // 4 corner offsets in cube-face grid space
          const corners = [
            [c    , r    ],
            [c + 1, r    ],
            [c + 1, r + 1],
            [c    , r + 1],
          ];

          // Compute the 4 sphere-projected positions, all at this cell's height
          // (using the cell center's height keeps cell flat, gives voxel "step" look)
          const cellHeight = cell.biome >= BIOME.BEACH
            ? PLANET_RADIUS + (cell.height - 0.46) * 8
            : PLANET_RADIUS;

          for (const [cc, rr] of corners) {
            // Map grid corner [0,N] → [-1,1] on cube face
            const s = (cc / N) * 2 - 1;
            const t = (rr / N) * 2 - 1;

            const cx = cfg.n[0] + cfg.u[0] * s + cfg.v[0] * t;
            const cy = cfg.n[1] + cfg.u[1] * s + cfg.v[1] * t;
            const cz = cfg.n[2] + cfg.u[2] * s + cfg.v[2] * t;

            const len = Math.sqrt(cx*cx + cy*cy + cz*cz);
            const nx = cx / len, ny = cy / len, nz = cz / len;

            positions[vIdx * 3 + 0] = nx * cellHeight;
            positions[vIdx * 3 + 1] = ny * cellHeight;
            positions[vIdx * 3 + 2] = nz * cellHeight;

            colors[vIdx * 3 + 0] = color.r;
            colors[vIdx * 3 + 1] = color.g;
            colors[vIdx * 3 + 2] = color.b;

            vIdx++;
          }

          // Two triangles: (0,1,2) and (0,2,3)
          indices[iIdx++] = idxBase + 0;
          indices[iIdx++] = idxBase + 1;
          indices[iIdx++] = idxBase + 2;
          indices[iIdx++] = idxBase + 0;
          indices[iIdx++] = idxBase + 2;
          indices[iIdx++] = idxBase + 3;

          idxBase += 4;
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    const mat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: true,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    // Optional: add a darker "skirt" sphere below sea level so peeking through height gaps shows ocean color
    const skirtGeo = new THREE.SphereGeometry(PLANET_RADIUS - 0.5, 32, 16);
    const skirtMat = new THREE.MeshBasicMaterial({ color: 0x0a1a3a });
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    this.scene.add(skirt);
  }
}
