import { GENES, GENE_KEYS } from './GeneDefs.js';

// Re-export so existing imports keep working
export { GENES, GENE_KEYS };
// Legacy alias used by AnalyticsPanel
export const GENE_DEFS = GENES;

/**
 * Generic genome engine that reads its schema from GeneDefs.
 * Adding a new gene = editing GeneDefs.js only — Genome handles everything else automatically.
 */
export class Genome {
  constructor(genes) {
    this.genes = genes ?? Genome._randomGenes();
  }

  static _randomGenes(speciesConfig = null) {
    const overrides = speciesConfig?.geneInit ?? {};
    const g = {};
    for (const k of GENE_KEYS) {
      const def = GENES[k];
      const init = overrides[k] ?? def.init;
      g[k] = init[0] + Math.random() * (init[1] - init[0]);
    }
    return g;
  }

  static random(speciesConfig = null) {
    return new Genome(Genome._randomGenes(speciesConfig));
  }

  /**
   * Sexual reproduction: per-gene 70/30 dominant blend + chance of mutation.
   *
   * Two emergent modifiers (when `context` is passed):
   *   - **stress**: stressed parents (low HP, high hunger) produce offspring
   *     with elevated mutation rate. Biological inspiration: SOS / heat-shock
   *     response in stressed organisms.
   *   - **heterosis**: genetically distant parents → mutation boost + strength
   *     boost (hybrids explore new combinations).
   *
   * `context = { parentAState, parentBState }` where each state is
   * `{ hp, maxHp, hunger }` — supplied by World.spawnOffspring.
   */
  static breed(parentA, parentB, baseRate = 0.20, baseStrength = 0.14, context = null) {
    // Stress modifier from parent state
    let stressBoost = 0;
    if (context?.parentAState && context?.parentBState) {
      const stressOf = (s) => {
        const hpStress = Math.max(0, 1 - (s.hp / Math.max(1, s.maxHp)));      // 0..1
        const hgStress = Math.max(0, (s.hunger - 50) / 50);                    // 0..1 over 50
        return Math.min(1, hpStress * 0.5 + hgStress * 0.5);
      };
      const avgStress = (stressOf(context.parentAState) + stressOf(context.parentBState)) * 0.5;
      stressBoost = avgStress * 0.6;                  // up to +60%
    }
    // Heterosis from gene-space distance between parents
    const dist = parentA.distanceTo ? parentA.distanceTo(parentB) : 0;
    const heterosisBoost = Math.max(0, Math.min(1, (dist - 0.15) / 0.20)) * 0.5;   // up to +50%

    const totalBoost = 1 + stressBoost + heterosisBoost;
    const mutationRate     = Math.min(0.6, baseRate     * totalBoost);
    const mutationStrength = Math.min(0.4, baseStrength * totalBoost);

    const child = {};
    for (const k of GENE_KEYS) {
      const def = GENES[k];
      const a = parentA.genes[k] ?? def.init[0];
      const b = parentB.genes[k] ?? def.init[0];
      const fromA = Math.random() < 0.5;
      const dom = fromA ? a : b;
      const rec = fromA ? b : a;
      let value = dom * 0.7 + rec * 0.3;
      if (Math.random() < mutationRate) {
        const range = def.max - def.min;
        value += (Math.random() - 0.5) * mutationStrength * range;
      }
      child[k] = Math.max(def.min, Math.min(def.max, value));
    }
    return new Genome(child);
  }

  /** Compute Euclidean distance in normalized gene-space (used for speciation later). */
  distanceTo(other) {
    let sum = 0;
    for (const k of GENE_KEYS) {
      const def = GENES[k];
      const range = def.max - def.min;
      const da = (this.genes[k] - def.min) / range;
      const db = (other.genes[k] - def.min) / range;
      const d = da - db;
      sum += d * d;
    }
    return Math.sqrt(sum / GENE_KEYS.length);
  }
}
