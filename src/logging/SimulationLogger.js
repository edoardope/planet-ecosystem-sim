// Collects events and periodic snapshots from World for analysis & balancing
export class SimulationLogger {
  constructor(world, speciesConfigs) {
    this.world = world;
    this.configs = speciesConfigs;
    this.events = [];           // chronological list of events
    this.snapshots = [];        // periodic stats
    this.maxEvents = 800;
    this.snapshotIntervalSec = 15;
    this._snapTimer = 0;

    // Aggregate counters
    this.totalBirths   = {};
    this.totalDeaths   = {};   // species → { OLD_AGE, STARVATION, DEHYDRATION, PREDATION }
    this.totalKills    = {};   // predator species → count
    this.totalKillsByPair = {}; // "Wolf→Rabbit" → count
    this.extinctions   = [];   // [{species, timeSec}]
    this._aliveSpecies = new Set(speciesConfigs.map(c => c.name));

    this._hook();
    // Initial snapshot
    this.recordSnapshot();
  }

  _hook() {
    this.world.on('birth', (e) => {
      this.totalBirths[e.child.species] = (this.totalBirths[e.child.species] ?? 0) + 1;
      this._push('BIRTH', `${e.child.species} gen${e.child.generation} (parents #${e.parent.id}${e.mate ? ',#' + e.mate.id : ''})`);
    });
    this.world.on('death', (e) => {
      const sp = e.animal.species;
      this.totalDeaths[sp] ??= {};
      this.totalDeaths[sp][e.cause] = (this.totalDeaths[sp][e.cause] ?? 0) + 1;
      this._push('DEATH', `${sp} (${e.cause.toLowerCase()}, age ${Math.floor(e.animal.age)}, gen${e.animal.generation})`);
    });
    this.world.on('predation', (e) => {
      const pred = e.killer.species, prey = e.prey.species;
      this.totalKills[pred] = (this.totalKills[pred] ?? 0) + 1;
      const key = `${pred}→${prey}`;
      this.totalKillsByPair[key] = (this.totalKillsByPair[key] ?? 0) + 1;
      this._push('HUNT', `${pred} #${e.killer.id} → ${prey} #${e.prey.id}`);
    });
    this.world.on('speciation', (e) => {
      this._push('SPECIATION', `🌱 New species ${e.species.name} (from ${e.parent.name}, ${e.founders} founders)`);
    });
    this.world.on('species-extinct', (e) => {
      this._push('SP-EXTINCT', `🪦 Species ${e.species.name} extinct`);
    });
    this.world.on('species-merge', (e) => {
      this._push('SP-MERGE', `🔀 ${e.from.name} merged back into ${e.into.name}`);
    });
  }

  _push(type, message) {
    this.events.push({ time: this.world.simTime, type, message });
    if (this.events.length > this.maxEvents) this.events.shift();
  }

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
        this._push('EXTINCTION', `💀 ${cfg.name} extinct at ${Math.floor(this.world.simTime)}s`);
      }
    }
  }

  recordSnapshot() {
    const snap = { t: Math.floor(this.world.simTime), species: {} };
    for (const cfg of this.configs) {
      const alive = this.world.animals.filter(a => !a.isDead && a.species === cfg.name);
      if (alive.length === 0) { snap.species[cfg.name] = { count: 0 }; continue; }
      const stats = {
        count:  alive.length,
        avgAge: avg(alive.map(a => a.age)),
        avgGen: avg(alive.map(a => a.generation)),
        maxGen: Math.max(...alive.map(a => a.generation)),
        avgEnergy:    avg(alive.map(a => a.energy)),
        avgHunger:    avg(alive.map(a => a.hunger)),
        avgHydration: avg(alive.map(a => a.hydration)),
        genes: {},
      };
      const gkeys = Object.keys(alive[0].genome.genes);
      for (const k of gkeys) {
        const vals = alive.map(a => a.genome.genes[k]);
        stats.genes[k] = { avg: avg(vals), min: Math.min(...vals), max: Math.max(...vals) };
      }
      snap.species[cfg.name] = stats;
    }
    this.snapshots.push(snap);
  }

  // === Reports ===

  textSummary() {
    let out = `=== SIM REPORT @ ${Math.floor(this.world.simTime)}s ===\n\n`;
    const last = this.snapshots[this.snapshots.length - 1];
    if (!last) return out + '(no snapshots yet)';

    out += 'POPULATIONS:\n';
    for (const cfg of this.configs) {
      const s = last.species[cfg.name];
      if (!s || s.count === 0) { out += `  ${cfg.name}: extinct\n`; continue; }
      out += `  ${cfg.name}: ${s.count} | avgGen ${s.avgGen.toFixed(1)} max ${s.maxGen} | age ${s.avgAge.toFixed(0)}\n`;
      out += `    stats: energy ${s.avgEnergy.toFixed(0)} hunger ${s.avgHunger.toFixed(0)} hyd ${s.avgHydration.toFixed(0)}\n`;
      const g = s.genes;
      out += `    genes(avg): spd ${pct(g.speed.avg)} sz ${pct(g.size.avg)} perc ${pct(g.perception.avg)} meta ${pct(g.metabolism.avg)} stam ${pct(g.stamina.avg)}\n`;
      out += `    brain(avg): eatThr ${g.hungerEatThreshold.avg.toFixed(0)} fear ${pct(g.fearRadius.avg)} mating ${pct(g.matingDrive.avg)} sleepThr ${g.sleepThreshold.avg.toFixed(0)}\n`;
    }

    out += '\nBIRTHS (cumulative):\n';
    for (const [sp, n] of Object.entries(this.totalBirths)) out += `  ${sp}: ${n}\n`;

    out += '\nDEATHS by cause:\n';
    for (const [sp, causes] of Object.entries(this.totalDeaths)) {
      out += `  ${sp}: `;
      for (const [c, n] of Object.entries(causes)) out += `${c.toLowerCase()}=${n} `;
      out += '\n';
    }

    out += '\nKILLS by predator:\n';
    for (const [pair, n] of Object.entries(this.totalKillsByPair)) out += `  ${pair}: ${n}\n`;

    if (this.extinctions.length) {
      out += '\nEXTINCTIONS:\n';
      for (const e of this.extinctions) out += `  ${e.species} @ ${e.timeSec}s\n`;
    }

    out += this._lineagesSection();
    out += this._phylogenySection();
    return out;
  }

  _lineagesSection() {
    const reg = this.world.speciesRegistry;
    if (!reg) return '';
    // Per-species lineage depth stats from live animals
    const depthBySid = new Map();   // sid → [depths]
    for (const a of this.world.animals) {
      if (a.isDead) continue;
      const sid = a.speciesId ?? a.species;
      if (!depthBySid.has(sid)) depthBySid.set(sid, []);
      depthBySid.get(sid).push(a.lineageDepth ?? 0);
    }
    const H = reg.shannonIndex();
    const living = reg.living();
    let out = `\nLINEAGES (Shannon H = ${H.toFixed(3)} · ${living.length} living species):\n`;
    const entries = reg.all().sort((a, b) => b.count - a.count);
    for (const s of entries) {
      const depths = depthBySid.get(s.id) ?? [];
      const maxD = depths.length ? Math.max(...depths) : 0;
      const avgD = depths.length ? (depths.reduce((x, y) => x + y, 0) / depths.length) : 0;
      const tag = s.alive && s.count > 0 ? '' : ' [extinct]';
      const lineage = s.parentSpeciesId ? ` ← ${s.parentSpeciesId}` : '';
      out += `  ${s.icon ?? '·'} ${s.name}${lineage}${tag}: count ${s.count} | depth max ${maxD} avg ${avgD.toFixed(1)}`;
      if (s.centroid) {
        const c = s.centroid;
        out += ` | sz ${c.size?.toFixed(2)} spd ${c.speed?.toFixed(2)} meat ${(c.meatAffinity*100).toFixed(0)}% plant ${(c.plantAffinity*100).toFixed(0)}%`;
      }
      out += '\n';
    }
    return out;
  }

  _phylogenySection() {
    const reg = this.world.speciesRegistry;
    if (!reg) return '';
    const tree = reg.phylogeny();
    // Skip if no derived species yet (just base species roots)
    const hasDerived = tree.some(node => node.children.length > 0);
    if (!hasDerived) return '';
    let out = '\nPHYLOGENY:\n';
    const render = (node, depth) => {
      const e = node.entry;
      const indent = depth === 0 ? '' : '  '.repeat(depth - 1) + '└─ ';
      const tag = e.alive && e.count > 0 ? `(${e.count})` : '[extinct]';
      const born = e.founderTick ? `@${Math.floor(e.founderTick)}s` : '';
      out += `  ${indent}${e.icon ?? '·'} ${e.name} ${tag} ${born}\n`;
      for (const c of node.children) render(c, depth + 1);
    };
    for (const root of tree) render(root, 0);
    return out;
  }

  exportJson() {
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      simTimeSec: Math.floor(this.world.simTime),
      births: this.totalBirths,
      deaths: this.totalDeaths,
      killsByPredator: this.totalKills,
      killsByPair: this.totalKillsByPair,
      extinctions: this.extinctions,
      snapshots: this.snapshots,
      events: this.events,
    }, null, 2);
  }
}

function avg(arr) {
  if (!arr.length) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}
function pct(v) { return (v * 100).toFixed(0) + '%'; }
