import { BIOME, GRID_SIZE, plantTypeOf } from '../constants.js';

const PLANT_BIOMES = new Set([
  BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS,
  BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN,
]);   // BEACH excluded — sand is barren

// Spread mechanics tuned so depleted areas slowly recolonize from the edges
const SELF_GROW_RATE   = 0.040;  // faster self-growth to match aggressive consumption
const SPREAD_THRESHOLD = 0.60;   // easier to seed empty cells (scattered start needs colonization)
const SPREAD_RATE      = 0.22;   // rapid colonization of barren areas

export class PlantSystem {
  constructor(cells) {
    this.cells = cells;
    this.plantCells = cells.filter(c => PLANT_BIOMES.has(c.biome));
    this._accum = 0;
    this._tickInterval = 1.2;   // ~1 Hz — plants are slow, no need for faster polling

    // Precompute same-type neighbors (4-connected, within same cube face)
    // Plant types don't cross: grass doesn't seed tree biome, trees don't seed water.
    this._neighbors = new Map();
    const N = GRID_SIZE;
    for (const cell of this.plantCells) {
      const cellType = plantTypeOf(cell.biome);
      const list = [];
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const n = cells[cell.face * N * N + nr * N + nc];
        if (!n || !PLANT_BIOMES.has(n.biome)) continue;
        if (plantTypeOf(n.biome) !== cellType) continue;
        list.push(n);
      }
      this._neighbors.set(cell.idx, list);
    }
  }

  tick(dt) {
    this._accum += dt;
    if (this._accum < this._tickInterval) return;
    const effectiveDt = this._accum;   // accumulate elapsed time so growth rates stay the same
    this._accum = 0;
    for (const cell of this.plantCells) {
      if (cell.frozen) {
        // Snow/ice kills vegetation actively — decay toward 0 (recovers when thawed)
        if (cell.grassAmount > 0) {
          cell.grassAmount = Math.max(0, cell.grassAmount - 0.12 * effectiveDt);
        }
        continue;
      }
      const current = cell.grassAmount;
      if (current >= 0.95) continue;       // effectively capped — skip math (logistic growth is negligible here)
      if (current > 0.01) {
        // Logistic-style growth: faster mid-range, slows near cap
        const grow = SELF_GROW_RATE * current * (1 - current);
        cell.grassAmount = Math.min(1.0, current + grow * effectiveDt);
      } else {
        // Empty cell: only seeds from a productive neighbor
        const neighbors = this._neighbors.get(cell.idx) || [];
        let maxNbr = 0;
        for (const n of neighbors) {
          if (n.grassAmount > maxNbr) maxNbr = n.grassAmount;
        }
        if (maxNbr > SPREAD_THRESHOLD) {
          cell.grassAmount = Math.min(0.15, SPREAD_RATE * (maxNbr - SPREAD_THRESHOLD) * effectiveDt);
        }
      }
    }
  }
}
