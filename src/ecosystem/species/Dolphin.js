import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const DOLPHIN_CONFIG = {
  name:             'Dolphin',
  icon:             '🐬',
  color:            0x6090b8,
  initialCount:     130,
  preferredBiomes:  [BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN],
  geneInit: {
    speed:            [5.5, 7.5],
    walkingAbility:   [0.0,  0.05],
    swimmingAbility:  [0.90, 1.0],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.45, 0.60],
    size:             [0.9,  1.1],
    attackPower:      [1.05, 1.25],
    defense:          [1.05, 1.25],
    meatAffinity:     [0.75, 0.95],
    plantAffinity:    [0.0, 0.15],
    grassAffinity:    [0.0, 0.05],
    treeAffinity:     [0.0, 0.05],
    algaeAffinity:    [0.0, 0.05],
    eatRate:          [5, 12],
    drinkRate:        [0, 1],
    reproductionAge:      [100, 140],
    reproductionCooldown: [100, 200],
    maxHp:                [70, 100],
    maxAge:               [400, 600],
    attackDamage:         [20, 30],
    hungerGain:           [0.25, 0.40],
    hydrationDrain:       [0,    0.02],
    energyDrain:          [0.40, 0.60],
    riskTolerance:        [0.25, 0.45],
    needPriority:         [0.0,  0.10],
    desperationThreshold: [65, 80],
    sociality:            [0.70, 0.90],
    crowdTolerance:       [5, 12],
    overpopResponse:      [0.05, 0.15],
    adaptivity:           [0.50, 0.70],
    fertilitySuppression: [0.45, 0.70],
    preySpecialization:   [0.30, 0.55],
    idealPreyRatio:       [0.20, 0.50],
  },
};

export class Dolphin extends Animal {
  constructor(surfaceNormal, genome = null) { super(DOLPHIN_CONFIG, surfaceNormal, genome); }
}
