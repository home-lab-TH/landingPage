import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import { createApp } from './server.js';
import { createAuthStore } from './auth-store.js';

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    }).on('error', reject);
  });
}

async function withServer(opts, fn) {
  const tempDir = path.join(os.tmpdir(), `homelab-nodes-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const app = createApp({
    store: createAuthStore({ memory: true }),
    notesFile: path.join(tempDir, 'notes.json'),
    uptimeFile: path.join(tempDir, 'uptime.json'),
    backgroundJobs: false,
    ...opts,
  });
  const srv = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const { port } = srv.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

test('/api/nodes probes LAN nodes via tcpProbe and Tailscale pve3 via hostAgent', async () => {
  const tcpCalls = [];
  const hostCalls = [];
  await withServer({
    tcpProbeImpl: async (host, port) => {
      tcpCalls.push({ host, port });
      return { online: host.startsWith('10.0.0.'), ms: 1 };
    },
    hostAgentImpl: async (method, apiPath) => {
      hostCalls.push({ method, apiPath });
      return { host: '100.125.47.108', port: 8006, online: true, ms: 34 };
    },
  }, async (base) => {
    const res = await getJson(`${base}/api/nodes`);
    assert.equal(res.status, 200);
    assert.equal(res.body.nodes.length, 3);
    const pve3 = res.body.nodes.find((n) => n.id === 'pve3');
    assert.equal(pve3.ip, '100.125.47.108');
    assert.equal(pve3.online, true);
    assert.equal(pve3.ms, 34);
    assert.match(pve3.role, /Office AI & Lab Node/);
    assert.equal(hostCalls.length, 1);
    assert.equal(hostCalls[0].apiPath, '/probe?host=100.125.47.108&port=8006');
    assert.equal(tcpCalls.length, 2);
  });
});

test('/api/nodes falls back to tcpProbe when hostAgent /probe errors', async () => {
  const tcpCalls = [];
  await withServer({
    tcpProbeImpl: async (host, port) => {
      tcpCalls.push({ host, port });
      return { online: false, ms: 15 };
    },
    hostAgentImpl: async () => {
      throw new Error('not found');
    },
  }, async (base) => {
    const res = await getJson(`${base}/api/nodes`);
    assert.equal(res.status, 200);
    const pve3 = res.body.nodes.find((n) => n.id === 'pve3');
    assert.equal(pve3.online, false);
    assert.equal(tcpCalls.length, 3);
  });
});
