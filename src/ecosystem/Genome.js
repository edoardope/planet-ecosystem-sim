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

  /** Sexual reproduction: per-gene 70/30 dominant blend + chance of mutation. */
  static breed(parentA, parentB, mutationRate = 0.12, mutationStrength = 0.10) {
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
