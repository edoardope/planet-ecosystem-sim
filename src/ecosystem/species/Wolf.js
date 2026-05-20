import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const WOLF_CONFIG = {
  name:             'Wolf',
  icon:             '🐺',
  color:            0x6a6a7a,
  initialCount:     200,
  preferredBiomes:  [BIOME.BEACH, BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS, BIOME.MOUNTAINS],
  geneInit: {
    speed:            [5.5, 7.5],
    walkingAbility:   [0.85, 0.95],
    swimmingAbility:  [0.10, 0.25],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.35, 0.55],
    size:             [0.85, 1.05],
    attackPower:      [1.0,  1.2],
    defense:          [0.9,  1.1],
    meatAffinity:     [0.75, 0.95],
    plantAffinity:    [0.0, 0.20],
    grassAffinity:    [0.0, 0.05],
    treeAffinity:     [0.0, 0.05],
    algaeAffinity:    [0.0, 0.05],
    eatRate:          [5, 15],
    drinkRate:        [20, 30],
    reproductionAge:      [70, 100],
    reproductionCooldown: [100, 140],
    maxHp:                [95, 130],
    maxAge:               [500, 700],
    attackDamage:         [25, 35],
    hungerGain:           [0.25, 0.40],
    hydrationDrain:       [0.30, 0.50],
    energyDrain:          [0.40, 0.60],
    riskTolerance:        [0.40, 0.65],
    needPriority:         [0.35, 0.45],
    desperationThreshold: [60, 80],
    sociality:            [0.65, 0.85],
    crowdTolerance:       [4, 10],
    overpopResponse:      [0.10, 0.25],
    adaptivity:           [0.40, 0.60],
    fertilitySuppression: [0.40, 0.65],     // K-strategist — pack hunters self-limit
    preySpecialization:   [0.35, 0.60],
    idealPreyRatio:       [0.40, 0.80],     // prefer prey ~half their size to slightly bigger
  },
};

export class Wolf extends Animal {
  constructor(surfaceNormal, genome = null) { super(WOLF_CONFIG, surfaceNormal, genome); }
}
