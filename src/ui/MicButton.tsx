import { useEffect, useRef, useState } from 'react';
import { authHeaders } from '../lib';

// Tap to record, tap again to stop: the clip goes to ./api/jarvis/transcribe (local whisper on CT 111)
// and the text is handed to onText. Hidden where the browser can't record (no mic API or no HTTPS).
const MAX_MS = 120000;

export function MicButton({ pass, onText, onError, className = '' }: {
  pass: string; onText: (text: string) => void; onError: (message: string) => void; className?: string;
}) {
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle');
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<number>(0);

  useEffect(() => () => { window.clearInterval(timer.current); rec.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return null;

  const send = async (blob: Blob) => {
    setState('busy');
    try {
      const r = await fetch('./api/jarvis/transcribe', { method: 'POST', credentials: 'same-origin', body: blob, headers: authHeaders(pass, { 'Content-Type': blob.type || 'audio/webm' }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((b as { message?: string }).message || `Speech-to-text failed (${r.status}).`);
      const text = String((b as { text?: string }).text || '').trim();
      if (text) onText(text); else onError('Heard nothing. Try again a little closer to the mic.');
    } catch (e) { onError(e instanceof Error ? e.message : 'Speech-to-text failed.'); }
    finally { setState('idle'); }
  };

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      r.onstop = () => {
        window.clearInterval(timer.current);
        stream.getTracks().forEach((t) => t.stop());
        void send(new Blob(parts, { type: r.mimeType || 'audio/webm' }));
      };
      rec.current = r;
      r.start();
      setSecs(0); setState('rec');
      const t0 = Date.now();
      timer.current = window.setInterval(() => {
        const ms = Date.now() - t0;
        setSecs(Math.floor(ms / 1000));
        if (ms >= MAX_MS && r.state === 'recording') r.stop();
      }, 250);
    } catch { onError('The microphone is blocked. Allow it for this site in the browser settings.'); }
  };

  const click = () => { if (state === 'idle') void start(); else if (state === 'rec') rec.current?.stop(); };
  const label = state === 'rec' ? `Stop recording (${secs} s)` : state === 'busy' ? 'Turning speech into text' : 'Dictate';
  return (
    <button type="button" className={`mic-btn ${state} ${className}`} onClick={click} disabled={state === 'busy'} aria-label={label} title={label}>
      {state === 'rec' ? `■ ${secs}s` : state === 'busy' ? '…' : '🎙'}
    </button>
  );
}
