import { WorldLibrary } from '../persistence/WorldLibrary.js';
import { CreatureLibrary } from '../persistence/CreatureLibrary.js';
import { SimulationLibrary } from '../persistence/SimulationLibrary.js';

/**
 * SimulationBuilder — compose a simulation: pick a world, select creatures
 * with starting counts, then start (optionally save as preset).
 *
 * onStart receives a SimulationConfig: { worldConfig, creatures: [{config, count}] }.
 */
export class SimulationBuilder {
  constructor({ onBack, onStart }) {
    this.onBack  = onBack;
    this.onStart = onStart;
    this._build();
  }

  _build() {
    let el = document.getElementById('sim-builder');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sim-builder';
      el.className = 'screen-overlay hidden';
      el.innerHTML = `
        <div class="screen-content screen-wide">
          <div class="screen-header">
            <button class="screen-back" id="sb-back">← Back</button>
            <h2 class="screen-title">▶ Compose simulation</h2>
            <button class="screen-action" id="sb-save">💾 Save as preset</button>
            <button class="screen-action primary" id="sb-start">▶ Start</button>
          </div>
          <div class="sb-body">
            <div class="sb-col">
              <h3 class="sb-section-title">WORLD</h3>
              <select id="sb-world" class="sb-select"></select>
              <h3 class="sb-section-title">CREATURES</h3>
              <div id="sb-creatures" class="sb-creature-list"></div>
            </div>
            <div class="sb-col">
              <h3 class="sb-section-title">SAVED PRESETS</h3>
              <div id="sb-presets" class="sb-preset-list"></div>

              <h3 class="sb-section-title sb-evo-toggle" id="sb-evo-toggle">
                <span id="sb-evo-arrow">▸</span> EVOLUTION PARAMETERS
              </h3>
              <div id="sb-evo-panel" class="sb-evo-panel hidden">
                <div class="sb-evo-presets">
                  <button class="sb-evo-preset" data-preset="balanced">Balanced</button>
                  <button class="sb-evo-preset" data-preset="cambrian">🦠 Cambrian</button>
                  <button class="sb-evo-preset" data-preset="frozen">Conservative</button>
                </div>
                <div class="form-row" id="sb-evo-mut"></div>
                <div class="form-row" id="sb-evo-mstr"></div>
                <div class="form-row" id="sb-evo-split"></div>
                <div class="form-row" id="sb-evo-founders"></div>
                <div class="form-row" id="sb-evo-interval"></div>
              </div>

              <h3 class="sb-section-title">SUMMARY</h3>
              <div id="sb-summary" class="sb-summary"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#sb-back').addEventListener('click', () => this.onBack?.());
    el.querySelector('#sb-start').addEventListener('click', () => this._start(false));
    el.querySelector('#sb-save').addEventListener('click', () => this._savePreset());
    el.querySelector('#sb-world').addEventListener('change', () => this._updateSummary());
    this._initEvolutionPanel();
  }

  /* ─── Evolution panel ────────────────────────────────────── */
  _initEvolutionPanel() {
    // Defaults match World.constructor + SpeciesRegistry defaults
    this.evolutionConfig = {
      mutationRate:         0.20,
      mutationStrength:     0.14,
      splitThreshold:       0.22,
      minFounders:          8,
      speciationIntervalS:  25,
    };
    this._evoExpanded = false;
    const toggle = this.el.querySelector('#sb-evo-toggle');
    const panel  = this.el.querySelector('#sb-evo-panel');
    const arrow  = this.el.querySelector('#sb-evo-arrow');
    toggle.addEventListener('click', () => {
      this._evoExpanded = !this._evoExpanded;
      panel.classList.toggle('hidden', !this._evoExpanded);
      arrow.textContent = this._evoExpanded ? '▾' : '▸';
    });
    // Slider builder
    const makeSlider = (containerId, label, min, max, step, key, fmt = v => v.toFixed(2)) => {
      const cont = this.el.querySelector('#' + containerId);
      cont.innerHTML = `
        <label>${label}: <span class="val">${fmt(this.evolutionConfig[key])}</span></label>
        <input type="range" min="${min}" max="${max}" step="${step}" value="${this.evolutionConfig[key]}" data-key="${key}" />
      `;
      const input = cont.querySelector('input');
      const valEl = cont.querySelector('.val');
      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        this.evolutionConfig[key] = v;
        valEl.textContent = fmt(v);
      });
    };
    makeSlider('sb-evo-mut',      'Mutation rate',          0.05, 0.50, 0.01, 'mutationRate');
    makeSlider('sb-evo-mstr',     'Mutation strength',      0.05, 0.40, 0.01, 'mutationStrength');
    makeSlider('sb-evo-split',    'Speciation threshold',   0.10, 0.40, 0.01, 'splitThreshold');
    makeSlider('sb-evo-founders', 'Min founders for split', 3,    20,   1,    'minFounders', v => v.toFixed(0));
    makeSlider('sb-evo-interval', 'Speciation check (s)',   5,    60,   5,    'speciationIntervalS', v => v.toFixed(0) + 's');
    // Presets
    const PRESETS = {
      balanced: { mutationRate: 0.20, mutationStrength: 0.14, splitThreshold: 0.22, minFounders: 8,  speciationIntervalS: 25 },
      cambrian: { mutationRate: 0.32, mutationStrength: 0.22, splitThreshold: 0.16, minFounders: 5,  speciationIntervalS: 15 },
      frozen:   { mutationRate: 0.10, mutationStrength: 0.08, splitThreshold: 0.28, minFounders: 12, speciationIntervalS: 40 },
    };
    this.el.querySelectorAll('.sb-evo-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = PRESETS[btn.dataset.preset];
        if (!preset) return;
        Object.assign(this.evolutionConfig, preset);
        // Refresh slider values
        for (const inp of this.el.querySelectorAll('#sb-evo-panel input[type="range"]')) {
          const k = inp.dataset.key;
          inp.value = preset[k];
          inp.dispatchEvent(new Event('input'));
        }
      });
    });
  }

  show() {
    this.refresh();
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  hide() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
  }

  refresh() {
    this._renderWorlds();
    this._renderCreatures();
    this._renderPresets();
    this._updateSummary();
  }

  _renderWorlds() {
    const sel = this.el.querySelector('#sb-world');
    const worlds = WorldLibrary.list();
    sel.innerHTML = `<option value="">🎲 Random new (seed 1337)</option>` +
      worlds.map(w => `<option value="${w.id}">${escapeHtml(w.name)} · seed ${w.seed}</option>`).join('');
  }

  _renderCreatures() {
    const list = this.el.querySelector('#sb-creatures');
    const recs = CreatureLibrary.list();
    list.innerHTML = recs.map(r => `
      <label class="sb-creature" data-id="${r.id}">
        <input type="checkbox" data-id="${r.id}" checked />
        <span class="sb-cr-icon">${r.icon ?? '❓'}</span>
        <span class="sb-cr-name">${escapeHtml(r.name)}</span>
        <input type="number" class="sb-cr-count" data-id="${r.id}" value="${r.initialCount}" min="0" max="2000" step="10" />
      </label>
    `).join('');
    list.querySelectorAll('input').forEach(i => i.addEventListener('input', () => this._updateSummary()));
  }

  _renderPresets() {
    const list = this.el.querySelector('#sb-presets');
    const presets = SimulationLibrary.list();
    if (presets.length === 0) {
      list.innerHTML = `<div class="empty-state-sm">No presets saved yet.</div>`;
      return;
    }
    list.innerHTML = presets.map(p => `
      <div class="sb-preset" data-id="${p.id}">
        <span class="sb-preset-name">${escapeHtml(p.name)}</span>
        <button class="card-action sb-load">load</button>
        <button class="card-action danger sb-del">×</button>
      </div>
    `).join('');
    list.querySelectorAll('.sb-load').forEach(b => {
      b.addEventListener('click', () => {
        const id = b.parentElement.dataset.id;
        this._loadPreset(id);
      });
    });
    list.querySelectorAll('.sb-del').forEach(b => {
      b.addEventListener('click', () => {
        const id = b.parentElement.dataset.id;
        if (confirm('Delete preset?')) {
          SimulationLibrary.delete(id);
          this._renderPresets();
        }
      });
    });
  }

  _loadPreset(id) {
    const p = SimulationLibrary.get(id);
    if (!p) return;
    const worldSel = this.el.querySelector('#sb-world');
    worldSel.value = p.worldId ?? '';
    const creatureMap = new Map((p.creatures ?? []).map(c => [c.creatureId, c.count]));
    this.el.querySelectorAll('.sb-creature').forEach(row => {
      const id = row.dataset.id;
      const checked = creatureMap.has(id);
      row.querySelector('input[type="checkbox"]').checked = checked;
      row.querySelector('.sb-cr-count').value = checked ? creatureMap.get(id) : 0;
    });
    this._updateSummary();
  }

  _gatherConfig() {
    const worldId = this.el.querySelector('#sb-world').value;
    const worldRecord = worldId ? WorldLibrary.get(worldId) : null;
    const worldConfig = worldRecord
      ? { seed: worldRecord.seed, params: worldRecord.params, name: worldRecord.name, id: worldRecord.id }
      : { seed: 1337, params: undefined, name: 'Random' };
    const creatures = [];
    this.el.querySelectorAll('.sb-creature').forEach(row => {
      const id = row.dataset.id;
      const checked = row.querySelector('input[type="checkbox"]').checked;
      if (!checked) return;
      const count = Math.max(0, parseInt(row.querySelector('.sb-cr-count').value, 10) || 0);
      if (count === 0) return;
      const rec = CreatureLibrary.get(id);
      if (!rec) return;
      creatures.push({
        creatureId: id,
        count,
        config: CreatureLibrary.toRuntimeConfig(rec),
      });
    });
    return { worldConfig, creatures, evolutionConfig: { ...this.evolutionConfig } };
  }

  _updateSummary() {
    const cfg = this._gatherConfig();
    const total = cfg.creatures.reduce((s, c) => s + c.count, 0);
    const html = `
      <div><b>World:</b> ${escapeHtml(cfg.worldConfig.name)}</div>
      <div><b>Species:</b> ${cfg.creatures.length}</div>
      <div><b>Total animals:</b> ${total}</div>
      <ul class="sb-species-breakdown">
        ${cfg.creatures.map(c => `<li>${c.config.icon} ${escapeHtml(c.config.name)} × ${c.count}</li>`).join('')}
      </ul>
    `;
    this.el.querySelector('#sb-summary').innerHTML = html;
  }

  _savePreset() {
    const name = prompt('Preset name:');
    if (!name) return;
    const cfg = this._gatherConfig();
    SimulationLibrary.save({
      name,
      worldId: cfg.worldConfig.id ?? null,
      creatures: cfg.creatures.map(c => ({ creatureId: c.creatureId, count: c.count })),
    });
    this._renderPresets();
  }

  _start(saveFirst) {
    const cfg = this._gatherConfig();
    if (cfg.creatures.length === 0) {
      alert('Select at least one creature.');
      return;
    }
    this.hide();
    this.onStart?.(cfg);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
