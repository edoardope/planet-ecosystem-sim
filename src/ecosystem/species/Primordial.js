import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

/**
 * Primordial — generalist ancestor species.
 *
 * Designed for "Cambrian Mode" runs where the user wants a single starting
 * population that diversifies under selective pressure into multiple
 * specialised lineages. Wide gene-init ranges seed maximum genetic variance
 * from tick 0, so reproductive isolation and speciation can begin to crystallise
 * sub-populations immediately rather than waiting for slow drift.
 *
 * Phenotype on average: mid-size amphibious omnivore, moderate fertility,
 * generalist behaviour. Different individuals will already lean heavily
 * toward predator/prey, swimmer/walker, social/solitary, etc. on day one.
 */
export const PRIMORDIAL_CONFIG = {
  name:             'Primordial',
  icon:             '🦠',
  color:            0x9c8b6a,                   // muddy generic
  initialCount:     700,
  preferredBiomes:  [
    BIOME.BEACH, BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS,
    BIOME.MOUNTAINS, BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN,
  ],
  geneInit: {
    /* Locomotion: amphibious by default; flight rare */
    speed:            [2.5, 9.0],
    walkingAbility:   [0.40, 0.85],
    swimmingAbility:  [0.30, 0.85],
    flyingAbility:    [0.0,  0.20],

    /* Physical: full spectrum of body archetypes */
    size:             [0.30, 1.40],
    attackPower:      [0.70, 1.40],
    defense:          [0.70, 1.40],
    maxHp:            [40, 140],
    maxAge:           [200, 600],
    attackDamage:     [3, 35],
    stamina:          [0.80, 1.30],

    /* Sensory */
    perception:       [0.70, 1.40],
    fearRadius:       [0.60, 1.40],

    /* Metabolism — varied so some are fast burners, others slow */
    metabolism:       [0.70, 1.30],
    hungerGain:       [0.20, 0.55],
    hydrationDrain:   [0.10, 0.55],
    energyDrain:      [0.30, 0.65],
    eatRate:          [8, 25],
    drinkRate:        [5, 25],
    digestiveEfficiency: [0.70, 1.30],
    waterEfficiency:     [0.80, 1.20],
    fastingTolerance:    [0.80, 1.30],

    /* Diet — FULL spectrum to allow rapid niche differentiation */
    meatAffinity:     [0.10, 0.90],
    plantAffinity:    [0.10, 0.90],
    grassAffinity:    [0.0, 0.80],
    treeAffinity:     [0.0, 0.80],
    algaeAffinity:    [0.0, 0.80],
    carcassAppeal:    [0.20, 0.80],
    preySpecialization: [0.0, 0.50],
    idealPreyRatio:     [0.30, 0.90],

    /* Climate — wide tolerance so polar and tropical individuals coexist */
    idealClimate:     [0.20, 0.80],
    climateTolerance: [0.18, 0.35],

    /* Behavior — full personality spectrum */
    hungerEatThreshold:   [30, 65],
    thirstThreshold:      [20, 45],
    sleepThreshold:       [30, 60],
    matingDrive:          [0.60, 1.30],
    aggression:           [0.10, 0.80],
    caution:              [0.20, 0.80],
    courageThreshold:     [0.15, 0.40],
    nocturnality:         [0.20, 0.80],
    riskTolerance:        [0.10, 0.70],
    needPriority:         [0.20, 0.80],
    desperationThreshold: [55, 90],
    sociality:            [0.20, 0.80],
    crowdTolerance:       [3, 15],
    overpopResponse:      [0.0, 0.50],
    adaptivity:           [0.30, 0.60],

    /* Reproduction */
    reproductionAge:      [25, 90],
    reproductionCooldown: [40, 120],
    fertility:            [0.90, 1.40],
    fertilitySuppression: [0.20, 0.60],
  },
};

export class Primordial extends Animal {
  constructor(surfaceNormal, genome = null) { super(PRIMORDIAL_CONFIG, surfaceNormal, genome); }
}
