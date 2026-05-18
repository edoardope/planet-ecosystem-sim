import { BIOME } from '../constants.js';

export function assignBiome(h, moisture) {
  if (h < 0.38) return BIOME.DEEP_OCEAN;   // expanded vs original 0.35
  if (h < 0.43) return BIOME.SHALLOW_OCEAN; // 5% wide visible coastal band
  if (h < 0.46) return BIOME.BEACH;
  if (h < 0.55) return BIOME.PLAINS;
  if (h < 0.65) return moisture > 0.5 ? BIOME.FOREST : BIOME.HILLS;
  if (h < 0.78) return BIOME.MOUNTAINS;
  return BIOME.PEAKS;
}

export function isWater(biome) {
  return biome === BIOME.DEEP_OCEAN || biome === BIOME.SHALLOW_OCEAN;
}

export function isLand(biome) {
  return !isWater(biome);
}
