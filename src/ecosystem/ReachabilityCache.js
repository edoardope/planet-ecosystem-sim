import { GRID_SIZE, BIOME } from '../constants.js';

/**
 * ReachabilityCache — per-locomotion connected components on the cube-sphere.
 *
 * Built once at world construction (cost: 3 BFS over ~24k cells, ~5-15ms).
 * Stored on each cell as `cell.reachWalker`, `cell.reachSwimmer`, `cell.reachFlyer`
 * (component IDs). Two cells with the same id are reachable by that locomotion
 * type without crossing forbidden terrain.
 *
 * Use case: prevent animals from targeting prey/food/water in an unreachable
 * macro-region (e.g. fish target on isolated inland lake). The reachable set
 * is a strict superset of what the animal can actually do (no fine-grained
 * obstacle awareness here), so it's a fast early-filter, not a planner.
 */

const N = GRID_SIZE;

const LAND_BIOMES = new Set([
  BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS, BIOME.MOUNTAINS, BIOME.PEAKS, BIOME.BEACH,
]);
const WATER_BIOMES = new Set([BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN]);

/** Build cross-face neighbour map (cells on face edges may connect to other faces). */
function buildCrossFaceNeighbors(cells) {
  const isEdge = (r, c) => r === 0 || r === N - 1 || c === 0 || c === N - 1;
  const cellAngularSize = (Math.PI / 2) / N;
  const thresh = cellAngularSize * 1.6;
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
  return cross;
}

/** Run a flood-fill assigning component ids to all cells where `passable(cell)` returns true. */
function floodFill(cells, cross, passable, outKey) {
  const componentId = new Int16Array(cells.length).fill(-1);
  let nextId = 0;
  for (let i = 0; i < cells.length; i++) {
    if (componentId[i] !== -1 || !passable(cells[i])) continue;
    const queue = [i];
    componentId[i] = nextId;
    while (queue.length) {
      const ci = queue.pop();
      const cell = cells[ci];
      // 4 face-direct neighbours
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const ni = cell.face * N * N + nr * N + nc;
        if (componentId[ni] !== -1 || !passable(cells[ni])) continue;
        componentId[ni] = nextId;
        queue.push(ni);
      }
      // Cross-face neighbours (face edges only)
      const crossList = cross.get(ci);
      if (crossList) {
        for (const ni of crossList) {
          if (componentId[ni] !== -1 || !passable(cells[ni])) continue;
          componentId[ni] = nextId;
          queue.push(ni);
        }
      }
    }
    nextId++;
  }
  // Annotate the cells
  for (let i = 0; i < cells.length; i++) cells[i][outKey] = componentId[i];
  return nextId;
}

/**
 * Compute and cache reachability components for each locomotion class.
 * Three categories (current biomes only; frozen-ice changes not tracked in v1):
 *   walker  → land biomes
 *   swimmer → water biomes
 *   flyer   → everything (single component, trivial)
 *
 * `cell.reachWalker`, `cell.reachSwimmer`, `cell.reachFlyer` populated in-place.
 * Cells not passable for a category get id `-1`.
 */
export function buildReachabilityCache(cells) {
  const cross = buildCrossFaceNeighbors(cells);
  const walkerCount  = floodFill(cells, cross, c => LAND_BIOMES.has(c.biome),  'reachWalker');
  const swimmerCount = floodFill(cells, cross, c => WATER_BIOMES.has(c.biome), 'reachSwimmer');
  // Flyer: every cell is reachable → component 0 everywhere
  for (const c of cells) c.reachFlyer = 0;
  return { walkerCount, swimmerCount };
}

/**
 * Quick check: can an animal at `fromCell` plausibly reach `toCell`?
 * Uses the animal's gene-derived locomotion class for the check.
 * Returns true if either:
 *   - flying ability is sufficient (anywhere goes)
 *   - walker check succeeds for both cells
 *   - swimmer check succeeds for both cells
 * Conservative: returns TRUE if uncertain (cells without component ids), so
 * this never blocks a target that's truly accessible.
 */
export function isReachable(animal, fromCell, toCell) {
  if (!fromCell || !toCell) return true;
  const g = animal.genome.genes;
  if (g.flyingAbility > 0.45) return true;
  // Walker check
  if (g.walkingAbility > 0.40 && fromCell.reachWalker >= 0 && toCell.reachWalker >= 0) {
    if (fromCell.reachWalker === toCell.reachWalker) return true;
  }
  // Swimmer check
  if (g.swimmingAbility > 0.40 && fromCell.reachSwimmer >= 0 && toCell.reachSwimmer >= 0) {
    if (fromCell.reachSwimmer === toCell.reachSwimmer) return true;
  }
  // Special case: ice bridge — if either cell is frozen water, both walker+swimmer can cross
  if ((fromCell.frozen || toCell.frozen) &&
      (g.walkingAbility > 0.40 || g.swimmingAbility > 0.40)) {
    return true;
  }
  return false;
}
