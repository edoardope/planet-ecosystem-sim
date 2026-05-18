// === SINGLE SOURCE OF TRUTH FOR THE GENOME ===
// To add a new gene: append it to GENES with category, range, init range, and description.
// Then read it via `animal.genome.genes.<name>` anywhere in the simulation.

export const GENE_CATEGORIES = {
  LOCOMOTION:   { label: 'Locomotion',   color: '#6df' },
  PHYSICAL:     { label: 'Physical',     color: '#7af' },
  SENSORY:      { label: 'Sensory',      color: '#fc7' },
  METABOLISM:   { label: 'Metabolism',   color: '#7fc' },
  DIET:         { label: 'Diet',         color: '#fd6' },
  BEHAVIOR:     { label: 'Behavior',     color: '#f7a' },
  REPRODUCTION: { label: 'Reproduction', color: '#a8f' },
  AESTHETIC:    { label: 'Aesthetic',    color: '#bbb' },
};

/**
 * Each entry:
 *   cat   — category key (must exist in GENE_CATEGORIES)
 *   min   — hard floor (gene clamped here after mutation)
 *   max   — hard ceiling
 *   init  — [lo, hi] random uniform range for initial random genomes
 *   desc  — short human-readable description (used in UI)
 *   fmt   — optional formatter: 'pct' (multiplier shown as %) | 'num' (raw number) | 'unit' (0-1)
 */
export const GENES = {
  // ─── LOCOMOTION ───────────────────────────────
  walkingAbility:  { cat: 'LOCOMOTION', min: 0.0, max: 1.0, init: [0.45, 0.55], desc: 'walk on land',  fmt: 'unit' },
  swimmingAbility: { cat: 'LOCOMOTION', min: 0.0, max: 1.0, init: [0.45, 0.55], desc: 'swim in water', fmt: 'unit' },
  flyingAbility:   { cat: 'LOCOMOTION', min: 0.0, max: 1.0, init: [0.0,  0.05], desc: 'fly over any',  fmt: 'unit' },

  // ─── PHYSICAL (absolute genes — no species-config dependency) ─────
  speed:        { cat: 'PHYSICAL', min: 1.5,  max: 14.0, init: [5.0, 7.0],   desc: 'movement speed u/s', fmt: 'num' },
  size:         { cat: 'PHYSICAL', min: 0.60, max: 1.60, init: [0.85, 1.15], desc: 'body size scale',   fmt: 'pct' },
  stamina:      { cat: 'PHYSICAL', min: 0.60, max: 1.50, init: [0.85, 1.15], desc: 'energy cap mult',   fmt: 'pct' },
  maxHp:        { cat: 'PHYSICAL', min: 10,   max: 250,  init: [60, 110],   desc: 'max HP (absolute)',  fmt: 'num' },
  maxAge:       { cat: 'PHYSICAL', min: 80,   max: 1000, init: [300, 500],  desc: 'lifespan (s)',       fmt: 'num' },
  attackPower:  { cat: 'PHYSICAL', min: 0.60, max: 1.60, init: [0.85, 1.15], desc: 'damage mult',       fmt: 'pct' },
  attackDamage: { cat: 'PHYSICAL', min: 0,    max: 80,   init: [10, 30],    desc: 'base damage (hp/s)', fmt: 'num' },
  defense:      { cat: 'PHYSICAL', min: 0.70, max: 1.40, init: [0.90, 1.10], desc: 'damage reduction', fmt: 'pct' },

  // ─── SENSORY ──────────────────────────────────
  perception:   { cat: 'SENSORY',  min: 0.55, max: 1.65, init: [0.80, 1.20], desc: 'detection range mult',    fmt: 'pct' },
  fearRadius:   { cat: 'SENSORY',  min: 0.50, max: 1.60, init: [0.80, 1.25], desc: 'flee detection mult',     fmt: 'pct' },

  // ─── METABOLISM ───────────────────────────────
  metabolism:           { cat: 'METABOLISM', min: 0.60, max: 1.50, init: [0.85, 1.15], desc: 'baseline drain rate mult', fmt: 'pct' },
  hungerGain:           { cat: 'METABOLISM', min: 0.05, max: 1.5,  init: [0.30, 0.50], desc: 'passive hunger / sec',     fmt: 'num' },
  hydrationDrain:       { cat: 'METABOLISM', min: 0.00, max: 1.5,  init: [0.30, 0.50], desc: 'passive hydration / sec',  fmt: 'num' },
  energyDrain:          { cat: 'METABOLISM', min: 0.10, max: 1.5,  init: [0.40, 0.60], desc: 'passive energy / sec',     fmt: 'num' },
  eatRate:              { cat: 'METABOLISM', min: 1,    max: 60,   init: [15, 25],     desc: 'food consumed / sec',      fmt: 'num' },
  drinkRate:            { cat: 'METABOLISM', min: 0,    max: 60,   init: [15, 25],     desc: 'water consumed / sec',     fmt: 'num' },
  digestiveEfficiency:  { cat: 'METABOLISM', min: 0.55, max: 1.50, init: [0.85, 1.15], desc: 'food → hunger conversion', fmt: 'pct' },
  waterEfficiency:      { cat: 'METABOLISM', min: 0.70, max: 1.40, init: [0.88, 1.12], desc: 'hydration retention mult', fmt: 'pct' },
  fastingTolerance:     { cat: 'METABOLISM', min: 0.70, max: 1.40, init: [0.88, 1.12], desc: 'inverse hunger gain rate', fmt: 'pct' },

  // ─── DIET ─────────────────────────────────────
  meatAffinity:   { cat: 'DIET', min: 0.0, max: 1.0, init: [0.35, 0.65], desc: 'preference for hunting prey', fmt: 'unit' },
  plantAffinity:  { cat: 'DIET', min: 0.0, max: 1.0, init: [0.35, 0.65], desc: 'preference for grazing',       fmt: 'unit' },
  carcassAppeal:  { cat: 'DIET', min: 0.0, max: 1.0, init: [0.40, 0.70], desc: 'willingness to scavenge',      fmt: 'unit' },
  preySpecialization: { cat: 'DIET', min: 0.0, max: 1.0, init: [0.20, 0.50], desc: 'strictness of preferred prey size — 0 generalist 1 specialist', fmt: 'unit' },
  idealPreyRatio:     { cat: 'DIET', min: 0.10, max: 1.20, init: [0.30, 0.60], desc: 'preferred prey size / own size ratio', fmt: 'unit' },
  grassAffinity:  { cat: 'DIET', min: 0.0, max: 1.0, init: [0.10, 0.30], desc: 'taste for plains grass',       fmt: 'unit' },
  treeAffinity:   { cat: 'DIET', min: 0.0, max: 1.0, init: [0.10, 0.30], desc: 'taste for forest browse',      fmt: 'unit' },
  algaeAffinity:  { cat: 'DIET', min: 0.0, max: 1.0, init: [0.10, 0.30], desc: 'taste for aquatic algae',      fmt: 'unit' },

  // ─── CLIMATE ──────────────────────────────────
  idealClimate:      { cat: 'PHYSICAL', min: 0.0,  max: 1.0,  init: [0.40, 0.60], desc: 'preferred temperature', fmt: 'unit' },
  climateTolerance:  { cat: 'PHYSICAL', min: 0.10, max: 0.40, init: [0.18, 0.28], desc: 'comfort range width',   fmt: 'unit' },

  // ─── BEHAVIOR ─────────────────────────────────
  hungerEatThreshold: { cat: 'BEHAVIOR', min: 20,  max: 75,  init: [40, 60], desc: 'hunger to start foraging',    fmt: 'num' },
  thirstThreshold:    { cat: 'BEHAVIOR', min: 15,  max: 50,  init: [25, 40], desc: 'hydration to seek water',     fmt: 'num' },
  sleepThreshold:     { cat: 'BEHAVIOR', min: 20,  max: 70,  init: [35, 55], desc: 'hunger ceiling for sleep',    fmt: 'num' },
  matingDrive:        { cat: 'BEHAVIOR', min: 0.30, max: 1.40, init: [0.70, 1.10], desc: 'willingness to mate',   fmt: 'pct' },
  aggression:         { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.30, 0.70], desc: 'fight chance in encounters', fmt: 'unit' },
  caution:            { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.30, 0.70], desc: 'careful vs reckless',  fmt: 'unit' },
  courageThreshold:   { cat: 'BEHAVIOR', min: 0.10, max: 0.45, init: [0.20, 0.30], desc: 'HP frac to flee',     fmt: 'unit' },
  nocturnality:       { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.40, 0.60], desc: '0=diurnal 1=nocturnal', fmt: 'unit' },
  // Priority / personality genes — drive transition choice under conflicting needs
  riskTolerance:        { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.10, 0.40], desc: 'chance to ignore predator when desperate', fmt: 'unit' },
  needPriority:         { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.40, 0.60], desc: '0=food first, 1=water first',              fmt: 'unit' },
  desperationThreshold: { cat: 'BEHAVIOR', min: 40,   max: 95,   init: [65, 85],     desc: 'need level that unlocks risk-taking',      fmt: 'num'  },
  sociality:            { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.40, 0.60], desc: '0=loner 0.5=neutral 1=herding',           fmt: 'unit' },
  crowdTolerance:       { cat: 'BEHAVIOR', min: 1,    max: 50,   init: [6, 12],      desc: 'max conspecifics nearby before dispersing', fmt: 'num' },
  overpopResponse:      { cat: 'BEHAVIOR', min: 0.00, max: 1.00, init: [0.05, 0.20], desc: '0=flee 1=attack when overcrowded',          fmt: 'unit' },
  adaptivity:           { cat: 'BEHAVIOR', min: 0.05, max: 0.90, init: [0.20, 0.50], desc: 'how fast learned zone scores update/decay', fmt: 'unit' },

  // ─── REPRODUCTION ─────────────────────────────
  reproductionAge:      { cat: 'REPRODUCTION', min: 15,   max: 250, init: [60, 100], desc: 'maturation age (s)',     fmt: 'num' },
  reproductionCooldown: { cat: 'REPRODUCTION', min: 20,   max: 300, init: [70, 130], desc: 'cooldown (s)',           fmt: 'num' },
  fertility:            { cat: 'REPRODUCTION', min: 0.50, max: 1.50, init: [0.80, 1.20], desc: 'successful spawn prob', fmt: 'pct' },
  fertilitySuppression: { cat: 'REPRODUCTION', min: 0.0,  max: 1.0,  init: [0.30, 0.60], desc: 'fertility loss under local crowding (Allee inverse)', fmt: 'unit' },

  // ─── AESTHETIC ────────────────────────────────
  colorR:       { cat: 'AESTHETIC', min: 0.70, max: 1.30, init: [0.88, 1.12], desc: 'red tint',   fmt: 'pct' },
  colorG:       { cat: 'AESTHETIC', min: 0.70, max: 1.30, init: [0.88, 1.12], desc: 'green tint', fmt: 'pct' },
  colorB:       { cat: 'AESTHETIC', min: 0.70, max: 1.30, init: [0.88, 1.12], desc: 'blue tint',  fmt: 'pct' },
};

export const GENE_KEYS = Object.keys(GENES);
