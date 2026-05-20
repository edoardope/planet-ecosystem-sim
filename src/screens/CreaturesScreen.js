import { CreatureLibrary } from '../persistence/CreatureLibrary.js';
import { CreatureEditor } from './CreatureEditor.js';
import { Phenotype } from '../ecosystem/Phenotype.js';
import { Genome } from '../ecosystem/Genome.js';

/**
 * CreaturesScreen — full-screen list of all creatures (base + custom).
 *
 * Cards show icon, name, derived diet, count, badge "BASE" or "custom".
 * Actions per card: edit, clone, delete. Top bar has filter (All/Base/Custom)
 * and a "+ New creature" button. Opens CreatureEditor on edit/clone/new.
 */
export class CreaturesScreen {
  constructor({ onBack }) {
    this.onBack = onBack;
    this.filter = 'all';
    this._build();
  }

  _build() {
    let el = document.getElementById('creatures-screen');
    if (!el) {
      el = document.createElement('div');
      el.id = 'creatures-screen';
      el.className = 'screen-overlay hidden';
      el.innerHTML = `
        <div class="screen-content screen-wide">
          <div class="screen-header">
            <button class="screen-back" id="cs-back">← Back</button>
            <h2 class="screen-title">🧬 Creatures</h2>
            <div class="cs-filters">
              <button class="filter-btn active" data-f="all">All</button>
              <button class="filter-btn" data-f="base">Base</button>
              <button class="filter-btn" data-f="custom">Custom</button>
            </div>
            <button class="screen-action" id="cs-reset" title="Re-pull base species from compiled .js configs (skips user-modified records)">↻ Reset base</button>
            <button class="screen-action primary" id="cs-new">+ New creature</button>
          </div>
          <div class="screen-body" id="cs-list"></div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#cs-back').addEventListener('click', () => this.onBack?.());
    el.querySelector('#cs-new').addEventListener('click', () => this._openEditor(null));
    el.querySelector('#cs-reset').addEventListener('click', () => this._resetBaseDefaults());
    el.querySelectorAll('.filter-btn').forEach(b => {
      b.addEventListener('click', () => {
        this.filter = b.dataset.f;
        el.querySelectorAll('.filter-btn').forEach(x => x.classList.toggle('active', x === b));
        this.refresh();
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
    const list = this.el.querySelector('#cs-list');
    let records = CreatureLibrary.list();
    if (this.filter === 'base')   records = records.filter(r => r.isBase);
    if (this.filter === 'custom') records = records.filter(r => !r.isBase);
    if (records.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🦋</div>
          <p>No creatures in this view.</p>
        </div>`;
      return;
    }
    list.innerHTML = `<div class="cs-grid">${records.map(r => this._cardHtml(r)).join('')}</div>`;
    list.querySelectorAll('.cs-card').forEach(card => {
      const id = card.dataset.id;
      card.querySelector('.cs-edit').addEventListener('click', () => this._openEditor(id));
      card.querySelector('.cs-clone').addEventListener('click', () => this._openEditor(null, { cloneFrom: id }));
      card.querySelector('.cs-del')?.addEventListener('click', () => this._delete(id));
    });
  }

  _cardHtml(r) {
    // Derive dominant diet quickly
    const sample = [];
    for (let i = 0; i < 3; i++) sample.push(new Phenotype(Genome.random(r)));
    const diet = sample[0].diet;
    const hex = '#' + r.color.toString(16).padStart(6, '0');
    return `
      <div class="cs-card" data-id="${r.id}">
        <div class="cs-card-icon" style="color:${hex}">${r.icon ?? '❓'}</div>
        <div class="cs-card-body">
          <div class="cs-card-name">${escapeHtml(r.name)}</div>
          <div class="cs-card-meta">
            <span class="cs-badge ${r.isBase ? 'base' : 'custom'}">${r.isBase ? 'BASE' : 'CUSTOM'}</span>
            <span>${diet}</span>
            <span>start ${r.initialCount}</span>
          </div>
        </div>
        <div class="cs-card-actions">
          <button class="card-action cs-edit">edit</button>
          <button class="card-action cs-clone">clone</button>
          ${r.isBase ? '' : '<button class="card-action danger cs-del">×</button>'}
        </div>
      </div>`;
  }

  _delete(id) {
    const r = CreatureLibrary.get(id);
    if (!confirm(`Delete creature "${r?.name}"?`)) return;
    CreatureLibrary.delete(id);
    this.refresh();
  }

  /**
   * Force every base species record back to the current .js config values.
   * Strips the userModified flag so subsequent boots auto-resync too.
   * Custom (non-base) creatures are not touched.
   */
  _resetBaseDefaults() {
    const baseRecords = CreatureLibrary.list().filter(r => r.isBase);
    const modifiedNames = baseRecords.filter(r => r.userModified).map(r => r.name);
    let msg = `Reset all base species to compiled defaults (${baseRecords.length} species)?`;
    if (modifiedNames.length > 0) {
      msg += `\n\nThis will overwrite your edits to: ${modifiedNames.join(', ')}.`;
    }
    msg += '\n\nCustom creatures are not affected.';
    if (!confirm(msg)) return;
    CreatureLibrary.restoreBaseDefaults();
    this.refresh();
  }

  _openEditor(idOrNull, opts) {
    if (!this._editor) {
      this._editor = new CreatureEditor({
        onSaved: () => this.refresh(),
      });
    }
    this._editor.open(idOrNull, opts ?? {});
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
