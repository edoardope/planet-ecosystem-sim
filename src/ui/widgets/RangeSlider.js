/**
 * RangeSlider — double-handle slider for editing a [lo, hi] init range
 * within an absolute gene min..max axis. Used in CreatureEditor.
 *
 * Layout:
 *   ┌──────────────────────────────────────────────┐
 *   │ min ▰▰▰▱▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱ max            │
 *   │       ●━━━━━━●     (selectable band)         │
 *   │     0.85   1.05   ← live numeric             │
 *   └──────────────────────────────────────────────┘
 *
 * Usage:
 *   const slider = new RangeSlider({
 *     container, min: 0.6, max: 1.6, value: [0.85, 1.05], step: 0.01,
 *     onChange: ([lo, hi]) => { ... },
 *     format: v => v.toFixed(2),
 *   });
 *   slider.setValue([lo, hi]); slider.dispose();
 */
export class RangeSlider {
  constructor({ container, min, max, value, step = 0.01, onChange, format }) {
    this.min = min;
    this.max = max;
    this.step = step;
    this.value = [...value];
    this.onChange = onChange;
    this.format = format ?? (v => v.toFixed(2));
    this._dragging = null;
    this._build(container);
  }

  _build(container) {
    const root = document.createElement('div');
    root.className = 'rs-root';
    root.innerHTML = `
      <div class="rs-track">
        <div class="rs-axis"></div>
        <div class="rs-band"></div>
        <div class="rs-handle rs-lo" data-which="lo"></div>
        <div class="rs-handle rs-hi" data-which="hi"></div>
      </div>
      <div class="rs-labels">
        <span class="rs-min"></span>
        <span class="rs-vals"><b class="rs-lo-val"></b> – <b class="rs-hi-val"></b></span>
        <span class="rs-max"></span>
      </div>
    `;
    container.appendChild(root);
    this.root  = root;
    this.track = root.querySelector('.rs-track');
    this.band  = root.querySelector('.rs-band');
    this.handles = {
      lo: root.querySelector('.rs-lo'),
      hi: root.querySelector('.rs-hi'),
    };
    this.minLbl = root.querySelector('.rs-min');
    this.maxLbl = root.querySelector('.rs-max');
    this.loVal  = root.querySelector('.rs-lo-val');
    this.hiVal  = root.querySelector('.rs-hi-val');

    this.minLbl.textContent = this.format(this.min);
    this.maxLbl.textContent = this.format(this.max);

    // Pointer events on handles
    for (const which of ['lo', 'hi']) {
      const handle = this.handles[which];
      const onDown = (e) => {
        e.preventDefault();
        this._dragging = which;
        const onMove = (ev) => this._onDrag(ev);
        const onUp = () => {
          this._dragging = null;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup',   onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup',   onUp);
      };
      handle.addEventListener('pointerdown', onDown);
    }
    // Click on track adjusts nearest handle
    this.track.addEventListener('pointerdown', (e) => {
      if (e.target === this.handles.lo || e.target === this.handles.hi) return;
      const v = this._eventToValue(e);
      const [lo, hi] = this.value;
      const nearest = Math.abs(v - lo) < Math.abs(v - hi) ? 'lo' : 'hi';
      this._setHandle(nearest, v);
    });

    this._render();
  }

  _eventToValue(e) {
    const rect = this.track.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return this.min + t * (this.max - this.min);
  }

  _onDrag(e) {
    if (!this._dragging) return;
    const v = this._eventToValue(e);
    this._setHandle(this._dragging, v);
  }

  _setHandle(which, raw) {
    const stepped = Math.round(raw / this.step) * this.step;
    let [lo, hi] = this.value;
    if (which === 'lo') lo = Math.max(this.min, Math.min(stepped, hi));
    else                hi = Math.min(this.max, Math.max(stepped, lo));
    this.value = [lo, hi];
    this._render();
    this.onChange?.(this.value);
  }

  _render() {
    const [lo, hi] = this.value;
    const range = this.max - this.min;
    const loT = ((lo - this.min) / range) * 100;
    const hiT = ((hi - this.min) / range) * 100;
    this.handles.lo.style.left = loT + '%';
    this.handles.hi.style.left = hiT + '%';
    this.band.style.left  = loT + '%';
    this.band.style.right = (100 - hiT) + '%';
    this.loVal.textContent = this.format(lo);
    this.hiVal.textContent = this.format(hi);
  }

  setValue(v) {
    this.value = [...v];
    this._render();
  }

  dispose() {
    this.root.remove();
  }
}
