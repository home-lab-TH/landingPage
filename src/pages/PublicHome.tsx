import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PublicShell, SkyHero } from '../ui/PublicShell';
import { bytes, copyText, duration, formatAgo, pct, usePoll } from '../lib';
import config from '../config/services.json';
import type { MinecraftData, NodesData, SiteState, Stats } from '../lib';

/* Public home: a short teaser page. Every number comes from a real public endpoint.
   When an endpoint is missing or fails, the box says so instead of showing a sample value. */

const DEFAULT_MC_ADDRESS = 'mc2.avrahamarazi.com';

type HistoryPoint = { t: number; cpu: number | null; mem: number | null; netin: number | null; netout: number | null };
type HistoryData = { range: string; points: HistoryPoint[] };
type UptimeData = { hours: number; sites: Record<string, { pct: number | null; ms: number | null; buckets: [number, number | null, number | null][] }> };
type ServicesData = { at: string; results: SiteState[] };
type HealthData = { at: string; disksOk: number; disksTotal: number };

/* ---------- small pieces ---------- */

/** Line graph of real samples: amber line, soft fill, baseline and a mid grid line. Always visible (the CSS fades it in). */
function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <div className="hx-spark-empty">No samples yet</div>;
  const top = Math.max(...values, 0.0001) * 1.15;
  const w = 300;
  const h = 64;
  const y = (v: number) => (h - 3 - (v / top) * (h - 8)).toFixed(1);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${y(v)}`).join(' ');
  return (
    <svg className="hx-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="rgba(255,255,255,.08)" strokeWidth="1" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
      <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke="rgba(255,255,255,.18)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <polygon points={`0,${h - 1} ${pts} ${w},${h - 1}`} fill="#D9A441" fillOpacity=".16" />
      <polyline points={pts} fill="none" stroke="#D9A441" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const thin = <T,>(list: T[], max: number): T[] => {
  if (list.length <= max) return list;
  const step = list.length / max;
  return Array.from({ length: max }, (_, i) => list[Math.floor(i * step)]);
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function Metric({ name, now, note, values, label }: { name: string; now: string; note: string; values: number[]; label: string }) {
  return (
    <div className="hx-metric">
      <div className="hx-metric-text">
        <span className="hx-k">{name}</span>
        <span className="hx-num">{now}</span>
        <p className="hx-small">{note}</p>
      </div>
      <div className="hx-metric-chart">
        <Spark values={values} label={label} />
        <div className="hx-axis" aria-hidden="true"><span>24 h ago</span><span>now</span></div>
      </div>
    </div>
  );
}

function LiveState({ state, children }: { state: 'up' | 'down' | 'idle'; children: ReactNode }) {
  return <span className={`hx-state ${state}`}><i aria-hidden="true" />{children}</span>;
}

function Row({ href, title, desc, aside, external }: { href: string; title: string; desc: string; aside?: ReactNode; external?: boolean }) {
  return (
    <a className="hx-row" href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
      <span className="hx-row-main">
        <span className="hx-row-title">{title}</span>
        <span className="hx-row-desc">{desc}</span>
      </span>
      {aside && <span className="hx-row-aside">{aside}</span>}
      <span className="hx-chev" aria-hidden="true">{external ? '↗' : '→'}</span>
    </a>
  );
}

/* ---------- the page ---------- */

export default function PublicHome({
  stats,
  statsError,
}: {
  stats: Stats | null;
  statsError: { code: number; message: string } | null;
}) {
  const { data: nodesData, error: nodesError } = usePoll<NodesData>('./api/nodes', 15000);
  const { data: mcData, error: mcError } = usePoll<MinecraftData>('./api/minecraft', 10000);
  const { data: history, error: historyError } = usePoll<HistoryData>('./api/history?range=day', 60000);
  const { data: uptime, error: uptimeError } = usePoll<UptimeData>('./api/uptime?hours=168', 120000);
  const { data: services } = usePoll<ServicesData>('./api/services', 30000);
  const { data: routeData } = usePoll<{ routes: { name: string; title: string }[] }>('./api/routes', 300000);
  const { data: health } = usePoll<HealthData>('./api/health', 120000);

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) setTick((n) => n + 1); }, 5000);
    return () => { window.clearInterval(t); window.clearTimeout(copyTimer.current); };
  }, []);

  // #/apps and #/about are sections of this page
  useEffect(() => {
    const go = () => {
      const route = window.location.hash.replace(/^#\/?/, '');
      if (route !== 'apps' && route !== 'about') return;
      // the app scrolls to the top on every hash change; run after it
      window.setTimeout(() => {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        document.getElementById(route)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }, 30);
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);

  /* ----- derived, real values ----- */
  const nodes = nodesData?.nodes ?? [];
  const nodesOnline = nodes.filter((n) => n.online).length;
  const running = stats?.guests.filter((g) => g.status === 'running').length ?? 0;
  const guestTotal = stats?.guests.length ?? 0;
  const mcServer = mcData?.servers[0] ?? null;
  const mcJoin = mcServer?.joinAddress || DEFAULT_MC_ADDRESS;
  const siteList = services?.results ?? [];
  const siteById = useMemo(() => Object.fromEntries(siteList.map((s) => [s.id, s])), [siteList]);
  const sitesUp = siteList.filter((s) => s.up).length;

  const points = history?.points ?? [];
  const cpuSeries = thin(points.filter((p) => p.cpu != null).map((p) => p.cpu as number), 60);
  const memSeries = thin(points.filter((p) => p.mem != null).map((p) => p.mem as number), 60);
  const netSeries = thin(points.filter((p) => p.netin != null || p.netout != null).map((p) => (p.netin ?? 0) + (p.netout ?? 0)), 60);
  const lastNet = netSeries.length ? netSeries[netSeries.length - 1] : null;
  const cpuNow = stats ? stats.host.cpu : cpuSeries.length ? cpuSeries[cpuSeries.length - 1] : null;
  const memNow = stats && stats.host.maxmem ? stats.host.mem / stats.host.maxmem : memSeries.length ? memSeries[memSeries.length - 1] : null;

  // 7 bars, one per 24 hours, each the share of successful checks across the public sites
  const dayBars = useMemo(() => {
    if (!uptime) return null;
    const end = Date.now();
    const day = 86400000;
    const sums = Array.from({ length: 7 }, () => ({ ok: 0, n: 0 }));
    let anyBucket = false;
    Object.values(uptime.sites).forEach((s) => {
      s.buckets.forEach(([t, ratio]) => {
        if (ratio == null) return;
        const i = 6 - Math.floor((end - t) / day);
        if (i < 0 || i > 6) return;
        sums[i].ok += ratio;
        sums[i].n += 1;
        anyBucket = true;
      });
    });
    if (!anyBucket) return null;
    return sums.map((s, i) => ({
      ratio: s.n ? s.ok / s.n : null,
      label: new Date(end - (6 - i) * day).toLocaleDateString(undefined, { weekday: 'short' }),
    }));
  }, [uptime]);
  // every public site the server reports uptime for: the fixed apps plus published extra sites (names from /api/routes)
  const siteRows = [
    ...config.sites.map((s) => ({ id: s.id, title: s.title })),
    ...(routeData?.routes ?? []).map((r) => ({ id: `route:${r.name}`, title: r.title || r.name })),
  ]
    .map((s) => ({ id: s.id, title: s.title, pct: uptime?.sites[s.id]?.pct ?? null, ms: uptime?.sites[s.id]?.ms ?? null }))
    .filter((s): s is { id: string; title: string; pct: number; ms: number | null } => s.pct != null);
  const sitePcts =Object.values(uptime?.sites ?? {}).map((s) => s.pct).filter((p): p is number => p != null);
  const uptimeAvg = sitePcts.length ? avg(sitePcts) : null;

  const latestAt = [stats?.at, nodesData?.updatedAt, mcData?.updatedAt, services?.at]
    .filter((s): s is string => Boolean(s))
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
  const fresh = latestAt ? `Updated ${formatAgo(latestAt)}` : '';

  const allFailed = Boolean(statsError && nodesError && mcError);
  const nothingYet = !stats && !nodesData && !mcData && !services;
  const nodesOk = nodesData ? nodesOnline === nodes.length && nodes.length > 0 : null;
  const sitesOk = services ? sitesUp === siteList.length : null;
  const isOk = nodesOk !== false && sitesOk !== false && !(stats && running < guestTotal);
  const parts = [
    nodesData ? `${nodesOnline} of ${nodes.length} servers up` : '',
    stats ? `${running} containers running` : '',
    mcServer ? (mcServer.online ? `${mcServer.players.online} playing Minecraft` : 'Minecraft is offline') : '',
  ].filter(Boolean);
  const liveLine = allFailed
    ? 'Live data is not reachable right now.'
    : nothingYet
      ? 'Checking the lab.'
      : `${isOk ? 'Everything is running.' : 'Some parts are down.'} ${parts.join(', ')}.${fresh ? ` ${fresh}.` : ''}`;

  // one pulse on the constellation when the overall picture changes
  const statusKey = nodesData && services ? `${nodesOnline}/${nodes.length}|${sitesUp}/${siteList.length}|${mcServer?.online ?? ''}` : null;
  const lastKey = useRef<string | null>(null);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (statusKey == null) return undefined;
    const before = lastKey.current;
    lastKey.current = statusKey;
    if (before == null || before === statusKey) return undefined;
    setPulse(true);
    const t = window.setTimeout(() => setPulse(false), 1600);
    return () => window.clearTimeout(t);
  }, [statusKey]);

  const copyAddress = () => {
    void copyText(mcJoin).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const svcState = (id: string): ReactNode => {
    const s = siteById[id];
    if (!services) return <LiveState state="idle">Checking</LiveState>;
    if (!s) return null;
    return s.up ? <LiveState state="up">Answering</LiveState> : <LiveState state="down">Not answering</LiveState>;
  };

  const headline = nodesData
    ? `${nodesOnline} of ${nodes.length} servers up`
    : nodesError ? 'Server status unavailable' : 'Checking servers';

  return (
    <PublicShell active="home">
      <SkyHero pulse={pulse}>
        <p className="hx-eyebrow">Avraham Arazi · Self-hosted homelab</p>
        <h1>The lab is awake.</h1>
        <p className="hx-lede">Games, apps and live server graphs, all running on three machines at home. Start with the server status, then look around.</p>
        <div className="hx-cta">
          <a className="hx-pill" href="#/services">See server status</a>
          <a className="hx-pill ghost" href="/game/">Play a game</a>
        </div>
        <p className="hx-live"><i className={`hx-livedot ${allFailed ? 'down' : nothingYet ? 'idle' : isOk ? 'up' : 'down'}`} aria-hidden="true" />{liveLine}</p>
      </SkyHero>

      <div className="hx-wrap">
        {/* ---------- graphs first ---------- */}
        <section className="hx-grid2" aria-label="Health and reliability">
          <article className="hx-box">
            <p className="hx-eyebrow">Health</p>
            <h2 className="hx-big">{headline}</h2>
            <p className="hx-small">
              {stats ? `${running} of ${guestTotal} containers running` : statsError ? 'Container counts unavailable' : 'Checking containers'}
              {stats?.host.uptime ? ` · host up ${duration(stats.host.uptime)}` : ''}
            </p>

            {historyError && !history ? (
              <p className="hx-note">The 24-hour graphs are unavailable right now.</p>
            ) : !history ? (
              <p className="hx-note">Loading the last 24 hours.</p>
            ) : (
              <div className="hx-metrics">
                <Metric
                  name="CPU"
                  now={cpuNow != null ? pct(cpuNow) : 'n/a'}
                  note={cpuSeries.length ? `24 h average ${pct(avg(cpuSeries))}, peak ${pct(Math.max(...cpuSeries))}` : 'No samples'}
                  values={cpuSeries}
                  label={`CPU use over the last 24 hours${cpuNow != null ? `, now ${pct(cpuNow)}` : ''}`}
                />
                <Metric
                  name="Memory"
                  now={memNow != null ? pct(memNow) : 'n/a'}
                  note={memSeries.length ? `24 h average ${pct(avg(memSeries))}, peak ${pct(Math.max(...memSeries))}` : 'No samples'}
                  values={memSeries}
                  label={`Memory use over the last 24 hours${memNow != null ? `, now ${pct(memNow)}` : ''}`}
                />
                <Metric
                  name="Network"
                  now={lastNet != null ? `${bytes(lastNet)}/s` : 'n/a'}
                  note={netSeries.length ? `24 h average ${bytes(avg(netSeries))}/s, in and out` : 'No samples'}
                  values={netSeries}
                  label={`Network traffic over the last 24 hours${lastNet != null ? `, now ${bytes(lastNet)} per second` : ''}`}
                />
              </div>
            )}
            <a className="hx-link" href="#/services">See full status</a>
          </article>

          <article className="hx-box">
            <p className="hx-eyebrow">Reliability</p>
            <h2 className="hx-big">
              {services ? `${sitesUp} of ${siteList.length} sites answering` : uptimeError ? 'Site checks unavailable' : 'Checking sites'}
            </h2>
            <p className="hx-small">
              {uptimeAvg != null ? `${uptimeAvg.toFixed(1)}% of checks passed over the last 7 days.` : uptimeError ? 'Uptime history unavailable.' : 'Loading 7-day uptime.'}
            </p>

            {dayBars ? (
              <ol className="hx-bars" aria-label="Share of checks passed per day, last 7 days">
                {dayBars.map((b, i) => (
                  <li key={i} aria-label={b.ratio == null ? `${b.label}: no data` : `${b.label}: ${(b.ratio * 100).toFixed(1)}% passed`}>
                    <span className="hx-bar-track"><span className={`hx-bar ${b.ratio == null ? 'none' : ''}`} style={{ height: `${b.ratio == null ? 6 : Math.max(8, b.ratio * 100)}%` }} /></span>
                    <span className="hx-bar-label" aria-hidden="true">{b.label}</span>
                  </li>
                ))}
              </ol>
            ) : (
              !uptimeError && <p className="hx-note">Uptime history starts filling in after the first day of checks.</p>
            )}

            {siteRows.length > 0 && (
              <ul className="hx-sitelist" aria-label="Uptime per site, last 7 days">
                {siteRows.map((s) => (
                  <li key={s.id}>
                    <span>{s.title}</span>
                    <span className="hx-sitelist-num">{s.pct.toFixed(1)}%{s.ms != null ? ` · ${s.ms} ms` : ''}</span>
                  </li>
                ))}
              </ul>
            )}
            {health && health.disksTotal > 0 && (
              <p className="hx-facts-line"><span>Drive health</span><span>{health.disksOk} of {health.disksTotal} drives passing their checks</span></p>
            )}
            <a className="hx-link" href="#/services">See site uptime</a>
          </article>
        </section>

        {/* ---------- Play ---------- */}
        <section className="hx-box hx-play" id="play" aria-labelledby="play-h">
          <div className="hx-play-head">
            <div>
              <p className="hx-eyebrow">Play</p>
              <h2 id="play-h" className="hx-h2">Arcade 2077</h2>
              <p className="hx-muted">Eight cyberpunk games, a multiplayer card arena, and a Minecraft realm with friends.</p>
            </div>
            <div className="hx-cta">
              <a className="hx-pill" href="/game/">Play Arcade</a>
            </div>
          </div>
          <div className="hx-list">
            <Row href="/game/" title="Homelab Defender" desc="Arcade game" />
            <Row href="/game/wildcard/" title="WILDCARD // 2077" desc="Multiplayer card game" />
            <Row href="/game/nonogram/" title="Nonogram solver" desc="Puzzle tool" />
            <Row
              href="#/minecraft"
              title="Minecraft Realm"
              desc={mcJoin}
              aside={mcServer
                ? <LiveState state={mcServer.online ? 'up' : 'down'}>{mcServer.online ? `${mcServer.players.online} of ${mcServer.players.max} online` : 'Offline'}</LiveState>
                : <LiveState state="idle">{mcError ? 'Unavailable' : 'Checking'}</LiveState>}
            />
          </div>
          <button type="button" className="hx-pill ghost hx-copy" onClick={copyAddress} aria-live="polite">
            {copied ? 'Copied' : 'Copy address'}
          </button>
        </section>

        {/* ---------- Apps ---------- */}
        <section className="hx-box" id="apps" aria-labelledby="apps-h">
          <p className="hx-eyebrow">Apps and tools</p>
          <h2 id="apps-h" className="hx-h2">News, flights, poker, holograms</h2>
          <div className="hx-list">
            <Row href="/news/" title="News Reader" desc="Local news feed from RSS, stored in MongoDB." aside={svcState('news')} />
            <Row href="/docker-avi/" title="Flight Monitor" desc="Live altitude, heading and attitude tracking." aside={svcState('flights')} />
            <Row href="/codezi/" title="CodeZi" desc="Real-time poker, group games and leaderboards." aside={svcState('codezi')} />
            <Row href="/holo/" title="FOLD // HOLO" desc="Head-tracked corner hologram built for foldable phones." />
          </div>
          <a className="hx-link" href="#/services">Browse every app and site</a>
        </section>

        {/* ---------- About ---------- */}
        <section className="hx-about" id="about" aria-labelledby="about-h">
          <p className="hx-eyebrow">About</p>
          <h2 id="about-h">Built and run by Avraham, from home.</h2>
          <p>The server behind this site sits at home, and this page reports on it. Projects and background live in the portfolio.</p>
          <div className="hx-cta">
            <a className="hx-pill ghost" href="/portfolio/">Open the portfolio</a>
            <a className="hx-pill ghost" href="/portfolio/he/">בעברית</a>
          </div>
        </section>

        {/* ---------- Owner / sign in ---------- */}
        <section className="hx-box hx-owner" aria-labelledby="owner-h">
          <div>
            <p className="hx-eyebrow">Owner</p>
            <h2 id="owner-h" className="hx-h3">Sign in</h2>
            <p className="hx-muted">Owner, player and guest access. Players can save game progress.</p>
          </div>
          <a className="hx-pill" href="#/login">Sign in</a>
        </section>
      </div>
    </PublicShell>
  );
}
