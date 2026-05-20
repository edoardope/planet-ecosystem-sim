import { drawLineChart, drawStackedBars, drawMatrix } from './charts.js';
import { GENE_DEFS } from '../ecosystem/Genome.js';

const DEATH_CAUSES = [
  { key: 'PREDATION',   color: '#e85050', label: 'Predation'   },
  { key: 'STARVATION',  color: '#e8a830', label: 'Starvation'  },
  { key: 'DEHYDRATION', color: '#4090d0', label: 'Dehydration' },
  { key: 'OLD_AGE',     color: '#7d7d7d', label: 'Old age'     },
];

export class AnalyticsPanel {
  constructor(logger, configs) {
    this.logger  = logger;
    this.configs = configs;
    this.tabs = ['populations', 'vitals', 'genes', 'mortality', 'foodweb', 'generations', 'phylogeny'];
    this.activeTab = 'populations';
    this.activeGene = 'speed';
    this._refreshInterval = null;

    this.panel = document.getElementById('analytics-panel');
    this.canvas = document.getElementById('analytics-canvas');
    this.geneSelect = document.getElementById('an-gene-select');
    this.vitalSelect = document.getElementById('an-vital-select');

    document.getElementById('analytics-toggle').addEventListener('click', () => this.toggle());
    document.getElementById('an-close').addEventListener('click', () => this.hide());
    document.getElementById('an-refresh').addEventListener('click', () => this.refresh());

    for (const tab of this.tabs) {
      const b = document.getElementById('an-tab-' + tab);
      if (b) b.addEventListener('click', () => this.setTab(tab));
    }

    // Populate gene selector
    for (const k of Object.keys(GENE_DEFS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = k;
      this.geneSelect.appendChild(o);
    }
    this.geneSelect.addEventListener('change', () => { this.activeGene = this.geneSelect.value; this.refresh(); });

    // Vitals selector
    for (const v of ['avgEnergy', 'avgHunger', 'avgHydration', 'avgAge']) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v.replace('avg', '').toLowerCase();
      this.vitalSelect.appendChild(o);
    }
    this.activeVital = 'avgEnergy';
    this.vitalSelect.addEventListener('change', () => { this.activeVital = this.vitalSelect.value; this.refresh(); });

    window.addEventListener('resize', () => { if (!this.panel.classList.contains('hidden')) this.refresh(); });
  }

  toggle() {
    if (this.panel.classList.contains('hidden')) this.show();
    else this.hide();
  }
  show() {
    this.panel.classList.remove('hidden');
    this._resizeCanvas();
    this.refresh();
    this._refreshInterval = setInterval(() => this.refresh(), 3000);
  }
  hide() {
    this.panel.classList.add('hidden');
    if (this._refreshInterval) { clearInterval(this._refreshInterval); this._refreshInterval = null; }
  }

  setTab(tab) {
    this.activeTab = tab;
    for (const t of this.tabs) {
      const b = document.getElementById('an-tab-' + t);
      if (b) b.classList.toggle('active', t === tab);
    }
    document.getElementById('an-gene-controls').classList.toggle('hidden', tab !== 'genes');
    document.getElementById('an-vital-controls').classList.toggle('hidden', tab !== 'vitals');
    this.refresh();
  }

  _resizeCanvas() {
    const wrap = this.canvas.parentElement;
    const rect = wrap.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    if (this.canvas.width !== w)  this.canvas.width  = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  refresh() {
    if (this.panel.classList.contains('hidden')) return;
    this._resizeCanvas();
    // Update header counts
    document.getElementById('an-time').textContent = Math.floor(this.logger.world.simTime) + 's';
    document.getElementById('an-snaps').textContent = this.logger.snapshots.length;
    document.getElementById('an-events').textContent = this.logger.events.length;

    switch (this.activeTab) {
      case 'populations': this.renderPopulations(); break;
      case 'vitals':      this.renderVitals(); break;
      case 'genes':       this.renderGenes(); break;
      case 'mortality':   this.renderMortality(); break;
      case 'foodweb':     this.renderFoodweb(); break;
      case 'generations': this.renderGenerations(); break;
      case 'phylogeny':   this.renderPhylogeny(); break;
    }
  }

  _speciesColor(name, regHint = null) {
    // Try registry first (covers derived species like Primordial-α with shifted hues)
    if (regHint?.color != null) return '#' + regHint.color.toString(16).padStart(6, '0');
    const cfg = this.configs.find(c => c.name === name);
    const c = cfg?.color ?? 0xffffff;
    return '#' + c.toString(16).padStart(6, '0');
  }

  /**
   * Union of base species + every derived lineage ever seen in any snapshot.
   * Each entry: { id, name, color, icon, isBase, parentSpeciesId, founderTick }.
   * Sorted base species first (config order), then derived in declaration order.
   */
  _allSpeciesUniverse() {
    const seen = new Map();   // id → entry
    // 1. base species in config order
    for (const cfg of this.configs) {
      seen.set(cfg.name, {
        id: cfg.name, name: cfg.name, color: cfg.color, icon: cfg.icon,
        isBase: true, parentSpeciesId: null, founderTick: 0,
      });
    }
    // 2. every derived lineage observed in any snapshot's speciesRegistry
    for (const snap of this.logger.snapshots) {
      for (const r of snap.speciesRegistry ?? []) {
        if (seen.has(r.id)) continue;
        seen.set(r.id, {
          id: r.id, name: r.name, color: r.color ?? 0xffffff,
          icon: r.icon ?? '·', isBase: false,
          parentSpeciesId: r.parentSpeciesId, founderTick: r.founderTick,
          origin: r.origin,
        });
      }
    }
    // Some snapshots strip color/icon — try to backfill from registry centroid history if missing
    // (color was always written by SpeciesRegistry._declareSpecies; this is just defence in depth)
    return [...seen.values()];
  }

  /** Looks up species stats in a snapshot, handling both base species and derived lineages. */
  _speciesStatsAt(snap, id) {
    return snap?.species?.[id] ?? snap?.lineages?.[id] ?? null;
  }

  renderPopulations() {
    const universe = this._allSpeciesUniverse();
    const series = universe.map(e => ({
      label: e.icon + ' ' + e.name,
      color: this._speciesColor(e.name, e),
      points: this.logger.snapshots.map(s => [s.t, this._speciesStatsAt(s, e.id)?.count ?? 0]),
    }));
    drawLineChart(this.canvas, series, { title: 'Population over time', yMin: 0 });
  }

  renderVitals() {
    const vital = this.activeVital;
    const universe = this._allSpeciesUniverse();
    const series = universe.map(e => ({
      label: e.icon + ' ' + e.name,
      color: this._speciesColor(e.name, e),
      points: this.logger.snapshots
        .filter(s => this._speciesStatsAt(s, e.id)?.count > 0)
        .map(s => [s.t, this._speciesStatsAt(s, e.id)[vital] ?? 0]),
    }));
    const title = `${vital.replace('avg', 'Average ')} over time`;
    drawLineChart(this.canvas, series, { title, yMin: 0 });
  }

  renderGenes() {
    const gene = this.activeGene;
    const universe = this._allSpeciesUniverse();
    const series = universe.map(e => ({
      label: e.icon + ' ' + e.name,
      color: this._speciesColor(e.name, e),
      points: this.logger.snapshots
        .filter(s => this._speciesStatsAt(s, e.id)?.genes?.[gene])
        .map(s => [s.t, this._speciesStatsAt(s, e.id).genes[gene].avg]),
    }));
    drawLineChart(this.canvas, series, { title: `Avg gene "${gene}" over time` });
  }

  renderMortality() {
    // Derived lineages don't get their own bucket in logger.totalDeaths (events are
    // hooked by config.species name). For the bar chart we still display per-base
    // species deaths but include derived lineages as separate bars whose deaths are
    // inferred from the per-period death counters in their snapshot stats.
    const universe = this._allSpeciesUniverse();
    const bars = universe.map(e => {
      // Base species: pull from cumulative totalDeaths
      if (e.isBase) {
        return { label: e.icon + ' ' + e.name, values: this.logger.totalDeaths[e.name] ?? {} };
      }
      // Derived: sum per-period deaths across all snapshots
      const acc = {};
      for (const snap of this.logger.snapshots) {
        const st = this._speciesStatsAt(snap, e.id);
        if (!st?.deathsByCauseThisPeriod) continue;
        for (const [c, n] of Object.entries(st.deathsByCauseThisPeriod)) acc[c] = (acc[c] ?? 0) + n;
      }
      return { label: e.icon + ' ' + e.name, values: acc };
    });
    drawStackedBars(this.canvas, bars, DEATH_CAUSES, { title: 'Cumulative deaths by cause' });
  }

  renderFoodweb() {
    const universe = this._allSpeciesUniverse();
    const allIds   = universe.map(e => e.id);
    // totalKillsByPair is keyed by speciesId (lineage) — each derived species gets
    // its own row/column with its own kills. Predators = any id observed as a killer.
    const seenKillers = new Set();
    for (const key of Object.keys(this.logger.totalKillsByPair)) {
      seenKillers.add(key.split('→')[0]);
    }
    const predators = seenKillers.size > 0
      ? allIds.filter(id => seenKillers.has(id))
      : allIds;
    drawMatrix(this.canvas, predators, allIds,
      (pred, prey) => this.logger.totalKillsByPair[`${pred}→${prey}`] ?? 0,
      { title: 'Predator → Prey kills (cumulative)' }
    );
  }

  renderGenerations() {
    const universe = this._allSpeciesUniverse();
    const series = universe.map(e => ({
      label: e.icon + ' ' + e.name + ' max',
      color: this._speciesColor(e.name, e),
      points: this.logger.snapshots
        .filter(s => this._speciesStatsAt(s, e.id)?.count > 0)
        .map(s => [s.t, this._speciesStatsAt(s, e.id).maxGen ?? 0]),
    }));
    drawLineChart(this.canvas, series, { title: 'Max generation over time', yMin: 0 });
  }

  // ─── PHYLOGENY ──────────────────────────────────────────────────
  /** Draws a horizontal cladogram of the species tree built from the last
   *  snapshot's speciesRegistry. Internal nodes = base species; leaves include
   *  derived lineages (ecological / cladogenesis / anagenesis). Branch x-position
   *  encodes founderTick (sim seconds), so you can see when each lineage diverged.
   *  Branches of extinct/transformed species are drawn dim.
   */
  renderPhylogeny() {
    const ctx = this.canvas.getContext('2d');
    const W = this.canvas.width, H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const last = this.logger.snapshots[this.logger.snapshots.length - 1];
    if (!last) return;
    const registry = last.speciesRegistry ?? [];
    if (registry.length === 0) {
      ctx.fillStyle = '#888'; ctx.font = '14px monospace';
      ctx.fillText('No species data yet.', 20, 30);
      return;
    }

    // Build parent → children index
    const childrenOf = new Map();
    const byId = new Map();
    for (const r of registry) {
      byId.set(r.id, r);
      const p = r.parentSpeciesId ?? '__root__';
      if (!childrenOf.has(p)) childrenOf.set(p, []);
      childrenOf.get(p).push(r);
    }
    const roots = childrenOf.get('__root__') ?? [];
    // Sort roots by config order so layout is stable
    const cfgOrder = new Map(this.configs.map((c, i) => [c.name, i]));
    roots.sort((a, b) => (cfgOrder.get(a.id) ?? 999) - (cfgOrder.get(b.id) ?? 999));

    // ── Flatten tree into rows with depth + collect founder ticks for x-axis scale ──
    const rows = [];
    let maxTick = 0;
    const visit = (entry, depth) => {
      rows.push({ entry, depth });
      maxTick = Math.max(maxTick, entry.founderTick ?? 0);
      const kids = (childrenOf.get(entry.id) ?? []).slice().sort((a, b) => a.founderTick - b.founderTick);
      for (const k of kids) visit(k, depth + 1);
    };
    for (const r of roots) visit(r, 0);
    // Include current sim time as the right edge of the timeline
    const simEnd = Math.max(maxTick, this.logger.world.simTime, 30);

    // ── Layout constants ──
    // padR sized to leave room for the n=… · origin annotation after each node
    const padL = 12, padR = 130, padT = 32, padB = 60;
    const labelW = Math.min(200, Math.floor(W * 0.42));   // left column for species labels (responsive)
    const plotL  = padL + labelW;
    const plotR  = W - padR;
    const plotW  = Math.max(40, plotR - plotL);
    const rowH   = Math.min(28, Math.max(14, Math.floor((H - padT - padB) / Math.max(1, rows.length))));

    // ── Title + time axis ──
    ctx.fillStyle = '#cfd8dc'; ctx.font = '13px monospace';
    ctx.fillText('Phylogeny — branch length = founder tick (s)', padL, 18);
    ctx.fillStyle = '#7a8a92'; ctx.font = '10px monospace';
    ctx.fillText('0s', plotL, padT - 6);
    ctx.fillText(`${Math.round(simEnd)}s`, plotR - 24, padT - 6);
    // baseline tick marks (every 25% of timeline)
    ctx.strokeStyle = '#2a3236';
    for (let q = 0; q <= 4; q++) {
      const x = plotL + (plotW * q / 4);
      ctx.beginPath(); ctx.moveTo(x, padT - 4); ctx.lineTo(x, H - padB); ctx.stroke();
    }

    // ── Compute Y positions per id ──
    const yOf = new Map();
    rows.forEach((r, i) => yOf.set(r.entry.id, padT + i * rowH + rowH / 2));

    // ── Draw parent-child connector lines (elbow joins) ──
    for (const r of rows) {
      const e = r.entry;
      const px = plotL + (plotW * Math.min(1, (e.founderTick ?? 0) / simEnd));
      const py = yOf.get(e.id);
      if (e.parentSpeciesId && byId.has(e.parentSpeciesId)) {
        const parent = byId.get(e.parentSpeciesId);
        const parentX = plotL + (plotW * Math.min(1, (parent.founderTick ?? 0) / simEnd));
        const parentY = yOf.get(parent.id);
        const color = e.alive ? hexFromInt(e.color) : '#444';
        ctx.strokeStyle = color; ctx.lineWidth = 1.5;
        // vertical from parent's y to this node's y at parent's x position
        ctx.beginPath(); ctx.moveTo(parentX, parentY); ctx.lineTo(parentX, py); ctx.stroke();
        // horizontal from parent's x to this node's x at this node's y
        ctx.beginPath(); ctx.moveTo(parentX, py);     ctx.lineTo(px, py); ctx.stroke();
      } else {
        // Root: short horizontal stem from left edge to its founder position
        const color = e.alive ? hexFromInt(e.color) : '#666';
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(plotL, py); ctx.lineTo(px, py); ctx.stroke();
      }
    }

    // ── Draw node markers + labels ──
    ctx.font = '11px monospace';
    for (const r of rows) {
      const e = r.entry;
      const px = plotL + (plotW * Math.min(1, (e.founderTick ?? 0) / simEnd));
      const py = yOf.get(e.id);
      const color = e.alive ? hexFromInt(e.color) : '#555';

      // node circle: larger if alive with members
      const radius = e.alive && e.count > 0 ? 4.5 : 2.5;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();

      // ── Left label column ──
      const indent = r.depth * 12;
      ctx.fillStyle = e.alive ? '#dfe6e9' : '#666';
      const prefix = e.origin === 'anagenesis'   ? '↦ '
                   : e.origin === 'cladogenesis' ? '⇉ '
                   : e.origin === 'ecological'   ? '◇ '
                   : '';
      const label = `${prefix}${e.icon ?? '·'} ${e.name}`;
      ctx.fillText(label.substring(0, 28), padL + indent, py + 4);

      // ── Right-side annotation (count + origin tag) ──
      ctx.fillStyle = e.alive ? '#9aa7af' : '#555';
      const tag  = e.count > 0 ? `n=${e.count}` : e.alive ? 'n=0' : 'extinct';
      const orig = e.origin ? `· ${e.origin}` : '';
      ctx.fillText(`${tag} ${orig}`, px + 8, py + 4);
    }

    // ── Legend (bottom strip, horizontal so it never overlaps the chart) ──
    ctx.fillStyle = '#7a8a92'; ctx.font = '10px monospace';
    const ly = H - padB + 18;
    ctx.fillText(
      '◇ ecological   ⇉ cladogenesis   ↦ anagenesis   · dim line = extinct',
      padL, ly,
    );
  }
}

function hexFromInt(c) {
  return '#' + ((c ?? 0xffffff) >>> 0).toString(16).padStart(6, '0').slice(-6);
}
