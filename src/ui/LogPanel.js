export class LogPanel {
  constructor(logger) {
    this.logger = logger;
    this.panel    = document.getElementById('log-panel');
    this.toggle   = document.getElementById('log-toggle');
    this.eventsEl = document.getElementById('log-events');
    this.statsEl  = document.getElementById('log-stats-pre');
    this.tabEv    = document.getElementById('log-tab-events');
    this.tabSt    = document.getElementById('log-tab-stats');
    this.activeTab = 'events';

    this.toggle.addEventListener('click', () => this._toggle());
    document.getElementById('log-close').addEventListener('click', () => this._hide());
    this.tabEv.addEventListener('click', () => this._setTab('events'));
    this.tabSt.addEventListener('click', () => this._setTab('stats'));
    document.getElementById('log-copy').addEventListener('click', () => this._copy());
    document.getElementById('log-export').addEventListener('click', () => this._export());

    this._lastEventCount = 0;
    this._refreshInterval = setInterval(() => this.refresh(), 500);
  }

  _toggle() {
    this.panel.classList.toggle('hidden');
    if (!this.panel.classList.contains('hidden')) this.refresh();
  }
  _hide() { this.panel.classList.add('hidden'); }

  _setTab(tab) {
    this.activeTab = tab;
    this.tabEv.classList.toggle('active', tab === 'events');
    this.tabSt.classList.toggle('active', tab === 'stats');
    this.eventsEl.classList.toggle('hidden', tab !== 'events');
    this.statsEl.classList.toggle('hidden',  tab !== 'stats');
    this.refresh();
  }

  refresh() {
    if (this.panel.classList.contains('hidden')) return;
    if (this.activeTab === 'events') this._renderEvents();
    else this._renderStats();
  }

  _renderEvents() {
    const recent = this.logger.events.slice(-120).reverse();
    if (recent.length === this._lastEventCount) return;
    this._lastEventCount = recent.length;
    this.eventsEl.innerHTML = recent.map(e => `
      <div class="log-entry" title="${escapeHtml(e.message)}">
        <span class="log-time">[${Math.floor(e.time)}s]</span><span class="log-type-${e.type.toLowerCase()}">${e.type}</span>${escapeHtml(e.message)}
      </div>
    `).join('');
  }

  _renderStats() {
    this.logger.recordSnapshot();
    this.statsEl.textContent = this.logger.textSummary();
  }

  async _copy() {
    this.logger.recordSnapshot();
    const summary = this.logger.textSummary();
    try {
      await navigator.clipboard.writeText(summary);
      this._flashButton('log-copy', '✓ copied');
    } catch {
      // Fallback: select text
      this._setTab('stats');
      this._flashButton('log-copy', 'see stats');
    }
  }

  _export() {
    this.logger.recordSnapshot();
    const json = this.logger.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `planet-sim-${Math.floor(this.logger.world.simTime)}s.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this._flashButton('log-export', '✓ saved');
  }

  _flashButton(id, label) {
    const b = document.getElementById(id);
    const original = b.textContent;
    b.textContent = label;
    setTimeout(() => { b.textContent = original; }, 1200);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
