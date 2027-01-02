import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ARCADE_GAMES,
  AVATAR_GLYPH,
  PRIVILEGE_KEYS,
  PRIVILEGE_META,
  ROLE_META,
  authHeaders,
  formatDateTime,
  hasPriv,
  savePass,
  streetCredLevel,
} from '../lib';
import type { AuthUser } from '../lib';
import '../styles/login.css';

type LoginPageProps = {
  user: AuthUser | null;
  pass: string;
  authReady?: boolean;
  authError?: string;
  needsBootstrap?: boolean;
  allowLegacyPassword?: boolean;
  onLogin: (passOrToken: string, user?: AuthUser) => void;
  onLogout: () => Promise<void> | void;
  onRefreshAuth: () => Promise<void> | void;
};

type ApiResult = { ok: boolean; status: number; message: string; data: Record<string, unknown> & { user?: AuthUser } };
type Lock = { until: number; message: string };

/* ---------- helpers ---------- */

// One real call to the existing API. Unlike apiJson it keeps the HTTP status so 429 / expired can be told apart.
async function post(url: string, body?: unknown, headers?: Record<string, string>): Promise<ApiResult> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await response.json().catch(() => ({}))) as ApiResult['data'] & { message?: string; error?: string };
    return {
      ok: response.ok,
      status: response.status,
      message: data.message || data.error || (response.ok ? '' : `Request failed (${response.status}).`),
      data,
    };
  } catch {
    return { ok: false, status: 0, message: 'The server could not be reached. Check your connection and try again.', data: {} };
  }
}

// The server only reports the wait inside the message text ("in 5 min", "in 45 s", "15 minutes").
// There is no retryAfter field or Retry-After header, so this is a best-effort reading of that text.
const parseWaitSeconds = (message: string): number => {
  const min = /(\d+)\s*(?:min|minute)/i.exec(message);
  if (min) return Number(min[1]) * 60;
  const sec = /(\d+)\s*s(?:ec|econds?)?\b/i.exec(message);
  if (sec) return Number(sec[1]);
  return 0;
};

const clock = (totalSec: number): string => {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h ${pad(m)}m`;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
};

const isExpiredMessage = (m: string) => /expired/i.test(m);

/* ---------- constellation ---------- */

function buildSky() {
  // deterministic so the picture does not jump between renders
  let seed = 20270101;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const W = 1400;
  const H = 800;
  const pts = Array.from({ length: 34 }, () => ({ x: 30 + rnd() * (W - 60), y: 30 + rnd() * (H - 60), r: 1.4 + rnd() * 1.8, a: rnd() > 0.7 }));
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  pts.forEach((p, i) => {
    pts
      .slice(i + 1)
      .map((q) => ({ q, d: Math.hypot(p.x - q.x, p.y - q.y) }))
      .filter((o) => o.d < 260)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2)
      .forEach((o) => lines.push({ x1: p.x, y1: p.y, x2: o.q.x, y2: o.q.y }));
  });
  return { W, H, pts, lines };
}

function Sky({ still }: { still: boolean }) {
  const sky = useMemo(buildSky, []);
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (still) {
      if (ref.current) ref.current.style.transform = '';
      return undefined;
    }
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const x = (e.clientX / window.innerWidth - 0.5) * -20;
        const y = (e.clientY / window.innerHeight - 0.5) * -14;
        if (ref.current) ref.current.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      cancelAnimationFrame(frame);
    };
  }, [still]);
  return (
    <div className="v3-sky" aria-hidden="true">
      <svg ref={ref} viewBox={`0 0 ${sky.W} ${sky.H}`} preserveAspectRatio="xMidYMid slice">
        <g className="lines" stroke="#D9A441" strokeOpacity=".26" strokeWidth="1">
          {sky.lines.map((l, i) => <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />)}
        </g>
        <g className="pts">
          {sky.pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={p.a ? '#D9A441' : '#B9BFD2'} fillOpacity={p.a ? 0.9 : 0.6} />)}
        </g>
      </svg>
    </div>
  );
}

/* ---------- small form parts ---------- */

function SecretField({
  id, label, value, onChange, autoComplete, numeric, hint, placeholder, minLength, maxLength,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void; autoComplete: string;
  numeric?: boolean; hint?: string; placeholder?: string; minLength?: number; maxLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="v3-pw">
        <input
          id={id}
          className="v3-input"
          type={show ? 'text' : 'password'}
          required
          value={value}
          autoComplete={autoComplete}
          inputMode={numeric ? 'numeric' : undefined}
          pattern={numeric ? '\\d{4,8}' : undefined}
          minLength={minLength}
          maxLength={maxLength ?? 128}
          placeholder={placeholder}
          aria-describedby={hint ? `${id}-hint` : undefined}
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => onChange(numeric ? e.target.value.replace(/\D/g, '') : e.target.value)}
        />
        <button type="button" aria-pressed={show} aria-label={`${show ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => setShow((s) => !s)}>
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <p className="v3-hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

function TextField({
  id, label, value, onChange, autoComplete, hint, placeholder, minLength, maxLength, pattern,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void; autoComplete?: string;
  hint?: string; placeholder?: string; minLength?: number; maxLength?: number; pattern?: string;
}) {
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="v3-input"
        type="text"
        required
        value={value}
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        pattern={pattern}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        autoCapitalize="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <p className="v3-hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

function Busy({ children }: { children: ReactNode }) {
  return <><span className="v3-spin" aria-hidden="true" />{children}</>;
}

/* ---------- the page ---------- */

export default function LoginPage({
  user,
  pass,
  authReady = true,
  authError = '',
  needsBootstrap,
  allowLegacyPassword,
  onLogin,
  onLogout,
  onRefreshAuth,
}: LoginPageProps) {
  const [now, setNow] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [view, setView] = useState<'signin' | 'register'>('signin');
  const [kind, setKind] = useState<'account' | 'player'>('account');
  const [lock, setLock] = useState<Lock | null>(null);
  const [expiredNote, setExpiredNote] = useState(false);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // fields
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [regHandle, setRegHandle] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regAvatar, setRegAvatar] = useState('netrunner');
  const [bootUser, setBootUser] = useState('owner');
  const [bootName, setBootName] = useState('Owner');
  const [bootPass, setBootPass] = useState('');
  const [bootPass2, setBootPass2] = useState('');
  const [bootMain, setBootMain] = useState('');
  const [legacyPass, setLegacyPass] = useState('');
  const [curSecret, setCurSecret] = useState('');
  const [newSecret, setNewSecret] = useState('');
  const [newSecret2, setNewSecret2] = useState('');
  const [chg, setChg] = useState<{ state: 'idle' | 'busy' | 'ok' | 'err'; msg: string }>({ state: 'idle', msg: '' });

  const isLegacyOnly = !user && Boolean(pass) && pass !== '__sso__';
  const isPlayer = user?.role === 'player';
  const lockLeft = lock ? Math.max(0, Math.ceil((lock.until - now) / 1000)) : 0;
  const locked = Boolean(lock) && lockLeft > 0;
  // Guest clock is display only. Show it only for a sane remaining time; a missing, unreadable or absurd
  // end date (over ~400 days) gets a plain line instead of a made-up number.
  const isGuest = user?.role === 'recruiter_guest';
  const guestLeftMs = isGuest && user?.expiresAt ? new Date(user.expiresAt).getTime() - now : NaN;
  const guestKnown = Number.isFinite(guestLeftMs);
  const guestExpired = guestKnown && guestLeftMs <= 0;
  const guestShowClock = guestKnown && guestLeftMs > 0 && guestLeftMs <= 400 * 86400000;
  const guestPlain = isGuest && !guestShowClock && !guestExpired;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const needsTick = Boolean(lock) || Boolean(user?.expiresAt);
  useEffect(() => {
    if (!needsTick) return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [needsTick]);

  useEffect(() => {
    if (lock && lockLeft === 0) setLock(null);
  }, [lock, lockLeft]);

  // server enforces guest expiry; when our display clock reaches zero, ask the server so the session is really dropped
  useEffect(() => {
    if (guestExpired) void onRefreshAuth();
  }, [guestExpired, onRefreshAuth]);

  useEffect(() => {
    if (authError && isExpiredMessage(authError)) setExpiredNote(true);
  }, [authError]);

  const still = paused || reduced;

  const fail = (r: ApiResult, fallback: string) => {
    if (r.status === 429) {
      const wait = parseWaitSeconds(r.message);
      if (wait > 0) {
        setLock({ until: Date.now() + wait * 1000, message: r.message });
        setNow(Date.now());
        setError('');
      } else {
        // the server gave no readable wait time: show its words, do not invent a countdown
        setError(r.message);
      }
      return;
    }
    if (isExpiredMessage(r.message)) {
      setExpiredNote(true);
      setError('');
      return;
    }
    setError(r.message || fallback);
  };

  const succeed = (u: AuthUser | undefined, text: string) => {
    savePass('');
    setFlash(text);
    setExpiredNote(false);
    setLock(null);
    setSecret('');
    setRegPin('');
    setBootPass('');
    setBootPass2('');
    setBootMain('');
    onLogin('__sso__', u);
  };

  const submitSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setExpiredNote(false);
    const name = username.trim();
    if (!name) { setError('Enter your username.'); return; }
    if (kind === 'player' && !/^\d{4,8}$/.test(secret)) { setError('A player PIN is 4 to 8 digits.'); return; }
    setBusy(true);
    const r = await post('./api/auth/login', kind === 'player' ? { username: name, pin: secret } : { username: name, password: secret });
    setBusy(false);
    if (r.ok && r.data.user) succeed(r.data.user, 'Signed in.');
    else fail(r, 'Sign in failed.');
  };

  const submitRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const handle = regHandle.trim();
    if (handle.length < 2) { setError('Handle must be at least 2 characters (letters, digits, space, _ - .).'); return; }
    if (!/^\d{4,8}$/.test(regPin)) { setError('PIN must be 4 to 8 digits.'); return; }
    setBusy(true);
    const r = await post('./api/auth/register', { username: handle, pin: regPin, avatar: regAvatar });
    setBusy(false);
    if (r.ok && r.data.user) succeed(r.data.user, 'Player account created. You are signed in.');
    else fail(r, 'Registration failed.');
  };

  const submitBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const name = bootUser.trim();
    if (name.length < 2) { setError('Username must be at least 2 characters.'); return; }
    if (bootPass !== bootPass2) { setError('The two owner passwords do not match.'); return; }
    setBusy(true);
    const r = await post(
      './api/auth/bootstrap',
      { username: name, displayName: bootName.trim() || name, password: bootPass, mainPassword: bootMain },
      isLegacyOnly ? authHeaders(pass) : undefined,
    );
    setBusy(false);
    if (r.ok && r.data.user) succeed(r.data.user, 'Owner account created. You are signed in.');
    else fail(r, 'Owner setup failed.');
  };

  const submitLegacy = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const r = await post('./api/login', undefined, { 'x-dashboard-password': legacyPass });
    setBusy(false);
    if (r.ok) {
      savePass(legacyPass);
      setFlash('Unlocked with the main password.');
      setLegacyPass('');
      onLogin(legacyPass);
    } else fail(r, 'That main password did not match.');
  };

  const submitChange = async (e: FormEvent) => {
    e.preventDefault();
    if (isPlayer && !/^\d{4,8}$/.test(newSecret)) { setChg({ state: 'err', msg: 'The new PIN must be 4 to 8 digits.' }); return; }
    if (newSecret !== newSecret2) { setChg({ state: 'err', msg: isPlayer ? 'The new PINs do not match.' : 'The new passwords do not match.' }); return; }
    setChg({ state: 'busy', msg: '' });
    const r = await post('./api/auth/change-password', { currentPassword: curSecret, newPassword: newSecret }, authHeaders(pass));
    if (r.ok) {
      const others = Number(r.data.revokedOtherSessions ?? 0);
      setChg({ state: 'ok', msg: `${isPlayer ? 'PIN' : 'Password'} updated.${others > 0 ? ` ${others} other session${others > 1 ? 's were' : ' was'} signed out.` : ''}` });
      setCurSecret(''); setNewSecret(''); setNewSecret2('');
      void onRefreshAuth();
    } else {
      setChg({ state: 'err', msg: r.message || 'Could not change it.' });
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try { await onLogout(); } finally { setSigningOut(false); setFlash(''); }
  };

  /* ----- pieces ----- */

  const errorBox = error ? <div className="v3-msg err" role="alert">{error}</div> : null;

  const lockBox = locked && lock ? (
    <div className="v3-msg err" role="alert">
      <b>Sign-in is paused.</b>{' '}
      You can try again when the timer reaches zero.
      <span className="v3-clock amber" role="timer" aria-label="Time until you can try again">{clock(lockLeft)}</span>
      <p className="v3-hint">Wait times are set by the server and can grow after repeated failures. The timer is a display only; the server decides when you may try again.</p>
    </div>
  ) : null;

  const expiredBox = expiredNote ? (
    <div className="v3-msg err" role="alert">
      <b>Guest access expired.</b> Ask Avraham for a new invite, or sign in with your own account.
    </div>
  ) : null;

  const legacyBox = (
    <details className="v3-details">
      <summary>Older way in: main password</summary>
      <form className="v3-form" onSubmit={(e) => void submitLegacy(e)}>
        <p className="v3-hint">The older way in. It still works during migration. After unlocking you will be asked to move to an owner or player account.</p>
        <SecretField id="v3-legacy" label="Main password" value={legacyPass} onChange={setLegacyPass} autoComplete="current-password" />
        <div className="v3-actions">
          <button className="v3-pill ghost block" type="submit" disabled={busy || locked}>{busy ? <Busy>Unlocking…</Busy> : 'Unlock'}</button>
        </div>
      </form>
    </details>
  );

  const signInCard = (
    <section className="v3-card" aria-labelledby="v3-h-signin">
      <h2 id="v3-h-signin">{kind === 'player' ? 'Player sign-in' : 'Welcome back'}</h2>
      <p className="sub">{kind === 'player' ? 'Username and PIN, the one you made for the Arcade.' : 'Owner, member or guest account.'}</p>
      <div className="v3-tabs" role="tablist" aria-label="Kind of account">
        <button type="button" role="tab" aria-selected={kind === 'account'} onClick={() => { setKind('account'); setSecret(''); setError(''); }}>Account</button>
        <button type="button" role="tab" aria-selected={kind === 'player'} onClick={() => { setKind('player'); setSecret(''); setError(''); }}>Player PIN</button>
      </div>
      <form className="v3-form" onSubmit={(e) => void submitSignIn(e)} aria-busy={busy}>
        <TextField id="v3-user" label="Username" value={username} onChange={setUsername} autoComplete="username" maxLength={24} />
        {kind === 'player' ? (
          <SecretField id="v3-pin" label="PIN, 4 to 8 digits" value={secret} onChange={setSecret} autoComplete="current-password" numeric minLength={4} maxLength={8} hint="Use the PIN you were given. Numbers only." />
        ) : (
          <SecretField id="v3-pw" label="Password" value={secret} onChange={setSecret} autoComplete="current-password" />
        )}
        {expiredBox}
        {lockBox}
        {errorBox}
        <div className="v3-actions">
          <button className="v3-pill block" type="submit" disabled={busy || locked}>
            {busy ? <Busy>Signing in…</Busy> : locked ? `Try again in ${clock(lockLeft)}` : kind === 'player' ? 'Sign in as player' : 'Sign in'}
          </button>
        </div>
      </form>
      <p className="v3-hint" style={{ marginTop: 16 }}>
        New here?{' '}
        <a href="#/login" onClick={(e) => { e.preventDefault(); setView('register'); setError(''); }}>Register a player handle</a>
      </p>
      {allowLegacyPassword !== false && legacyBox}
    </section>
  );

  const registerCard = (
    <section className="v3-card" aria-labelledby="v3-h-reg">
      <h2 id="v3-h-reg">Register a player</h2>
      <p className="sub">Pick a handle and a PIN to keep your Arcade scores, Street Cred and Eddies.</p>
      <form className="v3-form" onSubmit={(e) => void submitRegister(e)} aria-busy={busy}>
        <TextField id="v3-reg-handle" label="Arcade handle" value={regHandle} onChange={setRegHandle} autoComplete="username" minLength={2} maxLength={24} pattern="[A-Za-z0-9_.\- ]+" hint="2 to 24 characters: letters, digits, space, _ - ." />
        <SecretField id="v3-reg-pin" label="PIN, 4 to 8 digits" value={regPin} onChange={setRegPin} autoComplete="new-password" numeric minLength={4} maxLength={8} hint="Numbers only. Your password manager can save it." />
        <div>
          <span className="v3-label" id="v3-avatar-label" style={{ display: 'block', margin: '14px 0 6px' }}>Avatar</span>
          <div className="v3-avatars" role="radiogroup" aria-labelledby="v3-avatar-label">
            {Object.entries(AVATAR_GLYPH).map(([id, glyph]) => (
              <button key={id} type="button" role="radio" aria-checked={regAvatar === id} onClick={() => setRegAvatar(id)}>
                <span aria-hidden="true">{glyph}</span><span>{id}</span>
              </button>
            ))}
          </div>
        </div>
        {errorBox}
        <div className="v3-actions">
          <button className="v3-pill block" type="submit" disabled={busy}>{busy ? <Busy>Creating…</Busy> : 'Create player and sign in'}</button>
        </div>
      </form>
      <p className="v3-hint" style={{ marginTop: 16 }}>
        Already have an account?{' '}
        <a href="#/login" onClick={(e) => { e.preventDefault(); setView('signin'); setError(''); }}>Sign in</a>
      </p>
    </section>
  );

  const bootstrapCard = (
    <section className="v3-card" aria-labelledby="v3-h-boot">
      <p className="v3-eyebrow">First-time setup</p>
      <h2 id="v3-h-boot" style={{ marginTop: 6 }}>Set up the owner account</h2>
      <p className="sub">No owner exists yet. Create the owner credential now. This setup closes permanently afterwards, and the server refuses it once an owner exists.</p>
      <form className="v3-form" onSubmit={(e) => void submitBootstrap(e)} aria-busy={busy}>
        <div className="v3-row2">
          <TextField id="v3-boot-user" label="Owner username" value={bootUser} onChange={setBootUser} autoComplete="username" minLength={2} maxLength={24} pattern="[a-zA-Z0-9_.\- ]+" />
          <TextField id="v3-boot-name" label="Display name" value={bootName} onChange={setBootName} minLength={2} maxLength={40} />
        </div>
        <SecretField id="v3-boot-pw" label="Owner password" value={bootPass} onChange={setBootPass} autoComplete="new-password" minLength={6} hint="6 or more characters; 8 or more is better." />
        <SecretField id="v3-boot-pw2" label="Confirm owner password" value={bootPass2} onChange={setBootPass2} autoComplete="new-password" minLength={6} />
        {!isLegacyOnly && (
          <div>
            <label htmlFor="v3-boot-main">Existing main password</label>
            <div className="v3-pw">
              <MainPasswordInput value={bootMain} onChange={setBootMain} />
            </div>
            <p className="v3-hint" id="v3-boot-main-hint">Needed to prove it is you, if the server has one set.</p>
          </div>
        )}
        {lockBox}
        {errorBox}
        <div className="v3-actions">
          <button className="v3-pill block" type="submit" disabled={busy || locked}>{busy ? <Busy>Creating owner…</Busy> : 'Create owner'}</button>
        </div>
      </form>
    </section>
  );

  /* ----- signed in ----- */
  const roleInfo = user ? ROLE_META[user.role] : null;
  const privileges = user ? (user.role === 'owner' ? [...PRIVILEGE_KEYS] : user.privileges) : [];
  const cred = streetCredLevel(user?.xp ?? 0);
  const totalPlays = Object.values(user?.plays ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const combined = Object.values(user?.scores ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);

  const changeCard = user && !user.isLegacy ? (
    <section className="v3-card wide" aria-labelledby="v3-h-change">
      <h2 id="v3-h-change">{isPlayer ? 'Change PIN' : 'Change password'}</h2>
      <p className="sub">Enter your current {isPlayer ? 'PIN' : 'password'} first. Other signed-in sessions will be signed out.</p>
      <form className="v3-form" onSubmit={(e) => void submitChange(e)} aria-busy={chg.state === 'busy'}>
        <SecretField id="v3-cur" label={isPlayer ? 'Current PIN' : 'Current password'} value={curSecret} onChange={setCurSecret} autoComplete="current-password" numeric={isPlayer} minLength={isPlayer ? 4 : undefined} maxLength={isPlayer ? 8 : 128} />
        <div className="v3-row2">
          <SecretField id="v3-new" label={isPlayer ? 'New PIN' : 'New password'} value={newSecret} onChange={setNewSecret} autoComplete="new-password" numeric={isPlayer} minLength={isPlayer ? 4 : 6} maxLength={isPlayer ? 8 : 128} hint={isPlayer ? '4 to 8 digits.' : '6 or more characters.'} />
          <SecretField id="v3-new2" label="Confirm" value={newSecret2} onChange={setNewSecret2} autoComplete="new-password" numeric={isPlayer} minLength={isPlayer ? 4 : 6} maxLength={isPlayer ? 8 : 128} />
        </div>
        {chg.msg && <div className={`v3-msg ${chg.state === 'ok' ? 'ok' : 'err'}`} role={chg.state === 'ok' ? 'status' : 'alert'}>{chg.msg}</div>}
        <div className="v3-actions">
          <button className="v3-pill block" type="submit" disabled={chg.state === 'busy'}>
            {chg.state === 'busy' ? <Busy>Saving…</Busy> : 'Save change'}
          </button>
        </div>
      </form>
    </section>
  ) : null;

  const signedIn = user ? (
    <>
      <section className="v3-card wide" aria-labelledby="v3-h-me">
        {flash && <div className="v3-msg ok" role="status" style={{ marginTop: 0, marginBottom: 16 }}>{flash} <a href="#/">Continue to the dashboard</a></div>}
        <div className="v3-who">
          <span className="v3-avatar" aria-hidden="true">{AVATAR_GLYPH[user.avatar] ?? '◈'}</span>
          <div>
            <h2 id="v3-h-me" style={{ marginBottom: 2 }}>{user.displayName}</h2>
            <p className="v3-muted">@{user.username}{user.note ? ` · ${user.note}` : ''}</p>
          </div>
          {roleInfo && <span className="v3-badge">{roleInfo.label}</span>}
          {user.isLegacy && <span className="v3-badge">Legacy token</span>}
        </div>
        {roleInfo && <p className="v3-muted" style={{ marginTop: 10 }}>{roleInfo.desc}</p>}

        {guestShowClock && (
          <div className="v3-msg ok" role="status">
            Guest access ends in
            <span className={`v3-clock${guestLeftMs < 2 * 3600000 ? ' amber' : ''}`} role="timer" aria-label="Guest access time left">{clock(guestLeftMs / 1000)}</span>
            <span className="v3-hint">Ends {formatDateTime(user?.expiresAt)}. The server enforces this; the clock is a display.</span>
          </div>
        )}
        {guestPlain && (
          <div className="v3-msg info" role="status">Time-limited access. The server decides when it ends.</div>
        )}
        {guestExpired && (
          <div className="v3-msg err" role="alert"><b>Guest access expired.</b> Ask Avraham for a new invite, or sign in with your own account.</div>
        )}

        {user.role !== 'recruiter_guest' && (
          <div className="v3-tiles">
            <div className="v3-tile"><small>Street Cred</small><b>LVL {cred.level}</b></div>
            <div className="v3-tile"><small>Eddies</small><b>€$ {(user.eddies ?? 0).toLocaleString()}</b></div>
            <div className="v3-tile"><small>Score · {ARCADE_GAMES.length} games</small><b>{combined.toLocaleString()}</b></div>
            <div className="v3-tile"><small>Runs</small><b>{totalPlays.toLocaleString()}</b></div>
          </div>
        )}

        <div className="v3-linkrow">
          <a className="v3-pill" href="#/">Dashboard</a>
          {hasPriv(user, 'manage_users') && <a className="v3-pill ghost" href="#/users">Users &amp; audit</a>}
          <a className="v3-pill ghost" href="/game/">Play</a>
          <button type="button" className="v3-pill ghost" disabled={signingOut} onClick={() => void handleSignOut()}>{signingOut ? <Busy>Signing out…</Busy> : 'Sign out'}</button>
        </div>
      </section>

      {changeCard}
      {user.isLegacy && (
        <section className="v3-card wide">
          <h2>Older main-password session</h2>
          <p className="sub">Sign in with an account to change a password or sync Arcade scores.</p>
        </section>
      )}

      <section className="v3-card wide" aria-labelledby="v3-h-priv">
        <h2 id="v3-h-priv">What this account can do</h2>
        {user.role === 'recruiter_guest' && <p className="sub">Sandbox: what you create is tagged and audited.</p>}
        <div className="v3-priv">
          {privileges.map((key) => (
            <div key={key}><strong>{PRIVILEGE_META[key]?.label ?? key}</strong><span>{PRIVILEGE_META[key]?.desc ?? key}</span></div>
          ))}
          {privileges.length === 0 && <p className="v3-muted">No extra access on this account.</p>}
        </div>
      </section>
    </>
  ) : null;

  const legacyOnly = isLegacyOnly ? (
    <section className="v3-card wide" aria-labelledby="v3-h-leg">
      {flash && <div className="v3-msg ok" role="status" style={{ marginTop: 0, marginBottom: 16 }}>{flash}</div>}
      <h2 id="v3-h-leg">Unlocked with the main password</h2>
      <p className="sub">
        {needsBootstrap
          ? 'Next step: create the owner account below. After that the main password is no longer needed for sign-in.'
          : 'This is the older way in. Sign in with an owner or player account to move over; an owner can turn the main password off in Users & audit.'}
      </p>
      <div className="v3-linkrow">
        <a className="v3-pill" href="#/">Dashboard</a>
        <button type="button" className="v3-pill ghost" onClick={() => void handleSignOut()}>Lock session</button>
      </div>
    </section>
  ) : null;

  /* ----- which state ----- */
  let body: ReactNode;
  if (!authReady && !user && !isLegacyOnly) {
    body = (
      <section className="v3-card" role="status" aria-live="polite">
        <p><span className="v3-spin" aria-hidden="true" />Checking your session…</p>
      </section>
    );
  } else if (user) {
    body = signedIn;
  } else {
    const form = needsBootstrap ? bootstrapCard : view === 'register' ? registerCard : signInCard;
    body = (
      <>
        {authError && !isExpiredMessage(authError) && !needsBootstrap && (
          <div className="v3-card v3-msg err" role="alert" style={{ marginTop: 0 }}>{authError}</div>
        )}
        {legacyOnly}
        {form}
      </>
    );
  }

  const title = user ? 'Your account.' : needsBootstrap ? 'Set up the owner.' : 'One door, clearly labelled.';
  const lede = user
    ? 'You are signed in. Manage your account below.'
    : needsBootstrap
      ? 'The site has no owner yet. Create the first one.'
      : 'Owner, player and guest access. Pick the way in that fits you.';

  return (
    <div className={`v3${paused ? ' paused' : ''}`}>
      <Sky still={still} />
      <header className="v3-nav">
        <a className="v3-brand" href="#/">AA&nbsp; Avraham Arazi<span>· homelab</span></a>
        <nav className="v3-links" aria-label="Main">
          <a href="#/">Home</a>
          <a href="#/services">Status</a>
          <a href="/game/">Play</a>
          <a href="#/apps">Apps</a>
          <a href="#/about">About</a>
          <a href="#/login">Owner</a>
        </nav>
        {user
          ? <a className="v3-pill ghost small" href="#/login" aria-current="page">Account</a>
          : <a className="v3-pill small" href="#/login" aria-current="page">Sign in</a>}
      </header>

      <div className="v3-hero">
        <div className="v3-hero-inner">
          <p className="v3-eyebrow">{user ? 'Account' : needsBootstrap ? 'First-time setup' : 'Sign in'}</p>
          <h1>{title}</h1>
          <p className="lede">{lede}</p>
        </div>
      </div>

      <main className="v3-main" id="main">
        <div className="v3-stack">{body}</div>
      </main>

      <footer className="v3-foot">
        <span>Served from my homelab</span>
        <button type="button" className="v3-quiet" aria-pressed={paused || reduced} disabled={reduced} onClick={() => setPaused((p) => !p)}>
          {reduced ? 'Motion off (system setting)' : paused ? 'Resume background motion' : 'Pause background motion'}
        </button>
      </footer>

      <nav className="v3-bottomnav" aria-label="Quick">
        <a href="#/">Home</a>
        <a href="#/services">Status</a>
        <a href="/game/">Play</a>
        <a href="#/apps">Apps</a>
        <a href="#/login" aria-current="page">{user ? 'Account' : 'Sign in'}</a>
      </nav>
    </div>
  );
}

function MainPasswordInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <input
        id="v3-boot-main"
        className="v3-input"
        type={show ? 'text' : 'password'}
        value={value}
        maxLength={128}
        autoComplete="off"
        aria-describedby="v3-boot-main-hint"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" aria-pressed={show} aria-label={`${show ? 'Hide' : 'Show'} main password`} onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</button>
    </>
  );
}
