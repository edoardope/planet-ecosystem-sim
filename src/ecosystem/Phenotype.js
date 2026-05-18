/**
 * Phenotype — static traits derived from a genome.
 *
 * Computed once at Animal construction (and re-computed for offspring).
 * Does NOT hold runtime state (current hp/energy/hunger live on the Animal).
 *
 * Adding a derived trait? Compute it here, then read `animal.phenotype.X` (or the
 * convenience alias on Animal) instead of duplicating gene math at call sites.
 */
export class Phenotype {
  constructor(genome) {
    const g = genome.genes;

    // ── Diet expression ───────────────────────────────────────────
    this.canHunt  = g.meatAffinity  > 0.45;
    this.canGraze = g.plantAffinity > 0.40;
    this.diet     = this.canHunt && this.canGraze
      ? 'OMNIVORE'
      : (this.canHunt ? 'CARNIVORE' : 'HERBIVORE');

    // Categorical plant preference picked from the three affinity genes
    const grass = g.grassAffinity ?? 0;
    const tree  = g.treeAffinity  ?? 0;
    const algae = g.algaeAffinity ?? 0;
    if (Math.max(grass, tree, algae) < 0.10) {
      this.preferredPlantType = null;          // not really a grazer
    } else if (algae >= grass && algae >= tree) {
      this.preferredPlantType = 'algae';
    } else if (tree >= grass) {
      this.preferredPlantType = 'tree';
    } else {
      this.preferredPlantType = 'grass';
    }

    // ── Locomotion ────────────────────────────────────────────────
    this.flightAltitude = g.flyingAbility > 0.45 ? 4 + g.flyingAbility * 12 : 0;
    this.isFlying       = this.flightAltitude > 3;

    // ── Vital caps ────────────────────────────────────────────────
    this.maxHp       = g.maxHp;
    this.maxEnergy   = 100 * g.stamina;
    this.maxAge      = g.maxAge;
    this.repAge      = g.reproductionAge;
    this.repCooldown = g.reproductionCooldown;

    // ── Movement modifiers ────────────────────────────────────────
    // defense ≥ 1 means heavy armor → slows you down (max 50% loss)
    this.defenseDrag = Math.max(0.5, 2 - g.defense);

    // ── Metabolic trade-offs (used by drainPassive) ───────────────
    const sizeCost   = Math.max(0, g.size - 1)         * 0.4;
    const percCost   = Math.max(0, g.perception - 1)   * 0.25;
    const speedCost  = Math.max(0, g.speed / 5 - 1)    * 0.5;
    this.hungerScaleStat = 1 + sizeCost + percCost;
    this.energyScaleStat = 1 + speedCost;

    // ── Social ────────────────────────────────────────────────────
    this.socialStrength = ((g.sociality ?? 0.5) - 0.5) * 2;   // -1..+1 (negative = loner)
  }
}
