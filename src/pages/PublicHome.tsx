import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { bytes, copyText, duration, formatAgo, pct, usePoll } from '../lib';
import type { HomelabNode, MinecraftData, NodesData, Stats } from '../lib';

const WHOAMI_TEXT = 'Avraham Arazi — self-hosted homelab with friends Jacob Tarab & Ariel Ahunov.';
const DEFAULT_MC_ADDRESS = 'mc2.avrahamarazi.com';

const FALLBACK_NODES: Pick<HomelabNode, 'id' | 'name'>[] = [
  { id: 'server', name: 'server' },
  { id: 'pve2', name: 'pve2' },
  { id: 'pve3', name: 'pve3' },
];

const PUBLIC_NODE_SPECS: Record<string, string> = {
  server: 'PVE 9.2 · i5-10400 · 16 GB · Web apps, DB & agents.',
  pve2: 'PVE 9.2 · i7-1165G7 · 16 GB · Vanilla Paper Minecraft.',
  pve3: 'PVE 9.3 · i7-14700 · 16 GB · Local Ollama AI, QA & /holo/.',
};

type ProgramLink = {
  kind: 'link';
  idx: string;
  id: string;
  title: string;
  desc: string;
  href: string;
  pathLabel: string;
  icon: ReactNode;
};

type ProgramCopy = {
  kind: 'copy';
  idx: string;
  id: string;
  title: string;
  desc: string;
  copyValue: string;
  icon: ReactNode;
};

type ProgramItem = ProgramLink | ProgramCopy;

const ProgramIcon = ({ children }: { children: ReactNode }) => (
  <svg
    className="at-menu-icon"
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

const ICON_GAME = (
  <ProgramIcon>
    <rect x="2" y="6" width="20" height="12" rx="3" />
    <path d="M6 12h4" />
    <path d="M8 10v4" />
    <circle cx="15.5" cy="11" r="0.9" fill="currentColor" />
    <circle cx="17.5" cy="13" r="0.9" fill="currentColor" />
  </ProgramIcon>
);
const ICON_PORTFOLIO = (
  <ProgramIcon>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 8h8" />
    <path d="M8 12h8" />
    <path d="M8 16h5" />
  </ProgramIcon>
);
const ICON_NEWS = (
  <ProgramIcon>
    <path d="M4 6h16v12H4z" />
    <path d="M8 10h8" />
    <path d="M8 14h5" />
  </ProgramIcon>
);
const ICON_CODEZI = (
  <ProgramIcon>
    <polygon points="12 3 21 8.5 21 15.5 12 21 3 15.5 3 8.5" />
    <path d="M12 12 21 8.5" />
    <path d="M12 12v9" />
    <path d="M12 12 3 8.5" />
  </ProgramIcon>
);
const ICON_MINECRAFT = (
  <ProgramIcon>
    <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
    <path d="M4 7.5 12 12l8-4.5" />
    <path d="M12 12v9" />
  </ProgramIcon>
);
const ICON_HOLO = (
  <ProgramIcon>
    <path d="M12 3 3 9l9 6 9-6-9-6Z" />
    <path d="m3 15 9 6 9-6" />
  </ProgramIcon>
);

const publicNodeSpec = (node: Pick<HomelabNode, 'id' | 'specs'>): string =>
  PUBLIC_NODE_SPECS[node.id] ?? (node.specs || 'Proxmox VE host.');

const backupTimeSummary = (schedule?: string): string => {
  const match = schedule?.match(/\b(\d{2}:\d{2})\b/);
  return match ? `Daily ${match[1]} · world & lab` : 'Daily 04:15 · world & lab';
};

export default function PublicHome({
  stats,
  statsError,
}: {
  stats: Stats | null;
  statsError: { code: number; message: string } | null;
}) {
  const { data: nodesData, error: nodesError } = usePoll<NodesData>('./api/nodes', 15000);
  const { data: mcData, error: mcError } = usePoll<MinecraftData>('./api/minecraft', 10000);

  const [typed, setTyped] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return WHOAMI_TEXT;
    }
    return '';
  });
  const [activeIdx, setActiveIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const menuRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTyped(WHOAMI_TEXT);
      return undefined;
    }
    let idx = 0;
    let timer = 0;
    const tick = () => {
      idx += 1;
      setTyped(WHOAMI_TEXT.slice(0, idx));
      if (idx < WHOAMI_TEXT.length) {
        timer = window.setTimeout(tick, 18);
      }
    };
    timer = window.setTimeout(tick, 18);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const mcServer = mcData?.servers[0] ?? null;
  const mcJoin = mcServer?.joinAddress || DEFAULT_MC_ADDRESS;

  const programs = useMemo<ProgramItem[]>(() => {
    const mcDesc = mcServer
      ? mcServer.online
        ? `Vanilla Paper on pve2 · ${mcServer.players.online}/${mcServer.players.max} online (${mcJoin}).`
        : `Vanilla Paper on pve2 · offline (${mcJoin}).`
      : `Vanilla Paper on pve2 · ${mcJoin}.`;

    return [
      {
        kind: 'link',
        idx: '01',
        id: 'game',
        title: 'Arcade 2077',
        desc: '8 cyberpunk games, Homelab Defender & WILDCARD multiplayer.',
        href: '/game/',
        pathLabel: '/game/',
        icon: ICON_GAME,
      },
      {
        kind: 'link',
        idx: '02',
        id: 'portfolio',
        title: 'Portfolio',
        desc: "Avraham's personal site in EN / HE with live server stats.",
        href: '/portfolio/',
        pathLabel: '/portfolio/',
        icon: ICON_PORTFOLIO,
      },
      {
        kind: 'link',
        idx: '03',
        id: 'news',
        title: 'News Reader',
        desc: 'Fast local RSS news reader stored in MongoDB.',
        href: '/news/',
        pathLabel: '/news/',
        icon: ICON_NEWS,
      },
      {
        kind: 'link',
        idx: '04',
        id: 'codezi',
        title: 'CodeZi',
        desc: 'Real-time poker, group games, and shared leaderboards.',
        href: '/codezi/',
        pathLabel: '/codezi/',
        icon: ICON_CODEZI,
      },
      {
        kind: 'copy',
        idx: '05',
        id: 'minecraft',
        title: 'Minecraft Realm',
        desc: mcDesc,
        copyValue: mcJoin,
        icon: ICON_MINECRAFT,
      },
      {
        kind: 'link',
        idx: '06',
        id: 'holo',
        title: 'FOLD // HOLO',
        desc: 'Head-tracked corner hologram built for foldable phones.',
        href: '/holo/',
        pathLabel: '/holo/',
        icon: ICON_HOLO,
      },
    ];
  }, [mcJoin, mcServer]);

  const scrollToSection = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    const id = event.currentTarget.getAttribute('href')?.slice(1);
    if (!id) return;
    event.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    if (id === 'main') {
      el.focus({ preventScroll: true });
    }
  }, []);

  const handleCopyMc = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const address = event.currentTarget.dataset.copy || DEFAULT_MC_ADDRESS;
    void copyText(address).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    });
  }, []);

  const handleMenuActivate = useCallback((event: { currentTarget: HTMLElement }) => {
    const idx = Number(event.currentTarget.dataset.idx);
    if (Number.isInteger(idx)) setActiveIdx(idx);
  }, []);

  const handleMenuKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const idx = Number(event.currentTarget.dataset.idx);
      const items = menuRef.current?.querySelectorAll<HTMLElement>('.at-menu-item');
      if (!items || !items.length || !Number.isInteger(idx)) return;
      const len = items.length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const nextIdx = (idx + (event.key === 'ArrowDown' ? 1 : -1) + len) % len;
        setActiveIdx(nextIdx);
        items[nextIdx]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        setActiveIdx(0);
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        setActiveIdx(len - 1);
        items[len - 1]?.focus();
      }
    },
    [],
  );

  const nodes = nodesData?.nodes ?? [];
  const nodesOnline = nodes.filter((n) => n.online).length;
  const nodesState = !nodesData
    ? nodesError ? 'down' : 'idle'
    : nodesOnline === nodes.length && nodes.length > 0
      ? 'ok'
      : nodesOnline === 0
        ? 'down'
        : 'warn';

  const runningGuests = stats?.guests.filter((g) => g.status === 'running').length ?? 0;

  const latestAt = useMemo(() => {
    const stamps = [stats?.at, nodesData?.updatedAt, mcData?.updatedAt]
      .filter((s): s is string => Boolean(s))
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
    return stamps[0] ?? null;
  }, [stats?.at, nodesData?.updatedAt, mcData?.updatedAt]);

  const statusHint = latestAt
    ? `Live · Updated ${formatAgo(latestAt)}`
    : statsError && nodesError && mcError
      ? 'Live telemetry unavailable'
      : 'Checking live status…';

  const shownNodes = nodes.length > 0
    ? nodes
    : FALLBACK_NODES.map((n) => ({
        id: n.id,
        name: n.name,
        online: false,
        ms: 0,
        specs: PUBLIC_NODE_SPECS[n.id],
      }));

  return (
    <div className="at-shell">
      <a className="at-skip" href="#main" onClick={scrollToSection}>
        Skip to content
      </a>

      <header className="at-topbar">
        <div className="at-wrap at-topbar-inner">
          <a className="at-brand" href="#top" onClick={scrollToSection}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <polyline points="7 9 10 12 7 15" />
              <line x1="12" y1="15" x2="17" y2="15" />
            </svg>
            <span>avrahamarazi.com</span>
          </a>

          <nav className="at-nav" aria-label="Primary">
            <a href="#menu" onClick={scrollToSection}>Apps</a>
            <a href="#status" onClick={scrollToSection}>Status</a>
            <a className="at-nav-login" href="#/login">[Login]</a>
          </nav>
        </div>
      </header>

      <main id="main" className="at-wrap" tabIndex={-1}>
        <section id="top" className="at-hero">
          <div className="at-prompt-box" aria-label="Introduction">
            <div className="at-prompt-cmd">$ whoami</div>
            <div className="at-prompt-out">
              <span>{typed}</span>
              <span className="at-cursor" aria-hidden="true" />
            </div>
          </div>

          <h1>Play, read, or explore the lab.</h1>
          <p className="at-lede">
            Six public apps and games running on three Proxmox servers at home. Tap any item below to open it.<span className="at-kbd-only"> Or use Tab and the arrow keys.</span>
          </p>

          <div className="at-actions">
            <a className="at-btn primary" href="/game/">Play Arcade 2077 &rarr;</a>
            <a className="at-btn" href="#/login">Owner Dashboard</a>
          </div>
        </section>

        <div className="at-sec-head" id="menu">
          <h2>01 // Select Program</h2>
          <span className="at-sec-hint at-kbd-only">Tab or &uarr;/&darr; &middot; Enter to open</span>
        </div>

        <section className="at-term-panel" aria-label="Public apps menu">
          <ul className="at-menu-list" id="app-menu" ref={menuRef}>
            {programs.map((item, idx) => {
              const isActive = activeIdx === idx;
              const common = (
                <>
                  <span className="at-caret" aria-hidden="true">&gt;</span>
                  <span className="at-menu-idx">{item.idx}</span>
                  <span className="at-menu-main">
                    <span className="at-menu-top">
                      {item.icon}
                      <span className="at-menu-title">{item.title}</span>
                    </span>
                    <span className="at-menu-desc">{item.desc}</span>
                  </span>
                </>
              );

              if (item.kind === 'copy') {
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="at-menu-item"
                      data-idx={idx}
                      data-copy={item.copyValue}
                      data-active={String(isActive)}
                      onFocus={handleMenuActivate}
                      onMouseEnter={handleMenuActivate}
                      onKeyDown={handleMenuKeyDown}
                      onClick={handleCopyMc}
                      aria-live="polite"
                    >
                      {common}
                      <span className="at-menu-go">{copied ? 'COPIED' : 'COPY \u21B5'}</span>
                    </button>
                  </li>
                );
              }

              return (
                <li key={item.id}>
                  <a
                    className="at-menu-item"
                    href={item.href}
                    data-idx={idx}
                    data-active={String(isActive)}
                    onFocus={handleMenuActivate}
                    onMouseEnter={handleMenuActivate}
                    onKeyDown={handleMenuKeyDown}
                  >
                    {common}
                    <span className="at-menu-go">{item.pathLabel} &crarr;</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="at-sec-head" id="status">
          <h2>02 // System Status</h2>
          <span className="at-sec-hint">{statusHint}</span>
        </div>

        <section className="at-term-panel" aria-label="Cluster status">
          <div className="at-status-grid">
            <div className="at-st-cell">
              <span className="at-st-k">Nodes</span>
              <span className="at-st-v">
                <span className={`at-dot ${nodesState}`} aria-hidden="true" />
                {nodesData ? `${nodesOnline} / ${nodes.length}` : '—'}
              </span>
              <span className="at-st-s">
                {!nodesData
                  ? nodesError ? 'Node probe offline' : 'Checking hosts…'
                  : nodesOnline === nodes.length
                    ? 'All Proxmox hosts up'
                    : `${nodes.length - nodesOnline} host${nodes.length - nodesOnline === 1 ? '' : 's'} offline`}
              </span>
            </div>

            <div className="at-st-cell">
              <span className="at-st-k">Containers</span>
              <span className="at-st-v">{stats ? `${runningGuests} up` : '—'}</span>
              <span className="at-st-s">
                {stats
                  ? `CPU ${pct(stats.host.cpu)} · RAM ${bytes(stats.host.mem)}`
                  : statsError ? 'Proxmox offline' : 'Checking cluster…'}
              </span>
            </div>

            <div className="at-st-cell">
              <span className="at-st-k">Backups</span>
              <span className="at-st-v">Nightly</span>
              <span className="at-st-s">{backupTimeSummary(mcData?.host.backupSchedule)}</span>
            </div>

            <div className="at-st-cell">
              <span className="at-st-k">Minecraft</span>
              <span className="at-st-v">
                {mcServer
                  ? mcServer.online
                    ? `${mcServer.players.online} / ${mcServer.players.max}`
                    : 'Offline'
                  : '—'}
              </span>
              <span className="at-st-s">{mcJoin}</span>
            </div>
          </div>

          <div className="at-nodes-grid">
            {shownNodes.map((n) => {
              const dotCls = !nodesData ? 'idle' : n.online ? 'ok' : 'down';
              return (
                <div className="at-node-cell" key={n.id}>
                  <div className="at-node-head">
                    <span className="at-node-name">{n.name}</span>
                    <span className="at-node-ping">
                      <span className={`at-dot ${dotCls}`} aria-hidden="true" />
                      {!nodesData ? '…' : n.online ? `${Math.round(n.ms)} ms` : 'offline'}
                    </span>
                  </div>
                  <p className="at-node-spec">{publicNodeSpec(n)}</p>
                </div>
              );
            })}
          </div>
        </section>

        <footer className="at-footer">
          <span>
            Avraham Arazi &middot; with Jacob Tarab &amp; Ariel Ahunov
            {stats?.host.uptime ? ` · ${duration(stats.host.uptime)} uptime` : ''}
          </span>
          <nav className="at-foot-links" aria-label="Footer">
            <a href="#/login">Owner Login</a>
            <a href="#/minecraft">Minecraft</a>
            <a href="#/topology">Topology</a>
          </nav>
        </footer>
      </main>
    </div>
  );
}
