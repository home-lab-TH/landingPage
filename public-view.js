// What signed-out visitors may see. Everyone with the `view_private` privilege gets the full data instead.
// Used by server.js (API answers) and vite.config.ts (the browser bundle must not contain the private part either).
const PRIVATE_GUESTS = new Set([102, 104]); // friends' containers
const PRIVATE_SITES = new Set(['jacob']);
const OWNER = 'avraham';

export const publicConfig = (c) => ({
  ...c,
  sites: c.sites.filter((s) => !PRIVATE_SITES.has(s.id)).map(({ check: _check, ...s }) => s),
  members: c.members.filter((m) => m.id === OWNER),
  stacks: {}, links: [], network: {},
});

export const publicStats = (d) => ({
  ...d,
  host: { ...d.host, version: '' },
  // id + status keep the "n of n running" counts and the portfolio's status dots working
  guests: d.guests.filter((g) => !PRIVATE_GUESTS.has(g.id)).map((g) => ({
    id: g.id, name: `Container ${g.id}`, type: g.type, status: g.status,
    cpu: 0, cpus: 0, mem: 0, maxmem: 0, disk: 0, maxdisk: 0, uptime: 0, tags: [],
  })),
  storage: [],
});

export const publicServices = (d) => ({ ...d, results: d.results.filter((r) => !PRIVATE_SITES.has(r.id)) });
export const publicUptime = (d) => ({ ...d, sites: Object.fromEntries(Object.entries(d.sites).filter(([id]) => !PRIVATE_SITES.has(id))) });

export const publicNodes = (d) => ({
  updatedAt: d.updatedAt,
  nodes: d.nodes.map(({ id, name, role, specs, online, ms }) => ({ id, name, role, specs, online, ms, ip: '', port: 0, url: '' })),
});

export const publicMinecraft = (d) => ({
  updatedAt: d.updatedAt,
  host: { node: d.host.node, ct: d.host.ct, ctName: d.host.ctName, nodeIp: '', ip: '', craftyUp: d.host.craftyUp, craftyMs: null, craftyUrls: [], backupSchedule: '' },
  servers: d.servers.map(({ id, name, joinAddress, type, ram, online, ms, version, players, motd }) => ({
    id, name, joinAddress, type, ram, online, ms, version, motd, players: { online: players.online, max: players.max, sample: [] },
  })),
});

export const publicPve3 = (d) => ({
  updatedAt: d.updatedAt,
  node: { id: d.node.id, name: d.node.name, online: d.node.online, ms: d.node.ms, mode: d.node.mode, specs: d.node.specs, ip: '', tsHost: '', network: '', backupSchedule: '', dualBoot: '' },
  guests: d.guests.map(({ id, status }) => ({ id, name: `Container ${id}`, status, ip: '', resources: '', role: '', url: null })),
  ollama: d.ollama,
  pve3Dashboards: [],
  localDashboards: [],
});

export const publicHealth = (d) => ({
  at: d.at, temps: d.temps,
  disks: [], disksOk: (d.disks || []).filter((x) => x.passed !== false).length, disksTotal: (d.disks || []).length,
});
