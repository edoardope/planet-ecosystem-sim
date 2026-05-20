export const GRID_SIZE = 256;
// PLANET_RADIUS / CELL_ARC_LENGTH are MUTABLE via setPlanetRadius() so each
// simulation can configure its own world size. ES module `let` exports are
// live bindings — every importer reads the current value on each access.
// Default 625 matches the size used since the +25% world bump.
export let PLANET_RADIUS = 625;
export let CELL_ARC_LENGTH = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);

/**
 * Set the planet radius for the next simulation. MUST be called BEFORE
 * generatePlanet() / new World() / any renderer construction — those snapshot
 * positions at the current radius. Recomputes CELL_ARC_LENGTH so the cell
 * grid stays geometrically consistent.
 */
export function setPlanetRadius(r) {
  PLANET_RADIUS = r;
  CELL_ARC_LENGTH = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
}

export const BIOME = {
  DEEP_OCEAN:    0,
  SHALLOW_OCEAN: 1,
  BEACH:         2,
  PLAINS:        3,
  FOREST:        4,
  HILLS:         5,
  MOUNTAINS:     6,
  PEAKS:         7,
};

export const BIOME_COLORS = [
  0x081832, // DEEP_OCEAN     — very dark navy/abyss
  0x4cabe0, // SHALLOW_OCEAN  — bright teal-cyan, clearly distinct
  0xd4b96a, // BEACH
  0x5a9e3a, // PLAINS
  0x2d6e25, // FOREST
  0x6b7a3a, // HILLS
  0x8a8a8a, // MOUNTAINS
  0xf0f0f0, // PEAKS
];

export const BIOME_NAMES = [
  'Deep Ocean', 'Shallow Ocean', 'Beach', 'Plains',
  'Forest', 'Hills', 'Mountains', 'Peaks',
];

export const SIM_TICK_MS = 100;
export const SIM_TICK_S  = SIM_TICK_MS / 1000;
export const POPULATION_HISTORY_SIZE = 60;

// Baseline temperature per biome (0-1 abstract scale)
// Modulated by day/night: +/- DAY_NIGHT_TEMP_RANGE based on sun angle
export const BIOME_TEMP = {
  [BIOME.DEEP_OCEAN]:    0.45,   // cool, very stable
  [BIOME.SHALLOW_OCEAN]: 0.55,
  [BIOME.BEACH]:         0.70,   // warm sand
  [BIOME.PLAINS]:        0.62,   // temperate
  [BIOME.FOREST]:        0.52,   // shaded
  [BIOME.HILLS]:         0.45,
  [BIOME.MOUNTAINS]:     0.25,   // cold altitude
  [BIOME.PEAKS]:         0.08,   // frozen
};

export const DAY_NIGHT_TEMP_RANGE = 0.12;   // day adds +0.12, night −0.12 (was 0.18 — equatorial oceans froze)
export const POLAR_TEMP_RANGE     = 0.32;   // poles cooler than equator by up to this much
export const FREEZE_POINT         = 0.20;   // below this: snow on land, ice on water

/**
 * Returns current temperature at a point on the planet.
 *  biome   — biome enum
 *  sunDot  — dot(sunDir, normal): -1 deep night, 0 twilight, +1 high noon
 *  polar   — |normal.y|: 0 at equator, 1 at either pole
 */
export function climateAt(biome, sunDot, polar = 0) {
  const base = BIOME_TEMP[biome] ?? 0.5;
  return base + sunDot * DAY_NIGHT_TEMP_RANGE - polar * POLAR_TEMP_RANGE;
}

// Plant type per biome — 'grass' / 'tree' / 'algae' / null
// BEACH is barren sand — nothing grows there
export function plantTypeOf(biome) {
  if (biome === BIOME.PLAINS) return 'grass';
  if (biome === BIOME.FOREST || biome === BIOME.HILLS) return 'tree';
  if (biome === BIOME.SHALLOW_OCEAN || biome === BIOME.DEEP_OCEAN) return 'algae';
  return null;
}
