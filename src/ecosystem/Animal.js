import * as THREE from 'three';
import { StateMachine, States } from './StateMachine.js';
import { worldPosToCell } from '../planet/PlanetGeometry.js';
import { PLANET_RADIUS, BIOME } from '../constants.js';
import { Genome } from './Genome.js';
import { Phenotype } from './Phenotype.js';
import { AnimalMemory, zoneIdFromCell } from './AnimalMemory.js';

const LAND_BIOMES  = new Set([BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS, BIOME.MOUNTAINS, BIOME.PEAKS, BIOME.BEACH]);
const WATER_BIOMES = new Set([BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN]);

// ─── Gene-driven priority helpers ────────────────────────────────────
// Used by FSM transitions to make flee / hunger / thirst decisions
// continuous functions of personality genes instead of hard-coded.

// Desperate = at or past the per-individual threshold for ignoring danger.
const _isDesperate = (a) => {
  const g = a.genome.genes;
  return a.hunger >= g.desperationThreshold
      || a.hydration <= (100 - g.desperationThreshold);
};

// Flee from nearby predator UNLESS desperate AND risk-tolerance roll succeeds.
// → Cowards (riskTolerance≈0) always flee; bold individuals may push through.
const _shouldFlee = (a, w, range) => {
  if (!w.isPredatorNearby(a, range)) return false;
  if (!_isDesperate(a)) return true;
  return Math.random() >= a.genome.genes.riskTolerance;
};

// Weighted pick between food vs water when both are urgent.
// needPriority shifts the bias: 0 = always food first, 1 = always water first.
// Returns 'food' | 'water' | null.
const _primaryUrgentNeed = (a) => {
  const g = a.genome.genes;
  const hU = Math.max(0, (a.hunger    - 30) / 70);   // 0 at 30,  1 at 100
  const tU = Math.max(0, (40 - a.hydration) / 40);   // 0 at 40,  1 at 0
  if (hU <= 0 && tU <= 0) return null;
  const wH = hU * (1.2 - g.needPriority);
  const wT = tU * (0.2 + g.needPriority);
  return wH >= wT ? 'food' : 'water';
};

const _tmpVec  = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();   // separate scratch — used by helpers so callers can safely pass _tmpVec

let _nextId = 0;

export class Animal {
  constructor(config, surfaceNormal, genome = null) {
    this.id       = _nextId++;
    this.config   = config;
    this.species  = config.name;
    this.isDead   = false;
    this.genome   = genome ?? Genome.random(config);

    // PHENOTYPE — all gene-derived static traits computed once here
    this.phenotype = new Phenotype(this.genome);
    const p = this.phenotype;
    // Convenience aliases (hot path readability — used heavily in FSM)
    this.flightAltitude = p.flightAltitude;
    this.canHunt        = p.canHunt;
    this.canGraze       = p.canGraze;
    this.derivedDiet    = p.diet;
    this.maxHp          = p.maxHp;
    this.maxEnergy      = p.maxEnergy;
    this.maxAge         = p.maxAge;
    this.repAge         = p.repAge;
    this.repCooldown    = p.repCooldown;
    // Hot-path multipliers — formerly method calls, now direct property reads.
    // FSM transitions in WANDERING/HUNTING/HUNGRY/etc. read these once per tick.
    this.fearMult       = this.genome.genes.fearRadius;
    this.perceptionMult = this.genome.genes.perception;

    // Sex (Mendelian XY-equivalent) — 0=female, 1=male. Inherited via Genome.
    this.sex = this.genome.sex ?? (Math.random() < 0.5 ? 0 : 1);

    this.generation = 0;
    this.offspringCount = 0;
    this.parentIds = [];

    // Lineage / speciation tracking — initially equal to species name; can diverge over time
    this.speciesId       = config.name;     // current taxonomic id (may change after speciation)
    this.parentSpeciesId = null;            // for base species; child inherits parent's id
    this.lineageDepth    = 0;               // generation count within this lineage branch

    // Position on sphere — with interpolation between sim ticks for smooth rendering
    this.surfaceNormal = surfaceNormal.clone().normalize();
    this._prevNormal   = this.surfaceNormal.clone();
    this.worldPos      = new THREE.Vector3();
    this._interpNormal = new THREE.Vector3();
    this._updateWorldPos();

    // Runtime stats (NOT phenotype — they evolve during the animal's life)
    // energy:    0-maxEnergy, movement capacity, restored by SLEEP
    // hunger:    0-100, low=satiated, high=starving; reduced by EAT
    // hydration: 0-100, high=hydrated, low=thirsty; restored by DRINK
    const g = this.genome.genes;
    this.energy    = (70 + Math.random() * 30) * g.stamina;
    this.hunger    = 10 + Math.random() * 20;
    this.hydration = 70 + Math.random() * 30;
    this.hp        = this.maxHp;
    this.age       = Math.random() * this.maxAge * 0.3;
    this.reproductionCooldown = this.repCooldown * Math.random();

    // Movement
    this._wanderAngle = Math.random() * Math.PI * 2;
    this.target = null;
    this.fleeDir = null;
    this.eatTimer = 0;
    this.drinkTimer = 0;
    this.sleepTimer = 0;
    this.mateTimer = 0;
    this.fleeTimer = 0;

    // Cell tracking
    this.cellIdx = -1;

    // Social steering — recomputed every ~1.5s, applied as wander bias
    this._socialDir    = null;       // { angle, weight } | null
    this._socialTimer  = Math.random() * 1.5;

    // Navigation state (Phase A+B nav upgrade)
    this._failedDirs    = [];        // ring buffer: {angle, time} — recent failed lookaheads
    this._stuckTimer    = 0;         // s spent failing to approach target
    this._stuckLastPos  = null;      // last sampled position for stuck check
    this._stuckCheckAt  = 0;         // simTime of next stuck check
    this._wallFollow    = null;      // { side: ±1, expires: simTime } when contour-following an obstacle

    // Kin awareness — count of same-lineage neighbours within local radius.
    // Refreshed by _updateSocialSteering (~1.5s cadence). Used by predation tolerance
    // for territorial / crowding-driven stress.
    this._kinNeighborsCount = 0;

    // Spatial memory — gene-driven zone-based learning (see AnimalMemory.js)
    this.memory = new AnimalMemory(g.adaptivity);
    this._lastHp = this.hp;       // for HP-loss event detection
    this._safeZoneTimer = 0;      // throttle for "tranquil zone" safety+ updates

    // FSM
    this.fsm = new StateMachine(this._buildStates(), States.WANDERING);
  }

  _updateWorldPos() {
    this.worldPos.copy(this.surfaceNormal).multiplyScalar(PLANET_RADIUS);
  }

  // Shorthand: write a learning event to the current zone in spatial memory.
  // No-op if no current zone tracked (animal hasn't ticked yet).
  _learn(world, key, target, severity = 1) {
    const z = this.memory._currentZone;
    if (z == null) return;
    this.memory.update(z, key, target, world.simTime, severity);
  }

  // Returns the smoothed normal between previous and current sim positions.
  // Computes its own alpha from `_lastTickRealMs` vs `world.renderRealMs` so the
  // interpolation spans the animal's actual stagger period (~300ms), not the
  // global 100ms sim tick (which caused freezes between non-tick frames).
  // Accepts an optional fallback alpha for callers that pre-compute it (legacy).
  getInterpNormal(fallbackAlpha = 1) {
    if (!this._prevNormal) return this.surfaceNormal;
    const w = this._world;
    if (w?.renderRealMs != null && this._lastTickRealMs != null && w.animalTickPeriodMs) {
      const t = (w.renderRealMs - this._lastTickRealMs) / w.animalTickPeriodMs;
      if (t >= 1) return this.surfaceNormal;
      const a = Math.max(0, t);
      return this._interpNormal.copy(this._prevNormal).lerp(this.surfaceNormal, a).normalize();
    }
    // Fallback: use the alpha caller provided (pre-staggered behaviour)
    if (fallbackAlpha >= 1) return this.surfaceNormal;
    return this._interpNormal.copy(this._prevNormal).lerp(this.surfaceNormal, fallbackAlpha).normalize();
  }

  tick(dt, world) {
    if (this.isDead) return;
    this._world = world;

    this.reproductionCooldown = Math.max(0, this.reproductionCooldown - dt);
    this.age += dt;

    // Throttled social steering update (gene-driven group/loner behavior)
    this._socialTimer -= dt;
    if (this._socialTimer <= 0) {
      this._updateSocialSteering();
      // Throttled 1.2-1.8s → 2.5-3.5s — social/kin awareness is slow biology,
      // halving its frequency saves a per-animal nearby-animals scan on the hot path.
      this._socialTimer = 2.5 + Math.random() * 1.0;
    }

    // Intra-species attack reaction — throttled (combat ticks fast enough at ~0.5s response)
    this._intraReactTimer = (this._intraReactTimer ?? Math.random() * 0.5) - dt;
    if (this._intraReactTimer <= 0) {
      this._reactToIntraAttacker(world);
      this._intraReactTimer = 0.4 + Math.random() * 0.2;
    }

    // Spatial memory: track zone visit + run periodic decay
    if (this.cellIdx >= 0) {
      const cell = world.cells[this.cellIdx];
      if (cell) this.memory.noteVisit(cell.zoneId, world.simTime);
    }
    this.memory.decay(world.simTime);

    // Stuck detection — release target if we have one but aren't approaching it
    if (world.simTime >= this._stuckCheckAt) {
      this._stuckCheckAt = world.simTime + 2;
      const tn = this.target?.surfaceNormal ?? this.target?.normal ?? this.target;
      if (tn && tn.distanceTo) {
        const distNow = this.surfaceNormal.distanceTo(tn);
        const prevDist = this._stuckPrevDist;
        if (prevDist != null && distNow >= prevDist - 0.01) {
          this._stuckTimer += 2;
          if (this._stuckTimer > 10) {
            // Give up this target; FSM will pick a new one next tick
            this.target = null;
            this._stuckTimer = 0;
            this._stuckPrevDist = null;
          }
        } else {
          this._stuckTimer = 0;
        }
        this._stuckPrevDist = distNow;
      } else {
        this._stuckTimer = 0;
        this._stuckPrevDist = null;
      }
    }

    // HP-loss event → strong negative safety update on current zone
    const hpDelta = (this._lastHp ?? this.hp) - this.hp;
    if (hpDelta > 5) {
      const severity = Math.min(1, hpDelta / this.maxHp);
      this._learn(world, 'safetyScore', -1.0, severity);
    }
    this._lastHp = this.hp;

    // Throttled (every 3s) — predator-nearby and tranquil-zone events
    this._safeZoneTimer -= dt;
    if (this._safeZoneTimer <= 0) {
      this._safeZoneTimer = 2.5 + Math.random() * 1.0;
      // Use the existing predator cache to avoid extra scans
      const arc = world.nearestPredatorArc(this);
      if (arc < 25) {
        const severity = Math.max(0, Math.min(1, 1 - arc / 25));
        this._learn(world, 'safetyScore', -1.0, severity);
      } else if (this.memory.timeInCurrentZone(world.simTime) > 5
                 && !this.memory._eventInZone
                 && this.genome.genes.perception >= 0.7) {
        // No predator visible, sufficient time in zone, sufficient awareness → slow safety+
        this._learn(world, 'safetyScore', 0.5, 0.4);
      }
    }

    // Climate stress: slow HP loss when outside comfort zone AND not in crisis
    if (!this.isInComfortZone() && this.hunger < 70 && this.hydration > 25) {
      this.hp = Math.max(0, this.hp - 0.15 * dt);
    }

    // Track HP-threshold crossing for once-per-event flee decision (75% chance)
    const hpLow = this.hp < this.maxHp * this.genome.genes.courageThreshold;
    if (hpLow && !this._wasHpLow) {
      this._fleeDecision = Math.random() < 0.75;  // 75% flee, 25% fight on
    }
    if (!hpLow) this._fleeDecision = null;
    this._wasHpLow = hpLow;

    // Death: starvation, dehydration, or old age. Energy=0 just immobilizes.
    if (this.age >= this.maxAge) {
      this._deathCause = 'OLD_AGE';
      this.isDead = true;
      return;
    }
    if (this.hunger >= 100) {
      this._deathCause = 'STARVATION';
      this.isDead = true;
      return;
    }
    if (this.hydration <= 0) {
      this._deathCause = 'DEHYDRATION';
      this.isDead = true;
      return;
    }

    this.fsm.update(this, world, dt);
    this._updateWorldPos();
  }

  // Gene-derived biome accessibility. Flying lets you cross anything.
  // Otherwise: walking gates land biomes, swimming gates water biomes.
  // NOTE: `preferredBiomes` is now used only as the SPAWN bias (in
  // World._randomPreferredNormal). At runtime, locomotion genes are the
  // sole gate — so a Wolf that mutates swimmingAbility above the threshold
  // can genuinely cross into the ocean, found an aquatic lineage, etc.
  // Returns true if the current climate is within the animal's comfort range
  isInComfortZone() {
    if (!this._world) return true;
    const t = this._world.getClimateAt(this.surfaceNormal);
    const g = this.genome.genes;
    return Math.abs(t - g.idealClimate) <= g.climateTolerance;
  }

  // Sample tangent directions and aim wander toward the closest-to-ideal climate
  _seekBetterClimate() {
    if (!this._world) return;
    const { tx, tz } = getTangentFrame(this.surfaceNormal);
    const ideal = this.genome.genes.idealClimate;
    const sampleDist = 6 / PLANET_RADIUS;
    let bestAngle = this._wanderAngle, bestErr = Infinity;
    const _probe = _tmpVec2;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const cx = Math.cos(a), cz = Math.sin(a);
      _probe.copy(tx).multiplyScalar(cx).addScaledVector(tz, cz).multiplyScalar(sampleDist).add(this.surfaceNormal).normalize();
      const temp = this._world.getClimateAt(_probe);
      const err = Math.abs(temp - ideal);
      if (err < bestErr) { bestErr = err; bestAngle = a; }
    }
    this._wanderAngle = bestAngle;
  }

  canEnterBiome(biome, cell = null) {
    const g = this.genome.genes;
    if (g.flyingAbility > 0.45) return true;
    const isWater = WATER_BIOMES.has(biome);
    const isLand  = LAND_BIOMES.has(biome);
    // ICE BRIDGE: frozen water is traversable by anyone who can walk OR swim,
    // bypassing the usual habitat preference. Land animals cross on top, marine swim under.
    if (isWater && cell?.frozen) {
      return g.walkingAbility >= 0.40 || g.swimmingAbility >= 0.40;
    }
    if (isWater && g.swimmingAbility < 0.40) return false;
    if (isLand  && g.walkingAbility  < 0.40) return false;
    return true;     // locomotion-gated only; preferredBiomes is spawn-time
  }

  _isValidNormal(normal) {
    if (!this._world) return true;
    const idx = worldPosToCell(normal);
    const cell = this._world.cells[idx];
    if (!cell) return false;
    return this.canEnterBiome(cell.biome, cell);
  }

  // Try to set surfaceNormal, but only if landing cell is valid.
  // If invalid, stay put (and let caller adjust direction).
  _commitMove(candidate) {
    candidate.normalize();
    if (this._isValidNormal(candidate)) {
      this.surfaceNormal.copy(candidate);
      return true;
    }
    return false;
  }

  // Energy-scaled speed with defense trade-off (heavy armor slows you down).
  // speed is gene-driven absolute m/s; callers pass an optional multiplier (1.3 mating, 1.7 hunt, …).
  _effSpeed(mult = 1) {
    const energyScale = Math.max(0.2, this.energy / this.maxEnergy);
    return this.genome.genes.speed * mult * energyScale * this.phenotype.defenseDrag;
  }

  // Effective perception range for detecting threats/prey
  effPerceptionMult() { return this.genome.genes.perception; }
  effFearMult() { return this.genome.genes.fearRadius; }

  // Probe whether a position N units ahead in `dir` (unit vec, tangent) is in valid biome.
  // IMPORTANT: uses _tmpVec2 (not _tmpVec) so callers passing _tmpVec as `dir` aren't clobbered.
  _lookAheadValid(dir, lookSeconds = 0.6) {
    const lookDist = this.genome.genes.speed * lookSeconds / PLANET_RADIUS;
    _tmpVec2.copy(this.surfaceNormal).addScaledVector(dir, lookDist).normalize();
    return this._isValidNormal(_tmpVec2);
  }

  // Move toward a target surfaceNormal (with predictive obstacle avoidance + wall-following)
  moveToward(targetNormal, dt, speed) {
    if (!targetNormal) return;
    const spd = this._effSpeed(speed) * dt;
    _tmpVec.copy(targetNormal).sub(this.surfaceNormal);
    const len = _tmpVec.length();
    if (len < 0.001) return;
    _tmpVec.normalize();

    // Project to tangent plane
    const dot = _tmpVec.dot(this.surfaceNormal);
    _tmpVec.addScaledVector(this.surfaceNormal, -dot).normalize();

    const directValid = this._lookAheadValid(_tmpVec);

    // Wall-follow management: exit if direct path opened or time up; rotate if active
    if (this._wallFollow && this._world) {
      if (this._world.simTime > this._wallFollow.expires || directValid) {
        this._wallFollow = null;
      } else {
        // Hijack the desired direction to ~90° along chosen side of the obstacle
        _tmpVec.applyAxisAngle(this.surfaceNormal, this._wallFollow.side * Math.PI / 2);
      }
    }

    // If desired direction (possibly rotated) is invalid, fall back to scored steer
    if (!this._lookAheadValid(_tmpVec)) {
      // Persistent block → enter wall-follow next call
      if (!this._wallFollow) this._enterWallFollow();
      this._steerAround(_tmpVec, dt, speed);
      return;
    }

    const candidate = this.surfaceNormal.clone()
      .addScaledVector(_tmpVec, Math.min(spd / PLANET_RADIUS, len));
    if (!this._commitMove(candidate)) {
      if (!this._wallFollow) this._enterWallFollow();
      this._steerAround(_tmpVec, dt, speed);
    }
  }

  /** Begin wall-following an obstacle. Picks the side with fewer recent failures. */
  _enterWallFollow() {
    if (this._wallFollow || !this._world) return;
    let leftFails = 0, rightFails = 0;
    for (const f of this._failedDirs) {
      if (f.angle < 0) leftFails++;
      else if (f.angle > 0) rightFails++;
    }
    // Pick the side with FEWER failures (more room over there). Default left.
    const side = rightFails < leftFails ? +1 : -1;
    this._wallFollow = { side, expires: this._world.simTime + 8 };
  }

  // Move in a tangent-space direction (with predictive avoidance)
  moveInDirection(dir3, dt, speed) {
    const spd = this._effSpeed(speed) * dt / PLANET_RADIUS;
    if (!this._lookAheadValid(dir3)) {
      this._steerAround(dir3, dt, speed);
      return;
    }
    const candidate = this.surfaceNormal.clone().addScaledVector(dir3, spd);
    if (!this._commitMove(candidate)) {
      this._steerAround(dir3, dt, speed);
    }
  }

  /**
   * Multi-ray scored steering — replaces fixed-rotation _steerAround.
   * Samples N candidate directions in a fan around `desiredDir` and picks the
   * highest-scoring valid one. Score balances:
   *   + alignment with the originally desired direction
   *   - sharp-turn penalty (smooth motion)
   *   - recent-failure penalty (obstacle memory: don't insist on dead-ends)
   *   + memory safety bias (lightly prefer zones we know are safe)
   */
  _steerAround(desiredDir, dt, speed) {
    const spd = this._effSpeed(speed) * dt / PLANET_RADIUS;
    // 9 angles symmetric around 0, denser near center (prefers small turns)
    const ANGLES = [0, -25, 25, -50, 50, -80, 80, -120, 120].map(d => d * Math.PI / 180);
    let best = null, bestScore = -Infinity;
    for (const a of ANGLES) {
      const rotated = desiredDir.clone().applyAxisAngle(this.surfaceNormal, a);
      if (!this._lookAheadValid(rotated, 0.45)) {
        // Record failed direction in obstacle memory
        this._recordFailedDirection(a);
        continue;
      }
      // Score: prefer small turns, avoid recently-failed angles, gentle memory pull
      const turnPenalty   = -Math.abs(a) * 0.25;
      const failPenalty   = this._recentFailurePenalty(a) * -2.0;
      const memoryBoost   = this._navMemoryBoost(rotated) * 0.15;
      const score = turnPenalty + failPenalty + memoryBoost;
      if (score > bestScore) { bestScore = score; best = rotated; }
    }
    if (best) {
      const candidate = this.surfaceNormal.clone().addScaledVector(best, spd);
      if (this._commitMove(candidate)) return;
    }
    // Truly cornered — fully randomize for the next tick
    this._wanderAngle = Math.random() * Math.PI * 2;
    this._failedDirs.length = 0;     // forget everything, start fresh
  }

  /** Append a (failed direction) entry; prune entries older than 6s. */
  _recordFailedDirection(angle) {
    const now = this._world?.simTime ?? 0;
    this._failedDirs.push({ angle, time: now });
    // Bound by both age (6s) and size (10) — cheap O(N) prune
    const cutoff = now - 6;
    while (this._failedDirs.length > 0 && this._failedDirs[0].time < cutoff) {
      this._failedDirs.shift();
    }
    if (this._failedDirs.length > 10) this._failedDirs.shift();
  }

  /** 0..1 penalty if the candidate angle is within ~30° of a recent failure. */
  _recentFailurePenalty(candidateAngle) {
    if (this._failedDirs.length === 0) return 0;
    const now = this._world?.simTime ?? 0;
    let worst = 0;
    for (const { angle, time } of this._failedDirs) {
      const ageFactor = Math.max(0, 1 - (now - time) / 6);
      const angDiff = Math.abs(candidateAngle - angle);
      const proximity = Math.max(0, 1 - angDiff / (Math.PI / 6));   // within 30°
      worst = Math.max(worst, ageFactor * proximity);
    }
    return worst;
  }

  /**
   * Predict prey position ~0.4s ahead using its recent velocity (surfaceNormal - _prevNormal).
   * Returns a tangent-plane vec3 (the position, not direction). Falls back to current if no _prevNormal.
   * Lead amount scaled by predator's perception (more perceptive = better extrapolation).
   */
  _leadPreyPosition(prey) {
    const cur = prey.surfaceNormal;
    const prev = prey._prevNormal;
    if (!prev) return cur;
    // Velocity = (cur - prev) per sim tick. We extrapolate ~3-5 ticks.
    const lead = 3 + this.genome.genes.perception * 2;     // 3..5 with perception 1..1.6
    _tmpVec2.copy(cur).sub(prev);
    return _tmpVec.copy(cur).addScaledVector(_tmpVec2, lead).normalize();
  }

  /**
   * Memory-derived boost for a candidate direction. Hot-path optimized:
   * single Map.get + direct field reads (vs 3 effectiveScore calls).
   *  + safetyScore × familiarity
   *  - rivalScore × familiarity × 0.5
   *  + preyScore × familiarity × 0.5 (hunters only)
   * Returns 0 for unknown zones (no movement bias when ignorant).
   */
  _navMemoryBoost(dir) {
    if (!this.memory || !this._world || this.memory.zones.size === 0) return 0;
    const lookDist = (this.genome.genes.speed * 0.6) / PLANET_RADIUS;
    _tmpVec2.copy(this.surfaceNormal).addScaledVector(dir, lookDist).normalize();
    const cellIdx = worldPosToCell(_tmpVec2);
    const cell = this._world.cells[cellIdx];
    if (!cell) return 0;
    const z = this.memory.zones.get(cell.zoneId);
    if (!z) return 0;
    const fam = 0.3 + z.familiarity * 0.7;
    const hunterPrey = this.phenotype?.canHunt ? z.preyScore * 0.5 : 0;
    return (z.safetyScore - z.rivalScore * 0.5 + hunterPrey) * fam;
  }

  // React to being attacked by a same-species individual.
  // Decision is the VICTIM'S own overpopResponse: high → counter-attack, low → flee.
  // Skipped if the animal is already in combat / fleeing / mating.
  _reactToIntraAttacker(world) {
    const att = this._intraAttacker;
    if (!att) return;
    if (att.isDead || (world.simTime - (this._intraAttackerTime ?? 0)) > 8) {
      this._intraAttacker = null;
      return;
    }
    const state = this.fsm.current;
    if (state === 'ATTACKING' || state === 'FLEEING' || state === 'MATING') return;

    // Learn: this zone has rival pressure + reduced safety
    this._learn(world, 'rivalScore',  1.0);
    this._learn(world, 'safetyScore', -0.4);

    if ((this.genome.genes.overpopResponse ?? 0) > 0.5) {
      // Counter-attack
      this.target = att;
      this._intraAttacker = null;
      this.fsm.current = 'ATTACKING';
      this.fsm.elapsed = 0;
    } else {
      // Flee directly away from attacker (bypasses canHuntPrey same-species filter)
      const away = _tmpVec.copy(this.surfaceNormal).sub(att.surfaceNormal);
      if (away.lengthSq() < 1e-6) away.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      away.normalize();
      const dot = away.dot(this.surfaceNormal);
      away.addScaledVector(this.surfaceNormal, -dot).normalize();
      this.fleeDir = away.clone();
      this.fleeTimer = 3 + Math.random() * 2;
      this.fsm.current = 'FLEEING';
      this.fsm.elapsed = 0;
    }
  }

  // Choose a conspecific to attack in an overcrowding incident.
  // Skips newborns (age < 20s) and animals already in MATING to avoid bizarre infanticide loops.
  _pickOverpopVictim(neighbors) {
    let pick = null;
    for (const n of neighbors) {
      if (n.isDead) continue;
      if ((n.age ?? 0) < 20) continue;
      if (n.fsm?.current === 'MATING') continue;
      // Skip close kin — don't fight family even when crowded. Same gene-space
      // metric used by speciation/breeding so behavior is coherent.
      const kinDist = this.genome.distanceTo(n.genome);
      if (kinDist < 0.10) continue;
      if (!pick || n.surfaceNormal.distanceTo(this.surfaceNormal) < pick.surfaceNormal.distanceTo(this.surfaceNormal)) {
        pick = n;
      }
    }
    return pick;
  }

  // Gene-driven group/loner steering — computed periodically, consumed by wander().
  // sociality > 0.5 → bias toward conspecific centroid; < 0.5 → away.
  // crowdTolerance caps the group size: if exceeded, repulsion takes over
  // (strength scales with the overshoot), regardless of sociality.
  _updateSocialSteering() {
    const g = this.genome.genes;
    const baseStrength = this.phenotype.socialStrength;
    const tol          = g.crowdTolerance ?? 10;
    const w = this._world;
    if (!w) { this._socialDir = null; return; }
    const sid = this.speciesId ?? this.species;
    const neighbors = w._getNearbyAnimals(this, 3)
      .filter(a => a !== this && (a.speciesId ?? a.species) === sid);
    // Cache for predation tolerance crowdStress computation.
    this._kinNeighborsCount = neighbors.length;

    // Carcass awareness — opportunistic learning. Throttled (every other social cycle) + capped.
    this._carcassCheckParity = (this._carcassCheckParity ?? 0) ^ 1;
    if (this._carcassCheckParity && w.carcasses && w.carcasses.length > 0 && w.carcasses.length <= 50) {
      for (const c of w.carcasses) {
        if (c.species !== this.species) continue;
        if (this.surfaceNormal.distanceTo(c.surfaceNormal) > 0.20) continue;
        if (this.phenotype.canHunt) {
          this._learn(w, 'preyScore',  0.3);
          this._learn(w, 'rivalScore', 0.2);
        } else {
          this._learn(w, 'safetyScore', -1.0);
        }
        break;
      }
    }

    if (neighbors.length === 0) { this._socialDir = null; return; }

    // Decide signed strength: overcrowding forces repulsion even on herding species.
    let strength;
    const overshoot = neighbors.length - tol;
    if (overshoot > 0) {
      // Overpopulation response: aggressive individuals may pick a fight instead of fleeing.
      // Probability scales with overpopResponse gene, capped per-cycle to avoid mass riots.
      const aggression = g.overpopResponse ?? 0;
      if (aggression > 0.05 && Math.random() < aggression * 0.5) {
        const victim = this._pickOverpopVictim(neighbors);
        if (victim) {
          this._pendingCombat = victim;
          this._socialDir = null;
          return;
        }
      }
      const crowdRepel = -Math.min(1.5, overshoot / Math.max(1, tol * 0.5));
      // Loners get the stronger of their natural repulsion or the crowd-driven one
      strength = baseStrength < 0 ? Math.min(baseStrength, crowdRepel) : crowdRepel;
    } else {
      strength = baseStrength;
    }
    if (Math.abs(strength) < 0.05) { this._socialDir = null; return; }

    // Group centroid → tangent direction
    const center = _tmpVec2.set(0, 0, 0);
    for (const n of neighbors) center.add(n.surfaceNormal);
    center.divideScalar(neighbors.length).sub(this.surfaceNormal);
    const dot = center.dot(this.surfaceNormal);
    center.addScaledVector(this.surfaceNormal, -dot);
    if (center.lengthSq() < 1e-5) { this._socialDir = null; return; }
    center.normalize();
    const { tx, tz } = getTangentFrame(this.surfaceNormal);
    let targetAngle = Math.atan2(center.dot(tz), center.dot(tx));
    if (strength < 0) targetAngle += Math.PI;              // flee from group
    this._socialDir = { angle: targetAngle, weight: Math.abs(strength) };
  }

  wander(dt) {
    this._wanderAngle += (Math.random() - 0.5) * 2.0 * dt;
    // Social bias: pull toward (herd) or away (loner) from conspecifics
    if (this._socialDir) {
      let diff = this._socialDir.angle - this._wanderAngle;
      // Wrap to [-π, π]
      diff = ((diff + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      this._wanderAngle += diff * this._socialDir.weight * dt * 1.5;
    }
    const { tx, tz } = getTangentFrame(this.surfaceNormal);

    // Predictive steering: look ahead and rotate angle if would hit boundary
    if (this._world) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const dxL = Math.cos(this._wanderAngle);
        const dzL = Math.sin(this._wanderAngle);
        _tmpVec.copy(tx).multiplyScalar(dxL).addScaledVector(tz, dzL);
        if (this._lookAheadValid(_tmpVec, 0.8)) break;
        // Steer away (rotate angle by ~60°)
        this._wanderAngle += (attempt % 2 === 0 ? 1 : -1) * Math.PI / 3 * (attempt + 1) * 0.4;
      }
    }

    const dx = Math.cos(this._wanderAngle);
    const dz = Math.sin(this._wanderAngle);
    const spd = this._effSpeed() * dt / PLANET_RADIUS;
    const candidate = this.surfaceNormal.clone()
      .addScaledVector(tx, dx * spd)
      .addScaledVector(tz, dz * spd);
    if (!this._commitMove(candidate)) {
      // Fallback: rotate sharply
      this._wanderAngle += Math.PI * (Math.random() > 0.5 ? 0.6 : -0.6);
    }
  }

  _buildStates() {
    const cfg = this.config;
    const S = States;
    // Diet is gene-derived (computed once at construction)
    const canHunt  = this.canHunt;
    const canGraze = this.canGraze;

    // Passive drain + TRADE-OFFS — uses cached phenotype scales (no per-tick gene math)
    const drainPassive = (a, dt, energyMult = 1, hungerMult = 1, hydMult = 1) => {
      const gn = a.genome.genes;
      const p  = a.phenotype;
      const m  = gn.metabolism;
      a.hunger    += gn.hungerGain     * dt * hungerMult * m * p.hungerScaleStat / gn.fastingTolerance;
      a.hydration -= gn.hydrationDrain * dt * hydMult    * m / gn.waterEfficiency;
      a.energy    -= gn.energyDrain    * dt * energyMult * m * p.energyScaleStat;
    };

    // HP regen scaling: large bodies (high maxHp) heal slower; slow metabolism heals slower
    const regenScale = (a) => 1 / (Math.sqrt(a.maxHp / 100) * Math.sqrt(a.genome.genes.fastingTolerance));

    const states = {
      [S.WANDERING]: {
        action: (a, w, dt) => {
          a.wander(dt);
          drainPassive(a, dt);
          // HP regen only in comfort zone
          if (a.hunger < 50 && a.hydration > 40 && a.isInComfortZone()) {
            a.hp = Math.min(a.maxHp, a.hp + 0.6 * dt);
          }
          // Predator-vs-predator wandering encounters (cooldowned)
          if (canHunt) {
            a._encounterCooldown = Math.max(0, (a._encounterCooldown ?? 0) - dt);
            if (a._encounterCooldown <= 0 && Math.random() < 0.15) {
              const other = w.findNearbyPredator(a, 7);
              if (other && other.fsm?.current === 'WANDERING' && other.species !== a.species) {
                a._encounterCooldown = 10;
                other._encounterCooldown = 10;
                // Combat chance scales with aggression gene (default 0.5 → 25% baseline, up to 100%)
                const fightChance = a.genome.genes.aggression * 0.5;
                if (Math.random() < fightChance) {
                  a._pendingCombat = other;
                } else {
                  // 75% — both turn away in opposite directions
                  const away = a.surfaceNormal.clone().sub(other.surfaceNormal);
                  const { tx, tz } = getTangentFrame(a.surfaceNormal);
                  a._wanderAngle = Math.atan2(away.dot(tz), away.dot(tx));
                  const oAway = other.surfaceNormal.clone().sub(a.surfaceNormal);
                  const oFrm  = getTangentFrame(other.surfaceNormal);
                  other._wanderAngle = Math.atan2(oAway.dot(oFrm.tz), oAway.dot(oFrm.tx));
                }
              }
            }
          }
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 22 * a.fearMult), target: S.FLEEING },
          // Wandering encounter with another predator → fight (25% rolled in action)
          { condition: a => a._pendingCombat, target: S.ATTACKING, onTrigger: (a) => { a.target = a._pendingCombat; a._pendingCombat = null; } },
          // Critical needs — order chosen by needPriority gene (water-first vs food-first)
          { condition: (a, w) => _primaryUrgentNeed(a) === 'water' && a.hydration < 18, target: S.THIRSTY },
          { condition: (a, w) => _primaryUrgentNeed(a) === 'food'  && a.hunger > 75 && canHunt && w.hasPreyNearby(a, 80 * a.perceptionMult), target: S.HUNTING },
          { condition: (a)    => _primaryUrgentNeed(a) === 'food'  && a.hunger > 75, target: canGraze ? S.HUNGRY : S.HUNTING },
          // Fallback for whichever critical need wasn't primary
          { condition: (a, w) => a.hunger > 75 && canHunt && w.hasPreyNearby(a, 80 * a.perceptionMult), target: S.HUNTING },
          { condition: a => a.hunger > 75, target: canGraze ? S.HUNGRY : S.HUNTING },
          // Diet-driven choice for omnivores at moderate hunger — meatAffinity vs plantAffinity decide
          { condition: (a, w) => a.hunger > 45 && a.derivedDiet === 'OMNIVORE' && Math.random() < a.genome.genes.meatAffinity * 0.5 && w.hasPreyNearby(a, 90 * a.perceptionMult), target: S.HUNTING },
          { condition: (a) => a.hunger > 45 && a.derivedDiet === 'OMNIVORE' && Math.random() < a.genome.genes.plantAffinity * 0.5, target: S.HUNGRY },
          { condition: a => a.hydration < 18, target: S.THIRSTY },
          // Critical exhaustion: must sleep
          { condition: a => a.energy < 18, target: S.SLEEPING },
          // Night sleep: only if reasonably fed (gene-driven threshold)
          { condition: (a, w) => w.isNight(a.surfaceNormal) && a.hunger < a.genome.genes.sleepThreshold && a.hydration > 28, target: S.SLEEPING },
          // Opportunistic hunting: carnivores/omnivores hunt when prey is near, even at moderate hunger
          { condition: (a, w) => a.hunger > 30 && canHunt && w.hasPreyNearby(a, 90 * a.perceptionMult), target: S.HUNTING },
          // Gene-driven foraging threshold
          { condition: (a, w) => a.hunger > a.genome.genes.hungerEatThreshold - 5 && canHunt && w.hasPreyNearby(a, 130 * a.perceptionMult), target: S.HUNTING },
          { condition: a => a.hunger > a.genome.genes.hungerEatThreshold, target: canGraze ? S.HUNGRY : S.HUNTING },
          { condition: a => a.hydration < 35, target: S.THIRSTY },
          // Reproduction: comfort path (normal thresholds) OR stressed path (stricter physical reserves)
          // Thresholds relaxed 2026-05: previous values (hunger<40, hydration>60, energy>60)
          // made predators almost unable to breed (Bear at 0.10 births/death). Relaxed to
          // hunger<55 / hydration>50 / energy>50 — still requires reasonable shape but
          // accessible to species with hard-to-find food.
          { condition: (a, w) => a.reproductionCooldown <= 0 && a.age > a.repAge && (
              // In comfort: standard thresholds
              (a.isInComfortZone() && a.hunger < 55 && a.hydration > 50 && a.energy > 50) ||
              // Out of comfort: stress-breeding allowed but needs extra physical reserves
              (!a.isInComfortZone() && a.hunger < 35 && a.hydration > 70 && a.energy > 65)
          ), target: S.SEEKING_MATE },
          // If uncomfortable in this climate and not in crisis, actively migrate toward a better one
          { condition: (a) => a.hunger < 60 && a.hydration > 30 && !a.isInComfortZone(), target: S.SEEKING_CLIMATE },
        ],
      },

      [S.HUNGRY]: {
        onEnter: (a, w) => { a.target = w.findNearestFood(a); a._searchTimer = 0; },
        action: (a, w, dt) => {
          a._searchTimer = (a._searchTimer ?? 0) + dt;
          const targetGone = !a.target || (a.target.grassAmount !== undefined && a.target.grassAmount < 0.10);
          if (targetGone) {
            // No food in sight — roam actively searching, retry periodically
            a.wander(dt);
            if (a._searchTimer > 1.5) {
              a.target = w.findNearestFood(a);
              a._searchTimer = 0;
            }
          } else {
            a.moveToward(a.target.normal ?? a.target, dt);
            if (Math.random() < 0.05) a.target = w.findNearestFood(a);
          }
          drainPassive(a, dt, 1.0, 1.0, 1.0);
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 18), target: S.FLEEING },
          { condition: (a, w) => a.target && a.target.grassAmount > 0.10 && w.isNear(a, a.target.normal ?? a.target, 4), target: S.EATING },
          { condition: a => a.hunger < 15, target: S.WANDERING },
          { condition: a => a.hydration < 18, target: S.THIRSTY },
          // NOTE: no transition on `!a.target` — keep searching by wandering instead
        ],
      },

      [S.EATING]: {
        onEnter: (a) => {
          a.eatTimer = 4.0 + Math.random() * 2;
          a._exitInterrupted = false;
        },
        action: (a, w, dt) => {
          a.eatTimer -= dt;
          a.hunger = Math.max(0, a.hunger - a.genome.genes.eatRate * dt * a.genome.genes.digestiveEfficiency);
          a.hydration -= a.genome.genes.hydrationDrain * 0.4 * dt;
          a.energy    -= a.genome.genes.energyDrain    * 0.2 * dt;
          if (a.target?.grassAmount !== undefined) {
            // Area grazing: aggressive depletion of target + adjacent cells (tracks consumer for food-web)
            w.consumeGrass(a.target, a.genome.genes.eatRate * dt * 0.30, a);
          }
        },
        onExit: (a, w) => {
          if (a._exitInterrupted) {
            a._learn(w, 'foodScore',   0.7);
            a._learn(w, 'safetyScore', -0.5);
          } else {
            a._learn(w, 'foodScore',   1.0);
            a._learn(w, 'safetyScore', 0.3);
            a._lastEatTime = w.simTime;
          }
          a._exitInterrupted = false;
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 12), target: S.FLEEING,
            onTrigger: (a) => { a._exitInterrupted = true; } },
          { condition: a => a.eatTimer <= 0 || a.hunger <= 3, target: S.WANDERING },
          // If current patch depleted, look for fresh food
          { condition: a => a.target?.grassAmount !== undefined && a.target.grassAmount < 0.05, target: canGraze ? S.HUNGRY : S.WANDERING },
        ],
      },

      [S.THIRSTY]: {
        onEnter: (a, w) => { a.target = w.findNearestWater(a); a._searchTimer = 0; },
        action: (a, w, dt) => {
          a._searchTimer = (a._searchTimer ?? 0) + dt;
          if (!a.target) {
            // Roam to find water
            a.wander(dt);
            if (a._searchTimer > 1.5) {
              a.target = w.findNearestWater(a);
              a._searchTimer = 0;
            }
          } else {
            a.moveToward(a.target, dt);
            if (Math.random() < 0.03) a.target = w.findNearestWater(a);
          }
          drainPassive(a, dt, 1.0, 0.8, 0.5);
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 18), target: S.FLEEING },
          { condition: (a, w) => a.target && w.isNear(a, a.target, 5), target: S.DRINKING },
          { condition: a => a.hydration >= 80, target: S.WANDERING },
          // NOTE: no `!a.target → WANDERING` — keep searching
        ],
      },

      [S.DRINKING]: {
        onEnter: (a) => {
          a.drinkTimer = 2.0 + Math.random();
          a._exitInterrupted = false;
        },
        action: (a, w, dt) => {
          a.drinkTimer -= dt;
          a.hydration = Math.min(100, a.hydration + a.genome.genes.drinkRate * dt);
          a.energy   -= a.genome.genes.energyDrain * 0.2 * dt;
        },
        onExit: (a, w) => {
          if (a._exitInterrupted) {
            a._learn(w, 'waterScore',  0.5);
            a._learn(w, 'safetyScore', -0.6);
          } else {
            a._learn(w, 'waterScore',  1.0);
            a._learn(w, 'safetyScore', 0.7);
            a._lastDrinkTime = w.simTime;
          }
          a._exitInterrupted = false;
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 12), target: S.FLEEING,
            onTrigger: (a) => { a._exitInterrupted = true; } },
          { condition: a => a.drinkTimer <= 0 || a.hydration >= 95, target: S.WANDERING },
        ],
      },

      [S.SLEEPING]: {
        onEnter: (a, w) => {
          a._sleepNight = w.isNight(a.surfaceNormal);
          // Day naps are short; night sleep is long (intended to last most of night)
          a.sleepTimer = a._sleepNight ? 35 + Math.random() * 30 : 8 + Math.random() * 5;
          a._exitInterrupted = false;
        },
        action: (a, w, dt) => {
          a.sleepTimer -= dt;
          if (a._sleepNight) {
            // Slow but steady recovery — full restore takes ~20s, then rest peacefully till dawn
            a.energy    = Math.min(a.maxEnergy, a.energy + 3.5 * dt);
            a.hunger    += a.genome.genes.hungerGain    * 0.4 * dt;
            a.hydration -= a.genome.genes.hydrationDrain * 0.3 * dt;
            a.hp        = Math.min(a.maxHp, a.hp + 1.8 * dt);  // strong heal at night
          } else {
            // Day naps recover very little energy
            a.energy    = Math.min(a.maxEnergy, a.energy + 1.5 * dt);
            a.hunger    += a.genome.genes.hungerGain    * 0.6 * dt;
            a.hydration -= a.genome.genes.hydrationDrain * 0.5 * dt;
            a.hp        = Math.min(a.maxHp, a.hp + 0.8 * dt);
          }
        },
        onExit: (a, w) => {
          if (a._exitInterrupted) {
            a._learn(w, 'safetyScore', -1.0);    // trauma — predator during sleep
          } else {
            a._learn(w, 'safetyScore', 0.9);     // strong: we trusted this zone enough to sleep
          }
          a._exitInterrupted = false;
        },
        transitions: [
          // Wake on danger
          { condition: (a, w) => _shouldFlee(a, w, 16), target: S.FLEEING,
            onTrigger: (a) => { a._exitInterrupted = true; } },
          // Wake if critically hungry or thirsty
          { condition: a => a.hunger > 80, target: canHunt ? S.HUNTING : S.HUNGRY },
          { condition: a => a.hydration < 18, target: S.THIRSTY },
          // Day-sleepers wake when rested or timer up
          { condition: a => !a._sleepNight && a.energy >= 75, target: S.WANDERING },
          { condition: a => !a._sleepNight && a.sleepTimer <= 0, target: S.WANDERING },
          // Night-sleepers stay asleep until dawn (no energy-based wakeup)
          { condition: (a, w) => a._sleepNight && w.isDay(a.surfaceNormal), target: S.WANDERING },
          // Safety net: if simulation drifts and timer is way over, wake up
          { condition: a => a.sleepTimer <= -10, target: S.WANDERING },
        ],
      },

      [S.SEEKING_MATE]: {
        onEnter: (a, w) => {
          a.target = w.findNearestMate(a);
          a._searchTimer = 0;
          // Bidirectional: pull the target into SEEKING_MATE too so they converge
          if (a.target && a.target.fsm && a.target.fsm.current !== 'SEEKING_MATE' && a.target.fsm.current !== 'MATING') {
            a.target.fsm.current = 'SEEKING_MATE';
            a.target.fsm.elapsed = 0;
            a.target.target = a;
          }
        },
        action: (a, w, dt) => {
          a._searchTimer = (a._searchTimer ?? 0) + dt;
          if (!a.target || a.target.isDead) {
            // No mate in sight — wander while searching
            a.wander(dt);
            if (a._searchTimer > 2.0) {
              a.target = w.findNearestMate(a);
              a._searchTimer = 0;
            }
          } else {
            a.moveToward(a.target.surfaceNormal, dt, 1.3);
          }
          drainPassive(a, dt, 0.9, 0.9, 0.9);
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 18), target: S.FLEEING },
          { condition: a => a.hunger > 75, target: canHunt ? S.HUNTING : S.HUNGRY },
          { condition: a => a.hydration < 22, target: S.THIRSTY },
          { condition: (a, w) => a.target && !a.target.isDead && w.isNear(a, a.target.surfaceNormal, 5), target: S.MATING },
          // Give up after 25s of fruitless searching
          { condition: a => (a._searchTimer ?? 0) > 25 && (!a.target || a.target.isDead), target: S.WANDERING },
        ],
      },

      [S.MATING]: {
        onEnter: (a) => {
          a.mateTimer = 3 + Math.random() * 2;
          // Snapshot whether breeding happens under climatic stress — used at conception
          // to debuff offspring + lengthen the cooldown.
          a._stressBred = !a.isInComfortZone();
          // Force partner into MATING too if available. Only initiator (whose target was set first) spawns.
          if (a.target && a.target.fsm && a.target.fsm.current !== 'MATING') {
            a._matingInitiator = true;
            a.target._matingInitiator = false;
            a.target.fsm.current = 'MATING';
            a.target.fsm.elapsed = 0;
            a.target.mateTimer = a.mateTimer;
            a.target.target = a;
            a.target._stressBred = a._stressBred || !a.target.isInComfortZone();
          } else if (a._matingInitiator === undefined) {
            a._matingInitiator = true; // solo mating fallback (no partner found)
          }
        },
        action: (a, w, dt) => {
          a.mateTimer -= dt;
          // Stress breeding burns more resources during the act itself
          // (softened 2026-05: 1.6 → 1.3 multiplier — was making negative-growth species worse)
          const stressMult = a._stressBred ? 1.3 : 1.0;
          a.hunger    += a.genome.genes.hungerGain * 1.5 * stressMult * dt;
          a.energy    -= a.genome.genes.energyDrain * 1.5 * stressMult * dt;
        },
        onExit: (a, w) => {
          if (a._matingInitiator) {
            // Fertility gene gates conception success — stress reduces it (softened 0.5 → 0.7)
            let fert = (a.genome.genes.fertility + (a.target?.genome?.genes.fertility ?? 1)) * 0.5;
            if (a._stressBred) fert *= 0.7;
            if (Math.random() < fert) {
              w.spawnOffspring(a, a.target, { stressed: a._stressBred });
            }
          }
          // Stress breeding: longer cooldown (softened 1.6× → 1.3×)
          const cdMult = a._stressBred ? 1.3 : 1.0;
          a.reproductionCooldown = a.repCooldown * cdMult;
          a._matingInitiator = undefined;
          a._stressBred = false;
        },
        transitions: [
          { condition: a => a.mateTimer <= 0, target: S.WANDERING },
        ],
      },

      [S.FLEEING]: {
        onEnter: (a, w) => {
          a.fleeDir = w.getFleeDirection(a);
          a.fleeTimer = 3 + Math.random() * 2;
          a._lastFleeTime = w.simTime;
        },
        action: (a, w, dt) => {
          a.fleeTimer -= dt;
          if (a.fleeDir) a.moveInDirection(a.fleeDir, dt, 1.55);
          drainPassive(a, dt, 4.0, 1.5, 2.0); // sprinting is exhausting
        },
        transitions: [
          { condition: (a, w) => a.fleeTimer <= 0 || !w.isPredatorNearby(a, 24), target: S.WANDERING },
        ],
      },

      // Hunting state — used by CARNIVORE and OMNIVORE
      [S.HUNTING]: {
        onEnter: (a, w) => {
          // Carcass appeal gene gates scavenging (some individuals prefer fresh kills)
          const willScavenge = Math.random() < a.genome.genes.carcassAppeal;
          const carcass = willScavenge ? w.findNearestCarcass(a, 60) : null;
          if (carcass) {
            a.target = carcass;
            a._huntingCarcass = true;
          } else {
            a.target = w.findNearestPrey(a);
            a._huntingCarcass = false;
          }
          a._searchTimer = 0;
        },
        action: (a, w, dt) => {
          a._searchTimer = (a._searchTimer ?? 0) + dt;
          const targetValid = a.target && (a._huntingCarcass
            ? a.target.remainingFood > 0 && !a.target.isExpired
            : !a.target.isDead);
          if (targetValid) {
            // Lead a moving prey; carcasses don't move so use surfaceNormal directly
            const aimPoint = a._huntingCarcass
              ? a.target.surfaceNormal
              : a._leadPreyPosition(a.target);
            a.moveToward(aimPoint, dt, 1.7);
          } else {
            a.wander(dt);
            if (a._searchTimer > 1.5) {
              const carcass = w.findNearestCarcass(a, 60);
              if (carcass) { a.target = carcass; a._huntingCarcass = true; }
              else { a.target = w.findNearestPrey(a); a._huntingCarcass = false; }
              a._searchTimer = 0;
            }
          }
          drainPassive(a, dt, 1.8, 1.2, 1.0);
        },
        transitions: [
          // Wounded retreat — but NOT if starving (desperate predators fight to the death)
          { condition: a => a.hp < a.maxHp * a.genome.genes.courageThreshold && !_isDesperate(a) && a._fleeDecision === true, target: S.FLEEING },
          { condition: a => a.hydration < 20, target: S.THIRSTY },
          { condition: a => a.energy < 18, target: S.SLEEPING },
          // Reached carcass — start consuming
          { condition: (a, w) => a._huntingCarcass && a.target && a.target.remainingFood > 0 && w.isNear(a, a.target.surfaceNormal, 6), target: S.CONSUMING_CARCASS },
          // Reached living prey — engage
          { condition: (a, w) => !a._huntingCarcass && a.target && !a.target.isDead && w.isNear(a, a.target.surfaceNormal, 5), target: S.ATTACKING },
          { condition: a => a.hunger < 15, target: S.WANDERING },
        ],
      },

      [S.ATTACKING]: {
        onEnter: (a, w) => {
          // If attacking a predator (competitor), engage them in mutual combat
          // Engage in mutual combat only if target can actually fight back (i.e. is a hunter)
          if (a.target && a.target.fsm && a.target.canHunt && a.target.species !== a.species) {
            const otherState = a.target.fsm.current;
            if (otherState !== 'ATTACKING' && otherState !== 'FLEEING') {
              a.target.target = a;
              a.target.fsm.current = 'ATTACKING';
              a.target.fsm.elapsed = 0;
            }
          }
        },
        action: (a, w, dt) => {
          if (!a.target || a.target.isDead) return;
          // Stay in attack range
          if (!w.isNear(a, a.target.surfaceNormal, 5)) {
            a.moveToward(a.target.surfaceNormal, dt, 1.4);
            return;
          }
          // Damage: gene-based base × attackPower mult × defense mitigation
          const targetDefenseGene = a.target.genome?.genes?.defense ?? 1;
          const dmg = a.genome.genes.attackDamage * dt * a.genome.genes.attackPower * (1.5 - targetDefenseGene);
          a.target.hp = Math.max(0, (a.target.hp ?? 100) - Math.max(0, dmg));
          // Intra-species attack: tag the victim so it can react on its own tick
          const sidA = a.speciesId ?? a.species;
          const sidV = a.target.speciesId ?? a.target.species;
          if (sidA === sidV) {
            a.target._intraAttacker     = a;
            a.target._intraAttackerTime = w.simTime;
          }
          // Attack-power costs energy in combat (powerful blows are exhausting)
          a.energy   -= a.genome.genes.energyDrain * 2.0 * dt * a.genome.genes.attackPower;
          a.hunger   += a.genome.genes.hungerGain  * 0.6 * dt;
          // (Predator combat is mutual; damage handled by the other animal's ATTACKING state)
          if (a.target.hp <= 0) {
            const killedSpecies = a.target.species;
            const carcass = w.killAnimal(a.target, a);
            // Immediate hunger drop scaled by digestive efficiency (first bite)
            a.hunger = Math.max(0, a.hunger - 25 * a.genome.genes.digestiveEfficiency);
            // Learn: zone has prey. Safety score depends on how much HP the kill cost us.
            const hpLossFrac = Math.max(0, Math.min(1, (a.maxHp - a.hp) / a.maxHp));
            const safetyTarget = 0.2 + (-0.4 - 0.2) * hpLossFrac;     // +0.2 (clean kill) → -0.4 (bloody)
            a._learn(w, 'preyScore',   1.0);
            a._learn(w, 'safetyScore', safetyTarget);
            a._lastKillTime    = w.simTime;
            a._lastKillSpecies = killedSpecies;
            a.target = carcass;
            a._huntingCarcass = true;
          }
        },
        transitions: [
          // Wounded retreat — desperate (hunger>70%) keeps fighting to the death
          { condition: a => a.hp < a.maxHp * a.genome.genes.courageThreshold && !_isDesperate(a) && a._fleeDecision === true, target: S.FLEEING },
          // Target died and produced a carcass — go consume it
          { condition: a => a._huntingCarcass && a.target && a.target.remainingFood > 0, target: S.CONSUMING_CARCASS },
          // Target gone (dead with no carcass, or escaped) → resume hunting
          { condition: (a, w) => !a.target || a.target.isDead || !w.isNear(a, a.target.surfaceNormal, 10), target: S.HUNTING },
        ],
      },

      [S.CONSUMING_CARCASS]: {
        onEnter: (a) => { a._consumeTimer = 0; },
        action: (a, w, dt) => {
          a._consumeTimer += dt;
          if (!a.target || a.target.remainingFood <= 0 || a.target.isExpired) return;
          // Stay close
          if (!w.isNear(a, a.target.surfaceNormal, 4)) {
            a.moveToward(a.target.surfaceNormal, dt, 1.0);
            return;
          }
          // Consume food via World helper (tracks consumer/preySpecies for food-web telemetry)
          const rate  = ((a.genome.genes.eatRate || 0) || 25) * dt * 1.2;
          const taken = w.consumeCarcass(a, a.target, rate);
          // Boosted carcass nutrition (0.9 → 1.3) — helps scavengers (Bear/Wolf/Eagle/Primordial)
          // survive lean periods when fresh prey is scarce, breaking the trophic-cascade
          // collapse observed in the 1974s run where every carnivore went extinct by 1839s.
          a.hunger = Math.max(0, a.hunger - taken * 1.3 * a.genome.genes.digestiveEfficiency);
          // Stronger HP regen while feeding (1.5 → 2.5/s) — wounded predators recover faster
          a.hp = Math.min(a.maxHp, a.hp + dt * 2.5);
        },
        transitions: [
          // Wounded retreat — desperate (hunger>70%) keeps eating despite damage
          { condition: a => a.hp < a.maxHp * a.genome.genes.courageThreshold && !_isDesperate(a) && a._fleeDecision === true, target: S.FLEEING },
          { condition: a => !a.target || a.target.remainingFood <= 0 || a.target.isExpired, target: S.WANDERING },
          { condition: a => a.hunger < 5, target: S.WANDERING },
          // Competition: another DIFFERENT species predator arrives — fight them
          // (same-species share carcasses peacefully, pack/family behavior)
          { condition: (a, w) => {
              if (!a.target || !w.isNear(a, a.target.surfaceNormal, 4)) return false;
              const competitors = w.findCompetitorsAtCarcass(a.target, a, 6);
              const rivals = competitors.filter(c => c.species !== a.species);
              if (rivals.length === 0) return false;
              a._competitor = rivals[0];
              return true;
            }, target: S.ATTACKING, onTrigger: (a) => { a.target = a._competitor; }
          },
        ],
      },

      [S.SEEKING_CLIMATE]: {
        onEnter: (a) => { a._climateSeekTimer = 0; a._climateGiveUpTimer = 0; },
        action: (a, w, dt) => {
          a._climateSeekTimer  += dt;
          a._climateGiveUpTimer = (a._climateGiveUpTimer ?? 0) + dt;
          if (a._climateSeekTimer > 1.5) {
            a._seekBetterClimate();
            a._climateSeekTimer = 0;
          }
          a.wander(dt);
          drainPassive(a, dt);
        },
        transitions: [
          { condition: (a, w) => _shouldFlee(a, w, 22 * a.fearMult), target: S.FLEEING },
          { condition: a => a.hunger > 60, target: canHunt ? S.HUNTING : (canGraze ? S.HUNGRY : S.WANDERING) },
          { condition: a => a.hydration < 30, target: S.THIRSTY },
          { condition: a => a.isInComfortZone(), target: S.WANDERING },
          // Give up after long fruitless search (avoid trap in WANDERING ↔ SEEKING_CLIMATE loop)
          { condition: a => (a._climateGiveUpTimer ?? 0) > 30, target: S.WANDERING },
        ],
      },
    };

    if (!canHunt)  delete states[S.HUNTING];
    if (!canGraze) delete states[S.HUNGRY];

    return states;
  }
}

export function getTangentFrame(normal) {
  const up = Math.abs(normal.y) < 0.99
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(1, 0, 0);
  const tx = new THREE.Vector3().crossVectors(up, normal).normalize();
  const tz = new THREE.Vector3().crossVectors(normal, tx).normalize();
  return { tx, tz };
}

export function randomSurfaceNormal() {
  const theta = Math.random() * Math.PI * 2;
  const phi   = Math.acos(2 * Math.random() - 1);
  return new THREE.Vector3(
    Math.sin(phi) * Math.cos(theta),
    Math.sin(phi) * Math.sin(theta),
    Math.cos(phi)
  );
}
