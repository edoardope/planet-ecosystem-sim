// SimulationLogger v2 — research-grade telemetry for a planet ecosystem run.
//
// Captures three streams:
//   1. EVENTS (chronological): births, deaths, predations, speciations, merges, extinctions.
//   2. AGGREGATES (cumulative since sim start): totals per species/cause/pair.
//   3. SNAPSHOTS (every snapshotIntervalSec): rich per-species statistical summaries.
//
// Snapshot v2 fields (per species):
//   demographics: ages, generations, lineageDepths (avg/p25/p50/p75/max)
//   vitals:       hp, energy, hunger, hydration, hpFraction (avg/std/p25/p50/p75)
//   genes:        per gene → {avg, std, min, p25, p50, p75, max}
//   behaviour:    FSM state counts, derivedDiet counts
//   spatial:      biomeDist, latitudeBands(5), inComfortPct
//   reproduction: birthsThisPeriod, deathsByCauseThisPeriod, stressBirthsThisPeriod,
//                 netGrowth, killsThisPeriod (predator/prey)
//   diversity:    meanIntraSpeciesDistance (sampled, gene-space)
//
// Snapshot global fields:
//   climate:      avg/min/max temp, frozenPct, season, dayPhase
//   world:        totalAnimals, totalCarcasses, totalPlantBiomass, by biome
//   diversity:    Shannon H, livingSpeciesCount, totalLineagesEver
//   speciesRegistry: snapshot of every species entry (centroid, founderTick, parent…)
//
// Export schema is `planet-sim-log/v2`. Top-level legacy fields preserved for
// backwards compatibility with existing v1 parsers.

import { GENE_KEYS, GENES } from '../ecosystem/GeneDefs.js';
import { SPLIT_THRESHOLD } from '../ecosystem/SpeciesRegistry.js';
import { BIOME_NAMES } from '../constants.js';

const SCHEMA = 'planet-sim-log/v2';
const MAX_EVENTS = 5000;                // rolling cap
const INTRASPECIES_SAMPLE_PAIRS = 80;   // pairs sampled per species for mean gene distance

export class SimulationLogger {
  /**
   * @param {World} world
   * @param {Array} speciesConfigs           initial species configs (used for fallback labels)
   * @param {Object} opts
   * @param {number} opts.seed              world seed (for reproducibility)
   * @param {Object} opts.worldConfig       full worldConfig from simulationConfig (terrain params)
   * @param {Object} opts.evolutionConfig   mutation rates/strengths in effect
   * @param {Object} opts.constants         {gridSize, planetRadius, simTickMs}
   */
  constructor(world, speciesConfigs, opts = {}) {
    this.world    = world;
    this.configs  = speciesConfigs;
    this.events   = [];
    this.snapshots = [];
    this.snapshotIntervalSec = 15;
    this._snapTimer = 0;

    // === Cumulative aggregates ===
    this.totalBirths      = {};
    this.totalStressBirths = {};
    this.totalDeaths      = {};      // species → cause → count
    this.totalKills       = {};      // predator species → count
    this.totalKillsByPair = {};      // "Pred→Prey" → count
    this.extinctions      = [];      // [{species, timeSec}]
    this.speciations      = [];      // [{t, parent, name, founders}]
    this.speciesMerges    = [];      // [{t, from, into}]
    this._aliveSpecies    = new Set(speciesConfigs.map(c => c.name));

    // === Consumption tracking (food web — plants, algae, carcasses) ===
    // totalConsumption[species] = { grass, tree, algae, carcass }   cumulative units of food
    // totalConsumptionByBiome[biome] = { grass, tree, algae, carcass }  global biomass flow per biome
    this.totalConsumption        = {};
    this.totalConsumptionByBiome = {};

    // === Per-period delta counters (reset every snapshot) ===
    this._periodBirths       = {};   // species → count
    this._periodStressBirths = {};
    this._periodDeaths       = {};   // species → cause → count
    this._periodKills        = {};   // predator → count
    this._periodKilled       = {};   // prey species → count
    this._periodConsumption  = {};   // species → { grass, tree, algae, carcass } amount
    this._periodConsumptionByBiome = {};   // biomeName → { grass, tree, algae, carcass }

    // === Run metadata (immutable, exported once) ===
    this.meta = {
      seed:             opts.seed ?? null,
      worldConfig:      opts.worldConfig ?? null,
      evolutionConfig:  opts.evolutionConfig ?? null,
      speciesConfigs:   speciesConfigs.map(c => ({
        name:            c.name,
        initialCount:    c.initialCount,
        preferredBiomes: c.preferredBiomes,
        geneInit:        c.geneInit,
        icon:            c.icon,
        color:           c.color,
      })),
      constants:        opts.constants ?? null,
      startedAt:        new Date().toISOString(),
    };

    this._hook();
    // Pre-warm derived world state so the t=0 snapshot has real climate values
    // (cells/seasons exist but _updateFrozenState() hasn't run before first tick).
    try { this.world._updateFrozenState?.(); } catch { /* not critical */ }
    this.recordSnapshot();
  }

  // ─── Event hooks ────────────────────────────────────────────────
  _hook() {
    this.world.on('birth', (e) => {
      const sp = e.child.species;
      this.totalBirths[sp] = (this.totalBirths[sp] ?? 0) + 1;
      this._periodBirths[sp] = (this._periodBirths[sp] ?? 0) + 1;
      if (e.stressed) {
        this.totalStressBirths[sp] = (this.totalStressBirths[sp] ?? 0) + 1;
        this._periodStressBirths[sp] = (this._periodStressBirths[sp] ?? 0) + 1;
      }
      this._push('BIRTH',
        `${sp} gen${e.child.generation}${e.stressed ? ' (stress-bred)' : ''}`,
        { sp, gen: e.child.generation, stressed: !!e.stressed });
    });

    this.world.on('death', (e) => {
      const sp = e.animal.species;
      const cause = e.cause;
      this.totalDeaths[sp] ??= {};
      this.totalDeaths[sp][cause] = (this.totalDeaths[sp][cause] ?? 0) + 1;
      this._periodDeaths[sp] ??= {};
      this._periodDeaths[sp][cause] = (this._periodDeaths[sp][cause] ?? 0) + 1;
      this._push('DEATH',
        `${sp} (${cause.toLowerCase()}, age ${Math.floor(e.animal.age)}, gen${e.animal.generation})`,
        { sp, cause, age: Math.floor(e.animal.age), gen: e.animal.generation });
    });

    this.world.on('predation', (e) => {
      // Track by speciesId (lineage) — Primordial-α and Primordial-β must show as
      // distinct food-web actors even though they share a base species name.
      const pred = e.killer.speciesId ?? e.killer.species;
      const prey = e.prey.speciesId   ?? e.prey.species;
      this.totalKills[pred] = (this.totalKills[pred] ?? 0) + 1;
      const key = `${pred}→${prey}`;
      this.totalKillsByPair[key] = (this.totalKillsByPair[key] ?? 0) + 1;
      this._periodKills[pred]  = (this._periodKills[pred]  ?? 0) + 1;
      this._periodKilled[prey] = (this._periodKilled[prey] ?? 0) + 1;
      this._push('HUNT', `${pred} #${e.killer.id} → ${prey} #${e.prey.id}`, { pred, prey });
    });

    // FOOD WEB — every grass/tree/algae/carcass bite produces a consumption event.
    // We only accumulate counters (no per-event push to events[] — too high frequency).
    this.world.on('consumption', (e) => {
      const sp = e.consumer?.speciesId ?? e.consumer?.species ?? 'Unknown';
      const ft = e.foodType ?? 'unknown';
      const amt = e.amount ?? 0;
      if (amt <= 0) return;
      (this.totalConsumption[sp]      ??= {})[ft]  = (this.totalConsumption[sp][ft]      ?? 0) + amt;
      (this._periodConsumption[sp]    ??= {})[ft]  = (this._periodConsumption[sp][ft]    ?? 0) + amt;
      const biomeName = (e.biome != null) ? (BIOME_NAMES[e.biome] ?? String(e.biome)) : 'Unknown';
      (this.totalConsumptionByBiome[biomeName]   ??= {})[ft] = (this.totalConsumptionByBiome[biomeName][ft]   ?? 0) + amt;
      (this._periodConsumptionByBiome[biomeName] ??= {})[ft] = (this._periodConsumptionByBiome[biomeName][ft] ?? 0) + amt;
    });

    this.world.on('speciation', (e) => {
      const ev = { t: Math.floor(this.world.simTime), parent: e.parent.name, name: e.species.name, founders: e.founders };
      this.speciations.push(ev);
      this._push('SPECIATION', `🌱 ${e.species.name} (from ${e.parent.name}, ${e.founders} founders)`, ev);
    });

    this.world.on('species-extinct', (e) => {
      this._push('SP-EXTINCT', `🪦 ${e.species.name} extinct`, { name: e.species.name });
    });

    this.world.on('species-merge', (e) => {
      const ev = { t: Math.floor(this.world.simTime), from: e.from.name, into: e.into.name };
      this.speciesMerges.push(ev);
      this._push('SP-MERGE', `🔀 ${e.from.name} → ${e.into.name}`, ev);
    });
  }

  _push(type, message, data = null) {
    const entry = { time: this.world.simTime, type, message };
    if (data) entry.data = data;
    this.events.push(entry);
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }

  // ─── Tick ───────────────────────────────────────────────────────
  tick(dt) {
    this._snapTimer += dt;
    if (this._snapTimer >= this.snapshotIntervalSec) {
      this._snapTimer = 0;
      this.recordSnapshot();
    }
    this._checkExtinctions();
  }

  _checkExtinctions() {
    for (const cfg of this.configs) {
      const alive = this.world._speciesCounts[cfg.name] ?? 0;
      if (this._aliveSpecies.has(cfg.name) && alive === 0) {
        this._aliveSpecies.delete(cfg.name);
        this.extinctions.push({ species: cfg.name, timeSec: Math.floor(this.world.simTime) });
        this._push('EXTINCTION', `💀 ${cfg.name} extinct at ${Math.floor(this.world.simTime)}s`,
          { species: cfg.name, t: Math.floor(this.world.simTime) });
      }
    }
  }

  // ─── Snapshot ───────────────────────────────────────────────────
  recordSnapshot() {
    const t   = Math.floor(this.world.simTime);
    const dt  = this.snapshotIntervalSec;
    const w   = this.world;
    const reg = w.speciesRegistry;

    // ── Climate snapshot ──
    const climate = {
      avg:         w.climateStats?.avg ?? null,
      min:         w.climateStats?.min ?? null,
      max:         w.climateStats?.max ?? null,
      frozenPct:   w.climateStats?.frozenPct ?? null,
      seasonName:  w.seasonName,
      seasonPhase: w.seasonPhase,
      seasonOffset: w.seasonOffset,
      dayPhase:    (w.simTime / w.dayLengthSec) % 1,
      dayNumber:   Math.floor(w.simTime / w.dayLengthSec) + 1,
    };

    // ── World totals ──
    const plantBiomassByBiome = {};
    let totalPlantBiomass = 0;
    for (const c of w.cells) {
      if (!c.grassAmount) continue;
      totalPlantBiomass += c.grassAmount;
      const name = BIOME_NAMES[c.biome] ?? String(c.biome);
      plantBiomassByBiome[name] = (plantBiomassByBiome[name] ?? 0) + c.grassAmount;
    }
    const world = {
      totalAnimals:    w.animals.filter(a => !a.isDead).length,
      totalCarcasses:  w.carcasses?.length ?? 0,
      totalPlantBiomass,
      plantBiomassByBiome,
      frozenCellPct:   w.climateStats?.frozenPct ?? null,
    };

    // ── Diversity ──
    const livingSpecies = reg?.living() ?? [];
    const diversity = {
      shannonH:           reg?.shannonIndex() ?? 0,
      livingSpeciesCount: livingSpecies.length,
      totalLineagesEver:  reg?.all().length ?? 0,
    };

    // ── Species registry snapshot (every entry, alive or extinct) ──
    // Includes baselineCentroid + driftFromBaseline so analysts can track
    // anagenesis pressure (whole population transforming away from origin).
    const speciesRegistry = (reg?.all() ?? []).map(e => {
      const drift = (e.centroid && e.baselineCentroid)
        ? normalizedGeneDistance(e.centroid, e.baselineCentroid)
        : null;
      return {
        id:               e.id,
        name:             e.name,
        icon:             e.icon,
        color:            e.color,
        parentSpeciesId:  e.parentSpeciesId,
        rootSpeciesId:    e.rootSpeciesId,
        founderTick:      e.founderTick,
        origin:           e.origin ?? null,            // 'anagenesis' | 'cladogenesis' | 'ecological' | null (base)
        alive:            e.alive,
        count:            e.count,
        centroid:         e.centroid ? { ...e.centroid } : null,
        baselineCentroid: e.baselineCentroid ? { ...e.baselineCentroid } : null,
        driftFromBaseline: drift,                       // distance currentCentroid ↔ baselineCentroid
        // Hint: if drift > SPLIT_THRESHOLD (0.22) and the species is still cohesive,
        // an anagenesis split is imminent in the next speciation pass.
        anagenesisCandidate: drift != null && drift > SPLIT_THRESHOLD,
      };
    });

    // ── Group living animals by species name + by speciesId (lineage) ──
    const bySpecies = new Map();    // species (config name) → []
    const byLineage = new Map();    // speciesId             → []
    for (const a of w.animals) {
      if (a.isDead) continue;
      const sp  = a.species;
      const sid = a.speciesId ?? sp;
      (bySpecies.get(sp)  ?? bySpecies.set(sp,  []).get(sp)).push(a);
      (byLineage.get(sid) ?? byLineage.set(sid, []).get(sid)).push(a);
    }

    // ── Per-species rich stats ──
    const species = {};
    for (const cfg of this.configs) {
      const alive = bySpecies.get(cfg.name) ?? [];
      species[cfg.name] = this._speciesStats(cfg.name, alive, dt);
    }

    // ── Per-lineage stats (only for derived lineages, base species already covered above) ──
    const lineages = {};
    for (const [sid, members] of byLineage) {
      // Skip base species (already covered by `species` block keyed on config name)
      if (members[0]?.species === sid) continue;
      lineages[sid] = this._speciesStats(sid, members, dt);
    }

    // ── Food web snapshot (per-period and cumulative biomass flow per biome) ──
    const foodWeb = {
      consumptionByBiomeThisPeriod: shallowClone2(this._periodConsumptionByBiome),
      consumptionByBiomeCumulative: shallowClone2(this.totalConsumptionByBiome),
    };

    this.snapshots.push({
      t, climate, world, diversity, foodWeb, speciesRegistry, species, lineages,
    });

    // Reset period counters after capture
    this._periodBirths = {};
    this._periodStressBirths = {};
    this._periodDeaths = {};
    this._periodKills  = {};
    this._periodKilled = {};
    this._periodConsumption = {};
    this._periodConsumptionByBiome = {};
  }

  // ─── Per-species statistical summary ────────────────────────────
  _speciesStats(name, alive, periodSec) {
    const n = alive.length;
    if (n === 0) {
      return {
        count: 0,
        birthsThisPeriod: this._periodBirths[name] ?? 0,
        deathsByCauseThisPeriod: this._periodDeaths[name] ?? {},
      };
    }

    // Single-pass accumulation
    const ages  = new Array(n);
    const gens  = new Array(n);
    const deps  = new Array(n);
    const hps   = new Array(n);
    const hpFr  = new Array(n);
    const enr   = new Array(n);
    const hgr   = new Array(n);
    const hyd   = new Array(n);

    const stateDist  = {};
    const dietDist   = { CARNIVORE: 0, HERBIVORE: 0, OMNIVORE: 0 };
    const biomeDist  = {};
    const latBands   = [0, 0, 0, 0, 0];   // <-66°, -66..-33, -33..+33, +33..+66, >66°
    let inComfort    = 0;
    let canFlyCount  = 0;
    let huntCount    = 0;
    let grazeCount   = 0;
    let maleCount    = 0;
    let maxGen = 0, maxDep = 0;

    for (let i = 0; i < n; i++) {
      const a = alive[i];
      ages[i]  = a.age;
      gens[i]  = a.generation;
      deps[i]  = a.lineageDepth ?? 0;
      hps[i]   = a.hp;
      hpFr[i]  = a.maxHp ? a.hp / a.maxHp : 0;
      enr[i]   = a.energy;
      hgr[i]   = a.hunger;
      hyd[i]   = a.hydration;

      if (a.generation > maxGen) maxGen = a.generation;
      if ((a.lineageDepth ?? 0) > maxDep) maxDep = a.lineageDepth ?? 0;

      const st = a.fsm?.current ?? 'UNKNOWN';
      stateDist[st] = (stateDist[st] ?? 0) + 1;

      const diet = a.derivedDiet ?? 'UNKNOWN';
      dietDist[diet] = (dietDist[diet] ?? 0) + 1;
      if (a.canHunt)  huntCount++;
      if (a.canGraze) grazeCount++;
      if (a.flightAltitude > 3) canFlyCount++;
      if (a.sex === 1) maleCount++;     // 1 = M, 0 = F

      const cell = this.world.cells[a.cellIdx];
      if (cell != null) {
        const b = BIOME_NAMES[cell.biome] ?? String(cell.biome);
        biomeDist[b] = (biomeDist[b] ?? 0) + 1;
      }

      const y = a.surfaceNormal.y;
      if      (y < -0.66) latBands[0]++;
      else if (y < -0.33) latBands[1]++;
      else if (y <  0.33) latBands[2]++;
      else if (y <  0.66) latBands[3]++;
      else                latBands[4]++;

      if (a.isInComfortZone && a.isInComfortZone()) inComfort++;
    }

    // ── Gene distributions ──
    const genes = {};
    const sampleAnimal = alive[0];
    if (sampleAnimal?.genome) {
      for (const k of GENE_KEYS) {
        const vals = new Array(n);
        for (let i = 0; i < n; i++) vals[i] = alive[i].genome.genes[k] ?? 0;
        genes[k] = describeDistribution(vals);
      }
    }

    // ── Mean intra-species gene distance (sampled) ──
    const meanIntraDist = (n >= 4)
      ? sampledMeanGeneDistance(alive, INTRASPECIES_SAMPLE_PAIRS)
      : 0;

    return {
      count: n,

      // demographics
      ageStats:           describeDistribution(ages),
      generationStats:    describeDistribution(gens),
      generationMax:      maxGen,
      lineageDepthStats:  describeDistribution(deps),
      lineageDepthMax:    maxDep,

      // vitals
      hp:        describeDistribution(hps),
      hpFraction: describeDistribution(hpFr),
      energy:    describeDistribution(enr),
      hunger:    describeDistribution(hgr),
      hydration: describeDistribution(hyd),

      // behaviour
      stateDist,
      dietDist,
      canHuntCount:  huntCount,
      canGrazeCount: grazeCount,
      canFlyCount:   canFlyCount,

      // sex demographics (Mendelian XY) — useful for detecting demographic
      // bottlenecks where a sex skew threatens reproduction
      maleCount,
      femaleCount: n - maleCount,
      sexRatioM:   n > 0 ? maleCount / n : 0,

      // spatial
      biomeDist,
      latitudeBands: latBands,    // [N pole, N temp, equatorial, S temp, S pole]
      inComfortCount: inComfort,
      inComfortPct:   inComfort / n,

      // reproduction / mortality (delta over the snapshot period)
      birthsThisPeriod:        this._periodBirths[name] ?? 0,
      stressBirthsThisPeriod:  this._periodStressBirths[name] ?? 0,
      deathsByCauseThisPeriod: this._periodDeaths[name] ?? {},
      netGrowthThisPeriod:     (this._periodBirths[name] ?? 0) - sumValues(this._periodDeaths[name]),
      killsThisPeriod:         this._periodKills[name] ?? 0,
      killedThisPeriod:        this._periodKilled[name] ?? 0,
      birthRateHz:             (this._periodBirths[name] ?? 0) / periodSec,
      deathRateHz:             sumValues(this._periodDeaths[name]) / periodSec,

      // food web — biomass consumed during this period (per food type) + cumulative
      consumptionThisPeriod:   { ...(this._periodConsumption[name] ?? {}) },
      consumptionCumulative:   { ...(this.totalConsumption[name] ?? {}) },

      // genes (rich distribution per gene)
      genes,

      // genetic cohesion (lower = more uniform; higher = more diverse → possible split candidate)
      meanIntraSpeciesDistance: meanIntraDist,

      // ── Backwards-compat aliases ──
      avgAge:       mean(ages),
      avgGen:       mean(gens),
      maxGen,
      avgEnergy:    mean(enr),
      avgHunger:    mean(hgr),
      avgHydration: mean(hyd),
    };
  }

  // ─── Reports (text) ─────────────────────────────────────────────
  textSummary() {
    let out = `=== SIM REPORT @ ${Math.floor(this.world.simTime)}s ===\n\n`;
    const last = this.snapshots[this.snapshots.length - 1];
    if (!last) return out + '(no snapshots yet)';

    out += `CLIMATE: ${last.climate.seasonName} day ${last.climate.dayNumber} · `
        +  `avg ${last.climate.avg?.toFixed(2)} · frozen ${last.climate.frozenPct?.toFixed(1)}%\n`;
    out += `WORLD:   ${last.world.totalAnimals} animals · `
        +  `${last.world.totalCarcasses} carcasses · `
        +  `plant biomass ${last.world.totalPlantBiomass.toFixed(0)}\n`;
    out += `DIVERSITY: Shannon H=${last.diversity.shannonH.toFixed(3)} · `
        +  `${last.diversity.livingSpeciesCount} living / `
        +  `${last.diversity.totalLineagesEver} total lineages\n\n`;

    out += 'POPULATIONS:\n';
    for (const cfg of this.configs) {
      const s = last.species[cfg.name];
      if (!s || s.count === 0) { out += `  ${cfg.name}: extinct\n`; continue; }
      out += `  ${cfg.name}: ${s.count} | avgGen ${s.avgGen?.toFixed(1)} max ${s.maxGen} | age ${s.avgAge?.toFixed(0)}\n`;
      out += `    Δ this period: +${s.birthsThisPeriod}b -${sumValues(s.deathsByCauseThisPeriod)}d (net ${s.netGrowthThisPeriod >= 0 ? '+' : ''}${s.netGrowthThisPeriod})\n`;
      out += `    intra-species gene dist: ${s.meanIntraSpeciesDistance.toFixed(3)} (>0.20 = split-candidate)\n`;
    }

    if (this.extinctions.length) {
      out += '\nEXTINCTIONS:\n';
      for (const e of this.extinctions) out += `  ${e.species} @ ${e.timeSec}s\n`;
    }
    if (this.speciations.length) {
      out += '\nSPECIATIONS:\n';
      for (const e of this.speciations) out += `  ${e.name} ← ${e.parent} @ ${e.t}s (${e.founders} founders)\n`;
    }

    return out;
  }

  // ─── Export ─────────────────────────────────────────────────────
  exportJson() {
    return JSON.stringify({
      schema:     SCHEMA,
      exportedAt: new Date().toISOString(),
      simTimeSec: Math.floor(this.world.simTime),
      meta:       this.meta,

      aggregates: {
        births:                 this.totalBirths,
        stressBirths:           this.totalStressBirths,
        deaths:                 this.totalDeaths,
        killsByPredator:        this.totalKills,
        killsByPair:            this.totalKillsByPair,
        extinctions:            this.extinctions,
        speciations:            this.speciations,
        speciesMerges:          this.speciesMerges,
        consumption:            this.totalConsumption,         // species → {grass, tree, algae, carcass}
        consumptionByBiome:     this.totalConsumptionByBiome,  // biome   → {grass, tree, algae, carcass}
      },

      snapshots: this.snapshots,
      events:    this.events,

      // ── Legacy top-level fields for v1 parsers ──
      births:          this.totalBirths,
      deaths:          this.totalDeaths,
      killsByPredator: this.totalKills,
      killsByPair:     this.totalKillsByPair,
      extinctions:     this.extinctions,
    }, null, 2);
  }
}

// ─── Statistics helpers ───────────────────────────────────────────
function mean(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function sumValues(obj) {
  if (!obj) return 0;
  let s = 0;
  for (const v of Object.values(obj)) s += v;
  return s;
}

/** Shallow clone of {key1: {key2: number, ...}, ...} for safe snapshot capture. */
function shallowClone2(obj) {
  const out = {};
  for (const k of Object.keys(obj)) out[k] = { ...obj[k] };
  return out;
}

/** Returns avg, std, min, p25, p50, p75, max from a numeric array. Sorts in place. */
function describeDistribution(arr) {
  const n = arr.length;
  if (n === 0) return { avg: 0, std: 0, min: 0, p25: 0, p50: 0, p75: 0, max: 0 };
  const sorted = arr.slice().sort((a, b) => a - b);
  const m = mean(sorted);
  let varSum = 0;
  for (let i = 0; i < n; i++) { const d = sorted[i] - m; varSum += d * d; }
  const std = Math.sqrt(varSum / n);
  const q = (p) => {
    const pos = (n - 1) * p;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  return {
    avg: m,
    std,
    min: sorted[0],
    p25: q(0.25),
    p50: q(0.50),
    p75: q(0.75),
    max: sorted[n - 1],
  };
}

/** Normalised gene-space distance (gene values scaled to [0,1] by min/max).
 *  Same metric used by SpeciesRegistry — directly comparable to SPLIT/BREEDING thresholds. */
function normalizedGeneDistance(genesA, genesB) {
  let sum = 0, dims = 0;
  for (const k of GENE_KEYS) {
    const def = GENES[k];
    const range = def.max - def.min;
    if (range <= 0) continue;
    const da = ((genesA[k] ?? 0) - def.min) / range;
    const db = ((genesB[k] ?? 0) - def.min) / range;
    const d = da - db;
    sum += d * d;
    dims++;
  }
  return Math.sqrt(sum / Math.max(1, dims));
}

/** Mean pairwise gene-space distance over `samples` random unordered pairs.
 *  Uses the same normalised distance metric as SpeciesRegistry (gene values
 *  scaled to [0,1] by gene min/max) so values are directly comparable to
 *  BREEDING_THRESHOLD = 0.35 and SPLIT_THRESHOLD = 0.22. */
function sampledMeanGeneDistance(alive, samples) {
  const n = alive.length;
  if (n < 2) return 0;
  let sum = 0, count = 0;
  for (let s = 0; s < samples; s++) {
    const i = Math.floor(Math.random() * n);
    let j = Math.floor(Math.random() * n);
    if (j === i) j = (j + 1) % n;
    const ga = alive[i].genome?.genes;
    const gb = alive[j].genome?.genes;
    if (!ga || !gb) continue;
    let acc = 0, dims = 0;
    for (const k of GENE_KEYS) {
      const def = GENES[k];
      const range = def.max - def.min;
      if (range <= 0) continue;
      const da = ((ga[k] ?? 0) - def.min) / range;
      const db = ((gb[k] ?? 0) - def.min) / range;
      const d = da - db;
      acc += d * d;
      dims++;
    }
    sum += Math.sqrt(acc / Math.max(1, dims));
    count++;
  }
  return count ? sum / count : 0;
}
