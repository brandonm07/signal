// Dotted wave field drawn in perspective, used behind the homepage hero and
// several sections. Every <canvas data-wave> on the page gets its own field.
// data-wave-strength (0..1, default 1) dims it behind text-heavy sections, and
// data-wave-seed offsets the phase so stacked sections do not look identical.
// Static frame for reduced motion; each canvas pauses while off-screen or
// while the tab is hidden, so only what is visible costs anything.

function startWave(c: HTMLCanvasElement): void {
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const strength = Math.min(1, Math.max(0, Number(c.dataset.waveStrength ?? 1)));
  let t = Number(c.dataset.waveSeed ?? 0);
  let w = 0;
  let h = 0;
  let visible = false;
  let running = false;

  const size = () => {
    const r = devicePixelRatio || 1;
    w = c.clientWidth;
    h = c.clientHeight;
    c.width = w * r;
    c.height = h * r;
    ctx.setTransform(r, 0, 0, r, 0, 0);
  };

  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    const cols = 90;
    const rows = 34;
    for (let j = 0; j < rows; j++) {
      const z = j / rows;
      const persp = 0.35 + z * 0.9;
      for (let i = 0; i < cols; i++) {
        const x0 = (i / (cols - 1) - 0.5) * 2;
        const y = Math.sin(x0 * 3 + t + j * 0.35) * 0.5 + Math.cos(x0 * 5 - t * 0.7 + j * 0.2) * 0.25;
        const px = w / 2 + x0 * w * 0.75 * persp;
        const py = h * 0.3 + z * h * 0.75 + y * 110 * persp;
        ctx.fillStyle = `rgba(255,255,255,${(0.08 + z * 0.55) * strength})`;
        ctx.fillRect(px, py, 1.6 * persp, 1.6 * persp);
      }
    }
  };

  const loop = () => {
    if (still || !visible || document.hidden) { running = false; return; }
    draw();
    t += 0.012;
    requestAnimationFrame(loop);
  };
  const resume = () => {
    if (!running && !still && visible && !document.hidden) { running = true; requestAnimationFrame(loop); }
  };

  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    resume();
  }).observe(c);
  document.addEventListener('visibilitychange', resume);
  addEventListener('resize', () => { size(); if (still) draw(); });
  size();
  draw(); // first frame right away, and the only one with reduced motion
}

document.querySelectorAll<HTMLCanvasElement>('canvas[data-wave]').forEach(startWave);
