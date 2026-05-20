/**
 * SpawnPanel — opens from the sim-controls "➕ Spawn" button. Lets the user
 * inject more animals into the running simulation. Useful for testing
 * scenarios (suddenly add 50 wolves and see what happens), reviving species
 * that crashed, or seeding new biomes after terraforming.
 *
 * Spawns use each species' preferred biome distribution (via `World._randomPreferredNormal`)
 * so freshly spawned creatures land where they would have at sim start.
 */
export class SpawnPanel {
  /**
   * @param {Object} opts
   * @param {World}    opts.world         live World instance to spawn into
   * @param {Array}    opts.creatureConfigs base species configs used by the sim
   */
  constructor({ world, creatureConfigs }) {
    this.world = world;
    this.configs = creatureConfigs;
    this._build();
  }

  _build() {
    let el = document.getElementById('spawn-panel');
    if (!el) {
      el = document.createElement('div');
      el.id = 'spawn-panel';
      el.className = 'modal-overlay hidden';
      el.innerHTML = `
        <div class="modal-content spawn-content">
          <div class="modal-header">
            <h3>➕ Spawn creatures</h3>
            <button class="modal-close" id="sp-close">&times;</button>
          </div>
          <div class="modal-body" id="sp-body">
            <div id="sp-list"></div>
          </div>
          <div class="modal-footer">
            <span class="hint">Spawns at the species' preferred biomes.</span>
          </div>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.el = el;
    el.querySelector('#sp-close').addEventListener('click', () => this.hide());
    el.addEventListener('click', e => { if (e.target === el) this.hide(); });
  }

  open() {
    this._renderList();
    this.el.classList.remove('hidden');
    requestAnimationFrame(() => this.el.classList.add('visible'));
  }

  hide() {
    this.el.classList.remove('visible');
    setTimeout(() => this.el.classList.add('hidden'), 200);
  }

  _renderList() {
    const list = this.el.querySelector('#sp-list');
    list.innerHTML = '';
    for (const cfg of this.configs) {
      const hex = '#' + (cfg.color ?? 0xffffff).toString(16).padStart(6, '0');
      const aliveCount = this.world._speciesCounts?.[cfg.name] ?? 0;
      const row = document.createElement('div');
      row.className = 'sp-row';
      row.innerHTML = `
        <span class="sp-row-icon" style="color:${hex}">${cfg.icon ?? '?'}</span>
        <span class="sp-row-name">${cfg.name}</span>
        <span class="sp-row-alive" title="Currently alive">${aliveCount}</span>
        <input type="number" class="sp-row-count" value="10" min="1" max="500" />
        <button class="sp-row-spawn">Spawn</button>
      `;
      const countInput = row.querySelector('.sp-row-count');
      row.querySelector('.sp-row-spawn').addEventListener('click', () => {
        const n = Math.max(1, Math.min(500, parseInt(countInput.value, 10) || 0));
        const spawned = this._spawn(cfg.name, n);
        row.querySelector('.sp-row-alive').textContent =
          (this.world._speciesCounts?.[cfg.name] ?? 0);
        // brief flash + ✓ to confirm
        const btn = row.querySelector('.sp-row-spawn');
        const prev = btn.textContent;
        btn.textContent = `✓ +${spawned}`;
        btn.classList.add('flash');
        setTimeout(() => { btn.textContent = prev; btn.classList.remove('flash'); }, 900);
      });
      list.appendChild(row);
    }
  }

  /** Spawn N animals of the given species at preferred-biome random positions.
   *  Returns how many actually spawned (might be < N if factory missing). */
  _spawn(speciesName, n) {
    const factory = this.world._speciesFactories?.[speciesName];
    if (!factory) return 0;
    let actuallySpawned = 0;
    for (let i = 0; i < n; i++) {
      const normal = this.world._randomPreferredNormal(speciesName);
      if (!normal) continue;
      this.world.addAnimal(factory(normal));
      actuallySpawned++;
    }
    return actuallySpawned;
  }
}
