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
    this.tabs = ['populations', 'vitals', 'genes', 'mortality', 'foodweb', 'generations'];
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
    }
  }

  _speciesColor(name) {
    const cfg = this.configs.find(c => c.name === name);
    const c = cfg?.color ?? 0xffffff;
    return '#' + c.toString(16).padStart(6, '0');
  }

  renderPopulations() {
    const series = this.configs.map(cfg => ({
      label: cfg.icon + ' ' + cfg.name,
      color: this._speciesColor(cfg.name),
      points: this.logger.snapshots.map(s => [s.t, s.species[cfg.name]?.count ?? 0]),
    }));
    drawLineChart(this.canvas, series, { title: 'Population over time', yMin: 0 });
  }

  renderVitals() {
    const vital = this.activeVital;
    const series = this.configs.map(cfg => ({
      label: cfg.icon + ' ' + cfg.name,
      color: this._speciesColor(cfg.name),
      points: this.logger.snapshots
        .filter(s => s.species[cfg.name]?.count > 0)
        .map(s => [s.t, s.species[cfg.name][vital] ?? 0]),
    }));
    const title = `${vital.replace('avg', 'Average ')} over time`;
    drawLineChart(this.canvas, series, { title, yMin: 0 });
  }

  renderGenes() {
    const gene = this.activeGene;
    const series = this.configs.map(cfg => ({
      label: cfg.icon + ' ' + cfg.name,
      color: this._speciesColor(cfg.name),
      points: this.logger.snapshots
        .filter(s => s.species[cfg.name]?.genes?.[gene])
        .map(s => [s.t, s.species[cfg.name].genes[gene].avg]),
    }));
    drawLineChart(this.canvas, series, { title: `Avg gene "${gene}" over time` });
  }

  renderMortality() {
    const bars = this.configs.map(cfg => {
      const causes = this.logger.totalDeaths[cfg.name] ?? {};
      return { label: cfg.icon + ' ' + cfg.name, values: causes };
    });
    drawStackedBars(this.canvas, bars, DEATH_CAUSES, { title: 'Cumulative deaths by cause' });
  }

  renderFoodweb() {
    const allSpecies = this.configs.map(c => c.name);
    // Predators are data-driven now (no more c.prey config): any species that has at least
    // one kill recorded. Fallback to all species so the empty grid is still visible early on.
    const seenKillers = new Set();
    for (const key of Object.keys(this.logger.totalKillsByPair)) {
      seenKillers.add(key.split('→')[0]);
    }
    const predators = seenKillers.size > 0
      ? allSpecies.filter(n => seenKillers.has(n))
      : allSpecies;
    drawMatrix(this.canvas, predators, allSpecies,
      (pred, p) => this.logger.totalKillsByPair[`${pred}→${p}`] ?? 0,
      { title: 'Predator → Prey kills (cumulative)' }
    );
  }

  renderGenerations() {
    // Generations per species: line of maxGen and avgGen over time
    const series = [];
    for (const cfg of this.configs) {
      const color = this._speciesColor(cfg.name);
      series.push({
        label: cfg.icon + ' ' + cfg.name + ' max',
        color,
        points: this.logger.snapshots.filter(s => s.species[cfg.name]?.count > 0)
                  .map(s => [s.t, s.species[cfg.name].maxGen]),
      });
    }
    drawLineChart(this.canvas, series, { title: 'Max generation over time', yMin: 0 });
  }
}
