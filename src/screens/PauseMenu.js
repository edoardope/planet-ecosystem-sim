/**
 * PauseMenu — overlay shown during RUNNING when user presses ESC.
 * Pauses sim ticks (delegated to AppState which already controls simRunner),
 * offers Resume and "Back to main menu" options.
 */
export class PauseMenu {
  constructor({ onResume, onBackToMenu }) {
    this.onResume = onResume;
    this.onBackToMenu = onBackToMenu;
    this._build();
  }

  _build() {
    let el = document.getElementById('pause-menu');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pause-menu';
      el.className = 'screen-overlay hidden';
      el.innerHTML = `
        <div class="menu-content">
          <h2 class="menu-title" style="font-size:32px">PAUSED</h2>
          <div class="menu-buttons">
            <button class="menu-btn" id="pm-resume">
              <span class="menu-btn-icon">▶</span>
              <span class="menu-btn-label">Resume</span>
              <span class="menu-btn-desc">continue the simulation</span>
            </button>
            <button class="menu-btn" id="pm-back">
              <span class="menu-btn-icon">↩</span>
              <span class="menu-btn-label">Back to main menu</span>
              <span class="menu-btn-desc">stop the simulation</span>
            </button>
          </div>
          <div class="menu-footer">Press ESC to resume</div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#pm-resume').addEventListener('click', () => this.onResume?.());
    el.querySelector('#pm-back').addEventListener('click', () => this.onBackToMenu?.());
  }

  show() {
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  hide() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
  }
}
