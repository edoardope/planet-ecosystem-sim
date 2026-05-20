import { WorldLibrary, DEFAULT_WORLD_PARAMS } from '../persistence/WorldLibrary.js';

/**
 * WorldEditor — modal dialog for creating/editing a world.
 *
 * Form: name, seed (+ random button), 5 numeric params (sea level, mountain bias,
 * climate band, axial tilt, day length). No live planet preview in v1 — would
 * require building+disposing a planet on each parameter tweak. Could be added later.
 *
 * Used by WorldsScreen via .open(id) (null id = create new) and .onSaved callback.
 */
export class WorldEditor {
  constructor({ onSaved }) {
    this.onSaved = onSaved;
    this._build();
  }

  _build() {
    let el = document.getElementById('world-editor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'world-editor';
      el.className = 'modal-overlay hidden';
      el.innerHTML = `
        <div class="modal-content">
          <div class="modal-header">
            <h3 id="we-title">New world</h3>
            <button class="modal-close" id="we-close">×</button>
          </div>
          <div class="modal-body">
            <div class="form-row">
              <label>Name</label>
              <input type="text" id="we-name" placeholder="My world" />
            </div>
            <div class="form-row">
              <label>Seed</label>
              <div class="input-with-btn">
                <input type="number" id="we-seed" />
                <button class="ghost" id="we-rand">🎲</button>
              </div>
            </div>
            <div class="form-row" id="we-param-size"></div>
            <div class="form-row" id="we-param-relief"></div>
            <div class="form-row" id="we-param-sea"></div>
            <div class="form-row" id="we-param-mtn"></div>
            <div class="form-row" id="we-param-clim"></div>
            <div class="form-row" id="we-param-tilt"></div>
            <div class="form-row" id="we-param-day"></div>
          </div>
          <div class="modal-footer">
            <button class="ghost" id="we-cancel">Cancel</button>
            <button class="primary" id="we-save">Save</button>
          </div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#we-close').addEventListener('click', () => this.close());
    el.querySelector('#we-cancel').addEventListener('click', () => this.close());
    el.querySelector('#we-rand').addEventListener('click', () => {
      el.querySelector('#we-seed').value = Math.floor(Math.random() * 0x7fffffff);
    });
    el.querySelector('#we-save').addEventListener('click', () => this._save());
    // Click backdrop to close
    el.addEventListener('click', e => { if (e.target === el) this.close(); });
  }

  open(id = null) {
    this.editingId = id;
    let record;
    if (id) {
      record = WorldLibrary.get(id);
      this.el.querySelector('#we-title').textContent = `Edit "${record.name}"`;
    } else {
      record = WorldLibrary.newRandom('Untitled world');
      this.el.querySelector('#we-title').textContent = 'New world';
    }
    this.el.querySelector('#we-name').value = record.name;
    this.el.querySelector('#we-seed').value = record.seed;
    this._renderSliders(record.params);
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  close() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
  }

  _renderSliders(params) {
    const make = (id, label, min, max, step, value, unit = '') => {
      const el = this.el.querySelector('#' + id);
      el.innerHTML = `
        <label>${label}: <span class="val" data-for="${id}">${value.toFixed(2)}${unit}</span></label>
        <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-key="${id}" />
      `;
      const input = el.querySelector('input');
      const valEl = el.querySelector('.val');
      input.addEventListener('input', () => {
        valEl.textContent = parseFloat(input.value).toFixed(2) + unit;
      });
    };
    make('we-param-size',   'World size',     0.5,  2.0,  0.05, params.radiusMul   ?? 1.0, '×');
    make('we-param-relief', 'Terrain relief', 0.0,  2.5,  0.05, params.reliefScale ?? 1.0, '×');
    make('we-param-sea',  'Sea level',     0.25, 0.55, 0.01, params.seaLevel);
    make('we-param-mtn',  'Mountain bias', -0.2, 0.2,  0.01, params.mountainBias);
    make('we-param-clim', 'Climate warm band', 0, 1, 0.05, params.climateBand);
    make('we-param-tilt', 'Axial tilt',    0, 0.5, 0.01, params.axialTilt);
    make('we-param-day',  'Day length (s)', 30, 300, 5, params.dayLengthSec, 's');
  }

  _save() {
    const name = this.el.querySelector('#we-name').value.trim() || 'Untitled world';
    const seed = parseInt(this.el.querySelector('#we-seed').value, 10) || 1337;
    const params = {
      ...DEFAULT_WORLD_PARAMS,
      radiusMul:    parseFloat(this.el.querySelector('[data-key="we-param-size"]').value),
      reliefScale:  parseFloat(this.el.querySelector('[data-key="we-param-relief"]').value),
      seaLevel:     parseFloat(this.el.querySelector('[data-key="we-param-sea"]').value),
      mountainBias: parseFloat(this.el.querySelector('[data-key="we-param-mtn"]').value),
      climateBand:  parseFloat(this.el.querySelector('[data-key="we-param-clim"]').value),
      axialTilt:    parseFloat(this.el.querySelector('[data-key="we-param-tilt"]').value),
      dayLengthSec: parseInt(this.el.querySelector('[data-key="we-param-day"]').value, 10),
    };
    const record = {
      id: this.editingId,
      name, seed, params,
      createdAt: this.editingId ? WorldLibrary.get(this.editingId).createdAt : Date.now(),
    };
    WorldLibrary.save(record);
    this.onSaved?.(record);
    this.close();
  }
}
