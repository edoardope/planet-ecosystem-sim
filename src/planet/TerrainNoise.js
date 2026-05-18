import { createNoise3D } from 'simplex-noise';

export function createNoiseFunctions(seed = 42) {
  // Seeded via Alea-style hash
  function mulberry32(a) {
    return function() {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const rng1 = mulberry32(seed);
  const rng2 = mulberry32(seed + 999);
  const rng3 = mulberry32(seed + 2017);
  const rng4 = mulberry32(seed + 5407);

  const noise3D_h = createNoise3D(rng1);
  const noise3D_m = createNoise3D(rng2);
  const noise3D_p = createNoise3D(rng3);    // land vegetation seed
  const noise3D_q = createNoise3D(rng4);    // aquatic vegetation seed (independent)

  return {
    heightNoise:   noise3D_h,
    moistureNoise: noise3D_m,
    plantNoise:    noise3D_p,
    seaPlantNoise: noise3D_q,
  };
}

export function fractalNoise(noiseFn, x, y, z, octaves = 4, persistence = 0.5, lacunarity = 2.0) {
  let value = 0, amplitude = 1, frequency = 1, maxVal = 0;
  for (let i = 0; i < octaves; i++) {
    value    += noiseFn(x * frequency, y * frequency, z * frequency) * amplitude;
    maxVal   += amplitude;
    amplitude  *= persistence;
    frequency  *= lacunarity;
  }
  return value / maxVal; // [-1, 1]
}
