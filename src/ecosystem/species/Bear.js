import { BIOME } from '../../constants.js';
import { Animal } from '../Animal.js';

export const BEAR_CONFIG = {
  name:             'Bear',
  icon:             '🐻',
  color:            0x5c3d1e,
  initialCount:     200,
  preferredBiomes:  [BIOME.BEACH, BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS, BIOME.MOUNTAINS, BIOME.SHALLOW_OCEAN],
  geneInit: {
    speed:            [4.8, 6.6],
    walkingAbility:   [0.80, 0.95],
    swimmingAbility:  [0.45, 0.65],
    flyingAbility:    [0.0,  0.02],
    idealClimate:     [0.30, 0.50],
    size:             [1.4,  1.7],
    attackPower:      [1.1,  1.4],
    defense:          [1.3,  1.5],
    meatAffinity:     [0.45, 0.65],
    plantAffinity:    [0.45, 0.65],
    grassAffinity:    [0.30, 0.50],
    treeAffinity:     [0.30, 0.50],
    algaeAffinity:    [0.0,  0.10],
    eatRate:          [14, 22],
    drinkRate:        [20, 30],
    reproductionAge:      [130, 170],
    reproductionCooldown: [170, 230],
    maxHp:                [130, 170],
    maxAge:               [600, 800],
    attackDamage:         [35, 45],
    hungerGain:           [0.30, 0.45],
    hydrationDrain:       [0.35, 0.55],
    energyDrain:          [0.45, 0.65],
    riskTolerance:        [0.55, 0.75],
    needPriority:         [0.40, 0.50],
    desperationThreshold: [55, 75],
    sociality:            [0.05, 0.25],
    crowdTolerance:       [3, 6],            // relaxed 1-3 → 3-6: was suppressing fertility too aggressively
    overpopResponse:      [0.30, 0.55],
    adaptivity:           [0.35, 0.55],
    fertilitySuppression: [0.30, 0.50],     // softened from 0.50-0.75 — Bear had 0.10 birth/death ratio
    preySpecialization:   [0.05, 0.25],     // true generalist omnivore
    idealPreyRatio:       [0.30, 0.80],
  },
};

export class Bear extends Animal {
  constructor(surfaceNormal, genome = null) { super(BEAR_CONFIG, surfaceNormal, genome); }
}
