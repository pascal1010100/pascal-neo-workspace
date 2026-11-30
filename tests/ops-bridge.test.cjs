const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
// Load the actual route modules on Node 20 without adding a test dependency.
require.extensions['.ts'] = (mod, filename) => {
  let source = fs.readFileSync(filename, 'utf8').replace(/"@\/([^\"]+)"/g, (_, value) => JSON.stringify(path.resolve(__dirname, '../src', value)));
  mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
};
const { POST } = require('../src/app/api/ops-bridge/github/route.ts');
const { GET } = require('../src/app/api/ops-bridge/health/route.ts');
const { OPS_PROJECTS } = require('../src/lib/ops-bridge/project-map.ts');
const originalFetch = global.fetch;
let records, calls, failProject, failComplete, failRead;
beforeEach(() => {
  records = []; calls = []; failProject = false; failComplete = false; failRead = false;
  process.env.GITHUB_WEBHOOK_SECRET = 'test-secret';
  process.env.NOTION_API_TOKEN = 'test-notion';
  process.env.NOTION_OPS_EVENTS_DATA_SOURCE_ID = 'test-source';
  process.env.OPS_HEALTH_TOKEN = 'test-health';
  global.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ url, method: options.method, body });
    const result = (value, status = 200) => new Response(JSON.stringify(value), { status });
    if (failRead) return result({}, 401);
    if (url.endsWith('/query')) return result({ results: body.filter ? records : [] });
    if (url.endsWith('/pages') && options.method === 'POST') {
      const record = { id: 'event-page', properties: body.properties }; records.push(record); return result(record);
    }
    if (options.method === 'PATCH') {
      if (url.endsWith('/event-page')) {
        if (failComplete) return result({}, 503);
        records[0].properties.Procesado = body.properties.Procesado;
      } else if (failProject) return result({}, 503);
    }
    return result({ id: 'readable' });
  };
});
after(() => { global.fetch = originalFetch; });
function request(payload = { repository: { id: 1069836211 }, ref: 'refs/heads/main', after: 'abc1234' }, options = {}) {
  const body = JSON.stringify(payload);
  return new Request('http://localhost/api/ops-bridge/github', { method: 'POST', body, headers: {
    'x-github-event': options.event ?? 'push', 'x-github-delivery': options.delivery ?? 'test-delivery',
    'x-hub-signature-256': options.signature ?? `sha256=${createHmac('sha256', 'test-secret').update(body).digest('hex')}`,
  } });
}
test('valid mapped event records pending, updates project, then completes; Sync untouched', async () => {
  assert.equal((await POST(request())).status, 200);
  assert.equal(records.length, 1); assert.equal(records[0].properties.Procesado.checkbox, true);
  const mutations = calls.filter(c => ['POST', 'PATCH'].includes(c.method) && !c.url.endsWith('/query'));
  assert.deepEqual(mutations.map(c => c.method), ['POST', 'PATCH', 'PATCH']);
  assert.equal(mutations[1].body.properties.Sync, undefined);
});
test('sequential redelivery does not create or update again', async () => {
  await POST(request()); calls = [];
  assert.equal((await (await POST(request())).json()).duplicate, true);
  assert.equal(records.length, 1); assert.equal(calls.length, 1);
});
for (const stage of ['project', 'completion']) test(`redelivery resumes after ${stage} failure`, async () => {
  if (stage === 'project') failProject = true; else failComplete = true;
  assert.equal((await POST(request())).status, 503);
  assert.equal(records[0].properties.Procesado.checkbox, false);
  failProject = failComplete = false;
  assert.equal((await POST(request())).status, 200);
  assert.equal(records.length, 1); assert.equal(records[0].properties.Procesado.checkbox, true);
});
test('invalid signature makes no upstream calls', async () => {
  assert.equal((await POST(request(undefined, { signature: 'sha256=bad' }))).status, 401); assert.equal(calls.length, 0);
});
test('unknown repo is ignored', async () => {
  assert.equal((await POST(request({ repository: { id: 999 } }))).status, 202); assert.equal(calls.length, 0);
});
test('null payload and missing delivery fail validation', async () => {
  assert.equal((await POST(request(null))).status, 400);
  assert.equal((await POST(request(undefined, { delivery: '' }))).status, 400); assert.equal(calls.length, 0);
});
test('health requires auth and detects failed Notion authentication', async () => {
  const req = () => new Request('http://localhost/health', { headers: { authorization: 'Bearer test-health' } });
  assert.equal((await GET(new Request('http://localhost/health'))).status, 401);
  failRead = true; assert.equal((await GET(req())).status, 503);
  failRead = false; const response = await GET(req()); assert.equal(response.status, 200);
  assert.equal((await response.json()).productionReady, false);
});


test('project map keeps canonical identities unique', () => {
  const unique = (values, label) => {
    const filtered = values.filter(Boolean);
    assert.equal(new Set(filtered).size, filtered.length, `duplicate ${label} in project map`);
  };
  unique(OPS_PROJECTS.map(p => p.opsId), 'Ops ID');
  unique(OPS_PROJECTS.map(p => p.notionPageId), 'Notion page ID');
  unique(OPS_PROJECTS.map(p => p.githubRepoId), 'GitHub repo ID');
  unique(OPS_PROJECTS.map(p => p.githubRepo), 'GitHub repository');
  unique(OPS_PROJECTS.map(p => p.vercelProjectId), 'Vercel project ID');
  unique(OPS_PROJECTS.flatMap(p => p.supabaseRefs), 'Supabase ref');
  for (const project of OPS_PROJECTS) {
    assert.match(project.opsId, /^pascaldev:/);
    assert.ok(project.notionPageId, `missing Notion page for ${project.opsId}`);
    assert.equal(Boolean(project.githubRepoId), Boolean(project.githubRepo), `partial GitHub identity for ${project.opsId}`);
  }
});

const { deliveryKey, compareEventTime } = require('../src/lib/ops-bridge/event-contract.ts');
test('delivery identity is provider scoped and rejects malformed IDs', () => {
  assert.notEqual(deliveryKey('github', 'abc'), deliveryKey('vercel', 'abc'));
  assert.throws(() => deliveryKey('github', ''));
  assert.throws(() => deliveryKey('github', 'a:b'));
});
test('event ordering never substitutes receipt time for unknown provider time', () => {
  const a = '2026-11-30T12:00:00Z', b = '2026-11-30T13:00:00Z';
  assert.equal(compareEventTime(a,b), 'older');
  assert.equal(compareEventTime(b,a), 'newer');
  assert.equal(compareEventTime(a,a), 'reconcile');
  assert.equal(compareEventTime(null,b), 'reconcile');
  assert.equal(compareEventTime('invalid',b), 'reconcile');
});
test('new Company OS projects resolve by numeric GitHub ID', () => {
  for (const [id, suffix] of [['1473627515','spiral-spirit-tattoo'],['1422633675','taylor-fractional-leadership'],['1440375458','taller-caos']]) {
    assert.equal(OPS_PROJECTS.find(p => p.githubRepoId === id)?.opsId, 'pascaldev:' + suffix);
  }
});

test('runtime identity rejects invalid provider and non-string or newline IDs', () => {
  assert.throws(() => deliveryKey('other', 'abc'));
  assert.throws(() => deliveryKey('github', 123));
  assert.throws(() => deliveryKey('github', 'abc\n'));
});
test('ordering requires canonical UTC and rejects impossible dates', () => {
  const b = '2026-11-30T13:00:00Z';
  for (const a of ['2026-11-30', '2026-11-30T12:00:00', '2026-02-30T12:00:00Z']) assert.equal(compareEventTime(a,b), 'reconcile');
  assert.equal(compareEventTime('2026-11-30T12:00:00.123Z',b), 'older');
  assert.equal(compareEventTime(['2026-11-30T12:00:00Z'],b), 'reconcile');
});
