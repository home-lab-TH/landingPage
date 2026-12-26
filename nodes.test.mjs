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
    assert.match(pve3.role, /Office AI/);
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

test('/api/pve3 returns pve3 dashboards, local dashboards, guests and ollama models', async () => {
  await withServer({
    tcpProbeImpl: async (host, port) => ({ online: host.startsWith('10.0.0.'), ms: port === 3005 ? 4 : 2 }),
    hostAgentImpl: async (_method, apiPath) => {
      if (apiPath.startsWith('/ollama')) {
        return {
          online: true,
          models: [{ name: 'qwen3:8b', size: 5225388164, parameterSize: '8.2B', quantization: 'Q4_K_M', capabilities: ['completion', 'thinking'] }],
          loaded: [],
        };
      }
      const m = /port=(\d+)/.exec(apiPath);
      const port = m ? Number(m[1]) : 8006;
      return { online: port !== 8080, ms: 28 };
    },
  }, async (base) => {
    const res = await getJson(`${base}/api/pve3`);
    assert.equal(res.status, 200);
    assert.equal(res.body.node.id, 'pve3');
    assert.equal(res.body.node.online, true);
    assert.equal(res.body.node.mode, 'proxmox');
    assert.equal(res.body.guests.length, 5);
    assert.equal(res.body.guests[0].status, 'running');
    assert.equal(res.body.guests[2].status, 'ready');
    assert.equal(res.body.guests[3].name, 'ai-worker');
    assert.equal(res.body.guests[4].name, 'playwright');
    assert.equal(res.body.ollama.online, true);
    assert.equal(res.body.ollama.busy, false);
    assert.equal(res.body.ollama.models[0].name, 'qwen3:8b');
    assert.ok(res.body.pve3Dashboards.some((d) => d.id === 'open-webui' && d.online === true));
    assert.ok(res.body.localDashboards.some((d) => d.id === 'mission-control' && d.online === true));
    assert.ok(res.body.localDashboards.some((d) => d.id === 'ttyd-shell' && d.online === true));
  });
});

test('/api/minecraft exposes only Vanilla Paper on 25566 (bmc5 retired)', async () => {
  const pingCalls = [];
  await withServer({
    httpsHeadProbeImpl: async () => ({ online: true, ms: 9 }),
    slpPingImpl: async (host, port) => {
      pingCalls.push({ host, port });
      return {
        online: true,
        ms: 14,
        version: 'Paper 1.21.4',
        players: { online: 2, max: 20, sample: [{ name: 'Avraham', id: 'u1' }] },
        motd: 'Vanilla Paper Server',
      };
    },
  }, async (base) => {
    const res = await getJson(`${base}/api/minecraft`);
    assert.equal(res.status, 200);
    assert.equal(res.body.servers.length, 1);
    assert.equal(res.body.servers.some((s) => s.id === 'bmc5'), false);
    const [vanilla] = res.body.servers;
    assert.equal(vanilla.id, 'vanilla');
    assert.equal(vanilla.port, 25566);
    assert.equal(vanilla.joinAddress, 'mc2.avrahamarazi.com');
    assert.equal(vanilla.type, 'Paper');
    assert.equal(vanilla.online, true);
    assert.equal(vanilla.players.online, 2);
    assert.equal(pingCalls.length, 1);
    assert.equal(pingCalls[0].port, 25566);
  });
});
