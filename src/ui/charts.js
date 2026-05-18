// Lightweight Canvas chart helpers — line, bar, matrix. No external library.

const COL_GRID  = 'rgba(255,255,255,0.06)';
const COL_AXIS  = 'rgba(255,255,255,0.25)';
const COL_LABEL = '#888';
const COL_TITLE = '#ddd';

export function drawLineChart(canvas, series, opts = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.0)';
  ctx.fillRect(0, 0, W, H);

  const padL = 56, padR = 130, padT = 36, padB = 40;
  const pw = Math.max(50, W - padL - padR);
  const ph = Math.max(50, H - padT - padB);

  if (opts.title) {
    ctx.fillStyle = COL_TITLE;
    ctx.font = 'bold 13px Courier New, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.title, W / 2, 20);
  }

  if (!series.length || series.every(s => !s.points.length)) {
    ctx.fillStyle = COL_LABEL;
    ctx.font = '12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('(no data yet)', W / 2, H / 2);
    return;
  }

  // Compute ranges
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const s of series) for (const p of s.points) {
    if (p[0] < xMin) xMin = p[0];
    if (p[0] > xMax) xMax = p[0];
    if (p[1] < yMin) yMin = p[1];
    if (p[1] > yMax) yMax = p[1];
  }
  if (opts.yMin !== undefined) yMin = opts.yMin;
  if (opts.yMax !== undefined) yMax = opts.yMax;
  if (yMin === yMax) { yMax = yMin + 1; }
  if (xMin === xMax) { xMax = xMin + 1; }

  // Grid + Y labels
  ctx.strokeStyle = COL_GRID;
  ctx.lineWidth = 1;
  ctx.fillStyle = COL_LABEL;
  ctx.font = '10px monospace';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 5; i++) {
    const y = padT + (ph * i) / 5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + pw, y);
    ctx.stroke();
    const v = yMax - (yMax - yMin) * (i / 5);
    ctx.fillText(formatNum(v), padL - 6, y + 3);
  }

  // X labels
  ctx.textAlign = 'center';
  for (let i = 0; i <= 5; i++) {
    const x = padL + (pw * i) / 5;
    const v = xMin + (xMax - xMin) * (i / 5);
    ctx.fillText(Math.floor(v) + 's', x, padT + ph + 16);
  }

  // Axes
  ctx.strokeStyle = COL_AXIS;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + ph);
  ctx.lineTo(padL + pw, padT + ph);
  ctx.stroke();

  // Plot series
  for (const s of series) {
    if (!s.points.length) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (const [x, y] of s.points) {
      const px = padL + ((x - xMin) / (xMax - xMin)) * pw;
      const py = padT + ph - ((y - yMin) / (yMax - yMin)) * ph;
      if (!started) { ctx.moveTo(px, py); started = true; }
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Legend (top-right)
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  let ly = padT + 4;
  for (const s of series) {
    ctx.fillStyle = s.color;
    ctx.fillRect(padL + pw + 10, ly, 12, 12);
    ctx.fillStyle = '#ddd';
    ctx.fillText(s.label, padL + pw + 26, ly + 10);
    if (s.points.length) {
      ctx.fillStyle = '#888';
      const last = s.points[s.points.length - 1][1];
      ctx.fillText(formatNum(last), padL + pw + 26, ly + 22);
    }
    ly += 30;
  }
}

export function drawStackedBars(canvas, bars, categories, opts = {}) {
  // bars = [{label, values: {cat1: n, cat2: n}}]
  // categories = [{key, color, label}]
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const padL = 80, padR = 140, padT = 36, padB = 30;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  if (opts.title) {
    ctx.fillStyle = COL_TITLE;
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.title, W / 2, 20);
  }

  if (!bars.length) {
    ctx.fillStyle = COL_LABEL;
    ctx.font = '12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('(no data yet)', W / 2, H / 2);
    return;
  }

  // Find max total
  let maxTotal = 0;
  for (const b of bars) {
    let t = 0;
    for (const c of categories) t += b.values[c.key] ?? 0;
    if (t > maxTotal) maxTotal = t;
  }
  if (maxTotal === 0) maxTotal = 1;

  const barH = Math.max(8, Math.min(36, ph / (bars.length * 1.6)));
  const gap  = barH * 0.6;
  const totalH = bars.length * (barH + gap);
  const startY = padT + (ph - totalH) / 2;

  // Y labels (species) + bars
  ctx.font = '11px monospace';
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const y = startY + i * (barH + gap);
    ctx.fillStyle = '#ccc';
    ctx.textAlign = 'right';
    ctx.fillText(b.label, padL - 8, y + barH * 0.68);

    let x = padL;
    let total = 0;
    for (const c of categories) {
      const v = b.values[c.key] ?? 0;
      if (v === 0) continue;
      const w = (v / maxTotal) * pw;
      ctx.fillStyle = c.color;
      ctx.fillRect(x, y, w, barH);
      x += w;
      total += v;
    }
    ctx.fillStyle = '#888';
    ctx.textAlign = 'left';
    ctx.fillText(total.toString(), x + 6, y + barH * 0.68);
  }

  // Legend
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  let ly = padT + 4;
  for (const c of categories) {
    ctx.fillStyle = c.color;
    ctx.fillRect(padL + pw + 18, ly, 12, 12);
    ctx.fillStyle = '#ddd';
    ctx.fillText(c.label, padL + pw + 34, ly + 10);
    ly += 18;
  }
}

export function drawMatrix(canvas, rowLabels, colLabels, getValue, opts = {}) {
  // Cell color intensity proportional to value
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const padL = 90, padT = 80, padR = 30, padB = 20;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  if (opts.title) {
    ctx.fillStyle = COL_TITLE;
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.title, W / 2, 20);
  }

  if (rowLabels.length === 0 || colLabels.length === 0) {
    ctx.fillStyle = COL_LABEL;
    ctx.font = '12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('(no data)', W / 2, H / 2);
    return;
  }

  const cellW = pw / colLabels.length;
  const cellH = ph / rowLabels.length;

  // Find max for normalization
  let maxV = 0;
  for (const r of rowLabels) for (const c of colLabels) {
    const v = getValue(r, c);
    if (v > maxV) maxV = v;
  }
  if (maxV === 0) maxV = 1;

  // Header row (col labels — prey)
  ctx.fillStyle = '#aaa';
  ctx.font = '11px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('PREY ↓', padL + pw / 2, 42);
  for (let c = 0; c < colLabels.length; c++) {
    const x = padL + c * cellW + cellW / 2;
    ctx.fillText(colLabels[c], x, padT - 8);
  }
  // Row labels (predator)
  ctx.save();
  ctx.translate(40, padT + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('PREDATOR →', 0, 0);
  ctx.restore();
  for (let r = 0; r < rowLabels.length; r++) {
    const y = padT + r * cellH + cellH / 2;
    ctx.textAlign = 'right';
    ctx.fillText(rowLabels[r], padL - 6, y + 4);
  }

  // Cells
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px monospace';
  for (let r = 0; r < rowLabels.length; r++) {
    for (let c = 0; c < colLabels.length; c++) {
      const v = getValue(rowLabels[r], colLabels[c]);
      const x = padL + c * cellW;
      const y = padT + r * cellH;
      const alpha = Math.sqrt(v / maxV);
      ctx.fillStyle = `rgba(220, 80, 80, ${0.15 + alpha * 0.7})`;
      ctx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.strokeRect(x + 2, y + 2, cellW - 4, cellH - 4);
      if (v > 0) {
        ctx.fillStyle = '#fff';
        ctx.fillText(v.toString(), x + cellW / 2, y + cellH / 2 + 5);
      }
    }
  }
}

function formatNum(v) {
  if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1) + 'k';
  if (Math.abs(v) >= 10)   return v.toFixed(0);
  if (Math.abs(v) >= 1)    return v.toFixed(1);
  return v.toFixed(2);
}
