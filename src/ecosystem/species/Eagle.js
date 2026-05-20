import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const EAGLE_CONFIG = {
  name:             'Eagle',
  icon:             '🦅',
  color:            0x5a3820,
  initialCount:     120,
  preferredBiomes:  [
    BIOME.DEEP_OCEAN, BIOME.SHALLOW_OCEAN, BIOME.BEACH,
    BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS,
    BIOME.MOUNTAINS, BIOME.PEAKS,
  ],
  flightAltitude:   7,    // legacy fallback (gene flyingAbility now drives altitude)
  geneInit: {
    speed:            [7.5, 10.5],
    walkingAbility:   [0.25, 0.45],
    swimmingAbility:  [0.10, 0.25],
    flyingAbility:    [0.80, 0.95],
    idealClimate:     [0.20, 0.40],
    size:             [0.5,  0.7],
    attackPower:      [0.8,  1.0],
    defense:          [0.7,  0.9],
    meatAffinity:     [0.75, 0.95],
    plantAffinity:    [0.0, 0.15],
    grassAffinity:    [0.0, 0.05],
    treeAffinity:     [0.0, 0.05],
    algaeAffinity:    [0.0, 0.05],
    eatRate:          [5, 12],
    drinkRate:        [20, 30],
    reproductionAge:      [90, 130],
    reproductionCooldown: [130, 170],
    maxHp:                [45, 70],
    maxAge:               [500, 700],
    attackDamage:         [30, 40],
    hungerGain:           [0.25, 0.40],
    hydrationDrain:       [0.35, 0.55],
    energyDrain:          [0.45, 0.65],
    riskTolerance:        [0.30, 0.50],
    needPriority:         [0.50, 0.60],
    desperationThreshold: [65, 80],
    sociality:            [0.10, 0.25],
    crowdTolerance:       [1, 2],
    overpopResponse:      [0.35, 0.60],
    adaptivity:           [0.45, 0.65],
    fertilitySuppression: [0.45, 0.70],
    preySpecialization:   [0.30, 0.55],
    idealPreyRatio:       [0.20, 0.50],     // small prey from above
  },
};

export class Eagle extends Animal {
  constructor(surfaceNormal, genome = null) { super(EAGLE_CONFIG, surfaceNormal, genome); }
}
