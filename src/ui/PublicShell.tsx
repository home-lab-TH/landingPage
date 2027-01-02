import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import '../styles/home.css';

/* Shared shell for the public (signed-out) pages: sticky nav, phone bottom nav, footer,
   and the reactive constellation hero. Every link here points at a route that exists today:
   Status -> #/services (public catalog + live up/latency), Apps and About -> sections on Home,
   Play -> the Arcade site, Owner -> sign in. */

export type NavId = 'home' | 'status' | 'play' | 'apps' | 'about' | 'owner';

const NAV: { id: NavId; label: string; href: string }[] = [
  { id: 'home', label: 'Home', href: '#/' },
  { id: 'status', label: 'Status', href: '#/services' },
  { id: 'play', label: 'Play', href: '/game/' },
  { id: 'apps', label: 'Apps', href: '#/apps' },
  { id: 'about', label: 'About', href: '#/about' },
  { id: 'owner', label: 'Owner', href: '#/login' },
];

const BOTTOM: { id: NavId | 'signin'; label: string; href: string }[] = [
  { id: 'home', label: 'Home', href: '#/' },
  { id: 'status', label: 'Status', href: '#/services' },
  { id: 'play', label: 'Play', href: '/game/' },
  { id: 'apps', label: 'Apps', href: '#/apps' },
  { id: 'signin', label: 'Sign in', href: '#/login' },
];

/* ---------- constellation: same sparse, wide field as the portfolio hero (1600 x 520) ---------- */
const POINTS: [number, number, number][] = [
  [167, 354, 1.09], [1246, 220, 1.38], [1469, 367, 1.36], [1199, 267, 0.72], [1497, 28, 1.26], [277, 13, 1.35],
  [319, 312, 0.64], [630, 385, 0.74], [852, 231, 0.97], [87, 10, 0.8], [1014, 6, 0.86], [1192, 6, 1.39],
  [82, 97, 1.3], [207, 221, 0.8], [888, 175, 1.17], [1022, 164, 0.74], [963, 10, 0.94], [28, 103, 2.1],
  [316, 13, 0.93], [682, 402, 1.0], [1154, 40, 1.25], [1034, 297, 1.32], [1056, 33, 0.99], [1436, 313, 1.31],
  [24, 34, 1.15], [425, 289, 1.32], [1398, 105, 1.33], [1428, 476, 0.57], [73, 326, 1.35], [1104, 3, 1.19],
  [787, 80, 1.19], [1535, 253, 0.71], [1310, 203, 0.74], [1451, 31, 1.18], [141, 243, 0.89], [529, 103, 1.19],
  [886, 90, 0.62], [170, 401, 0.68], [857, 182, 1.0], [431, 130, 1.22], [59, 376, 0.6], [597, 132, 0.87],
  [1379, 366, 0.95], [1312, 470, 0.95], [270, 357, 1.32], [491, 86, 0.73], [21, 214, 1.22], [525, 203, 0.66],
  [1417, 1, 1.01], [761, 96, 0.85], [547, 121, 0.59], [1079, 86, 0.82], [1142, 149, 0.56], [157, 311, 0.75],
];
const AMBER_INDEX = 17;

// Links join near neighbours only (each point to its 2 closest within 230 units), so the field reads as a calm
// constellation, not a wireframe of long crossing diagonals.
const LINES: [number, number, number, number][] = (() => {
  const seen = new Set<string>();
  const out: [number, number, number, number][] = [];
  POINTS.forEach((p, i) => {
    POINTS
      .map((q, j) => ({ j, d: Math.hypot(p[0] - q[0], p[1] - q[1]) }))
      .filter((o) => o.j !== i && o.d < 170)
      .sort((a, b) => a.d - b.d)
      .filter((o, n) => n === 0 || o.d < 120)
      .slice(0, 2)
      .forEach((o) => {
        const key = i < o.j ? `${i}-${o.j}` : `${o.j}-${i}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push([p[0], p[1], POINTS[o.j][0], POINTS[o.j][1]]);
      });
  });
  return out;
})();

const useMedia = (query: string): boolean => {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setOn(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return on;
};

/** Hero with the reactive constellation behind it.
 *  Motion: slow drift, pointer/touch parallax, one pulse when `pulse` flips to true.
 *  Off when: Pause pressed, system reduced-motion, tab hidden, hero scrolled out of view. */
export function SkyHero({ pulse, children, className = '' }: { pulse: boolean; children: ReactNode; className?: string }) {
  const heroRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const narrow = useMedia('(max-width: 720px)');
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(true);
  const [tabHidden, setTabHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const still = paused || reduced;
  const running = !still && inView && !tabHidden;

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => setInView(entries[0]?.isIntersecting ?? true));
    io.observe(hero);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const hero = heroRef.current;
    const svg = svgRef.current;
    if (!hero || !svg) return undefined;
    if (reduced) {
      svg.style.transform = '';
      return undefined;
    }
    if (!running) return undefined;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    let raf = 0;
    const aim = (e: PointerEvent) => {
      const r = hero.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * -18;
      ty = ((e.clientY - r.top) / r.height - 0.5) * -10;
    };
    const rest = () => { tx = 0; ty = 0; };
    const frame = (t: number) => {
      x += (tx - x) * 0.05;
      y += (ty - y) * 0.05;
      svg.style.transform = `translate3d(${(x + Math.sin(t * 0.00016) * 4).toFixed(2)}px, ${(y + Math.cos(t * 0.00013) * 3).toFixed(2)}px, 0) scale(1.03)`;
      raf = requestAnimationFrame(frame);
    };
    hero.addEventListener('pointermove', aim, { passive: true });
    hero.addEventListener('pointerdown', aim, { passive: true });
    hero.addEventListener('pointerleave', rest);
    hero.addEventListener('pointerup', rest);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      hero.removeEventListener('pointermove', aim);
      hero.removeEventListener('pointerdown', aim);
      hero.removeEventListener('pointerleave', rest);
      hero.removeEventListener('pointerup', rest);
    };
  }, [running, reduced]);

  // on a phone the whole field is shown smaller, so the points are drawn larger to stay visible
  const boost = narrow ? 2.6 : 1;
  const [ax, ay] = POINTS[AMBER_INDEX];

  return (
    <section ref={heroRef} className={`hx-hero ${running ? '' : 'is-still'} ${pulse ? 'is-pulse' : ''} ${className}`}>
      <div className="hx-sky" aria-hidden="true">
        <svg ref={svgRef} viewBox="0 0 1600 520" preserveAspectRatio="xMidYMid slice" focusable="false">
          <g className="hx-lines" stroke="#BEC8EB" strokeOpacity=".09" strokeWidth="1">
            {LINES.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} vectorEffect="non-scaling-stroke" />)}
          </g>
          <g className="hx-pts">
            {POINTS.map((p, i) => i === AMBER_INDEX
              ? <circle key={i} cx={p[0]} cy={p[1]} r={p[2] * boost} fill="#D9A441" fillOpacity=".95" />
              : <circle key={i} cx={p[0]} cy={p[1]} r={Math.max(p[2], 0.9) * 1.2 * boost} fill="#EDEBE6" fillOpacity={(0.5 + (i % 5) * 0.08).toFixed(2)} />)}
          </g>
          <circle className="hx-ring" cx={ax} cy={ay} r="3" fill="none" stroke="#D9A441" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
          <path d="M-10,505 C480,468 992,489 1610,468" fill="none" stroke="#D9A441" strokeWidth="1.2" strokeOpacity=".42" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <div className="hx-hero-inner">
        {children}
        <div className="hx-tools">
          <button type="button" className="hx-quiet" aria-pressed={still} disabled={reduced} onClick={() => setPaused((p) => !p)}>
            {reduced ? 'Motion off (system setting)' : paused ? 'Resume background motion' : 'Pause background motion'}
          </button>
        </div>
      </div>
    </section>
  );
}

export function PublicShell({ active, children }: { active?: NavId; children: ReactNode }) {
  const skip = (e: MouseEvent<HTMLAnchorElement>) => {
    // the site uses hash routes, so a plain #main link would change the page
    e.preventDefault();
    const el = document.getElementById('main');
    el?.scrollIntoView({ behavior: 'auto', block: 'start' });
    el?.focus({ preventScroll: true });
  };
  return (
    <div className="hx">
      <a className="hx-skip" href="#main" onClick={skip}>Skip to content</a>

      <header className="hx-nav">
        <a className="hx-brand" href="#/">AA&nbsp; Avraham Arazi<span>· homelab</span></a>
        <nav className="hx-links" aria-label="Main">
          {NAV.map((n) => (
            <a key={n.id} href={n.href} aria-current={active === n.id ? 'page' : undefined}>{n.label}</a>
          ))}
        </nav>
        <a className="hx-pill small" href="#/login">Sign in</a>
      </header>

      <main id="main" tabIndex={-1} className="hx-main">{children}</main>

      <footer className="hx-foot">
        <span>Avraham Arazi, with Jacob Tarab and Ariel Ahunov. Served from a homelab at home.</span>
        <nav aria-label="Footer">
          <a href="#/services">Status</a>
          <a href="#/minecraft">Minecraft</a>
          <a href="/portfolio/">Portfolio</a>
          <a href="https://github.com/lakylaky963" target="_blank" rel="noreferrer">GitHub</a>
          <a href="#/login">Sign in</a>
        </nav>
      </footer>

      <nav className="hx-bottom" aria-label="Quick">
        {BOTTOM.map((n) => (
          <a key={n.id} href={n.href} aria-current={active === n.id ? 'page' : undefined}>{n.label}</a>
        ))}
      </nav>
    </div>
  );
}
