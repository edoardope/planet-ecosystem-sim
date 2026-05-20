import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const DEER_CONFIG = {
  name:             'Deer',
  icon:             '🦌',
  color:            0x8b5e3c,
  initialCount:     350,
  preferredBiomes:  [BIOME.BEACH, BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS],
  geneInit: {
    speed:            [5.0, 7.0],
    walkingAbility:   [0.85, 0.95],
    swimmingAbility:  [0.05, 0.20],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.45, 0.60],
    size:             [1.0,  1.2],
    attackPower:      [0.70, 0.90],
    defense:          [1.0,  1.2],
    meatAffinity:     [0.0, 0.15],
    plantAffinity:    [0.75, 0.95],
    grassAffinity:    [0.20, 0.40],
    treeAffinity:     [0.65, 0.90],
    algaeAffinity:    [0.0,  0.05],
    eatRate:          [16, 24],
    drinkRate:        [20, 30],
    reproductionAge:      [45, 60],
    reproductionCooldown: [60, 85],
    maxHp:                [70, 110],
    maxAge:               [400, 600],
    attackDamage:         [0,   2],
    hungerGain:           [0.25, 0.40],
    hydrationDrain:       [0.30, 0.50],
    energyDrain:          [0.35, 0.55],
    riskTolerance:        [0.10, 0.25],
    needPriority:         [0.45, 0.55],
    desperationThreshold: [70, 85],
    sociality:            [0.60, 0.80],
    crowdTolerance:       [8, 20],
    overpopResponse:      [0.00, 0.15],
    adaptivity:           [0.25, 0.45],
    fertilitySuppression: [0.30, 0.55],
  },
};

export class Deer extends Animal {
  constructor(surfaceNormal, genome = null) { super(DEER_CONFIG, surfaceNormal, genome); }
}
