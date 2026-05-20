import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const FISH_CONFIG = {
  name:             'Fish',
  icon:             '🐟',
  color:            0x1a8fbf,
  initialCount:     1800,
  preferredBiomes:  [BIOME.DEEP_OCEAN, BIOME.SHALLOW_OCEAN],
  geneInit: {
    speed:            [4.5, 7.6],
    walkingAbility:   [0.0,  0.05],
    swimmingAbility:  [0.85, 0.95],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.45, 0.60],
    size:             [0.20, 0.40],
    attackPower:      [0.5,  0.7],
    defense:          [0.6,  0.8],
    meatAffinity:     [0.0, 0.15],
    plantAffinity:    [0.75, 0.95],
    grassAffinity:    [0.0, 0.05],
    treeAffinity:     [0.0, 0.05],
    algaeAffinity:    [0.75, 0.95],
    eatRate:          [18, 26],
    drinkRate:        [0, 1],
    reproductionAge:      [22, 35],
    reproductionCooldown: [25, 38],
    fertility:            [1.05, 1.40],
    maxHp:                [15, 35],
    maxAge:               [200, 320],
    attackDamage:         [0,   1],
    hungerGain:           [0.20, 0.40],
    hydrationDrain:       [0,    0.02],
    energyDrain:          [0.30, 0.50],
    riskTolerance:        [0.05, 0.20],
    needPriority:         [0.0,  0.10],
    desperationThreshold: [70, 85],
    sociality:            [0.80, 0.95],
    crowdTolerance:       [20, 40],
    overpopResponse:      [0.00, 0.05],
    adaptivity:           [0.10, 0.25],
    fertilitySuppression: [0.10, 0.30],   // r-strategist extremo — banchi numerosi
  },
};

export class Fish extends Animal {
  constructor(surfaceNormal, genome = null) { super(FISH_CONFIG, surfaceNormal, genome); }
}
