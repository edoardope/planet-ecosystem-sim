import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const SHARK_CONFIG = {
  name:             'Shark',
  icon:             '🦈',
  color:            0x3a4858,
  initialCount:     180,
  preferredBiomes:  [BIOME.DEEP_OCEAN],
  geneInit: {
    speed:            [6.5, 8.5],
    walkingAbility:   [0.0,  0.02],
    swimmingAbility:  [0.92, 1.0],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.40, 0.55],
    size:             [1.3,  1.6],
    attackPower:      [1.2,  1.4],
    defense:          [1.2,  1.4],
    meatAffinity:     [0.80, 0.95],
    plantAffinity:    [0.0, 0.10],
    grassAffinity:    [0.0, 0.05],
    treeAffinity:     [0.0, 0.05],
    algaeAffinity:    [0.0, 0.05],
    eatRate:          [5, 12],
    drinkRate:        [0, 1],
    reproductionAge:      [140, 210],
    reproductionCooldown: [180, 260],
    fertility:            [0.55, 0.90],
    maxHp:                [120, 160],
    maxAge:               [600, 800],
    attackDamage:         [40, 55],
    hungerGain:           [0.25, 0.40],
    hydrationDrain:       [0,    0.02],
    energyDrain:          [0.40, 0.60],
    riskTolerance:        [0.50, 0.70],
    needPriority:         [0.0,  0.10],
    desperationThreshold: [55, 75],
    sociality:            [0.05, 0.20],
    crowdTolerance:       [1, 2],
    overpopResponse:      [0.55, 0.85],
    adaptivity:           [0.30, 0.50],
    fertilitySuppression: [0.55, 0.80],     // apex K-strategist
    preySpecialization:   [0.40, 0.65],
    idealPreyRatio:       [0.25, 0.60],     // wide range — eats fish AND dolphins
  },
};

export class Shark extends Animal {
  constructor(surfaceNormal, genome = null) { super(SHARK_CONFIG, surfaceNormal, genome); }
}
