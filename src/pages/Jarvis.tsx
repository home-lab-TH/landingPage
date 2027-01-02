import config from '../config/services.json';
import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders } from '../lib';
import type { HubData, HubTask, HubTaskDetail } from '../lib';
import { MicButton } from '../ui/MicButton';
import '../styles/jarvis.css';

// Jarvis: a voice-ready "agent OS" view. Tiles come from homelab-status (./api/jarvis), every skill
// button queues a Mission Control task for claude-ops (tag "jarvis"), answers show below.
// Dictation: the mic turns speech into the Ask text (local whisper on CT 111). Spoken replies come later.

type Status = {
  updated: string | null;
  backups: { ok: boolean; last_run: string | null } | null;
  containers: { up: number; total: number; nodes_reached: number; nodes_total: number } | null;
  minecraft: { players_online: number; servers_online: number } | null;
  tiktok: { done: number; waiting: number; failed: number } | null;
};

const SKILLS: { id: string; label: string; model: 'haiku' | 'sonnet'; prompt: string }[] = [
  { id: 'brief', label: 'Morning brief', model: 'sonnet', prompt: "Write today's short morning brief for the owner: homelab health (live/STATE.md and http://127.0.0.1:7695/status.json), what is in progress and next from the ## Now block of homelab-ops CLAUDE.md, the TikTok queue, and anything waiting on the owner (NEEDS_YOU.md). Plain words, under 15 lines. Change nothing." },
  { id: 'check', label: 'Homelab check', model: 'haiku', prompt: 'Read-only health check: curl the public routes on avrahamarazi.com (/, /portfolio/, /news/, /game/, /codezi/), pm2 status on CT 111, last backups (status.json). Report OK/problem per line. Change nothing.' },
  { id: 'needs', label: 'What needs me', model: 'haiku', prompt: 'List only what is waiting on the owner: open homelab-ops PRs (gh pr list), owner items in the ## Now "Next up" list and NEEDS_YOU.md. One line each, newest first. Change nothing.' },
  { id: 'tiktok', label: 'TikTok study', model: 'haiku', prompt: 'Summarise the newest report in agents-ops/80-tiktok/ and the queue counts (status.json tiktok): top 3 findings and anything flagged for building. Under 12 lines. Change nothing.' },
  { id: 'trending', label: 'GitHub trending', model: 'sonnet', prompt: 'Look at https://github.com/trending today and list the 5 repos most useful for a homelab with AI agents, one line each with the link and why. Change nothing.' },
];

async function call<T>(pass: string, url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { credentials: 'same-origin', ...init, headers: authHeaders(pass, { 'Content-Type': 'application/json' }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((b as { message?: string }).message || `Request failed (${r.status}).`);
  return b as T;
}

// Particle orb on a canvas: our own drawing, paused when the tab is hidden, still under reduced motion.
function Orb({ busy }: { busy: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const small = window.matchMedia('(max-width: 700px)').matches;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const n = small ? 220 : 520;
    const pts = Array.from({ length: n }, () => ({ a: Math.random() * Math.PI * 2, b: Math.acos(2 * Math.random() - 1), s: 0.4 + Math.random() * 0.6 }));
    let raf = 0;
    let t = 0;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const r = Math.min(w, h) * 0.36 * (1 + (busyRef.current ? 0.06 : 0.025) * Math.sin(t * (busyRef.current ? 4 : 1.5)));
      for (const p of pts) {
        const a = p.a + t * 0.25 * p.s;
        const x = Math.sin(p.b) * Math.cos(a);
        const y = Math.cos(p.b);
        const z = Math.sin(p.b) * Math.sin(a);
        const k = (z + 1.6) / 2.6;
        ctx.fillStyle = `hsla(${300 - 40 * k}, 85%, ${55 + 20 * k}%, ${0.25 + 0.6 * k})`;
        ctx.beginPath();
        ctx.arc(w / 2 + x * r, h / 2 + y * r, 0.6 + 1.6 * k, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!still) { t += 1 / 60; raf = requestAnimationFrame(draw); }
    };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) draw(); };
    draw();
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return <canvas ref={ref} className="jv-orb" aria-label={busy ? 'Jarvis is working' : 'Jarvis is idle'} role="img" />;
}

const ago = (iso: string | null) => {
  if (!iso) return '–';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function Jarvis({ pass }: { pass: string }) {
  const terminal = config.links.find((l) => l.title === 'Terminal')?.url;
  const [status, setStatus] = useState<Status | null>(null);
  const [statusErr, setStatusErr] = useState('');
  const [tasks, setTasks] = useState<HubTask[]>([]);
  const [open, setOpen] = useState<HubTaskDetail | null>(null);
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState('');

  const load = useCallback(async () => {
    try { setStatus(await call<Status>(pass, './api/jarvis')); setStatusErr(''); } catch (e) { setStatusErr((e as Error).message); }
    try {
      const hub = await call<HubData>(pass, './api/hub');
      setTasks(hub.tasks.filter((t) => t.tags.includes('jarvis')).slice(0, 6));
    } catch { /* hub errors show on the Agents page */ }
  }, [pass]);
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, [load]);

  const run = async (s: (typeof SKILLS)[number]) => {
    setMsg(`Sending “${s.label}”…`);
    try {
      await call(pass, './api/hub/tasks', { method: 'POST', body: JSON.stringify({ title: `Jarvis: ${s.label}`, description: s.prompt, model: s.model, tags: ['jarvis'], priority: 'medium' }) });
      setMsg(`“${s.label}” is queued; the answer appears below in about a minute.`);
      load();
    } catch (e) { setMsg((e as Error).message); }
  };
  const sendAsk = async () => {
    const text = ask.trim();
    if (text.length < 3) { setMsg('Say or type a few words first.'); return; }
    const title = `Jarvis: ${text.split(/\s+/).slice(0, 8).join(' ')}`.slice(0, 120);
    setMsg('Sending…');
    try {
      await call(pass, './api/hub/tasks', { method: 'POST', body: JSON.stringify({ title, description: text, model: 'sonnet', tags: ['jarvis'], priority: 'medium' }) });
      setAsk(''); setMsg('Queued; the answer appears below in about a minute.'); load();
    } catch (e) { setMsg((e as Error).message); }
  };
  const show = async (id: number) => {
    try { setOpen(await call<HubTaskDetail>(pass, `./api/hub/tasks/${id}`)); } catch (e) { setMsg((e as Error).message); }
  };

  const busy = tasks.some((t) => !['done', 'review', 'quality_review', 'failed'].includes(t.status));
  const b = status?.backups;
  const c = status?.containers;
  const tiles: [string, string, string, boolean | null][] = [
    ['Backups', b ? (b.ok ? 'OK' : 'Failed') : '–', b ? ago(b.last_run) : 'waiting for status', b ? b.ok : null],
    ['Containers', c ? `${c.up}/${c.total}` : '–', c ? `${c.nodes_reached}/${c.nodes_total} nodes reached` : 'waiting for status', c ? c.up === c.total : null],
    ['Minecraft', status?.minecraft ? String(status.minecraft.players_online) : '–', status?.minecraft ? `players · ${status.minecraft.servers_online} servers up` : 'waiting for status', null],
    ['TikTok study', status?.tiktok ? String(status.tiktok.done) : '–', status?.tiktok ? `done · ${status.tiktok.waiting} waiting · ${status.tiktok.failed} failed` : 'waiting for status', status?.tiktok ? status.tiktok.failed === 0 : null],
  ];

  return (
    <section className="jv">
      <div className="jv-hero">
        <Orb busy={busy} />
        <div className="jv-name"><span>JARVIS</span><small>{busy ? 'working…' : 'ready'}</small></div>
      </div>

      <div className="jv-tiles">
        {tiles.map(([label, value, sub, good]) => (
          <div key={label} className={`jv-tile${good === false ? ' bad' : ''}`}>
            <span className="jv-label">{label}</span>
            <strong>{value}</strong>
            <span className="jv-sub">{sub}</span>
          </div>
        ))}
      </div>
      {statusErr && <p className="jv-note">{statusErr}</p>}

      <h3 className="jv-h">Ask Jarvis</h3>
      <div className="jv-ask">
        <textarea value={ask} onChange={(e) => setAsk(e.target.value)} rows={2} maxLength={4000} placeholder="Tap the mic and talk, or type. Check the text, then send." aria-label="Ask Jarvis" />
        <div className="jv-ask-bar">
          <MicButton pass={pass} className="jv-mic" onText={(t) => setAsk((v) => (v ? `${v} ${t}` : t))} onError={setMsg} />
          <button type="button" className="jv-skill" onClick={sendAsk}>Send</button>
        </div>
      </div>

      <h3 className="jv-h">Skills</h3>
      <div className="jv-skills">
        {SKILLS.map((s) => <button key={s.id} type="button" className="jv-skill" onClick={() => run(s)}>{s.label}</button>)}
        {terminal && <a className="jv-skill ghost" href={terminal} target="_blank" rel="noreferrer">Terminal ↗</a>}
      </div>
      {msg && <p className="jv-note" role="status">{msg}</p>}

      <h3 className="jv-h">Recent answers</h3>
      {tasks.length === 0 ? <p className="jv-note">Press a skill to start. Answers land here.</p> : (
        <ul className="jv-list">
          {tasks.map((t) => (
            <li key={t.id}><button type="button" onClick={() => show(t.id)}>
              <span>{t.title.replace(/^Jarvis: /, '')}</span><span className={`jv-st ${t.status}`}>{t.status}</span>
            </button></li>
          ))}
        </ul>
      )}
      {open && (
        <div className="jv-answer">
          <div className="jv-answer-head"><strong>{open.task.title}</strong><button type="button" onClick={() => setOpen(null)} aria-label="Close answer">×</button></div>
          <pre>{open.comments.length ? open.comments[open.comments.length - 1].body : 'No answer yet. Try again in a minute.'}</pre>
        </div>
      )}
      <p className="jv-foot">Dictation runs on your own server (nothing leaves the homelab). Spoken replies come later. Terminal needs Tailscale on.</p>
    </section>
  );
}
