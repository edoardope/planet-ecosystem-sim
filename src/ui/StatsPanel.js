export class StatsPanel {
  constructor(speciesConfigs) {
    this.configs = speciesConfigs;
    this.list = document.getElementById('species-list');
    this._regVersion = -1;          // forces initial build
    this._registry = null;
  }

  _build(entries) {
    this.list.innerHTML = '';
    for (const e of entries) {
      const row = document.createElement('div');
      row.className = 'species-row';
      const hex = '#' + e.color.toString(16).padStart(6, '0');
      // Derived (post-speciation) species get a small ▸ marker
      const prefix = e.parentSpeciesId ? '<span class="sp-derived">▸</span>' : '';
      row.innerHTML = `
        ${prefix}<span class="sp-icon" style="color:${hex}">${e.icon}</span>
        <span class="sp-name" title="${e.parentSpeciesId ? 'derived from ' + e.parentSpeciesId : ''}">${e.name}</span>
        <span class="sp-count" id="cnt-${cssId(e.id)}">0</span>
        <span class="sp-trend flat" id="trd-${cssId(e.id)}">→</span>
      `;
      this.list.appendChild(row);
    }
  }

  update(world) {
    this._registry = world.speciesRegistry;
    if (this._registry && this._registry.version !== this._regVersion) {
      this._regVersion = this._registry.version;
      this._build(this._registry.living().sort((a, b) => b.count - a.count));
      this._trendHistory = [];     // reset trend tracking on species list change
    }

    // Track per-species count history for trend arrows
    this._trendHistory ??= [];
    const snap = {};
    for (const e of this._registry.living()) snap[e.id] = e.count;
    this._trendHistory.push(snap);
    if (this._trendHistory.length > 20) this._trendHistory.shift();

    for (const e of this._registry.living()) {
      const cntEl = document.getElementById('cnt-' + cssId(e.id));
      const trdEl = document.getElementById('trd-' + cssId(e.id));
      if (!cntEl || !trdEl) continue;
      cntEl.textContent = e.count;
      if (this._trendHistory.length >= 4) {
        const recent = this._trendHistory[this._trendHistory.length - 1][e.id] ?? 0;
        const old    = this._trendHistory[Math.max(0, this._trendHistory.length - 4)][e.id] ?? 0;
        const diff   = recent - old;
        if (diff > 0)      { trdEl.textContent = `↑${diff}`;            trdEl.className = 'sp-trend up'; }
        else if (diff < 0) { trdEl.textContent = `↓${Math.abs(diff)}`;  trdEl.className = 'sp-trend down'; }
        else               { trdEl.textContent = '→';                   trdEl.className = 'sp-trend flat'; }
      }
    }

    // Sim time
    const t = Math.floor(world.simTime);
    const mins = Math.floor(t / 60), secs = t % 60;
    document.getElementById('time-label').textContent =
      mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;

    // Day/night indicator (relative to camera view side of planet)
    const dayLen = world.dayLengthSec ?? 90;
    const dayNum = Math.floor(world.simTime / dayLen) + 1;
    const dayPhase = (world.simTime % dayLen) / dayLen;
    const isDay = dayPhase < 0.5;
    const ind = document.getElementById('day-indicator');
    ind.textContent = isDay ? '☀' : '☾';
    ind.className   = isDay ? 'day' : 'night';
    document.getElementById('day-label').textContent =
      `Day ${dayNum}` + (isDay ? '' : ' (night)');

    // Season indicator
    const seasIcon = document.getElementById('season-indicator');
    const seasLbl  = document.getElementById('season-label');
    if (seasIcon && world.seasonName) {
      seasIcon.textContent = world.seasonIcon;
      seasLbl.textContent  = world.seasonName;
    }

    // Climate aggregates (computed in World._updateFrozenState ~ every 1s)
    const cs = world.climateStats;
    if (cs) {
      document.getElementById('climate-avg').textContent     = cs.avg.toFixed(2);
      document.getElementById('climate-range').textContent   = `${cs.min.toFixed(2)}–${cs.max.toFixed(2)}`;
      document.getElementById('climate-frozen').textContent  = cs.frozenPct.toFixed(1) + '%';
    }

    // Diversity index (Shannon)
    const divEl = document.getElementById('diversity-shannon');
    if (divEl && this._registry) {
      const H = this._registry.shannonIndex();
      const N = this._registry.living().length;
      divEl.textContent = `H=${H.toFixed(2)} · ${N} species`;
    }
  }
}

// IDs may contain hyphens or non-ASCII letters (e.g. greek α/β/γ/δ/ε used as
// speciation suffixes). Replace each non-alphanumeric char with `_x{codepoint}`
// so different chars never collide on the same DOM id.
function cssId(s) {
  let out = '';
  for (const ch of String(s)) {
    if (/[a-zA-Z0-9]/.test(ch)) out += ch;
    else out += '_x' + ch.codePointAt(0).toString(16);
  }
  return out;
}
