import { WorldLibrary, DEFAULT_WORLD_PARAMS } from '../persistence/WorldLibrary.js';
import { WorldEditor } from './WorldEditor.js';

/**
 * WorldsScreen — full-screen overlay listing saved worlds.
 *
 * Each world card shows name, badges with key params, and edit/delete actions.
 * Bottom bar has [+ New World] + [Back]. Opens WorldEditor as modal.
 */
export class WorldsScreen {
  constructor({ onBack }) {
    this.onBack = onBack;
    this._build();
  }

  _build() {
    let el = document.getElementById('worlds-screen');
    if (!el) {
      el = document.createElement('div');
      el.id = 'worlds-screen';
      el.className = 'screen-overlay hidden';
      el.innerHTML = `
        <div class="screen-content screen-wide">
          <div class="screen-header">
            <button class="screen-back" id="worlds-back">← Back</button>
            <h2 class="screen-title">🌍 Worlds</h2>
            <button class="screen-action primary" id="worlds-new">+ New World</button>
          </div>
          <div class="screen-body" id="worlds-list"></div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#worlds-back').addEventListener('click', () => this.onBack?.());
    el.querySelector('#worlds-new').addEventListener('click', () => this._openEditor(null));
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
    const list = this.el.querySelector('#worlds-list');
    const records = WorldLibrary.list().sort((a, b) => b.createdAt - a.createdAt);
    if (records.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🌐</div>
          <p>No worlds saved yet.</p>
          <p class="empty-hint">Click "+ New World" to generate one.</p>
        </div>`;
      return;
    }
    list.innerHTML = records.map(r => this._cardHtml(r)).join('');
    list.querySelectorAll('.world-card').forEach(card => {
      const id = card.dataset.id;
      card.querySelector('.world-edit').addEventListener('click', () => this._openEditor(id));
      card.querySelector('.world-del').addEventListener('click', () => this._delete(id));
    });
  }

  _cardHtml(r) {
    const p = r.params ?? DEFAULT_WORLD_PARAMS;
    const date = new Date(r.createdAt).toLocaleString();
    return `
      <div class="world-card" data-id="${r.id}">
        <div class="world-card-main">
          <div class="world-card-title">${escapeHtml(r.name)}</div>
          <div class="world-card-meta">
            seed <b>${r.seed}</b> ·
            sea ${p.seaLevel.toFixed(2)} ·
            mtn ${p.mountainBias >= 0 ? '+' : ''}${p.mountainBias.toFixed(2)} ·
            day ${p.dayLengthSec}s
          </div>
          <div class="world-card-date">created ${date}</div>
        </div>
        <div class="world-card-actions">
          <button class="card-action world-edit">edit</button>
          <button class="card-action danger world-del">×</button>
        </div>
      </div>`;
  }

  _delete(id) {
    const r = WorldLibrary.get(id);
    if (!confirm(`Delete world "${r?.name}"?`)) return;
    WorldLibrary.delete(id);
    this.refresh();
  }

  _openEditor(idOrNull) {
    if (!this._editor) {
      this._editor = new WorldEditor({
        onSaved: () => this.refresh(),
      });
    }
    this._editor.open(idOrNull);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
