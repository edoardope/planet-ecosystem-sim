import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const RABBIT_CONFIG = {
  name:             'Rabbit',
  icon:             '🐇',
  color:            0xc8a46e,
  initialCount:     600,
  preferredBiomes:  [BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS, BIOME.BEACH],
  geneInit: {
    speed:            [6.0, 8.0],
    walkingAbility:   [0.85, 0.95],
    swimmingAbility:  [0.0,  0.10],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.55, 0.70],
    size:             [0.30, 0.45],
    attackPower:      [0.50, 0.70],
    defense:          [0.70, 0.90],
    meatAffinity:     [0.0, 0.20],
    plantAffinity:    [0.75, 0.95],
    grassAffinity:    [0.75, 0.95],
    treeAffinity:     [0.0,  0.10],
    algaeAffinity:    [0.0,  0.05],
    eatRate:          [20, 30],
    drinkRate:        [25, 35],
    reproductionAge:      [20, 30],
    reproductionCooldown: [32, 45],
    maxHp:                [30, 50],
    maxAge:               [220, 340],
    attackDamage:         [0,   1],
    hungerGain:           [0.35, 0.55],
    hydrationDrain:       [0.40, 0.60],
    energyDrain:          [0.45, 0.70],
    riskTolerance:        [0.05, 0.15],
    needPriority:         [0.50, 0.65],
    desperationThreshold: [75, 85],
    sociality:            [0.55, 0.75],
    crowdTolerance:       [6, 15],
    overpopResponse:      [0.00, 0.10],
    adaptivity:           [0.30, 0.50],
    fertilitySuppression: [0.15, 0.35],   // r-strategist — breeds hard, slow to self-cap
  },
};

export class Rabbit extends Animal {
  constructor(surfaceNormal, genome = null) { super(RABBIT_CONFIG, surfaceNormal, genome); }
}
