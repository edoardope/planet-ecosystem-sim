import * as THREE from 'three';
import { BIOME_COLORS, PLANET_RADIUS, GRID_SIZE, BIOME } from '../constants.js';
import { fractalNoise } from './TerrainNoise.js';
import { assignBiome } from './BiomeMapper.js';

// Build one continuous mesh per cube face. Adjacent cells share corner positions
// (averaged height of the 1-4 cells touching the corner) so transitions ramp
// smoothly instead of stepping. Each cell still has 4 unique vertices so it can
// keep its own flat-shaded biome color — the shared-corner trick only affects
// positions, not the color attribute.

// Must match PlanetGeometry.js exactly: u × v = n
const FACE_CONFIGS = [
  { u: [0,1,0],  v: [0,0,1],  n: [ 1, 0, 0] },  // +X
  { u: [0,1,0],  v: [0,0,-1], n: [-1, 0, 0] },  // -X
  { u: [0,0,1],  v: [1,0,0],  n: [ 0, 1, 0] },  // +Y
  { u: [0,0,-1], v: [1,0,0],  n: [ 0,-1, 0] },  // -Y
  { u: [1,0,0],  v: [0,1,0],  n: [ 0, 0, 1] },  // +Z
  { u: [-1,0,0], v: [0,1,0],  n: [ 0, 0,-1] },  // -Z
];

// ─── Visual-only height profile ──────────────────────────────────────────
// IMPORTANT: this is purely cosmetic. The simulation always reasons about
// positions as `surfaceNormal * PLANET_RADIUS` — distance checks, biome
// gating, predation reach, etc. all operate on the spherical baseline.

const BIOME_HEIGHT_BONUS = {
  [BIOME.DEEP_OCEAN]:    0,    // sea floor renders as the skirt below
  [BIOME.SHALLOW_OCEAN]: 0,
  [BIOME.BEACH]:         3,
  [BIOME.PLAINS]:        6,
  [BIOME.FOREST]:       12,
  [BIOME.HILLS]:        22,
  [BIOME.MOUNTAINS]:    35,
  [BIOME.PEAKS]:        52,
};
const SEA_LEVEL_NOISE  = 0.46;
const HEIGHT_NOISE_AMP = 60;   // (cell.height - SEA_LEVEL) × this → relief from noise
const SMOOTH_PASSES    = 4;    // box-blur passes over corner heights (more = softer cliffs)

// Per-world relief multiplier. 1.0 = baseline shown above (PEAKS up to ~+77).
// 0.0 = perfectly flat planet (no biome relief — only colour distinguishes).
// 2.5 = very dramatic (PEAKS up to ~+190, mountains poke out steeply).
// Set BEFORE constructing PlanetRenderer / generating cells via setReliefScale().
let RELIEF_SCALE = 1.0;
export function setReliefScale(s) {
  RELIEF_SCALE = Math.max(0, s);
}

/**
 * Returns the radial distance at which a cell should be rendered.
 * Ocean cells always sit at PLANET_RADIUS (water surface).
 * Land cells get a bonus per biome plus noise-driven jitter.
 * Result is also cached on `cell.visualHeight` for other renderers.
 */
export function visualHeightOf(cell) {
  if (cell.visualHeight != null) return cell.visualHeight;
  let h = PLANET_RADIUS;
  if (cell.biome >= BIOME.BEACH) {
    const elev   = Math.max(0, (cell.height ?? SEA_LEVEL_NOISE) - SEA_LEVEL_NOISE);
    const bonus  = BIOME_HEIGHT_BONUS[cell.biome] ?? 0;
    // Both noise + biome bonus scale with RELIEF_SCALE so the user can dial the
    // whole terrain from "billiard ball" (0) to "spiky alien world" (2-3×).
    h = PLANET_RADIUS + (elev * HEIGHT_NOISE_AMP + bonus) * RELIEF_SCALE;
  }
  cell.visualHeight = h;
  // Also overwrite cell.position (originally set in PlanetGeometry with the old
  // tiny height offset) so any renderer using cell.position naturally picks up
  // the new relief.
  if (cell.position && cell.normal) {
    cell.position.copy(cell.normal).multiplyScalar(h);
  }
  return h;
}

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

    // Pre-compute every cell's visualHeight (used by other renderers too).
    for (const cell of this.cells) visualHeightOf(cell);

    // ── Pre-compute SMOOTHED corner heights per face ─────────────────────
    // Each corner (cc, rr) ∈ [0..N] is shared by up to 4 cells within the
    // same face. Start with the simple mean of the touching cells, then
    // run a few box-blur passes (in-place) to soften remaining sharp edges
    // — peaks ↔ mountains transitions in particular were too steep.
    // Helper used during height + normal computation: project face-grid corner (cc, rr) onto the unit sphere
    const cornerDir = (cfg, cc, rr) => {
      const s = (cc / N) * 2 - 1;
      const t = (rr / N) * 2 - 1;
      const cx = cfg.n[0] + cfg.u[0] * s + cfg.v[0] * t;
      const cy = cfg.n[1] + cfg.u[1] * s + cfg.v[1] * t;
      const cz = cfg.n[2] + cfg.u[2] * s + cfg.v[2] * t;
      const len = Math.sqrt(cx*cx + cy*cy + cz*cz);
      return [cx/len, cy/len, cz/len];
    };

    // STEP A: per-face corner heights — initial seed + box blur
    const cornerH = [];
    for (let face = 0; face < 6; face++) {
      const arr = new Float32Array((N + 1) * (N + 1));
      for (let rr = 0; rr <= N; rr++) {
        for (let cc = 0; cc <= N; cc++) {
          let sum = 0, count = 0;
          for (const [dc, dr] of [[-1,-1], [0,-1], [-1,0], [0,0]]) {
            const c = cc + dc, r = rr + dr;
            if (c < 0 || c >= N || r < 0 || r >= N) continue;
            sum += this.cells[face * cellsPerFace + r * N + c].visualHeight;
            count++;
          }
          arr[rr * (N + 1) + cc] = count > 0 ? sum / count : PLANET_RADIUS;
        }
      }
      // Iterative 3×3 box blur, ping-ponging between two buffers
      let src = arr;
      let dst = new Float32Array((N + 1) * (N + 1));
      for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
        for (let rr = 0; rr <= N; rr++) {
          for (let cc = 0; cc <= N; cc++) {
            let sum = 0, count = 0;
            for (let dr = -1; dr <= 1; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                const r2 = rr + dr, c2 = cc + dc;
                if (r2 < 0 || r2 > N || c2 < 0 || c2 > N) continue;
                sum += src[r2 * (N + 1) + c2];
                count++;
              }
            }
            dst[rr * (N + 1) + cc] = sum / count;
          }
        }
        const tmp = src; src = dst; dst = tmp;
      }
      cornerH.push(src);
    }

    // STEP B: CROSS-FACE SEAM PASS — corners on cube edges/vertices belong to
    // 2 or 3 faces and we want their heights to match exactly so neighbouring
    // faces' meshes don't show a step at the seam. We hash by quantised 3D
    // direction (corners sharing a position get the same key), then average
    // all heights at that key and write back to every contributing face/index.
    {
      // Only perimeter corners can be cross-face — interior corners belong to one face only.
      const KEY_SCALE = 1e6;
      const buckets = new Map();   // key → [[face, idx], ...]
      const recordCorner = (face, cc, rr) => {
        const [nx, ny, nz] = cornerDir(FACE_CONFIGS[face], cc, rr);
        const key = Math.round(nx * KEY_SCALE) + ',' + Math.round(ny * KEY_SCALE) + ',' + Math.round(nz * KEY_SCALE);
        const idx = rr * (N + 1) + cc;
        let arr = buckets.get(key);
        if (!arr) { arr = []; buckets.set(key, arr); }
        arr.push([face, idx]);
      };
      for (let face = 0; face < 6; face++) {
        // Top + bottom rows
        for (let cc = 0; cc <= N; cc++) {
          recordCorner(face, cc, 0);
          recordCorner(face, cc, N);
        }
        // Left + right columns (skip already-recorded corners cc=0 cc=N at top/bottom)
        for (let rr = 1; rr < N; rr++) {
          recordCorner(face, 0, rr);
          recordCorner(face, N, rr);
        }
      }
      // For each bucket with > 1 corner, average heights across them
      for (const list of buckets.values()) {
        if (list.length <= 1) continue;
        let sum = 0;
        for (let i = 0; i < list.length; i++) sum += cornerH[list[i][0]][list[i][1]];
        const avg = sum / list.length;
        for (let i = 0; i < list.length; i++) cornerH[list[i][0]][list[i][1]] = avg;
      }
      // Save for the normals pass
      this._seamBuckets = buckets;
    }

    // STEP C: cell.visualHeight = mean of its 4 (now seam-fixed) rendered corners
    // so plants/animals using cell.visualHeight sit on the actual rendered surface.
    for (let face = 0; face < 6; face++) {
      const heights = cornerH[face];
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const cell = this.cells[face * cellsPerFace + r * N + c];
          const h00 = heights[ r      * (N + 1) + c    ];
          const h01 = heights[ r      * (N + 1) + (c+1)];
          const h10 = heights[(r + 1) * (N + 1) + c    ];
          const h11 = heights[(r + 1) * (N + 1) + (c+1)];
          const avg = (h00 + h01 + h10 + h11) * 0.25;
          cell.visualHeight = avg;
          if (cell.position && cell.normal) {
            cell.position.copy(cell.normal).multiplyScalar(avg);
          }
        }
      }
    }

    // STEP D: BLENDED CORNER COLORS — each grid corner takes the average of
    // its 1-4 touching cells' biome colors. The vertex-write loop later reads
    // colors from this table instead of the cell's own biome color, so the
    // mesh fades smoothly across biome boundaries (Gouraud interpolation within
    // each cell triangle) instead of showing hard stair-step square edges.
    const cornerCR = [];
    const cornerCG = [];
    const cornerCB = [];
    const _tmpColor = new THREE.Color();
    for (let face = 0; face < 6; face++) {
      const rArr = new Float32Array((N + 1) * (N + 1));
      const gArr = new Float32Array((N + 1) * (N + 1));
      const bArr = new Float32Array((N + 1) * (N + 1));
      const ctArr = new Uint8Array((N + 1) * (N + 1));
      for (let rr = 0; rr <= N; rr++) {
        for (let cc = 0; cc <= N; cc++) {
          let sR = 0, sG = 0, sB = 0, ct = 0;
          for (const [dc, dr] of [[-1,-1], [0,-1], [-1,0], [0,0]]) {
            const c = cc + dc, r = rr + dr;
            if (c < 0 || c >= N || r < 0 || r >= N) continue;
            const cell = this.cells[face * cellsPerFace + r * N + c];
            _tmpColor.set(BIOME_COLORS[cell.biome]);
            sR += _tmpColor.r;
            sG += _tmpColor.g;
            sB += _tmpColor.b;
            ct++;
          }
          const idx = rr * (N + 1) + cc;
          if (ct > 0) {
            rArr[idx] = sR / ct;
            gArr[idx] = sG / ct;
            bArr[idx] = sB / ct;
          }
          ctArr[idx] = ct;
        }
      }
      cornerCR.push(rArr); cornerCG.push(gArr); cornerCB.push(bArr);
    }
    // Cross-face seam pass for colors (same buckets as heights/normals).
    // At cube edges/vertices the touching cells from another face contribute
    // too — without this, the seam shows a sharp color step.
    for (const list of this._seamBuckets.values()) {
      if (list.length <= 1) continue;
      let sR = 0, sG = 0, sB = 0;
      for (let i = 0; i < list.length; i++) {
        const [f, ix] = list[i];
        sR += cornerCR[f][ix];
        sG += cornerCG[f][ix];
        sB += cornerCB[f][ix];
      }
      const avgR = sR / list.length;
      const avgG = sG / list.length;
      const avgB = sB / list.length;
      for (let i = 0; i < list.length; i++) {
        const [f, ix] = list[i];
        cornerCR[f][ix] = avgR;
        cornerCG[f][ix] = avgG;
        cornerCB[f][ix] = avgB;
      }
    }

    // 4 vertices per cell, 6 indices per cell (2 triangles).
    // Cells still get unique vertices so they can carry per-cell biome colors —
    // adjacent cells overlap exactly because they read from the same shared
    // cornerH lookup at the matching (cc, rr).
    const totalCells = 6 * cellsPerFace;
    const positions = new Float32Array(totalCells * 4 * 3);
    const colors    = new Float32Array(totalCells * 4 * 3);
    const normals   = new Float32Array(totalCells * 4 * 3);
    const indices   = new Uint32Array(totalCells * 6);

    let vIdx = 0, iIdx = 0, idxBase = 0;

    // Helper: project face-grid corner (cc, rr) onto the unit sphere
    const cornerNormal = (cfg, cc, rr) => {
      const s = (cc / N) * 2 - 1;
      const t = (rr / N) * 2 - 1;
      const cx = cfg.n[0] + cfg.u[0] * s + cfg.v[0] * t;
      const cy = cfg.n[1] + cfg.u[1] * s + cfg.v[1] * t;
      const cz = cfg.n[2] + cfg.u[2] * s + cfg.v[2] * t;
      const len = Math.sqrt(cx*cx + cy*cy + cz*cz);
      return [cx/len, cy/len, cz/len];
    };

    // ── PASS 1: write positions/colors, store per-cell face normal (for pass 2) ──
    // Each cell's face normal is the average of its two triangle normals (since
    // the 4 corners may not be coplanar after smoothing — the quad is bent).
    const cellNormals = new Float32Array(totalCells * 3);
    const _ab = new THREE.Vector3();
    const _ac = new THREE.Vector3();
    const _n1 = new THREE.Vector3();
    const _n2 = new THREE.Vector3();
    const _avg = new THREE.Vector3();
    const _v0 = new THREE.Vector3();
    const _v1 = new THREE.Vector3();
    const _v2 = new THREE.Vector3();
    const _v3 = new THREE.Vector3();

    for (let face = 0; face < 6; face++) {
      const cfg = FACE_CONFIGS[face];
      const heights = cornerH[face];
      const colR = cornerCR[face];
      const colG = cornerCG[face];
      const colB = cornerCB[face];
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const cellFlat = face * cellsPerFace + r * N + c;

          const corners = [
            [c    , r    ],
            [c + 1, r    ],
            [c + 1, r + 1],
            [c    , r + 1],
          ];

          const cornerPts = [_v0, _v1, _v2, _v3];
          for (let k = 0; k < 4; k++) {
            const [cc, rr] = corners[k];
            const [nx, ny, nz] = cornerNormal(cfg, cc, rr);
            const cornerIdx = rr * (N + 1) + cc;
            const h = heights[cornerIdx];
            const px = nx * h, py = ny * h, pz = nz * h;
            positions[vIdx * 3 + 0] = px;
            positions[vIdx * 3 + 1] = py;
            positions[vIdx * 3 + 2] = pz;
            // BLENDED color: read from per-corner table (avg of touching cells)
            // → smooth gradient transitions across biome boundaries instead of
            // hard 90° stair-steps.
            colors[vIdx * 3 + 0] = colR[cornerIdx];
            colors[vIdx * 3 + 1] = colG[cornerIdx];
            colors[vIdx * 3 + 2] = colB[cornerIdx];
            cornerPts[k].set(px, py, pz);
            vIdx++;
          }

          // Quad face normal = average of the two triangle normals (0,1,2) and (0,2,3)
          _ab.subVectors(cornerPts[1], cornerPts[0]);
          _ac.subVectors(cornerPts[2], cornerPts[0]);
          _n1.crossVectors(_ab, _ac).normalize();
          _ab.subVectors(cornerPts[2], cornerPts[0]);
          _ac.subVectors(cornerPts[3], cornerPts[0]);
          _n2.crossVectors(_ab, _ac).normalize();
          _avg.copy(_n1).add(_n2).normalize();
          cellNormals[cellFlat * 3 + 0] = _avg.x;
          cellNormals[cellFlat * 3 + 1] = _avg.y;
          cellNormals[cellFlat * 3 + 2] = _avg.z;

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

    // ── PASS 2: per-corner smooth normals — with cross-face seam merging ──
    // 2a) Accumulate cell normals into corner sums per face (no normalisation yet)
    // 2b) Cross-face: at every cube seam corner, combine contributions from all
    //     touching faces so a single shared normal is used on both sides
    // 2c) Normalise per-face
    // 2d) Write vertex normals
    const cornerNxs = [];
    const cornerNys = [];
    const cornerNzs = [];
    for (let face = 0; face < 6; face++) {
      const nx = new Float32Array((N + 1) * (N + 1));
      const ny = new Float32Array((N + 1) * (N + 1));
      const nz = new Float32Array((N + 1) * (N + 1));
      // Accumulate
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const cellFlat = face * cellsPerFace + r * N + c;
          const cx = cellNormals[cellFlat * 3 + 0];
          const cy = cellNormals[cellFlat * 3 + 1];
          const cz = cellNormals[cellFlat * 3 + 2];
          for (const [dc, dr] of [[0,0], [1,0], [1,1], [0,1]]) {
            const idx = (r + dr) * (N + 1) + (c + dc);
            nx[idx] += cx;
            ny[idx] += cy;
            nz[idx] += cz;
          }
        }
      }
      cornerNxs.push(nx);
      cornerNys.push(ny);
      cornerNzs.push(nz);
    }

    // Cross-face seam pass for normals (reusing the seam buckets from step B)
    for (const list of this._seamBuckets.values()) {
      if (list.length <= 1) continue;
      let sx = 0, sy = 0, sz = 0;
      for (let i = 0; i < list.length; i++) {
        const [f, ix] = list[i];
        sx += cornerNxs[f][ix];
        sy += cornerNys[f][ix];
        sz += cornerNzs[f][ix];
      }
      // Replicate the seam sum to every contributor so normalisation matches across faces
      for (let i = 0; i < list.length; i++) {
        const [f, ix] = list[i];
        cornerNxs[f][ix] = sx;
        cornerNys[f][ix] = sy;
        cornerNzs[f][ix] = sz;
      }
    }
    this._seamBuckets = null;   // free memory

    for (let face = 0; face < 6; face++) {
      const nx = cornerNxs[face];
      const ny = cornerNys[face];
      const nz = cornerNzs[face];
      // Normalise
      for (let i = 0; i < nx.length; i++) {
        const x = nx[i], y = ny[i], z = nz[i];
        const len = Math.sqrt(x*x + y*y + z*z) || 1;
        nx[i] = x / len;
        ny[i] = y / len;
        nz[i] = z / len;
      }
      // Write to vertex buffer
      let writeVtx = face * cellsPerFace * 4;
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const corners = [
            [c    , r    ],
            [c + 1, r    ],
            [c + 1, r + 1],
            [c    , r + 1],
          ];
          for (const [cc, rr] of corners) {
            const idx = rr * (N + 1) + cc;
            normals[writeVtx * 3 + 0] = nx[idx];
            normals[writeVtx * 3 + 1] = ny[idx];
            normals[writeVtx * 3 + 2] = nz[idx];
            writeVtx++;
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('normal',   new THREE.BufferAttribute(normals, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    // NOTE: we explicitly skip computeVertexNormals — we wrote SMOOTH normals
    // above so that lighting blends across cells while colors stay per-cell.

    const mat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: false,           // use our smooth vertex normals
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    // Skirt sphere just below sea level — covers any residual peek-through
    // near the cube-face seams and closes the underside of ocean cells.
    const skirtGeo = new THREE.SphereGeometry(PLANET_RADIUS - 0.5, 32, 16);
    const skirtMat = new THREE.MeshBasicMaterial({ color: 0x0a1a3a });
    this.skirt = new THREE.Mesh(skirtGeo, skirtMat);
    this.scene.add(this.skirt);
  }

  /** Remove all scene objects this renderer added (planet mesh + skirt).
   *  Called by SimRunner.dispose() so resizing the world between sims
   *  doesn't leave stale large skirts that enclose smaller new planets. */
  dispose() {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry?.dispose();
      this.mesh.material?.dispose();
    }
    if (this.skirt) {
      this.scene.remove(this.skirt);
      this.skirt.geometry?.dispose();
      this.skirt.material?.dispose();
    }
  }
}
