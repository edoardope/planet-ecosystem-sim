import { CreatureLibrary } from '../persistence/CreatureLibrary.js';
import { GENES, GENE_KEYS, GENE_CATEGORIES } from '../ecosystem/GeneDefs.js';
import { BIOME, BIOME_NAMES } from '../constants.js';
import { RangeSlider } from '../ui/widgets/RangeSlider.js';
import { PhenotypePreview } from '../ui/widgets/PhenotypePreview.js';
import { newId } from '../persistence/Storage.js';

const ANIMAL_EMOJI = [
  '🐇','🦌','🐺','🐻','🦅','🐟','🐬','🦈',
  '🦁','🐯','🐮','🐷','🐭','🐹','🐨','🐼',
  '🦊','🦝','🦡','🐗','🦘','🦒','🦓','🦬',
  '🦏','🦛','🐪','🦙','🐫','🦣','🐘','🦫',
  '🦦','🦥','🦔','🦌','🦃','🦆','🦢','🦩',
  '🦤','🦜','🦚','🦉','🦇','🦅','🐦','🐧',
  '🐢','🦎','🐍','🦂','🕷','🦞','🦀','🐙',
  '🦑','🐡','🐠','🐳','🐋','🪼','🦭','🐊',
];

const ALL_BIOMES = Object.values(BIOME);

/**
 * CreatureEditor — full-screen 3-column editor for a creature record.
 *
 * Left: identity (name, icon, color, count, preferred biomes, save/cancel)
 * Center: gene grid grouped by category, each gene = double-handle RangeSlider
 * Right: live PhenotypePreview that resamples on every change
 */
export class CreatureEditor {
  constructor({ onSaved, onCancel }) {
    this.onSaved  = onSaved;
    this.onCancel = onCancel;
    this.editingRecord = null;
    this.draft = null;            // working copy of the record
    this.sliders = {};            // gene key → RangeSlider
    this._build();
  }

  _build() {
    let el = document.getElementById('creature-editor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'creature-editor';
      el.className = 'screen-overlay hidden';
      el.innerHTML = `
        <div class="screen-content ce-content">
          <div class="screen-header">
            <button class="screen-back" id="ce-cancel">← Cancel</button>
            <h2 class="screen-title" id="ce-title">Creature editor</h2>
            <button class="screen-action" id="ce-save-as">Save as new</button>
            <button class="screen-action primary" id="ce-save">Save</button>
          </div>
          <div class="ce-body">
            <div class="ce-col ce-col-left">
              <div class="form-row"><label>Name</label>
                <input type="text" id="ce-name" /></div>
              <div class="form-row"><label>Icon</label>
                <div id="ce-icon-grid" class="icon-grid"></div></div>
              <div class="form-row"><label>Base color</label>
                <input type="color" id="ce-color" /></div>
              <div class="form-row"><label>Initial count</label>
                <input type="number" id="ce-count" min="0" max="2000" step="10" /></div>
              <div class="form-row"><label>Preferred biomes</label>
                <div id="ce-biomes" class="biome-grid"></div></div>
            </div>
            <div class="ce-col ce-col-center">
              <div class="ce-genes-grid" id="ce-genes"></div>
            </div>
            <div class="ce-col ce-col-right" id="ce-preview"></div>
          </div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    this.el.querySelector('#ce-cancel').addEventListener('click', () => this._cancel());
    this.el.querySelector('#ce-save').addEventListener('click', () => this._save(false));
    this.el.querySelector('#ce-save-as').addEventListener('click', () => this._save(true));
    this.preview = new PhenotypePreview(this.el.querySelector('#ce-preview'));
  }

  open(recordId = null, { cloneFrom = null } = {}) {
    // Determine starting record
    if (recordId) {
      this.editingRecord = CreatureLibrary.get(recordId);
      this.draft = JSON.parse(JSON.stringify(this.editingRecord));
    } else if (cloneFrom) {
      const src = CreatureLibrary.get(cloneFrom);
      this.editingRecord = null;
      this.draft = JSON.parse(JSON.stringify(src));
      this.draft.id = null;
      this.draft.isBase = false;
      this.draft.parentBaseId = src.id;
      this.draft.name = src.name + ' (copy)';
    } else {
      // brand-new from scratch — use neutral defaults
      this.editingRecord = null;
      this.draft = {
        id: null,
        name: 'New creature',
        icon: '❓',
        color: 0x888888,
        initialCount: 50,
        preferredBiomes: [BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS],
        flightAltitude: 0,
        geneInit: {},
        isBase: false,
        parentBaseId: null,
      };
    }
    this._renderIdentity();
    this._renderIcons();
    this._renderBiomes();
    this._renderGenes();
    this._updatePreview();
    const title = this.editingRecord
      ? (this.draft.isBase ? `Edit BASE: ${this.draft.name}` : `Edit ${this.draft.name}`)
      : (cloneFrom ? 'New (cloned)' : 'New creature');
    this.el.querySelector('#ce-title').textContent = title;
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  close() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
    // Dispose sliders to avoid stale references
    for (const s of Object.values(this.sliders)) s.dispose?.();
    this.sliders = {};
    this.el.querySelector('#ce-genes').innerHTML = '';
  }

  _cancel() { this.close(); this.onCancel?.(); }

  _renderIdentity() {
    this.el.querySelector('#ce-name').value  = this.draft.name;
    this.el.querySelector('#ce-color').value = '#' + this.draft.color.toString(16).padStart(6, '0');
    this.el.querySelector('#ce-count').value = this.draft.initialCount;
    this.el.querySelector('#ce-name').oninput  = (e) => { this.draft.name = e.target.value; };
    this.el.querySelector('#ce-color').oninput = (e) => { this.draft.color = parseInt(e.target.value.slice(1), 16); };
    this.el.querySelector('#ce-count').oninput = (e) => { this.draft.initialCount = Math.max(0, parseInt(e.target.value, 10) || 0); };
  }

  _renderIcons() {
    const grid = this.el.querySelector('#ce-icon-grid');
    grid.innerHTML = '';
    for (const emoji of ANIMAL_EMOJI) {
      const btn = document.createElement('button');
      btn.className = 'icon-btn' + (emoji === this.draft.icon ? ' active' : '');
      btn.textContent = emoji;
      btn.addEventListener('click', () => {
        this.draft.icon = emoji;
        grid.querySelectorAll('.icon-btn').forEach(b => b.classList.toggle('active', b.textContent === emoji));
      });
      grid.appendChild(btn);
    }
  }

  _renderBiomes() {
    const grid = this.el.querySelector('#ce-biomes');
    grid.innerHTML = '';
    for (const biome of ALL_BIOMES) {
      const checked = this.draft.preferredBiomes.includes(biome);
      const label = document.createElement('label');
      label.className = 'biome-chk';
      label.innerHTML = `<input type="checkbox" ${checked ? 'checked' : ''} />
                         <span>${BIOME_NAMES[biome] ?? biome}</span>`;
      label.querySelector('input').addEventListener('change', e => {
        const list = new Set(this.draft.preferredBiomes);
        if (e.target.checked) list.add(biome); else list.delete(biome);
        this.draft.preferredBiomes = [...list];
        this._updatePreview();
      });
      grid.appendChild(label);
    }
  }

  _renderGenes() {
    const container = this.el.querySelector('#ce-genes');
    container.innerHTML = '';
    // Group genes by category
    const byCat = {};
    for (const k of GENE_KEYS) {
      const def = GENES[k];
      (byCat[def.cat] ??= []).push(k);
    }
    for (const [catKey, catDef] of Object.entries(GENE_CATEGORIES)) {
      const keys = byCat[catKey];
      if (!keys || keys.length === 0) continue;
      const section = document.createElement('div');
      section.className = 'ce-cat';
      section.innerHTML = `<div class="ce-cat-header" style="color:${catDef.color}">${catDef.label}</div>`;
      for (const k of keys) {
        const def = GENES[k];
        const row = document.createElement('div');
        row.className = 'ce-gene';
        const init = this.draft.geneInit[k] ?? def.init;
        const fmt = def.fmt === 'pct' ? (v => (v * 100).toFixed(0) + '%')
                  : def.fmt === 'unit' ? (v => v.toFixed(2))
                  : (v => Number(v).toFixed(2));
        row.innerHTML = `
          <div class="ce-gene-head">
            <span class="ce-gene-name" title="${escapeHtml(def.desc)}">${k}</span>
          </div>
          <div class="ce-slider-host"></div>
        `;
        section.appendChild(row);
        const slider = new RangeSlider({
          container: row.querySelector('.ce-slider-host'),
          min: def.min, max: def.max, value: init, step: (def.max - def.min) / 100,
          format: fmt,
          onChange: ([lo, hi]) => {
            this.draft.geneInit[k] = [lo, hi];
            this._updatePreview();
          },
        });
        this.sliders[k] = slider;
      }
      container.appendChild(section);
    }
  }

  _updatePreview() {
    const cfg = CreatureLibrary.toRuntimeConfig(this.draft);
    this.preview.update(cfg);
  }

  _save(asNew) {
    // Validate
    if (!this.draft.name.trim()) {
      alert('Name required');
      return;
    }
    let record;
    if (asNew || !this.editingRecord) {
      record = { ...this.draft, id: null, isBase: false, parentBaseId: this.draft.parentBaseId };
      if (asNew && this.editingRecord) {
        record.parentBaseId = this.editingRecord.id;
        if (record.name === this.editingRecord.name) record.name += ' (modified)';
      }
    } else {
      // Overwriting an existing record
      if (this.editingRecord.isBase) {
        if (!confirm(`You're overwriting BASE species "${this.editingRecord.name}". Continue?`)) return;
      }
      record = { ...this.draft, id: this.editingRecord.id, isBase: this.editingRecord.isBase };
    }
    // Mark as user-modified so the auto-resync in CreatureLibrary.ensureSeeded()
    // won't overwrite this record next boot when its .js config hash changes.
    record.userModified = true;
    const saved = CreatureLibrary.save(record);
    this.close();
    this.onSaved?.(saved);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
