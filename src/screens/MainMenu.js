/**
 * MainMenu — full-screen overlay with the 3 primary buttons.
 *
 * Owns its DOM (created on first show). Calls back to AppState via onSelect(target).
 * Targets: 'worlds' | 'creatures' | 'simulations'.
 *
 * The 3D scene keeps rendering underneath; this overlay only handles its own visibility.
 */
export class MainMenu {
  constructor({ onSelect }) {
    this.onSelect = onSelect;
    this.el = document.getElementById('main-menu');
    if (!this.el) {
      this._build();
    } else {
      this._wire();
    }
  }

  _build() {
    const el = document.createElement('div');
    el.id = 'main-menu';
    el.className = 'screen-overlay hidden';
    el.innerHTML = `
      <div class="menu-content">
        <h1 class="menu-title">PLANET<br>ECOSYSTEM&nbsp;SIM</h1>
        <p class="menu-sub">Design worlds, breed creatures, run experiments.</p>
        <div class="menu-buttons">
          <button class="menu-btn" data-target="worlds">
            <span class="menu-btn-icon">🌍</span>
            <span class="menu-btn-label">Worlds</span>
            <span class="menu-btn-desc">generate &amp; save planets</span>
          </button>
          <button class="menu-btn" data-target="creatures">
            <span class="menu-btn-icon">🧬</span>
            <span class="menu-btn-label">Creatures</span>
            <span class="menu-btn-desc">edit genomes &amp; species</span>
          </button>
          <button class="menu-btn" data-target="simulations">
            <span class="menu-btn-icon">▶</span>
            <span class="menu-btn-label">Simulations</span>
            <span class="menu-btn-desc">compose &amp; launch a run</span>
          </button>
        </div>
        <div class="menu-footer">v1 · localStorage saves</div>
      </div>
    `;
    document.body.appendChild(el);
    this.el = el;
    this._wire();
  }

  _wire() {
    this.el.querySelectorAll('.menu-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.target;
        this.onSelect?.(target);
      });
    });
  }

  show() {
    this.el.classList.remove('hidden');
    // micro-delay then fade-in via CSS transition
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  hide() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
  }
}
