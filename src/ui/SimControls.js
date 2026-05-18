export class SimControls {
  constructor(onSpeedChange) {
    this.speed = 1;
    this._cb   = onSpeedChange;

    const btnPause = document.getElementById('btn-pause');
    const btnPlay  = document.getElementById('btn-play');
    const btnFast  = document.getElementById('btn-fast');
    this._label = document.getElementById('speed-label');

    btnPause.addEventListener('click', () => this._set(0,  btnPause, [btnPlay, btnFast]));
    btnPlay .addEventListener('click', () => this._set(1,  btnPlay,  [btnPause, btnFast]));
    btnFast .addEventListener('click', () => this._set(4,  btnFast,  [btnPause, btnPlay]));

    // Start with play active
    btnPlay.classList.add('active');
  }

  _set(speed, activeBtn, others) {
    this.speed = speed;
    activeBtn.classList.add('active');
    for (const b of others) b.classList.remove('active');
    this._label.textContent = speed === 0 ? 'paused' : `×${speed}`;
    this._cb(speed);
  }
}
