// Homepage agents: three cursors (Writer, Design, Data) "build" each section
// as it scrolls into view. They only decorate content that is already on the
// page (underline headings, frame cards, check numbers) and never hide or
// replace it, so a fast scroll, a screenshot or no JavaScript shows the full
// page. Each section runs once per page load. Skipped with reduced motion.

const COLORS = { Writer: '#22c55e', Design: '#ec4899', Data: '#f5c542' } as const;
type Name = keyof typeof COLORS;

const NOTES: Record<string, [string, string, string]> = {
  hero: ['reading the headline', 'framing the layout', 'checking the flow'],
  solutions: ['writing the question', 'laying out solutions', 'linking each page'],
  'selected work': ['writing the proof', 'framing case studies', 'checking the numbers'],
  industries: ['naming who we serve', 'placing industries', 'matching results'],
  'how it works': ['writing the steps', 'framing the process', 'checking the order'],
  'the problem': ['writing the problem', 'framing the calculator', 'running the math'],
  'your advisor': ['writing the intro', 'framing credentials', 'checking references'],
  contact: ['writing the close', 'placing the button', 'opening the calendar'],
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function build(host: HTMLElement) {
  const name = host.dataset.name ?? '';
  const notes = NOTES[name] ?? ['writing copy', 'framing layout', 'checking figures'];
  const made: HTMLElement[] = [];
  const hr = () => host.getBoundingClientRect();
  const rel = (r: DOMRect) => ({ x: r.left - hr().left, y: r.top - hr().top, w: r.width, h: r.height });
  const visible = (el: Element) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().width > 0;
  const W = () => hr().width;

  const agent = (n: Name, note: string) => {
    const a = document.createElement('span');
    a.className = 'agent';
    a.setAttribute('aria-hidden', 'true');
    a.innerHTML = `<svg width="13" height="13" viewBox="0 0 12 12"><path d="M0 0 L12 5 L5 6 L4 12 Z" fill="${COLORS[n]}" stroke="#000" stroke-width=".6"/></svg><b style="background:${COLORS[n]}">${n}</b><i>${note}</i>`;
    host.appendChild(a);
    made.push(a);
    return a;
  };
  // On-screen targets are kept clear of the right edge so labels stay readable;
  // entry and exit points (past the edge) are left as they are.
  const move = (a: HTMLElement, x: number, y: number) => {
    const max = W() - 110;
    const cx = x < W() ? Math.min(x, max) : x;
    a.style.transform = `translate(${cx}px, ${y}px)`;
  };
  const say = (a: HTMLElement, t: string) => { const i = a.querySelector('i'); if (i) i.textContent = t; };
  const deco = (cls: string, r: { x: number; y: number; w: number; h: number }, inner = '') => {
    const d = document.createElement('span');
    d.className = cls;
    d.setAttribute('aria-hidden', 'true');
    Object.assign(d.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: cls === 'agent-ink' ? '' : `${r.h}px` });
    d.innerHTML = inner;
    host.appendChild(d);
    made.push(d);
    return d;
  };

  // Targets, all already rendered.
  const heading = [...host.querySelectorAll<HTMLElement>('h1, h2')].find(visible);
  const frames = [...host.querySelectorAll<HTMLElement>('[data-frame], .glass')]
    .filter((el, _, all) => visible(el) && !all.some((o) => o !== el && o.contains(el)))
    .slice(0, 6);
  let figures = [...host.querySelectorAll<HTMLElement>('.node, [data-o="cy"], [data-o="hy"], p.display.text-4xl')].filter(visible);
  // No numbers: visit list items or links inside the cards, else in the section.
  if (!figures.length) {
    const inCards = frames.flatMap((f) => [...f.querySelectorAll<HTMLElement>('li, a[href], p.text-signal')]).filter(visible);
    figures = inCards.length ? inCards : [...host.querySelectorAll<HTMLElement>('li, a[href]')].filter(visible);
  }
  figures = figures.slice(0, 6);

  const jobs: Promise<void>[] = [];

  // Writer: underline each line of the main heading, left to right.
  if (heading) {
    jobs.push((async () => {
      const writer = agent('Writer', notes[0]);
      const range = document.createRange();
      range.selectNodeContents(heading);
      const lines = [...range.getClientRects()].reduce<DOMRect[]>((acc, r) => {
        const last = acc[acc.length - 1];
        if (last && Math.abs(last.top - r.top) < 4) acc[acc.length - 1] = new DOMRect(last.left, last.top, r.right - last.left, last.height);
        else if (r.width > 4) acc.push(r);
        return acc;
      }, []).slice(0, 4);
      const first = lines[0] ? rel(lines[0]) : rel(heading.getBoundingClientRect());
      move(writer, -40, first.y);
      await wait(30);
      writer.classList.add('on');
      move(writer, first.x - 6, first.y + first.h * 0.7);
      await wait(800);
      for (const r of lines) {
        const p = rel(r);
        const ink = deco('agent-ink', { x: p.x, y: p.y + p.h - 4, w: p.w, h: 3 });
        move(writer, p.x - 6, p.y + p.h * 0.7);
        await wait(40);
        writer.classList.add('glide');
        ink.style.transform = 'scaleX(1)';
        move(writer, p.x + p.w, p.y + p.h * 0.7);
        await wait(850);
        writer.classList.remove('glide');
      }
      say(writer, 'done');
    })());
  }

  // Design: drag a selection box around each card in turn.
  if (frames.length) {
    jobs.push((async () => {
      await wait(400);
      const design = agent('Design', notes[1]);
      const f0 = rel(frames[0].getBoundingClientRect());
      move(design, W() + 20, f0.y - 30);
      await wait(30);
      design.classList.add('on');
      const step = frames.length > 3 ? 450 : 700;
      for (const el of frames) {
        const f = rel(el.getBoundingClientRect());
        move(design, f.x - 8, f.y - 8);
        await wait(step * 0.6);
        const box = deco('agent-box', { x: f.x - 6, y: f.y - 6, w: f.w + 12, h: f.h + 12 }, `<span>${Math.round(f.w)} × ${Math.round(f.h)}</span>`);
        await wait(20);
        box.style.clipPath = 'inset(-24px -24px -24px -24px)';
        move(design, f.x + f.w, f.y + f.h);
        await wait(step);
      }
      say(design, 'shipped');
    })());
  }

  // Data: visit each figure (diagram node, stat, calculator result, list item).
  if (figures.length) {
    jobs.push((async () => {
      await wait(900);
      const data = agent('Data', notes[2]);
      const g0 = rel(figures[0].getBoundingClientRect());
      move(data, W() + 20, g0.y);
      await wait(30);
      data.classList.add('on');
      for (const el of figures) {
        const p = rel(el.getBoundingClientRect());
        move(data, p.x + Math.min(p.w, 220) - 10, p.y + p.h * 0.6);
        await wait(500);
        el.classList.add('agent-hit');
        setTimeout(() => el.classList.remove('agent-hit'), 800);
      }
      say(data, 'verified');
    })());
  }

  // Everyone leaves, then every trace is removed.
  Promise.all(jobs).then(async () => {
    await wait(500);
    made.filter((m) => m.classList.contains('agent')).forEach((a, i) => { move(a, W() + 40, 20 + i * 30); a.classList.remove('on'); });
    made.filter((m) => !m.classList.contains('agent')).forEach((m) => { m.style.opacity = '0'; });
    await wait(1200);
    made.forEach((m) => m.remove());
  });
}

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sections = [...document.querySelectorAll<HTMLElement>('section[data-name]')];

if (!calm && sections.length && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      // Let the fade-up settle so positions are final.
      setTimeout(() => build(e.target as HTMLElement), 450);
    });
  }, { threshold: 0.25 });
  // Wait for fonts so heading line positions are final.
  (document.fonts?.ready ?? Promise.resolve()).then(() => sections.forEach((s) => io.observe(s)));
}
