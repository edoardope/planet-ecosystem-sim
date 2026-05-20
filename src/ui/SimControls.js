// Encoding: positive values are normal speed multipliers, 0 = pause,
// negative values are HEADLESS mode targets. -1 means "as fast as the
// browser can drain ticks" (no target cap, just per-frame time budget).
// Other negatives = headless with that target multiplier, e.g. -16 = HL×16.
export const HEADLESS_SPEED     = -1;        // legacy alias: unlimited HL
export const HEADLESS_SPEED_MAX = -1;
const HEADLESS_LEVELS = [-8, -16, -32, -1];  // cycle on repeated HL clicks

export function isHeadlessSpeed(s) { return s < 0; }
export function headlessTarget(s) {
  // Convert the negative speed encoding into a numeric target multiplier.
  // -1 (MAX) → Infinity ("drain everything you can"); -N → N.
  return s === HEADLESS_SPEED_MAX ? Infinity : -s;
}

export class SimControls {
  constructor(onSpeedChange) {
    this.speed = 1;
    this._cb   = onSpeedChange;
    this._hlIdx = 0;   // index into HEADLESS_LEVELS — bumps on repeated HL click

    const btnPause    = document.getElementById('btn-pause');
    const btnPlay     = document.getElementById('btn-play');
    const btnFast     = document.getElementById('btn-fast');
    const btnHeadless = document.getElementById('btn-headless');
    this._label    = document.getElementById('speed-label');
    this._btnHL    = btnHeadless;

    const allBtns = [btnPause, btnPlay, btnFast, btnHeadless].filter(Boolean);
    btnPause.addEventListener('click', () => { this._hlIdx = 0; this._set(0, btnPause, allBtns); });
    btnPlay .addEventListener('click', () => { this._hlIdx = 0; this._set(1, btnPlay,  allBtns); });
    btnFast .addEventListener('click', () => { this._hlIdx = 0; this._set(4, btnFast,  allBtns); });
    btnHeadless?.addEventListener('click', () => {
      // If we're already in headless, advance to the next preset; otherwise start at HL×8
      if (isHeadlessSpeed(this.speed)) {
        this._hlIdx = (this._hlIdx + 1) % HEADLESS_LEVELS.length;
      } else {
        this._hlIdx = 0;
      }
      this._set(HEADLESS_LEVELS[this._hlIdx], btnHeadless, allBtns);
    });

    btnPlay.classList.add('active');
  }

  _set(speed, activeBtn, all) {
    this.speed = speed;
    for (const b of all) b.classList.toggle('active', b === activeBtn);
    this._label.textContent =
      speed === 0                       ? 'paused' :
      speed === HEADLESS_SPEED_MAX      ? 'HL ×MAX' :
      isHeadlessSpeed(speed)            ? `HL ×${headlessTarget(speed)}` :
                                          `×${speed}`;
    // HL button label reflects current preset so user sees what's next
    if (this._btnHL) {
      const nextIdx = isHeadlessSpeed(speed)
        ? (this._hlIdx + 1) % HEADLESS_LEVELS.length
        : 0;
      const nextSpd = HEADLESS_LEVELS[nextIdx];
      const next = nextSpd === HEADLESS_SPEED_MAX ? 'MAX' : `×${-nextSpd}`;
      this._btnHL.textContent = isHeadlessSpeed(speed) ? `🚀 ${next}` : '🚀 HL';
    }
    this._cb(speed);
  }

  // SimRunner calls this each second with the achieved tick rate (Hz),
  // so the label shows "HL ×16 · 42Hz" — telemetry confirming actual throughput.
  setAchievedHz(hz) {
    if (!isHeadlessSpeed(this.speed)) return;
    const base =
      this.speed === HEADLESS_SPEED_MAX ? 'HL ×MAX' : `HL ×${headlessTarget(this.speed)}`;
    this._label.textContent = `${base} · ${hz.toFixed(0)}Hz`;
  }
}
