import { useEffect, useRef, useState } from 'react';
import { Dot, Icon, copyText, matches, usePoll } from '../lib';
import { SkyHero } from '../ui/PublicShell';
import '../styles/minecraft.css';

// ---- local API contracts (mirrors ./api/minecraft and ./api/nodes) ----
interface MinecraftServer {
  id: string;
  name: string;
  host: string;
  port: number;
  joinAddress: string;
  type: string;
  ram: string;
  online: boolean;
  ms: number | null;
  version: string | null;
  players: { online: number; max: number; sample?: (string | { name: string; id?: string })[] };
  motd: string | null;
}
interface MinecraftData {
  updatedAt: string;
  host: {
    node: string;
    nodeIp: string;
    ct: number;
    ctName: string;
    ip: string;
    craftyUp: boolean;
    craftyMs: number | null;
    craftyUrls: string[];
    backupSchedule: string;
  };
  servers: MinecraftServer[];
}
interface HomelabNode {
  id: string;
  name: string;
  ip: string;
  port: number;
  role: string;
  specs: string;
  online: boolean;
  ms: number | null;
  url: string;
}
interface NodesData { updatedAt: string; nodes: HomelabNode[] }

const PRIMARY_ADDRESS = 'mc2.avrahamarazi.com';

const fmtMs = (ms: number | null | undefined) => (ms == null ? '–' : `${Math.round(ms)} ms`);
const pingClass = (ms: number | null | undefined) => (ms == null ? '' : ms < 60 ? 'good' : ms < 150 ? 'fair' : 'slow');

/** Copy button with a short-lived "Copied!" state. `legacy` keeps the dashboard's own button look for signed-in users. */
function CopyButton({ text, label = 'Copy Address', solid = false, legacy }: { text: string; label?: string; solid?: boolean; legacy: boolean }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onClick = async () => {
    const ok = await copyText(text);
    setState(ok ? 'ok' : 'fail');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 1800);
  };
  return (
    <button type="button" className={`${legacy ? 'btn' : ''} mc-btn ${solid ? 'solid' : ''} mc-copy ${state === 'ok' ? 'copied' : ''}`} onClick={() => void onClick()} aria-live="polite">
      <Icon name={state === 'ok' ? 'check' : 'copy'} />
      {state === 'ok' ? 'Copied!' : state === 'fail' ? 'Copy failed' : label}
    </button>
  );
}

function ServerCard({ s, legacy }: { s: MinecraftServer; legacy: boolean }) {
  const max = Math.max(0, s.players?.max ?? 0);
  const online = Math.max(0, s.players?.online ?? 0);
  const fill = max > 0 ? Math.min(100, (online / max) * 100) : 0;
  const sample = (s.players?.sample ?? [])
    .map((p) => (typeof p === 'string' ? p : p?.name ?? ''))
    .filter(Boolean);
  const isModded = /neoforge|forge|fabric|modpack/i.test(`${s.type} ${s.name}`);
  return (
    <article className={`mc-card ${s.online ? 'is-up' : 'is-down'}`}>
      <div className="mc-card-top">
        <span className={`mc-status ${s.online ? 'up' : 'down'}`}><i />{s.online ? 'Online' : 'Offline'}</span>
        <span className={`mc-ping ${pingClass(s.ms)}`}><Icon name="activity" className="icon-xs" />{s.online ? fmtMs(s.ms) : '–'}</span>
      </div>

      <div className="mc-card-title">
        <span className={`mc-block ${isModded ? 'modded' : 'vanilla'}`} aria-hidden="true" />
        <div>
          <h3>{s.name}</h3>
          <p className="mc-motd">{s.motd || (s.online ? 'No MOTD set' : 'Server is not responding')}</p>
        </div>
      </div>

      <div className="mc-badges">
        {s.version && <span className="mc-badge ver">v{s.version}</span>}
        <span className={`mc-badge ${isModded ? 'mod' : 'paper'}`}>{s.type}</span>
        <span className="mc-badge ram"><Icon name="server" className="icon-xs" />{s.ram}</span>
      </div>

      <div className="mc-players">
        <div className="mc-players-head">
          <span><Icon name="users" className="icon-xs" /> Players</span>
          <b className="mono">{s.online ? `${online} / ${max}` : '– / –'}</b>
        </div>
        <div className="mc-cap" role="progressbar" aria-label="Players online" aria-valuemin={0} aria-valuemax={max} aria-valuenow={online}>
          <span style={{ width: `${s.online ? fill : 0}%` }} />
        </div>
        {sample.length > 0 ? (
          <div className="mc-chips">
            {sample.map((p) => (
              <span className="mc-player" key={p}><span className="mc-head" aria-hidden="true">{p.slice(0, 1).toUpperCase()}</span>{p}</span>
            ))}
          </div>
        ) : (
          <p className="mc-empty">
            {!s.online
              ? 'Players unavailable while offline.'
              : online === 0
                ? 'Nobody online. Be the first to join.'
                : legacy ? 'Player names are not listed.' : 'Player names are hidden while signed out.'}
          </p>
        )}
      </div>

      <div className="mc-join">
        <div className="mc-join-addr">
          <span className="mc-join-label">Join address</span>
          <code>{s.joinAddress}</code>
        </div>
        <CopyButton text={s.joinAddress} solid legacy={legacy} />
      </div>
    </article>
  );
}

export default function Minecraft({ query = '', variant = 'app' }: { query?: string; variant?: 'app' | 'public' }) {
  const isPublic = variant === 'public';
  const legacy = !isPublic; // signed-in users keep the dashboard's own panel / button styles
  const L = (cls: string) => (legacy ? cls : '');
  const { data, error } = usePoll<MinecraftData>('./api/minecraft', 10000);
  const { data: nodesData, error: nodesError } = usePoll<NodesData>('./api/nodes', 15000);
  const [guideOpen, setGuideOpen] = useState(true);

  const q = query.trim().toLowerCase();
  const servers = data?.servers ?? [];
  const shown = servers.filter((s) => matches(q, s.name, s.type, s.joinAddress, s.version ?? '', s.motd ?? '', s.id));
  const up = servers.filter((s) => s.online).length;
  const players = servers.reduce((n, s) => n + (s.online ? s.players?.online ?? 0 : 0), 0);
  const host = data?.host;
  const craftyUrl = host?.craftyUrls?.[0]; // only sent to people who are signed in
  const nodes = nodesData?.nodes ?? [];

  const headline = !data
    ? error ? 'Server status unavailable' : 'Checking the Minecraft server…'
    : servers.length === 1
      ? up === 1
        ? `Vanilla Paper Online · ${players} Player${players === 1 ? '' : 's'} Active`
        : 'Vanilla Paper Offline'
      : `${up}/${servers.length} Servers Online · ${players} Player${players === 1 ? '' : 's'} Active`;
  const heroState = !data ? 'idle' : up === servers.length && servers.length > 0 ? 'up' : up === 0 ? 'down' : 'partial';

  return (
    <div className={`mc-page ${isPublic ? 'mc-public' : ''}`}>
      {/* ---------- Hero ---------- */}
      {isPublic ? (
        <SkyHero pulse={false} className="hx-hero--page">
          <nav className="hx-crumbs" aria-label="Breadcrumb">
            <a href="#/">Home</a><span aria-hidden="true">/</span><span aria-current="page">Minecraft</span>
          </nav>
          <p className="hx-eyebrow">Minecraft Realm</p>
          <h1 className="mc-headline">
            <span className={`mc-live ${heroState}`} aria-hidden="true" />
            {headline}
          </h1>
          <p className="hx-lede">
            Vanilla Paper server, no mods needed. Copy the address, add it in Minecraft, and join.
            {data && <span className="mc-updated"> Updated {new Date(data.updatedAt).toLocaleTimeString()}.</span>}
          </p>
          {error && !data && <p className="mc-error"><Icon name="alert" className="icon-xs" />{error.message}</p>}
          <div className="mc-hero-join">
            <div className="mc-join-addr">
              <span className="mc-join-label">Join address</span>
              <code>{servers[0]?.joinAddress || PRIMARY_ADDRESS}</code>
            </div>
            <CopyButton text={servers[0]?.joinAddress || PRIMARY_ADDRESS} label="Copy address" solid legacy={false} />
          </div>
        </SkyHero>
      ) : (
        <section className={`mc-hero ${heroState}`}>
          <div className="mc-hero-grid" aria-hidden="true" />
          <div className="mc-hero-body">
            <p className="eyebrow mc-eyebrow"><Icon name="gamepad" className="icon-xs" />Minecraft Realm · CT {host?.ct ?? 200} on {host?.node ?? 'PVE2'}</p>
            <h1 className="mc-headline">
              <span className={`mc-live ${heroState}`} aria-hidden="true" />
              {headline}
            </h1>
            <p className="lede mc-lede">
              Vanilla Paper server running on CT {host?.ct ?? 200} ({host?.node ?? 'pve2'}), managed by Crafty Controller. No mods needed.
              {data && <span className="mc-updated"> Updated {new Date(data.updatedAt).toLocaleTimeString()}.</span>}
            </p>
            {error && !data && <p className="mc-error"><Icon name="alert" className="icon-xs" />{error.message}</p>}
            <div className="mc-actions">
              {craftyUrl && <a className="btn solid mc-btn" href={craftyUrl} target="_blank" rel="noreferrer"><Icon name="terminal" />Open Crafty Controller</a>}
              <CopyButton text={PRIMARY_ADDRESS} label={`Copy ${PRIMARY_ADDRESS}`} legacy />
            </div>
          </div>
        </section>
      )}

      <div className={isPublic ? 'hx-wrap mc-wrap mc-cols' : ''}>
        {/* ---------- Servers ---------- */}
        <section className={`${L('panel')} mc-panel mc-p-servers`}>
          <div className={`${L('panel-head')} mc-panel-head`}>
            <h2><Icon name="box" />Live Servers</h2>
            <span className="muted mc-sub">{data ? `${shown.length} of ${servers.length} shown · refreshes every 10s` : 'Loading…'}</span>
          </div>
          {!data && !error && (
            <div className="mc-grid">{[0].map((i) => <div className="mc-card mc-skeleton" key={i} />)}</div>
          )}
          {error && !data && isPublic && <p className="muted">The live server list could not be loaded. It retries every 10 seconds.</p>}
          {data && shown.length === 0 && <p className="muted">No servers match “{query}”.</p>}
          {shown.length > 0 && <div className="mc-grid">{shown.map((s) => <ServerCard s={s} legacy={legacy} key={s.id} />)}</div>}
        </section>

        {/* ---------- Infrastructure ---------- */}
        <div className={`${L('grid-2')} mc-infra`}>
          <section className={`${L('panel')} mc-panel mc-p-host`}>
            <div className={`${L('panel-head')} mc-panel-head`}>
              <h2><Icon name="server" />CT {host?.ct ?? 200} Host &amp; Crafty</h2>
              <span className={`${L('pill')} mc-pill ${host ? (host.craftyUp ? 'up' : 'down') : ''}`}><i />Crafty {host ? (host.craftyUp ? 'online' : 'offline') : '…'}</span>
            </div>
            <dl className="mc-facts">
              <dt>Container</dt><dd className="mono">CT {host?.ct ?? 200} · {host?.ctName ?? 'minecraft'}</dd>
              {host?.ip && <><dt>Address</dt><dd className="mono">{host.ip}</dd></>}
              <dt>Proxmox node</dt><dd className="mono">{host?.node ?? 'pve2'}{host?.nodeIp ? ` · ${host.nodeIp}` : ''}</dd>
              {host?.craftyMs != null && <><dt>Crafty latency</dt><dd className={`mono mc-ping ${pingClass(host.craftyMs)}`}>{fmtMs(host.craftyMs)}</dd></>}
              {host?.backupSchedule && <><dt>Backups</dt><dd>{host.backupSchedule}</dd></>}
            </dl>
            {host?.craftyUrls && host.craftyUrls.length > 0 && (
              <div className="mc-links">
                {host.craftyUrls.map((u) => (
                  <a key={u} className={`${L('chip')} mc-chip mono`} href={u} target="_blank" rel="noreferrer"><Icon name="external" className="icon-xs" />{u.replace(/^https?:\/\//, '')}</a>
                ))}
              </div>
            )}
          </section>

          <section className={`${L('panel')} mc-panel mc-p-nodes`}>
            <div className={`${L('panel-head')} mc-panel-head`}>
              <h2><Icon name="grid" />Proxmox Nodes</h2>
              <span className="muted mc-sub">{nodes.length ? `${nodes.filter((n) => n.online).length}/${nodes.length} up` : nodesError ? 'unavailable' : 'Loading…'}</span>
            </div>
            {nodesError && !nodesData && <p className="mc-error"><Icon name="alert" className="icon-xs" />{nodesError.message}</p>}
            <ul className="mc-nodes">
              {nodes.map((n) => (
                <li key={n.id} className={`mc-node ${n.online ? '' : 'off'} ${n.id === (host?.node ?? 'pve2') || n.name === (host?.node ?? 'pve2') ? 'is-host' : ''}`}>
                  <Dot state={n.online ? 'up' : 'down'} />
                  <div className="mc-node-main">
                    <div className="mc-node-name">
                      {n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.name}</a> : <span>{n.name}</span>}
                      <span className="mc-node-role">{n.role}</span>
                    </div>
                    <div className="mc-node-meta mono">{n.ip ? `${n.ip}:${n.port} · ` : ''}{n.specs}</div>
                  </div>
                  <span className={`mc-ping mono ${pingClass(n.ms)}`}>{n.online ? fmtMs(n.ms) : 'down'}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {/* ---------- Quick join guide ---------- */}
        <section className={`${L('panel')} mc-panel mc-guide mc-p-guide`}>
          <button type="button" className="mc-guide-toggle" onClick={() => setGuideOpen((o) => !o)} aria-expanded={guideOpen}>
            <h2><Icon name="spark" />Quick Join Guide</h2>
            <Icon name="chevron" className={`icon mc-chev ${guideOpen ? 'open' : ''}`} />
          </button>
          {guideOpen && (
            <div className="mc-guide-body">
              <div className="mc-track">
                <h3><span className="mc-block vanilla" aria-hidden="true" />Vanilla Paper <span className="mc-badge paper">No mods needed</span></h3>
                <ol className="mc-steps">
                  <li><b>1</b><div><strong>Launch Minecraft</strong><p>Open the official Java launcher or SKlauncher. No modpacks or extra loaders are required.</p></div></li>
                  <li><b>2</b><div><strong>Match the version</strong><p>Select the Minecraft version shown on the Vanilla Paper server card above.</p></div></li>
                  <li><b>3</b><div><strong>Join</strong><p>Multiplayer → Add Server (or Direct Connect) → <code>{PRIMARY_ADDRESS}</code></p></div></li>
                </ol>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
