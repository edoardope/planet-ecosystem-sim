import * as THREE from 'three';
import { BIOME, GRID_SIZE, PLANET_RADIUS, FREEZE_POINT } from '../constants.js';
import { worldPosToCell, getNearbyCellIndices } from '../planet/PlanetGeometry.js';

// ─── Hydrology / water cycle simulation ──────────────────────────────────
//
// Layers on top of the static biome map a dynamic water state per cell plus
// a population of clouds drifting around the planet. The full cycle:
//
//   1. INIT: flood-fill water cells into bodies. Small bodies = LAKE (fresh,
//      salinity 0). Large bodies = SEA (salt, salinity 1).
//   2. EVAPORATION: warm unfrozen water cells occasionally launch a cloud,
//      removing a tiny bit of waterAmount and putting it in the cloud.
//   3. DRIFT: clouds wander across the planet surface (random-walk tangent
//      direction with momentum).
//   4. PRECIPITATION: with a chance that grows with cloud age, the cloud
//      drops its cargo on the cell below it — as SNOW if local temp is below
//      FREEZE_POINT, otherwise as RAIN (fresh water).
//   5. MELT: snow on warming cells turns back to fresh water on the cell.
//   6. MIXING: any fresh inflow (rain, melt) dilutes a salt cell's salinity
//      proportionally to relative volumes.
//
// Sim impact is intentionally LOW: this system does not change biome types,
// does not destroy cells, and animals see the same waterDepth they always did.
// What it adds is per-cell state (salinity, snowAmount) and a cloud entity
// list that the renderer can draw.

const WATER_BIOMES = new Set([BIOME.DEEP_OCEAN, BIOME.SHALLOW_OCEAN]);

// A water body smaller than this many cells is treated as a LAKE (fresh).
// Larger bodies are SEAS (salt). The threshold sits in the gap between the
// typical "puddle" inland water pocket and the genuinely massive oceans.
const LAKE_MAX_CELLS = 400;

// Cloud / precipitation tunables
const EVAPORATION_TEMP    = 0.48;   // local temperature above which evaporation kicks in
const EVAPORATION_BASE    = 0.35;   // per-sampled-cell prob/sec of evaporation at heat=1
const EVAPORATION_SAMPLES = 800;    // cells sampled per tick (cheap stochastic scan)
const CLOUD_MERGE_RADIUS  = 0.12;   // chord distance on unit sphere within which evaporation
                                    // merges into an existing cloud instead of spawning a new
                                    // one (~14 cells ≈ visually overlapping clouds combine)
const CLOUD_DRIFT_ANG     = 0.025;  // radians of geodesic travel per sim second
const CLOUD_DRIFT_NOISE   = 0.6;    // how much heading wanders per sec
const PRECIP_CHANCE_BASE  = 0.04;   // base per-second precipitation probability
const PRECIP_AGE_SCALE    = 0.010;  // age (seconds) adds to precip chance
const PRECIP_DROP         = 0.18;   // fraction of cloud water released per event
const CLOUD_MAX_AGE       = 240;    // forcibly dissipate clouds older than this
const MAX_CLOUDS          = 400;    // hard cap (lower than before — merging keeps count down)

// Snow melt parameters
const SNOW_MELT_RATE      = 0.40;   // snowAmount/sec lost per (temp - FREEZE) above freeze
const SNOW_DECAY_THRESHOLD = 0.001; // snow below this rounds to 0

// Reusable scratch vectors (avoid per-cloud allocations)
const _tx  = new THREE.Vector3();
const _tz  = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _up0 = new THREE.Vector3(0, 1, 0);
const _up1 = new THREE.Vector3(1, 0, 0);

export class HydroSystem {
  constructor(cells) {
    this.cells = cells;
    /** @type {Array<{normal: THREE.Vector3, water: number, salinity: number, age: number, heading: number}>} */
    this.clouds = [];
    this.bodies = [];       // [{ id, cellCount, isLake, salinity, sampleNormal }]
    /**
     * Per-cell cloud-cover intensity, refreshed every tick by the clouds'
     * current positions. World.getClimateAt subtracts a small temperature
     * delta proportional to this value (CLOUD_COOLING in World), so cells
     * under heavy cloud cover are cooler than nearby cloudless cells.
     * Map keyed by cellIdx to avoid touching the 393k-cell array each tick.
     * @type {Map<number, number>}
     */
    this.cloudCoverByCellIdx = new Map();
    this._tickAccum = 0;
    this._classify();
  }

  /** Identify connected water bodies and tag every cell with its salinity. */
  _classify() {
    const N = GRID_SIZE;
    const visited = new Uint8Array(this.cells.length);
    let bodyId = 0;

    // Init defaults on every cell first
    for (const cell of this.cells) {
      cell.salinity    = 0;
      cell.waterAmount = WATER_BIOMES.has(cell.biome) ? 1.0 : 0.0;
      cell.snowAmount  = 0;
      cell.waterBodyId = -1;
      cell.isLake      = false;
    }

    // Flood-fill within each face. (Cube-face seams aren't crossed — would
    // require neighbour mapping; small enough lakes won't span faces anyway.)
    const queue = [];
    for (const seed of this.cells) {
      if (!WATER_BIOMES.has(seed.biome) || visited[seed.idx]) continue;
      queue.length = 0;
      queue.push(seed);
      visited[seed.idx] = 1;
      const body = [];
      while (queue.length) {
        const c = queue.pop();
        body.push(c);
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          const nr = c.row + dr, nc = c.col + dc;
          if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
          const ni = c.face * N * N + nr * N + nc;
          const n  = this.cells[ni];
          if (!n || visited[ni]) continue;
          if (!WATER_BIOMES.has(n.biome)) continue;
          visited[ni] = 1;
          queue.push(n);
        }
      }
      const isLake   = body.length < LAKE_MAX_CELLS;
      const salinity = isLake ? 0 : 1;
      for (const c of body) {
        c.waterBodyId = bodyId;
        c.isLake      = isLake;
        c.salinity    = salinity;
      }
      this.bodies.push({
        id: bodyId,
        cellCount: body.length,
        isLake,
        salinity,
        sampleNormal: body[0].normal.clone(),
      });
      bodyId++;
    }
  }

  tick(dt, world) {
    this._tickAccum += dt;
    this._evaporate(dt, world);
    this._updateClouds(dt, world);
    // Refresh cloud-cover map: cells beneath clouds get a cooling bias
    // applied by World.getClimateAt.
    this._refreshCloudCover();
    // Snow melt is checked lazily via the FrozenRenderer's update path; we
    // sample some land cells here to drive the melt → fresh-water conversion.
    this._meltSnowSample(dt, world);
  }

  /** Rebuild the per-cell cloud-cover map. Each cloud stamps a RING of
   *  cells around its projected centre, intensity falling off with distance
   *  so the visible shadow disc and the temperature-cooled area match in
   *  size. Big storms cool a wide area; small puffs only cool one cell. */
  _refreshCloudCover() {
    this.cloudCoverByCellIdx.clear();
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const idx = worldPosToCell(cl.normal);

      // Centre intensity grows with water (up to ~1 for big clouds)
      const centreIntensity = Math.min(1, cl.water * 0.07);

      // Radius in CELLS proportional to cloud size — matches the visual shadow
      // disc. Tunable: 2 + sqrt(water)*1.6 cells. Small evap = 3 cells,
      // big storm (water=50) = ~13 cells radius (~50 units arc).
      const radiusCells = Math.max(2, Math.round(2 + Math.sqrt(Math.max(1, cl.water)) * 1.6));

      const nearby = getNearbyCellIndices(idx, radiusCells);
      const r2max = radiusCells * radiusCells;
      const centreCell = this.cells[idx];
      const cR = centreCell?.row, cC = centreCell?.col, cF = centreCell?.face;

      for (const ni of nearby) {
        if (ni < 0 || ni >= this.cells.length) continue;
        const nc = this.cells[ni];
        if (!nc) continue;
        // Approximate distance (cells, same face — cross-face handled by routing)
        let dist2 = r2max;
        if (cF !== undefined && nc.face === cF) {
          const dr = nc.row - cR, dc = nc.col - cC;
          dist2 = dr*dr + dc*dc;
        }
        if (dist2 > r2max) continue;
        // Soft radial falloff: full intensity at centre, fade to 0 at radius edge
        const falloff = 1 - Math.sqrt(dist2) / radiusCells;
        const cellIntensity = centreIntensity * falloff;
        if (cellIntensity < 0.02) continue;
        const prev = this.cloudCoverByCellIdx.get(ni) ?? 0;
        this.cloudCoverByCellIdx.set(ni, Math.min(1, prev + cellIntensity));
      }
    }
  }

  /** Stochastic evaporation — sample random cells, launch clouds from hot water.
   *  Probability per sample = EVAPORATION_BASE × heat × dt where heat ∈ [0..0.4].
   *  With 600 samples/tick and ~20% being hot enough water at default world state,
   *  you get a few clouds per second sim time. */
  _evaporate(dt, world) {
    if (this.clouds.length >= MAX_CLOUDS) return;
    const samples = EVAPORATION_SAMPLES;
    for (let i = 0; i < samples; i++) {
      const cell = this.cells[(Math.random() * this.cells.length) | 0];
      if (!cell || cell.waterAmount <= 0.05 || cell.frozen) continue;
      const temp = world.getClimateAt(cell.normal);
      if (temp <= EVAPORATION_TEMP) continue;
      const heat = (temp - EVAPORATION_TEMP);   // 0..~0.4
      if (Math.random() >= EVAPORATION_BASE * heat * dt) continue;
      this._spawnCloud(cell);
      if (this.clouds.length >= MAX_CLOUDS) break;
    }
  }

  /** Evaporation event from `cell`. Looks for the closest existing cloud
   *  within CLOUD_MERGE_RADIUS and adds the cargo to it (also nudges the
   *  cloud's position toward the source, weighted by water mass). Falls back
   *  to spawning a fresh cloud only when nothing is nearby — this makes a
   *  small number of large clouds form over hot oceans instead of a swarm
   *  of pinprick puffs. */
  _spawnCloud(cell) {
    const cargo = 0.025;
    cell.waterAmount = Math.max(0, cell.waterAmount - cargo * 0.5);

    // Find nearest existing cloud within merge radius
    let best = null;
    let bestDist = CLOUD_MERGE_RADIUS;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const d = c.normal.distanceTo(cell.normal);   // chord ≈ arc for small d
      if (d < bestDist) { bestDist = d; best = c; }
    }
    const cargoWater = cargo * 100;     // ~2.5 water per evaporation event

    if (best) {
      // Merge: add water, pull the centroid toward the new source (weighted)
      const w1 = best.water, w2 = cargoWater;
      const total = w1 + w2;
      // Slerp-ish: move best.normal toward cell.normal proportional to w2/total
      const t = w2 / total;
      best.normal.lerp(cell.normal, t).normalize();
      best.water = total;
      // Reset the dissipation clock partially when a cloud is fed fresh moisture
      best.age = Math.max(0, best.age - 8);
      return;
    }

    if (this.clouds.length >= MAX_CLOUDS) return;
    this.clouds.push({
      normal:   cell.normal.clone(),
      water:    cargoWater,
      salinity: cell.salinity,
      age:      0,
      heading:  Math.random() * Math.PI * 2,
      // Per-cloud shape seed (0..1) — drives puff layout in CloudRenderer so
      // every cloud has a distinct silhouette instead of looking cloned.
      seed:     Math.random(),
      // Per-cloud aspect ratio in tangent plane (squash/stretch one direction)
      aspect:   0.55 + Math.random() * 1.20,   // 0.55..1.75
    });
  }

  _updateClouds(dt, world) {
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const cl = this.clouds[i];
      cl.age += dt;
      this._drift(cl, dt);

      // Precipitation chance grows with age — old clouds rain themselves dry
      const chance = (PRECIP_CHANCE_BASE + cl.age * PRECIP_AGE_SCALE) * dt;
      if (Math.random() < chance) {
        const cellIdx = worldPosToCell(cl.normal);
        const target  = this.cells[cellIdx];
        if (target) {
          const temp = world.getClimateAt(target.normal);
          this._precipitate(cl, target, temp);
        }
      }

      if (cl.water < 0.04 || cl.age > CLOUD_MAX_AGE) {
        // remove
        this.clouds[i] = this.clouds[this.clouds.length - 1];
        this.clouds.pop();
      }
    }
  }

  _drift(cloud, dt) {
    // Build a tangent frame at the cloud's current normal (allocation-free)
    const up = Math.abs(cloud.normal.y) < 0.99 ? _up0 : _up1;
    _tx.crossVectors(up, cloud.normal).normalize();
    _tz.crossVectors(cloud.normal, _tx).normalize();
    // Slowly wander the heading
    cloud.heading += (Math.random() - 0.5) * CLOUD_DRIFT_NOISE * dt;
    _dir.copy(_tx).multiplyScalar(Math.cos(cloud.heading))
                  .addScaledVector(_tz, Math.sin(cloud.heading));
    // Geodesic step
    const ang = CLOUD_DRIFT_ANG * dt;
    cloud.normal.multiplyScalar(Math.cos(ang))
                .addScaledVector(_dir, Math.sin(ang))
                .normalize();
  }

  _precipitate(cloud, cell, localTemp) {
    const drop = cloud.water * PRECIP_DROP;
    cloud.water -= drop;
    if (localTemp < FREEZE_POINT) {
      // Snow — accumulates on the cell as snowAmount (separate from waterAmount).
      // When the cell later warms above freeze, _meltSnowSample converts it back.
      cell.snowAmount = (cell.snowAmount ?? 0) + drop * 0.5;
    } else {
      // Rain — fresh water; mixes with whatever's there, diluting salinity.
      this._addFreshWater(cell, drop);
    }
  }

  _addFreshWater(cell, amount) {
    const old = cell.waterAmount ?? 0;
    const next = old + amount;
    if (old > 0 && cell.salinity > 0) {
      // Volume-weighted dilution: fresh inflow drags salinity toward 0
      cell.salinity = (cell.salinity * old) / next;
    }
    cell.waterAmount = next;
  }

  /** Sample a few cells per tick; if they have snow and the local temp is
   *  above freezing, melt some of it into fresh water on that cell. */
  _meltSnowSample(dt, world) {
    const samples = 400;
    for (let i = 0; i < samples; i++) {
      const cell = this.cells[(Math.random() * this.cells.length) | 0];
      if (!cell || !cell.snowAmount || cell.snowAmount < SNOW_DECAY_THRESHOLD) continue;
      const temp = world.getClimateAt(cell.normal);
      if (temp <= FREEZE_POINT) continue;
      const meltAmount = Math.min(
        cell.snowAmount,
        SNOW_MELT_RATE * (temp - FREEZE_POINT) * dt,
      );
      cell.snowAmount -= meltAmount;
      if (cell.snowAmount < SNOW_DECAY_THRESHOLD) cell.snowAmount = 0;
      // Melt → fresh water on this cell (caps at a reasonable amount so single
      // mountain cells don't become deep pools)
      this._addFreshWater(cell, meltAmount * 0.6);
    }
  }
}
