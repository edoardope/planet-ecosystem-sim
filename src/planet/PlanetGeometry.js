import * as THREE from 'three';
import { GRID_SIZE, PLANET_RADIUS, BIOME } from '../constants.js';
import { fractalNoise } from './TerrainNoise.js';
import { assignBiome } from './BiomeMapper.js';

function basePlantAmount(biome) {
  switch (biome) {
    case BIOME.PLAINS:        return 1.0;
    case BIOME.FOREST:        return 1.0;
    case BIOME.HILLS:         return 0.85;
    case BIOME.BEACH:         return 0;     // barren sand
    case BIOME.SHALLOW_OCEAN: return 0.7;
    case BIOME.DEEP_OCEAN:    return 0.35;
    default:                  return 0;
  }
}

// Scattered, isolated patches. Land plants and aquatic plants use independent
// noise fields so their patterns don't align across the coastline.
function initialPlantSeed(biome, nx, ny, nz, plantNoise, seaPlantNoise) {
  const base = basePlantAmount(biome);
  if (base === 0) return 0;

  const isWater = biome === BIOME.SHALLOW_OCEAN || biome === BIOME.DEEP_OCEAN;
  const noiseFn = isWater ? seaPlantNoise : plantNoise;
  // High frequency = small isolated patches (was 1.8 → now 4.0/3.5)
  const freq = isWater ? 3.5 : 4.0;
  const threshold = isWater ? 0.62 : 0.60;   // higher thresholds = fewer, more isolated patches

  const raw = noiseFn(nx * freq, ny * freq, nz * freq);
  const v = (raw + 1) * 0.5; // [0, 1]
  if (v < threshold) return 0;

  // Add a finer secondary noise to fragment large patches into clusters
  const detail = noiseFn(nx * 9.0 + 50, ny * 9.0 + 50, nz * 9.0 + 50);
  const detailMask = (detail + 1) * 0.5;
  if (detailMask < 0.30) return 0;            // 30% of patch is "bare" within

  return base * (0.4 + 0.6 * Math.min(1, (v - threshold) / 0.30));
}

// 6-face cube-sphere: each face is GRID_SIZE x GRID_SIZE cells
// Face order: +X, -X, +Y, -Y, +Z, -Z
// u × v must equal n (outward) so triangle winding produces front-facing tris
const FACE_CONFIGS = [
  { u: [0,1,0],  v: [0,0,1],  n: [ 1, 0, 0] },  // +X
  { u: [0,1,0],  v: [0,0,-1], n: [-1, 0, 0] },  // -X
  { u: [0,0,1],  v: [1,0,0],  n: [ 0, 1, 0] },  // +Y
  { u: [0,0,-1], v: [1,0,0],  n: [ 0,-1, 0] },  // -Y
  { u: [1,0,0],  v: [0,1,0],  n: [ 0, 0, 1] },  // +Z
  { u: [-1,0,0], v: [0,1,0],  n: [ 0, 0,-1] },  // -Z
];

export function generatePlanet(heightNoise, moistureNoise, plantNoise, seaPlantNoise) {
  const N = GRID_SIZE;
  const cells = [];

  for (let face = 0; face < 6; face++) {
    const cfg = FACE_CONFIGS[face];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        // Use cell CENTER (consistent with PlanetRenderer's corner-based quad layout)
        const s = (c + 0.5) / N * 2 - 1;
        const t = (r + 0.5) / N * 2 - 1;

        // Point on cube face
        const cx = cfg.n[0] + cfg.u[0] * s + cfg.v[0] * t;
        const cy = cfg.n[1] + cfg.u[1] * s + cfg.v[1] * t;
        const cz = cfg.n[2] + cfg.u[2] * s + cfg.v[2] * t;

        // Normalize to sphere
        const len = Math.sqrt(cx * cx + cy * cy + cz * cz);
        const nx = cx / len, ny = cy / len, nz = cz / len;

        // Multi-scale elevation: low-frequency continent shape + high-frequency detail.
        // tanh sharpens the transition for cleaner coastlines.
        const continent = fractalNoise(heightNoise, nx * 0.6, ny * 0.6, nz * 0.6, 2, 0.5, 2.0);
        const detail    = fractalNoise(heightNoise, nx * 2.8, ny * 2.8, nz * 2.8, 4, 0.5, 2.0);
        const blended   = continent * 0.72 + detail * 0.28;
        const sharpened = Math.tanh(blended * 1.6);     // push toward extremes
        const rawM      = fractalNoise(moistureNoise, nx + 50, ny + 50, nz + 50, 2, 0.5, 2.0);

        const h = (sharpened + 1) * 0.5;
        const m = (rawM + 1) * 0.5;
        const biome = assignBiome(h, m);

        // Visual height offset: terrain rises above sea
        const heightOffset = biome >= BIOME.BEACH
          ? (h - 0.46) * 8
          : 0;

        const r3 = PLANET_RADIUS + heightOffset;
        const pos = new THREE.Vector3(nx * r3, ny * r3, nz * r3);
        const normal = new THREE.Vector3(nx, ny, nz);

        cells.push({
          biome,
          height: h,
          moisture: m,
          grassAmount: initialPlantSeed(biome, nx, ny, nz, plantNoise, seaPlantNoise),
          waterDepth: (biome === BIOME.DEEP_OCEAN || biome === BIOME.SHALLOW_OCEAN) ? 1.0 : 0.0,
          position: pos,
          normal,
          animals: [],
          face,
          row: r,
          col: c,
          idx: face * N * N + r * N + c,
        });
      }
    }
  }

  // Light post-processing only: the new multi-scale noise + tanh already produces
  // clean continents and a single dominant ocean, so we just refine the coast.
  coastalizeShallow(cells, 2);     // pelagic shallow → deep (interior of ocean)
  pruneIsolatedWater(cells, 150);  // wipe out tiny ponds left over

  return cells;
}

// Find the single largest connected water body (deep + shallow combined) and
// convert every other water cell to BEACH. Guarantees no isolated lakes/pools.
function keepOnlyLargestWaterBody(cells) {
  const N = GRID_SIZE;
  const isWater = (c) => c && (c.biome === BIOME.DEEP_OCEAN || c.biome === BIOME.SHALLOW_OCEAN);
  const isEdge = (r, c) => r === 0 || r === N - 1 || c === 0 || c === N - 1;
  const cellAngularSize = (Math.PI / 2) / N;
  const thresh = cellAngularSize * 1.6;

  // Cross-face neighbor map (for cells at face edges)
  const edgeByFace = [[], [], [], [], [], []];
  for (const cell of cells) {
    if (isEdge(cell.row, cell.col)) edgeByFace[cell.face].push(cell.idx);
  }
  const cross = new Map();
  for (let f = 0; f < 6; f++) {
    for (const idx of edgeByFace[f]) {
      const cell = cells[idx];
      const list = [];
      for (let f2 = 0; f2 < 6; f2++) {
        if (f2 === f) continue;
        for (const idx2 of edgeByFace[f2]) {
          const other = cells[idx2];
          const dot = Math.min(1, cell.normal.dot(other.normal));
          if (Math.acos(dot) < thresh) list.push(idx2);
        }
      }
      if (list.length) cross.set(idx, list);
    }
  }

  // BFS over ALL water cells (combined deep+shallow)
  const componentId = new Int32Array(cells.length).fill(-1);
  const sizes = [];
  let nextId = 0;
  for (let i = 0; i < cells.length; i++) {
    if (componentId[i] !== -1 || !isWater(cells[i])) continue;
    const queue = [i];
    componentId[i] = nextId;
    let size = 0;
    while (queue.length) {
      const ci = queue.pop();
      size++;
      const cell = cells[ci];
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const ni = cell.face * N * N + nr * N + nc;
        if (componentId[ni] !== -1 || !isWater(cells[ni])) continue;
        componentId[ni] = nextId;
        queue.push(ni);
      }
      const crossList = cross.get(ci);
      if (crossList) {
        for (const ni of crossList) {
          if (componentId[ni] !== -1 || !isWater(cells[ni])) continue;
          componentId[ni] = nextId;
          queue.push(ni);
        }
      }
    }
    sizes.push(size);
    nextId++;
  }

  // Find largest
  let mainId = -1, mainSize = 0;
  for (let id = 0; id < sizes.length; id++) {
    if (sizes[id] > mainSize) { mainSize = sizes[id]; mainId = id; }
  }
  if (mainId === -1) return { dropped: 0 };

  // Convert all isolated water → BEACH
  let dropped = 0;
  for (let i = 0; i < cells.length; i++) {
    const id = componentId[i];
    if (id !== -1 && id !== mainId) {
      cells[i].biome = BIOME.BEACH;
      cells[i].waterDepth = 0;
      cells[i].grassAmount = 0;
      dropped++;
    }
  }
  return { mainSize, dropped };
}

// Shallow ocean cells must touch (or be within `radiusCells` of) land to qualify.
// Pelagic shallow patches (in the middle of the ocean) get demoted to DEEP.
function coastalizeShallow(cells, radiusCells = 2) {
  const isLand = (c) => c && c.biome >= BIOME.BEACH;   // BEACH and higher are "land"
  let converted = 0;
  for (const cell of cells) {
    if (cell.biome !== BIOME.SHALLOW_OCEAN) continue;
    const nearby = getNearbyCellIndices(cell.idx, radiusCells);
    let foundLand = false;
    for (const idx of nearby) {
      if (idx < 0 || idx >= cells.length) continue;
      if (isLand(cells[idx])) { foundLand = true; break; }
    }
    if (!foundLand) {
      cell.biome = BIOME.DEEP_OCEAN;
      converted++;
    }
  }
  return converted;
}

// Consolidate DEEP ocean: keep only the largest connected component of deep cells.
// Isolated deep "lakes" become SHALLOW. Reuses cross-face neighbor logic.
function consolidateDeepOcean(cells) {
  const N = GRID_SIZE;
  const isDeep = (c) => c && c.biome === BIOME.DEEP_OCEAN;
  const isEdge = (r, c) => r === 0 || r === N - 1 || c === 0 || c === N - 1;
  const cellAngularSize = (Math.PI / 2) / N;
  const thresh = cellAngularSize * 1.6;

  // Cross-face neighbors for edge cells (same logic as pruneIsolatedWater)
  const edgeByFace = [[], [], [], [], [], []];
  for (const cell of cells) {
    if (isEdge(cell.row, cell.col)) edgeByFace[cell.face].push(cell.idx);
  }
  const cross = new Map();
  for (let f = 0; f < 6; f++) {
    for (const idx of edgeByFace[f]) {
      const cell = cells[idx];
      const list = [];
      for (let f2 = 0; f2 < 6; f2++) {
        if (f2 === f) continue;
        for (const idx2 of edgeByFace[f2]) {
          const other = cells[idx2];
          const dot = Math.min(1, cell.normal.dot(other.normal));
          if (Math.acos(dot) < thresh) list.push(idx2);
        }
      }
      if (list.length) cross.set(idx, list);
    }
  }

  // BFS over DEEP cells only
  const componentId = new Int32Array(cells.length).fill(-1);
  const sizes = [];
  let nextId = 0;
  for (let i = 0; i < cells.length; i++) {
    if (componentId[i] !== -1 || !isDeep(cells[i])) continue;
    const queue = [i];
    componentId[i] = nextId;
    let size = 0;
    while (queue.length) {
      const ci = queue.pop();
      size++;
      const cell = cells[ci];
      // within-face neighbors
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const ni = cell.face * N * N + nr * N + nc;
        if (componentId[ni] !== -1 || !isDeep(cells[ni])) continue;
        componentId[ni] = nextId;
        queue.push(ni);
      }
      const crossList = cross.get(ci);
      if (crossList) {
        for (const ni of crossList) {
          if (componentId[ni] !== -1 || !isDeep(cells[ni])) continue;
          componentId[ni] = nextId;
          queue.push(ni);
        }
      }
    }
    sizes.push(size);
    nextId++;
  }

  // Find the largest component
  let largestId = -1, largestSize = 0;
  for (let id = 0; id < sizes.length; id++) {
    if (sizes[id] > largestSize) { largestSize = sizes[id]; largestId = id; }
  }
  if (largestId === -1) return { kept: 0, converted: 0 };

  // Convert isolated deep cells → BEACH (land). Avoids creating shallow patches
  // far from the real coastline, which would happen if we demoted to shallow.
  let converted = 0;
  for (let i = 0; i < cells.length; i++) {
    const id = componentId[i];
    if (id !== -1 && id !== largestId) {
      cells[i].biome = BIOME.BEACH;
      cells[i].waterDepth = 0;
      cells[i].grassAmount = 0;
      converted++;
    }
  }
  return { kept: largestSize, converted };
}

// Detect isolated water pockets via BFS, convert small ones to BEACH.
// Includes cross-face connectivity (edge cells link to spatially adjacent cells on neighbor faces).
function pruneIsolatedWater(cells, minComponentSize = 200) {
  const N = GRID_SIZE;
  const isWater = (c) => c && (c.biome === BIOME.DEEP_OCEAN || c.biome === BIOME.SHALLOW_OCEAN);

  // Build cross-face neighbors for edge cells (within-face neighbors are computed on the fly)
  const crossNeighbors = new Map(); // cellIdx → array of indices
  const isEdge = (r, c) => r === 0 || r === N - 1 || c === 0 || c === N - 1;
  const cellAngularSize = (Math.PI / 2) / N; // one cell ≈ this angle
  const thresh = cellAngularSize * 1.6;

  // Collect all edge cells per face for quick scanning
  const edgeIndicesByFace = [[], [], [], [], [], []];
  for (const cell of cells) {
    if (isEdge(cell.row, cell.col)) edgeIndicesByFace[cell.face].push(cell.idx);
  }

  for (let f = 0; f < 6; f++) {
    for (const idx of edgeIndicesByFace[f]) {
      const cell = cells[idx];
      const list = [];
      for (let f2 = 0; f2 < 6; f2++) {
        if (f2 === f) continue;
        for (const idx2 of edgeIndicesByFace[f2]) {
          const other = cells[idx2];
          const dot = Math.min(1, cell.normal.dot(other.normal));
          if (Math.acos(dot) < thresh) list.push(idx2);
        }
      }
      if (list.length) crossNeighbors.set(idx, list);
    }
  }

  // BFS to label components
  const componentId = new Int32Array(cells.length).fill(-1);
  const componentSize = [];
  let nextId = 0;

  for (let i = 0; i < cells.length; i++) {
    if (componentId[i] !== -1 || !isWater(cells[i])) continue;
    const queue = [i];
    componentId[i] = nextId;
    let size = 0;
    while (queue.length) {
      const ci = queue.pop();
      size++;
      const cell = cells[ci];
      // Within-face 4-neighbors
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const ni = cell.face * N * N + nr * N + nc;
        if (componentId[ni] !== -1 || !isWater(cells[ni])) continue;
        componentId[ni] = nextId;
        queue.push(ni);
      }
      // Cross-face neighbors
      const cross = crossNeighbors.get(ci);
      if (cross) {
        for (const ni of cross) {
          if (componentId[ni] !== -1 || !isWater(cells[ni])) continue;
          componentId[ni] = nextId;
          queue.push(ni);
        }
      }
    }
    componentSize.push(size);
    nextId++;
  }

  // Prune small components → convert to BEACH
  let prunedCount = 0;
  for (let i = 0; i < cells.length; i++) {
    const id = componentId[i];
    if (id !== -1 && componentSize[id] < minComponentSize) {
      cells[i].biome = BIOME.BEACH;
      cells[i].waterDepth = 0;
      cells[i].grassAmount = 0;
      prunedCount++;
    }
  }
  return { components: componentSize.length, prunedCount };
}

// Convert a unit normal vector to a cell index.
// Inverse of P(s,t) = n + s·u + t·v per FACE_CONFIGS above.
export function worldPosToCell(norm) {
  const N = GRID_SIZE;
  const ax = Math.abs(norm.x), ay = Math.abs(norm.y), az = Math.abs(norm.z);
  let face, s, t;

  if (ax >= ay && ax >= az) {
    if (norm.x > 0) { face = 0; s =  norm.y / norm.x; t = norm.z / norm.x; }
    else            { face = 1; s = -norm.y / norm.x; t = norm.z / norm.x; }
  } else if (ay >= ax && ay >= az) {
    if (norm.y > 0) { face = 2; s =  norm.z / norm.y; t = norm.x / norm.y; }
    else            { face = 3; s =  norm.z / norm.y; t = -norm.x / norm.y; }
  } else {
    if (norm.z > 0) { face = 4; s =  norm.x / norm.z; t = norm.y / norm.z; }
    else            { face = 5; s =  norm.x / norm.z; t = -norm.y / norm.z; }
  }

  const col = Math.min(N - 1, Math.max(0, Math.floor((s * 0.5 + 0.5) * N)));
  const row = Math.min(N - 1, Math.max(0, Math.floor((t * 0.5 + 0.5) * N)));
  return face * N * N + row * N + col;
}

export function getNearbyCellIndices(cellIdx, radiusCells) {
  const N = GRID_SIZE;
  const face = Math.floor(cellIdx / (N * N));
  const local = cellIdx % (N * N);
  const row   = Math.floor(local / N);
  const col   = local % N;
  const result = [];
  for (let dr = -radiusCells; dr <= radiusCells; dr++) {
    for (let dc = -radiusCells; dc <= radiusCells; dc++) {
      const nr = row + dr, nc = col + dc;
      if (nr >= 0 && nr < N && nc >= 0 && nc < N) {
        result.push(face * N * N + nr * N + nc);
      }
    }
  }
  return result;
}
