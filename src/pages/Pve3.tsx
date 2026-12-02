import { useEffect, useRef, useState } from 'react';
import { Icon, bytes, copyText, matches, usePoll } from '../lib';
import '../styles/pve3.css';

interface Pve3Dashboard {
  id: string;
  name: string;
  subtitle: string;
  guest: string;
  url: string;
  altUrl?: string | null;
  port: number;
  scope: string;
  tags?: string[];
  optional?: boolean;
  online: boolean;
  ms: number | null;
}

interface Pve3Guest {
  id: number;
  name: string;
  ip: string;
  resources: string;
  role: string;
  status: 'running' | 'ready' | 'preview-live' | 'stopped' | 'offline';
  url: string | null;
}

interface OllamaModel {
  name: string;
  size: number;
  parameterSize: string;
  quantization: string;
  capabilities: string[];
}

interface Pve3Data {
  updatedAt: string;
  node: {
    id: string;
    name: string;
    ip: string;
    tsHost: string;
    online: boolean;
    ms: number | null;
    mode: 'proxmox' | 'windows_or_offline';
    specs: string;
    network: string;
    backupSchedule: string;
    dualBoot: string;
  };
  guests: Pve3Guest[];
  ollama: {
    online: boolean;
    busy: boolean;
    models: OllamaModel[];
    loaded: { name: string; sizeVram: number; expiresAt: string }[];
  };
  pve3Dashboards: Pve3Dashboard[];
  localDashboards: Pve3Dashboard[];
}

const fmtMs = (ms: number | null | undefined) => (ms == null ? '–' : `${Math.round(ms)} ms`);
const pingClass = (ms: number | null | undefined) => (ms == null ? '' : ms < 60 ? 'good' : ms < 150 ? 'fair' : 'slow');

function CopyButton({ text, label = 'Copy URL', className = 'btn' }: { text: string; label?: string; className?: string }) {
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
    <button type="button" className={`${className} pve3-copy ${state === 'ok' ? 'copied' : ''}`} onClick={() => void onClick()} aria-live="polite">
      <Icon name={state === 'ok' ? 'check' : 'copy'} />
      {state === 'ok' ? 'Copied!' : state === 'fail' ? 'Failed' : label}
    </button>
  );
}

function DashboardCard({ d }: { d: Pve3Dashboard }) {
  const isStandby = !d.online && Boolean(d.optional);
  const stateCls = d.online ? 'is-up' : isStandby ? 'is-standby' : 'is-down';
  const badgeCls = d.online ? 'up' : isStandby ? 'standby' : 'down';
  const badgeLabel = d.online ? (d.optional ? 'Preview Live' : 'Online') : isStandby ? 'Standby' : 'Offline';

  return (
    <article className={`pve3-card ${stateCls}`}>
      <div className="pve3-card-top">
        <span className={`pve3-status ${badgeCls}`}><i />{badgeLabel}</span>
        <span className={`pve3-ping ${d.online ? pingClass(d.ms) : ''}`}>
          <Icon name="activity" className="icon-xs" />
          {d.online ? fmtMs(d.ms) : '–'}
        </span>
      </div>

      <div className="pve3-card-body">
        <h3>{d.name}</h3>
        <p>{d.subtitle}</p>
      </div>

      <div className="pve3-badges">
        <span className="pve3-badge scope">{d.scope}</span>
        <span className="pve3-badge guest">{d.guest}</span>
        {(d.tags ?? []).map((t) => (
          <span className="pve3-badge" key={t}>{t}</span>
        ))}
      </div>

      <div className="pve3-url" title={d.url}>{d.url}</div>

      <div className="pve3-card-foot">
        <a className="btn solid" href={d.url} target="_blank" rel="noreferrer">
          <Icon name="external" />Open
        </a>
        {d.altUrl && (
          <a className="btn" href={d.altUrl} target="_blank" rel="noreferrer" title={d.altUrl}>
            LAN
          </a>
        )}
        <CopyButton text={d.url} label="Copy" />
      </div>
    </article>
  );
}

export default function Pve3({ query = '' }: { query?: string }) {
  const { data, error } = usePoll<Pve3Data>('./api/pve3', 15000);
  const q = query.trim().toLowerCase();

  const pve3List = (data?.pve3Dashboards ?? []).filter((d) =>
    matches(q, d.name, d.subtitle, d.guest, d.url, d.scope, ...(d.tags ?? [])),
  );
  const localList = (data?.localDashboards ?? []).filter((d) =>
    matches(q, d.name, d.subtitle, d.guest, d.url, d.altUrl ?? '', d.scope),
  );

  const coreDashboards = (data?.pve3Dashboards ?? []).filter((d) => !d.optional);
  const coreUp = coreDashboards.filter((d) => d.online).length;
  const nodeUp = Boolean(data?.node.online);
  const ollama = data?.ollama;
  const heroState = !data ? 'partial' : nodeUp && coreUp === coreDashboards.length ? 'up' : nodeUp ? 'partial' : 'down';

  const headline = !data
    ? error ? 'PVE3 telemetry unavailable' : 'Probing PVE3 & Tailscale nodes…'
    : nodeUp
      ? `PVE3 Online · ${coreUp}/${coreDashboards.length} Core Dashboards Up · Ollama ${ollama?.busy ? 'Active' : 'Idle (Free)'}`
      : 'PVE3 Offline or Booted into Windows';

  const webuiUrl = `https://${data?.node.tsHost ?? 'pve3.bluebuck-tailor.ts.net'}`;
  const kumaUrl = `${webuiUrl}:8443`;
  const pve3UiUrl = `https://${data?.node.ip ?? '100.125.47.108'}:8006`;

  return (
    <div className="pve3-page">
      <section className={`pve3-hero ${heroState}`}>
        <div className="pve3-hero-grid" aria-hidden="true" />
        <div className="pve3-hero-body">
          <p className="eyebrow pve3-eyebrow">
            <Icon name="cube" className="icon-xs" />PVE3 Office AI &amp; Lab Node · Tailscale {data?.node.ip ?? '100.125.47.108'}
          </p>
          <h1 className="pve3-headline">
            <span className={`pve3-live ${heroState}`} aria-hidden="true" />
            {headline}
          </h1>
          <p className="lede pve3-lede">
            Central launchpad for PVE3 (Open WebUI, Ollama, Uptime Kuma, CT 303 Lab) and every private Tailscale / LAN dashboard across the homelab.
            {data && <span className="pve3-updated"> Updated {new Date(data.updatedAt).toLocaleTimeString()}.</span>}
          </p>
          <div className="pve3-tailscale-note">
            <Icon name="shield" className="icon-xs" />
            <span>Turn <strong>Tailscale ON</strong> on your phone or laptop before opening <code>100.x</code> or <code>*.ts.net</code> links — nothing here is exposed to the public internet.</span>
          </div>
          {error && !data && <p className="pve3-error"><Icon name="alert" className="icon-xs" />{error.message}</p>}
          <div className="pve3-actions">
            <a className="btn solid" href={webuiUrl} target="_blank" rel="noreferrer">
              <Icon name="spark" />Open WebUI (AI Chat)
            </a>
            <a className="btn" href={kumaUrl} target="_blank" rel="noreferrer">
              <Icon name="pulse" />Uptime Kuma <span className="pve3-tag">:8443</span>
            </a>
            <a className="btn" href={pve3UiUrl} target="_blank" rel="noreferrer">
              <Icon name="server" />PVE3 Proxmox <span className="pve3-tag">:8006</span>
            </a>
            <CopyButton text={data?.node.ip ?? '100.125.47.108'} label="Copy PVE3 IP" />
          </div>
        </div>
      </section>

      <section className="panel pve3-panel">
        <div className="panel-head">
          <h2><Icon name="cube" />PVE3 Node Dashboards</h2>
          <span className="muted pve3-sub">
            {data ? `${pve3List.length} shown · live probe via host-agent every 15s` : 'Loading…'}
          </span>
        </div>
        {data && pve3List.length === 0 && <p className="muted">No PVE3 dashboards match “{query}”.</p>}
        <div className="pve3-grid">
          {pve3List.map((d) => <DashboardCard d={d} key={d.id} />)}
        </div>
      </section>

      <div className="pve3-split">
        <section className="panel pve3-panel">
          <div className="panel-head">
            <h2><Icon name="box" />PVE3 Containers (CT 301–303)</h2>
            <span className={`pill ${nodeUp ? 'up' : 'down'}`}>
              <i />{nodeUp ? `Proxmox · ${fmtMs(data?.node.ms)}` : 'Windows / Offline'}
            </span>
          </div>
          <ul className="pve3-guests">
            {(data?.guests ?? []).map((g) => {
              const up = g.status === 'running' || g.status === 'preview-live' || g.status === 'ready';
              const label = g.status === 'preview-live' ? 'Preview Live' : g.status === 'ready' ? 'Sandbox Ready' : g.status;
              return (
                <li className="pve3-guest" key={g.id}>
                  <div className="pve3-guest-main">
                    <div className="pve3-guest-title">
                      <span className="mono">CT {g.id} · {g.name}</span>
                      <span className="pve3-badge guest">{g.ip}</span>
                    </div>
                    <div className="pve3-guest-meta">{g.role} · {g.resources}</div>
                  </div>
                  {g.url ? (
                    <a className={`pve3-status ${up ? 'up' : 'down'}`} href={g.url} target="_blank" rel="noreferrer">
                      <i />{label}
                    </a>
                  ) : (
                    <span className={`pve3-status ${up ? 'standby' : 'down'}`}><i />{label}</span>
                  )}
                </li>
              );
            })}
          </ul>
          <dl className="pve3-facts">
            <dt>Hardware</dt><dd>{data?.node.specs ?? 'Lenovo ThinkCentre i7-14700 (28 threads) · 16 GB RAM · 500 GB SSD'}</dd>
            <dt>Network</dt><dd className="mono">{data?.node.network ?? 'vmbr1 10.30.0.1/24 · Tailscale 100.125.47.108'}</dd>
            <dt>Backups</dt><dd>{data?.node.backupSchedule ?? 'Nightly 02:30 (CT 302 + CT 303) → server:/mnt/backup2/pve3'}</dd>
            <dt>Dual-Boot</dt><dd>{data?.node.dualBoot ?? 'Proxmox default · Telegram /windows yes reboots into Windows once'}</dd>
          </dl>
        </section>

        <section className="panel pve3-panel">
          <div className="panel-head">
            <h2><Icon name="bot" />Local AI Engine (Ollama CT 301)</h2>
            <span className={`pill ${ollama?.online ? 'up' : 'down'}`}>
              <i />{!ollama?.online ? 'Offline' : ollama.busy ? `Busy (${ollama.loaded[0]?.name ?? '1 loaded'})` : 'Idle · Free'}
            </span>
          </div>
          {ollama?.models && ollama.models.length > 0 ? (
            <ul className="pve3-models">
              {ollama.models.map((m) => {
                const isLoaded = ollama.loaded.some((l) => l.name === m.name);
                return (
                  <li className="pve3-model" key={m.name}>
                    <div className="pve3-model-main">
                      <div className="pve3-model-title">
                        <span className="mono">{m.name}</span>
                        {m.parameterSize && <span className="pve3-badge scope">{m.parameterSize}</span>}
                        {m.quantization && <span className="pve3-badge guest">{m.quantization}</span>}
                      </div>
                      <div className="pve3-model-meta">
                        {bytes(m.size)} · {(m.capabilities ?? []).join(', ') || 'completion'}
                      </div>
                    </div>
                    <span className={`pve3-status ${isLoaded ? 'up' : 'standby'}`}>
                      <i />{isLoaded ? 'Loaded' : 'On Disk'}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">
              {ollama?.online ? 'No models reported by Ollama.' : 'Ollama model list will appear when PVE3 CT 301 is reachable.'}
            </p>
          )}
          <dl className="pve3-facts">
            <dt>Endpoint</dt><dd className="mono">http://{data?.node.ip ?? '100.125.47.108'}:11434</dd>
            <dt>RAM Policy</dt><dd>MAX_LOADED_MODELS=1 · 30m keep-alive · ~9–16 tok/s CPU inference</dd>
            <dt>Lab Target</dt><dd>CT 303 (<code>ssh pve3-lab</code>, reset anytime with <code>lab-reset</code>)</dd>
          </dl>
        </section>
      </div>

      <section className="panel pve3-panel">
        <div className="panel-head">
          <h2><Icon name="terminal" />Other Local &amp; Tailscale Dashboards (Home Nodes)</h2>
          <span className="muted pve3-sub">
            {data ? `${localList.length} of ${data.localDashboards.length} shown` : 'Loading…'}
          </span>
        </div>
        {data && localList.length === 0 && <p className="muted">No local dashboards match “{query}”.</p>}
        <div className="pve3-grid">
          {localList.map((d) => <DashboardCard d={d} key={d.id} />)}
        </div>
      </section>
    </div>
  );
}
