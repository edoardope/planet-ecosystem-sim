import { Animal } from './Animal.js';

/**
 * DynamicAnimal — single Animal subclass that accepts any creature config at
 * construction time (instead of one subclass per species). Used by the
 * unified factory pipeline so user-created creatures don't need new classes.
 *
 * All behavior comes from `config` (name, icon, color, preferredBiomes,
 * geneInit) — same shape the legacy Rabbit/Wolf/etc. classes pass to Animal.
 */
export class DynamicAnimal extends Animal {
  constructor(config, surfaceNormal, genome = null) {
    super(config, surfaceNormal, genome);
  }
}

/** Convenience: build a Three.js-friendly spawn factory from a creature config. */
export function makeFactoryForConfig(config) {
  return (surfaceNormal, genome) => new DynamicAnimal(config, surfaceNormal, genome);
}
