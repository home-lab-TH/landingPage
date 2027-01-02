import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFileSync, rmSync } from 'node:fs';
import { createApp } from './server.js';
import { createAuthStore } from './auth-store.js';
import { publicConfig } from './public-view.js';

const PASS = 'test-main-password';
process.env.DASHBOARD_PASSWORD = PASS;
// signed in with the main password unless anonymous is set
function getJson(url, { anonymous = false } = {}) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers: anonymous ? {} : { 'x-dashboard-password': PASS } }, (res) => {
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

const PRIVATE = /\b(?:10|100|192|172)\.\d+\.\d+\.\d+|ts\.net|:8006|crafty\.|jacob|ariel|backup2|SECRET/i;

test('signed-out visitors get no addresses, admin links, container names or friends\' apps; signed-in owners do', async () => {
  const env = { PROXMOX_URL: 'https://10.0.0.2:8006', PROXMOX_NODE: 'server', PROXMOX_READ_TOKEN_ID: 'x', PROXMOX_READ_TOKEN_SECRET: 'y' };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    await withServer({
      pveImpl: async (p) => {
        if (p.endsWith('/status')) return { cpu: 0.1, cpuinfo: { cpus: 12, model: 'i5' }, memory: { used: 1, total: 2 }, rootfs: {}, uptime: 5, pveversion: 'SECRET-version' };
        if (p.endsWith('/lxc')) return [{ vmid: 102, name: 'jacobs-app', status: 'running' }, { vmid: 104, name: 'ariel-docker', status: 'running' }, { vmid: 105, name: 'SECRET-name', status: 'running' }];
        if (p.endsWith('/storage')) return [{ active: 1, storage: 'backup2', type: 'dir' }];
        return [];
      },
      tcpProbeImpl: async () => ({ online: true, ms: 1 }),
      httpsHeadProbeImpl: async () => ({ online: true, ms: 9 }),
      slpPingImpl: async () => ({ online: true, ms: 1, version: '1', players: { online: 1, max: 20, sample: [{ name: 'SECRET-player' }] }, motd: 'hi' }),
      hostAgentImpl: async (_m, p) => (p === '/health' ? { at: 'now', temps: [], disks: [{ dev: '/dev/sda', serial: 'SECRET', passed: true }] } : { online: true, ms: 1, models: [], loaded: [] }),
    }, async (base) => {
      for (const route of ['stats', 'nodes', 'pve3', 'minecraft', 'health', 'uptime', 'services']) {
        const pub = await getJson(`${base}/api/${route}`, { anonymous: true });
        assert.equal(pub.status, 200, route);
        assert.doesNotMatch(JSON.stringify(pub.body), PRIVATE, route);
      }
      const stats = (await getJson(`${base}/api/stats`, { anonymous: true })).body;
      assert.deepEqual(stats.guests.map((g) => [g.id, g.status]), [[105, 'running']]);
      for (const route of ['registry', 'history/guest/105']) assert.equal((await getJson(`${base}/api/${route}`, { anonymous: true })).status, 401, route);

      const full = (await getJson(`${base}/api/stats`)).body;
      assert.equal(full.guests.length, 3);
      assert.equal(full.storage[0].name, 'backup2');
      assert.equal((await getJson(`${base}/api/nodes`)).body.nodes[0].url, 'https://10.0.0.2:8006');
      assert.ok((await getJson(`${base}/api/registry`)).body.network['105']);
    });
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('the public part of services.json has no addresses or friends\' apps', () => {
  const full = JSON.parse(readFileSync(new URL('./src/config/services.json', import.meta.url), 'utf8'));
  const pub = publicConfig(full);
  assert.doesNotMatch(JSON.stringify(pub), PRIVATE);
  assert.ok(pub.sites.length >= 4);
});
