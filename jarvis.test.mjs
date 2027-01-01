import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { createApp } from './server.js';
import { createAuthStore } from './auth-store.js';

async function withServer(opts, fn) {
  const tempDir = path.join(os.tmpdir(), `homelab-jarvis-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const app = createApp({ store: createAuthStore({ memory: true }), notesFile: path.join(tempDir, 'notes.json'), uptimeFile: path.join(tempDir, 'uptime.json'), backgroundJobs: false, ...opts });
  const srv = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { await fn(`http://127.0.0.1:${srv.address().port}`); } finally {
    await new Promise((resolve) => srv.close(resolve));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const PASS = 'JarvisTestPassword!91';
const sample = { updated: '2026-12-26T23:00:00Z', backups: { ok: true, last_run: '2026-12-26T03:50:00Z' }, containers: { up: 21, total: 21, nodes_reached: 3, nodes_total: 3 }, minecraft: { players_online: 0, servers_online: 1 }, tiktok: { done: 30, waiting: 1, failed: 0 } };

test('/api/jarvis needs a login, returns homelab-status counts, 502 when unreachable', async (t) => {
  const prev = process.env.DASHBOARD_PASSWORD;
  process.env.DASHBOARD_PASSWORD = PASS;
  t.after(() => { if (prev === undefined) delete process.env.DASHBOARD_PASSWORD; else process.env.DASHBOARD_PASSWORD = prev; });

  await withServer({ statusImpl: async () => sample }, async (base) => {
    assert.equal((await fetch(`${base}/api/jarvis`)).status, 401);
    const ok = await fetch(`${base}/api/jarvis`, { headers: { 'x-dashboard-password': PASS } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), sample);
  });
  await withServer({ statusImpl: async () => { throw new Error('down'); } }, async (base) => {
    const bad = await fetch(`${base}/api/jarvis`, { headers: { 'x-dashboard-password': PASS } });
    assert.equal(bad.status, 502);
  });
});

test('/api/jarvis/transcribe needs a login, passes audio to voice-api, rejects non-audio', async (t) => {
  const prev = process.env.DASHBOARD_PASSWORD;
  process.env.DASHBOARD_PASSWORD = PASS;
  t.after(() => { if (prev === undefined) delete process.env.DASHBOARD_PASSWORD; else process.env.DASHBOARD_PASSWORD = prev; });
  let seen = null;
  const voiceImpl = async (buf, type) => { seen = { len: buf.length, type }; return { text: 'check the backups', language: 'en' }; };
  await withServer({ voiceImpl }, async (base) => {
    const audio = new Uint8Array([1, 2, 3, 4]);
    assert.equal((await fetch(`${base}/api/jarvis/transcribe`, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: audio })).status, 401);
    const ok = await fetch(`${base}/api/jarvis/transcribe`, { method: 'POST', headers: { 'Content-Type': 'audio/webm', 'x-dashboard-password': PASS }, body: audio });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { text: 'check the backups', language: 'en' });
    assert.deepEqual(seen, { len: 4, type: 'audio/webm' });
    const bad = await fetch(`${base}/api/jarvis/transcribe`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'x-dashboard-password': PASS }, body: 'hi' });
    assert.equal(bad.status, 400);
  });
  await withServer({ voiceImpl: async () => { throw new Error('down'); } }, async (base) => {
    const r = await fetch(`${base}/api/jarvis/transcribe`, { method: 'POST', headers: { 'Content-Type': 'audio/mp4', 'x-dashboard-password': PASS }, body: new Uint8Array([9]) });
    assert.equal(r.status, 502);
  });
});
