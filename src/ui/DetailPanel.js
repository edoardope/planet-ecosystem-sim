export class DetailPanel {
  constructor(cameraController = null) {
    this.animal = null;
    this.cameraController = cameraController;
    this.panel = document.getElementById('detail-panel');
    this.icon  = document.getElementById('detail-icon');
    this.name  = document.getElementById('detail-species');
    this.idEl  = document.getElementById('detail-id');
    this.state = document.getElementById('detail-state-val');
    this.bars = {
      hp:        { fill: document.getElementById('bar-hp'),        num: document.getElementById('num-hp') },
      energy:    { fill: document.getElementById('bar-energy'),    num: document.getElementById('num-energy') },
      hunger:    { fill: document.getElementById('bar-hunger'),    num: document.getElementById('num-hunger') },
      hydration: { fill: document.getElementById('bar-hydration'), num: document.getElementById('num-hydration') },
    };
    this.age    = document.getElementById('detail-age');
    this.maxAge = document.getElementById('detail-max-age');
    this.cd     = document.getElementById('detail-cd');
    this.diet   = document.getElementById('detail-diet');
    this.speed  = document.getElementById('detail-speed');
    this.preyRow = document.getElementById('detail-prey-row');
    this.predRow = document.getElementById('detail-pred-row');
    this.preyEl  = document.getElementById('detail-prey');
    this.predEl  = document.getElementById('detail-pred');
    this.genEl       = document.getElementById('detail-gen');
    this.offspringEl = document.getElementById('detail-offspring');
    this.lineageEl   = document.getElementById('detail-lineage');
    this.lineageDepthEl = document.getElementById('detail-lineage-depth');
    this.genomeGrid  = document.getElementById('genome-grid');
    this.memEls = {
      count:  document.getElementById('detail-mem-count'),
      adapt:  document.getElementById('detail-mem-adapt'),
      water:  document.getElementById('detail-mem-water'),
      food:   document.getElementById('detail-mem-food'),
      prey:   document.getElementById('detail-mem-prey'),
      feared: document.getElementById('detail-mem-feared'),
      rival:  document.getElementById('detail-mem-rival'),
    };
    this.brainEls = {
      target:  document.getElementById('brain-target'),
      urgent:  document.getElementById('brain-urgent'),
      threat:  document.getElementById('brain-threat'),
      social:  document.getElementById('brain-social'),
      timers:  document.getElementById('brain-timers'),
      recent:  document.getElementById('brain-recent'),
    };

    // Tab switching
    this.tabBtns = {
      state:  document.getElementById('dt-state'),
      genome: document.getElementById('dt-genome'),
      brain:  document.getElementById('dt-brain'),
    };
    this.tabPanels = {
      state:  document.getElementById('detail-tab-state'),
      genome: document.getElementById('detail-tab-genome'),
      brain:  document.getElementById('detail-tab-brain'),
    };
    for (const k of Object.keys(this.tabBtns)) {
      this.tabBtns[k]?.addEventListener('click', () => this._setTab(k));
    }
    this.activeTab = 'state';

    document.getElementById('detail-close').addEventListener('click', () => this.hide());

    this.followBtn = document.getElementById('detail-follow');
    if (this.followBtn && this.cameraController) {
      this.followBtn.addEventListener('click', () => this._toggleFollow());
      this.cameraController.on('stop', () => this._updateFollowButton());
      this.cameraController.on('follow', () => this._updateFollowButton());
    }
  }

  _setTab(name) {
    this.activeTab = name;
    for (const k of Object.keys(this.tabBtns)) {
      this.tabBtns[k]?.classList.toggle('active', k === name);
      this.tabPanels[k]?.classList.toggle('hidden', k !== name);
    }
  }

  _toggleFollow() {
    if (!this.animal || !this.cameraController) return;
    if (this.cameraController.isFollowing(this.animal)) {
      this.cameraController.stop();
    } else {
      this.cameraController.follow(this.animal);
    }
  }

  _updateFollowButton() {
    if (!this.followBtn) return;
    const active = this.animal && this.cameraController?.isFollowing(this.animal);
    this.followBtn.classList.toggle('active', !!active);
    this.followBtn.textContent = active ? 'following' : 'follow';
  }

  show(animal) {
    this.animal = animal;
    this.panel.classList.remove('hidden');
    this._setTab(this.activeTab ?? 'state');   // restore last viewed tab
    const cfg = animal.config;
    const g   = animal.genome.genes;
    this.icon.textContent = cfg.icon;
    const sexSym = animal.sex === 1 ? ' ♂' : (animal.sex === 0 ? ' ♀' : '');
    this.name.textContent = (animal.speciesId ?? cfg.name) + sexSym;
    this.idEl.textContent = '#' + animal.id;
    this.diet.textContent = animal.derivedDiet;
    this.speed.textContent = (g.speed ?? 0).toFixed(1) + ' u/s';
    this.maxAge.textContent = animal.maxAge.toFixed(0);

    // Derive prey & predators dynamically from the registry / canHuntPrey
    const { prey, predators } = this._derivePreyPredators(animal);
    if (prey.length)      { this.preyRow.style.display = ''; this.preyEl.textContent = prey.join(', '); }
    else                  { this.preyRow.style.display = 'none'; }
    if (predators.length) { this.predRow.style.display = ''; this.predEl.textContent = predators.join(', '); }
    else                  { this.predRow.style.display = 'none'; }

    this._renderGenome(animal);
    this._updateFollowButton();
    this.refresh();
  }

  _derivePreyPredators(animal) {
    const w = animal._world;
    if (!w?.speciesRegistry) return { prey: [], predators: [] };
    const seenPrey = new Set(), seenPred = new Set();
    // Sample one animal per species from the registry's living list
    const samplesBySid = new Map();
    for (const a of w.animals) {
      if (a.isDead || a === animal) continue;
      const sid = a.speciesId ?? a.species;
      if (!samplesBySid.has(sid)) samplesBySid.set(sid, a);
    }
    for (const [sid, sample] of samplesBySid) {
      if (w.canHuntPrey(animal, sample)) seenPrey.add(sid);
      if (w.canHuntPrey(sample, animal)) seenPred.add(sid);
    }
    return { prey: [...seenPrey], predators: [...seenPred] };
  }

  _renderGenome(animal) {
    this.genomeGrid.innerHTML = '';
    if (!animal.genome) return;
    const { GENES, GENE_CATEGORIES } = window.__sim?.geneDefs ?? {};
    // Lazy import: pull defs synchronously from animal's genome (genes object)
    const genes = animal.genome.genes;
    // Group by category using GeneDefs metadata loaded on demand
    import('../ecosystem/GeneDefs.js').then(mod => {
      this.genomeGrid.innerHTML = '';
      for (const [catKey, catDef] of Object.entries(mod.GENE_CATEGORIES)) {
        const header = document.createElement('div');
        header.className = 'gene-cat-header';
        header.style.color = catDef.color;
        header.textContent = catDef.label;
        this.genomeGrid.appendChild(header);
        for (const [k, def] of Object.entries(mod.GENES)) {
          if (def.cat !== catKey) continue;
          const v = genes[k];
          if (v === undefined) continue;
          const row = document.createElement('div');
          row.className = 'gene-row';
          let display, cls = 'gene-val';
          if (def.fmt === 'pct') {
            display = (v * 100).toFixed(0) + '%';
            if (v > 1.10)      cls += ' high';
            else if (v < 0.90) cls += ' low';
          } else if (def.fmt === 'unit') {
            display = v.toFixed(2);
            if (v > 0.65) cls += ' high';
            else if (v < 0.35) cls += ' low';
          } else {
            display = v.toFixed(0);
          }
          const shortName = k.replace(/Threshold|Mod/g, '').slice(0, 10);
          row.innerHTML = `<span class="gene-name">${shortName}</span><span class="${cls}">${display}</span>`;
          this.genomeGrid.appendChild(row);
        }
      }
    });
  }

  hide() {
    this.animal = null;
    this.panel.classList.add('hidden');
  }

  refresh() {
    const a = this.animal;
    if (!a) return;
    if (a.isDead) { this.hide(); return; }
    this.state.textContent = a.fsm.current;
    const hpPct = (a.hp / a.maxHp) * 100;
    this._setBar('hp',        hpPct);
    this._setBar('energy',    a.energy);
    this._setBar('hunger',    a.hunger);
    this._setBar('hydration', a.hydration);
    this.age.textContent = a.age.toFixed(0);
    this.cd.textContent  = a.reproductionCooldown.toFixed(1);
    this.genEl.textContent = a.generation ?? 0;
    this.offspringEl.textContent = a.offspringCount ?? 0;
    if (this.lineageEl) {
      const sid = a.speciesId ?? a.species;
      const parent = a.parentSpeciesId;
      this.lineageEl.textContent = parent ? `${sid} ← ${parent}` : sid;
      this.lineageDepthEl.textContent = a.lineageDepth ?? 0;
    }

    this._renderMemory(a);
    this._renderBrain(a);

    // Climate readout
    const climNow = document.getElementById('detail-clim-now');
    const climIdeal = document.getElementById('detail-clim-ideal');
    const climTag = document.getElementById('detail-clim-status');
    if (climNow && a._world && a.genome) {
      const current = a._world.getClimateAt(a.surfaceNormal);
      const g = a.genome.genes;
      const lo = g.idealClimate - g.climateTolerance;
      const hi = g.idealClimate + g.climateTolerance;
      climNow.textContent = current.toFixed(2);
      climIdeal.textContent = `${lo.toFixed(2)}–${hi.toFixed(2)}`;
      if (current < lo) { climTag.textContent = 'COLD'; climTag.className = 'clim-tag cold'; }
      else if (current > hi) { climTag.textContent = 'HOT'; climTag.className = 'clim-tag hot'; }
      else { climTag.textContent = 'COMFORT'; climTag.className = 'clim-tag comfort'; }
    }
  }

  _renderMemory(a) {
    if (!this.memEls?.count) return;
    const m = a.memory;
    if (!m || !m.size) {
      this.memEls.count.textContent = '0';
      this.memEls.adapt.textContent = '—';
      for (const k of ['water','food','prey','feared','rival']) this.memEls[k].textContent = '—';
      return;
    }
    this.memEls.count.textContent = m.size();
    this.memEls.adapt.textContent = m.adaptivity?.toFixed(2) ?? '—';
    const fmt = (entry, scoreKey) => {
      if (!entry) return '—';
      const z = entry.zone;
      const raw = z[scoreKey];
      return `zone#${entry.id} (${raw.toFixed(2)}, fam ${z.familiarity.toFixed(2)})`;
    };
    this.memEls.water.textContent  = fmt(m.topZoneBy('waterScore'),  'waterScore');
    this.memEls.food.textContent   = fmt(m.topZoneBy('foodScore'),   'foodScore');
    this.memEls.prey.textContent   = fmt(m.topZoneBy('preyScore'),   'preyScore');
    this.memEls.feared.textContent = fmt(m.worstZoneBy('safetyScore'), 'safetyScore');
    this.memEls.rival.textContent  = fmt(m.topZoneBy('rivalScore'),  'rivalScore');
  }

  _renderBrain(a) {
    const root = document.getElementById('brain-target');
    if (!root) return;
    const w  = a._world;
    const g  = a.genome.genes;
    const p  = a.phenotype;
    const now = w?.simTime ?? 0;

    /* ─── DRIVES ────────────────────────────────────────────── */
    const hU = Math.max(0, Math.min(1, (a.hunger    - 30) / 70));
    const tU = Math.max(0, Math.min(1, (40 - a.hydration) / 40));
    const fU = 1 - Math.max(0, Math.min(1, a.energy / a.maxEnergy));
    const mateReady = a.reproductionCooldown <= 0 && a.age > a.repAge
                    && a.hunger < 40 && a.hydration > 60 && a.energy > 60;
    const mU = mateReady ? Math.min(1, g.matingDrive * 0.7) : 0;
    this._setDrive('hunger',  hU);
    this._setDrive('thirst',  tU);
    this._setDrive('fatigue', fU);
    this._setDrive('mate',    mU);

    /* ─── CURRENT DECISION ──────────────────────────────────── */
    document.getElementById('brain-state-elapsed').textContent =
      `${a.fsm.current} (${a.fsm.elapsed.toFixed(1)}s)`;

    // Target description
    let targetStr = '—';
    if (a.target) {
      if (a.target.species)              targetStr = `${a.target.species} #${a.target.id}`;
      else if (a.target.remainingFood !== undefined)
                                          targetStr = `🍖 carcass (${a.target.remainingFood.toFixed(0)} food)`;
      else if (a.target.grassAmount !== undefined)
                                          targetStr = `🌿 grass cell (${(a.target.grassAmount*100).toFixed(0)}%)`;
      else if (a.target.x !== undefined && a.target.y !== undefined && a.target.z !== undefined)
                                          targetStr = `💧 water cell`;
      else                                targetStr = '(?)';
      const tn = a.target.surfaceNormal ?? a.target.normal ?? (a.target.x !== undefined ? a.target : null);
      if (tn) targetStr += ` · dist ${a.surfaceNormal.distanceTo(tn).toFixed(2)}`;
    }
    document.getElementById('brain-target').textContent = targetStr;

    // Urgent need (gene-weighted)
    let urgent = 'none';
    if (hU > 0 || tU > 0) {
      const wH = hU * (1.2 - g.needPriority);
      const wT = tU * (0.2 + g.needPriority);
      urgent = wH >= wT
        ? `🍖 food (urgency ${hU.toFixed(2)})`
        : `💧 water (urgency ${tU.toFixed(2)})`;
    }
    document.getElementById('brain-urgent').textContent = urgent;

    // Wander angle
    document.getElementById('brain-wander').textContent =
      `${(a._wanderAngle * 180 / Math.PI % 360).toFixed(0)}°`;

    /* ─── THREAT & SOCIAL ───────────────────────────────────── */
    let threatStr = 'safe', threatActive = false;
    if (w?.nearestPredatorArc) {
      const arc = w.nearestPredatorArc(a);
      if (isFinite(arc) && arc < 40) {
        threatStr = `predator @ ${arc.toFixed(1)}u`;
        if (arc < 20) { threatStr = `⚠ ${threatStr}`; threatActive = true; }
      }
    }
    const threatEl = document.getElementById('brain-threat');
    threatEl.textContent = threatStr;
    threatEl.className = threatActive ? 'brain-threat-active' : '';

    const intraEl = document.getElementById('brain-intra');
    if (a._intraAttacker && !a._intraAttacker.isDead) {
      const elapsed = now - (a._intraAttackerTime ?? 0);
      intraEl.textContent = `⚔ ${a._intraAttacker.species} #${a._intraAttacker.id} (${elapsed.toFixed(0)}s ago)`;
      intraEl.className = 'brain-threat-active';
    } else {
      intraEl.textContent = '—';
      intraEl.className = '';
    }

    let socialStr;
    if (a._socialDir) {
      const dir = a._socialDir.angle < 0 ? 'away' : 'toward group';
      socialStr = `${p.socialStrength >= 0 ? '+' : ''}${p.socialStrength.toFixed(2)} → ${dir} (w=${a._socialDir.weight.toFixed(2)})`;
    } else {
      socialStr = `${p.socialStrength.toFixed(2)} (no neighbors in range)`;
    }
    document.getElementById('brain-social').textContent = socialStr;

    /* ─── PERSONALITY DIALS ─────────────────────────────────── */
    const dials = document.getElementById('brain-dials');
    const dialList = [
      ['courage',     g.courageThreshold?.toFixed(2)],
      ['caution',     g.caution?.toFixed(2)],
      ['risk-tol',    g.riskTolerance?.toFixed(2)],
      ['aggression',  g.aggression?.toFixed(2)],
      ['perception',  '×' + g.perception?.toFixed(2)],
      ['fear range',  '×' + g.fearRadius?.toFixed(2)],
      ['need prio',   g.needPriority?.toFixed(2)],
      ['noctural',    g.nocturnality?.toFixed(2)],
      ['mating drv',  '×' + g.matingDrive?.toFixed(2)],
      ['overpop',     g.overpopResponse?.toFixed(2)],
      ['adaptivity',  g.adaptivity?.toFixed(2)],
      ['eat thresh',  g.hungerEatThreshold?.toFixed(0)],
      ['sleep thr',   g.sleepThreshold?.toFixed(0)],
      ['desp thr',    g.desperationThreshold?.toFixed(0)],
    ];
    dials.innerHTML = dialList.map(([k, v]) => `<div class="dial-row">${k} <b>${v ?? '—'}</b></div>`).join('');

    /* ─── LAST EVENTS ───────────────────────────────────────── */
    const fmtAgo = (t) => t == null ? 'never' : `${(now - t).toFixed(0)}s ago`;
    document.getElementById('brain-last-drink').textContent = fmtAgo(a._lastDrinkTime);
    document.getElementById('brain-last-eat').textContent   = fmtAgo(a._lastEatTime);
    const killStr = a._lastKillTime == null
      ? 'never'
      : `${fmtAgo(a._lastKillTime)} (${a._lastKillSpecies})`;
    document.getElementById('brain-last-kill').textContent  = killStr;
    document.getElementById('brain-last-flee').textContent  = fmtAgo(a._lastFleeTime);

    /* ─── TIMERS ────────────────────────────────────────────── */
    const timers = [];
    if (a.eatTimer   > 0.1) timers.push(`eat ${a.eatTimer.toFixed(1)}s`);
    if (a.drinkTimer > 0.1) timers.push(`drink ${a.drinkTimer.toFixed(1)}s`);
    if (a.sleepTimer > 0.1) timers.push(`sleep ${a.sleepTimer.toFixed(0)}s`);
    if (a.mateTimer  > 0.1) timers.push(`mate ${a.mateTimer.toFixed(1)}s`);
    if (a.fleeTimer  > 0.1) timers.push(`flee ${a.fleeTimer.toFixed(1)}s`);
    if (a.reproductionCooldown > 0.1) timers.push(`rep-cd ${a.reproductionCooldown.toFixed(0)}s`);
    document.getElementById('brain-timers').textContent =
      timers.length ? timers.join(' · ') : '(none active)';

    /* ─── RECENT TRANSITIONS (last 8) ───────────────────────── */
    const recent = a.fsm.recent ?? [];
    document.getElementById('brain-recent').innerHTML = recent.length === 0
      ? '(no transitions yet)'
      : recent.slice(-8).reverse().map(r =>
          `<div>${r.from} → <b>${r.to}</b> · ${(now - r.at).toFixed(0)}s ago</div>`
        ).join('');
  }

  _setDrive(key, val) {
    const v = Math.max(0, Math.min(1, val));
    const fill = document.getElementById('brain-drive-' + key);
    const pct  = document.getElementById('brain-drive-' + key + '-pct');
    if (fill) fill.style.width = (v * 100).toFixed(0) + '%';
    if (pct)  pct.textContent  = (v * 100).toFixed(0) + '%';
  }

  _setBar(key, value) {
    const v = Math.max(0, Math.min(100, value));
    this.bars[key].fill.style.width = v + '%';
    this.bars[key].num.textContent  = v.toFixed(0);
  }
}
