import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeCloud } from '../src/cloud.js';
import { makeApp } from '../src/server.js';
import { makeJobs } from '../src/jobs.js';

const origin = 'https://studio.example.org';
const id = 'org.example.demo';
const input = { id, device: 'px_9a', arch: 'arm64-v8a', sdk: 35, dpi: 'auto' };
const client = '1234-test.apps.googleusercontent.com';
const key = randomBytes(32).toString('base64');
const config = {
  RENDER_EXTERNAL_URL: origin,
  STUDIO_ADMIN_KEY: key,
  GOOGLE_CLIENT_ID: client,
  STUDIO_ADMIN_SUBS: '99',
  STUDIO_TEAM_SUBS: '20',
  PUBLIC_PACKAGES: id,
  TEAM_PACKAGES: id + ',org.example.team',
};

async function fixture(
  t,
  settings = {},
  verify = async () => {
    throw Error('test');
  },
) {
  let clock = Date.now();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cloud-test-'));
  const cloud = makeCloud(
    { ...config, ...settings },
    { now: () => clock, verify, releases: async (id) => ({ source: 'published', id, builds: [] }) },
  );
  const seen = [];
  const jobs = await makeJobs({
    directory,
    prepare: async ({ dir, provider }) => {
      seen.push(provider.credentials);
      const file = path.join(dir, 'base.apk');
      await writeFile(file, 'fixture');
      return { file, filename: 'base.apk', ext: 'apk', versionCode: 1, version: '1', parts: 1, size: 7 };
    },
  });
  const app = makeApp({
    cloud,
    jobs,
    readiness: async () => {},
    catalog: { getApp: async () => ({ id }), lookup: async () => ({ choices: [] }) },
    inspect: async ({ provider }) => {
      seen.push(provider.credentials);
      return { formats: ['apk'], versionCode: 1, fingerprint: 'private' };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    cloud.close();
    await jobs.close();
    await rm(directory, { recursive: true, force: true });
  });
  async function call(url, body, cookie = '', from = origin) {
    const r = await fetch('http://127.0.0.1:' + server.address().port + url, {
      headers: { 'Content-Type': 'application/json', Origin: from, Cookie: cookie },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    const raw = await r.text();
    assert.ok(!raw.includes(key) && !raw.includes('/etc/secrets') && !raw.includes('fixture.jwt.test'));
    const cookies = r.headers.getSetCookie();
    return {
      status: r.status,
      data: r.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : raw,
      headers: r.headers,
      cookie: cookies
        .map((s) => s.split(';')[0])
        .filter((s) => !s.endsWith('='))
        .join('; '),
    };
  }
  const admin = async () => (await call('/api/auth/admin', { key })).cookie;
  const issue = async (who, role) => (await call('/api/admin/codes', { role }, who)).data.code;
  const login = async (who, role) =>
    (await call('/api/auth/code', { code: await issue(who, role) })).cookie;
  return {
    call,
    admin,
    issue,
    login,
    seen,
    jobs,
    advance: (ms) => {
      clock += ms;
    },
  };
}
test('cloud needs an exact secure origin, separate sources and explicit package IDs', () => {
  for (const settings of [
    { STUDIO_ORIGIN: 'http://bad.test' },
    { STUDIO_ADMIN_KEY: 'short' },
    { PUBLIC_PACKAGES: '*' },
    { PUBLIC_PROVIDER_FILE: '/etc/secrets/nation-team.json' },
  ])
    assert.throws(() => makeCloud({ ...config, ...settings }));
  assert.throws(() => makeCloud({}));
  assert.throws(() => makeApp({ cloud: makeCloud(config), pages: true }));
});
test('public browsing works, anonymous downloads and cross-site login are blocked', async (t) => {
  const { call } = await fixture(t, { GOOGLE_CLIENT_ID: '' });
  assert.equal((await call('/healthz')).status, 200);
  assert.equal((await call('/api/lookup', { query: 'abc' })).status, 200);
  assert.equal((await call('/api/options')).data.cloud.google, false);
  assert.equal((await call('/api/preview', input)).status, 401);
  assert.equal((await call('/api/jobs', input)).status, 401);
  assert.equal((await call('/files/token')).status, 401);
  assert.equal((await call('/api/admin/status')).status, 403);
  assert.equal((await call('/api/auth/admin', { key }, '', origin + '.example')).status, 403);
  assert.equal((await call('/api/auth/admin', { key: 'no' })).status, 401);
  assert.equal((await call('/api/auth/challenge', {})).status, 503);
  assert.equal((await call('/api/auth/code', { code: 'arbitrary-account-value' })).status, 400);
  assert.equal((await call('/.env')).status, 404);
});
test('admin issues single-use codes, revokes sessions and never returns provider secrets', async (t) => {
  const { call, admin, issue, advance } = await fixture(t);
  const boss = await admin();
  const status = await call('/api/admin/status', null, boss);
  assert.equal(status.data.team.packages, 2);
  assert.equal((await call('/api/admin/codes', { role: 'admin' }, boss)).status, 400);
  const code = await issue(boss, 'team');
  const entry = await call('/api/auth/code', { code, role: 'admin' });
  assert.equal(entry.data.role, 'team');
  const set = entry.headers.get('set-cookie');
  for (const attr of ['__Host-nation=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/'])
    assert.ok(set.includes(attr));
  assert.equal((await call('/api/auth/code', { code })).status, 401);
  assert.equal((await call('/api/admin/status', null, entry.cookie)).status, 403);
  const old = await issue(boss, 'public');
  advance(601000);
  assert.equal((await call('/api/auth/code', { code: old })).status, 401);
  await call('/api/admin/revoke', {}, boss);
  assert.equal((await call('/api/session', null, entry.cookie)).data.role, null);
  assert.equal((await call('/api/session', null, boss)).data.role, 'admin');
  advance(3600_000);
  assert.equal((await call('/api/admin/status', null, boss)).status, 403);
});
test('preview tickets and prepared files are bound to one session, even for the same package', async (t) => {
  const { call, admin, login, seen, jobs } = await fixture(t);
  const boss = await admin(),
    a = await login(boss, 'public'),
    b = await login(boss, 'team');
  assert.equal(
    (await call('/api/preview', { ...input, id: 'org.example.team', role: 'team' }, a)).status,
    403,
  );
  const ticket = (await call('/api/preview', { ...input, provider: { credentials: 'override' } }, a))
    .data.ticket;
  const other = (await call('/api/preview', input, b)).data.ticket;
  assert.notEqual(ticket, other);
  const body = { ...input, format: 'apk', ticket, confirmed: true };
  assert.equal((await call('/api/jobs', body, b)).status, 409);
  const job = await call('/api/jobs', body, a);
  assert.equal(job.status, 202);
  await jobs.get(job.data.token).done;
  assert.deepEqual(
    seen.map((p) => path.basename(p)),
    ['nation-public.json', 'nation-team.json', 'nation-public.json'],
  );
  const url = '/files/' + job.data.token;
  assert.equal((await call('/api/jobs/' + job.data.token, null, b)).status, 404);
  assert.equal((await call(url, null, b)).status, 404);
  assert.equal((await call(url, null, boss)).status, 404);
  assert.equal((await call(url, null, a)).data, 'fixture');
  await call('/api/auth/logout', {}, a);
  assert.equal((await call(url, null, a)).status, 401);
});
test('Google uses a one-time browser nonce and verified subject for roles', async (t) => {
  let claims;
  const { call, advance } = await fixture(t, {}, async (jwt, aud) => {
    assert.equal(aud, client);
    if (jwt !== 'fixture.jwt.test') throw Error('bad signature');
    return claims;
  });
  const credential = 'fixture.jwt.test';
  const req = { credential, role: 'admin' };
  const base = {
    aud: client,
    exp: Date.now() / 1000 + 300,
    iss: 'https://accounts.google.com',
    email_verified: true,
    sub: '12',
  };
  for (const override of [
    { aud: 'wrong' },
    { iss: 'bad' },
    { email_verified: false },
    { exp: 1 },
    { nonce: 'wrong' },
    { sub: '' },
  ]) {
    const challenge = await call('/api/auth/challenge', {});
    claims = { ...base, nonce: challenge.data.nonce, ...override };
    assert.equal((await call('/api/auth/google', req, challenge.cookie)).status, 401);
  }
  for (const [sub, role] of [
    ['12', 'public'],
    ['20', 'team'],
    ['99', 'admin'],
  ]) {
    const challenge = await call('/api/auth/challenge', {});
    claims = { ...base, nonce: challenge.data.nonce, sub };
    const session = await call('/api/auth/google', req, challenge.cookie);
    assert.equal(session.data.role, role);
    assert.equal((await call('/api/auth/google', req, challenge.cookie)).status, 401);
    if (role === 'admin') {
      advance(7210000);
      assert.equal((await call('/api/session', null, session.cookie)).data.role, null);
    }
  }
});
test('Google scripts run only on the dedicated sign-in page', async (t) => {
  const { call } = await fixture(t);
  for (const url of ['/', '/admin', '/signin/google']) {
    const page = await call(url);
    assert.equal(page.status, 200);
    assert.equal(
      page.headers.get('content-security-policy').includes('accounts.google.com'),
      url === '/signin/google',
    );
  }
});
test('empty catalogs keep the provider offline', async (t) => {
  const { call, admin, login, seen } = await fixture(t, { PUBLIC_PACKAGES: '' });
  const user = await login(await admin(), 'public');
  assert.equal((await call('/api/preview', input, user)).status, 403);
  assert.equal((await call('/api/jobs', input, user)).status, 403);
  assert.equal(seen.length, 0);
});

test('the privacy notice is available to guests before either sign-in step', async (t) => {
  const { call } = await fixture(t);
  for (const path of ['/', '/signin/google']) {
    const page = await call(path);
    assert.match(page.data, /href="[./]+privacy[.]html"/);
  }
  const notice = await call('/privacy.html');
  assert.equal(notice.status, 200);
  assert.match(notice.data, /discards the ID token/);
  assert.doesNotMatch(notice.data, /<script/i);
});

test('the public release lookup works without any private catalog or provider', async (t) => {
  const { call, admin, seen } = await fixture(t, { TEAM_PACKAGES: '', PUBLIC_PACKAGES: '' });
  const boss = await admin();
  for (const who of ['', boss]) {
    const result = await call('/api/releases', { id }, who);
    assert.equal(result.status, 200);
    assert.equal(result.data.play, false);
    assert.equal(result.data.source, 'published');
    assert.equal(result.data.id, id);
  }
  assert.deepEqual(seen, []);
  assert.equal((await call('/api/releases', { id: '../invalid' }, boss)).status, 400);
  assert.equal((await call('/api/preview', input, boss)).status, 403);
});
test('a release is offered privately only to an authorized session for the exact package', async (t) => {
  const { call, admin, login } = await fixture(t);
  const boss = await admin(),
    person = await login(boss, 'public');
  const check = async (id, cookie) => (await call('/api/releases', { id, role: 'admin' }, cookie)).data;
  assert.equal((await check('org.example.team', person)).play, false);
  assert.equal((await check('org.example.team', boss)).play, true);
  assert.equal((await check(id, person)).play, true);
  assert.equal((await check(id, '')).play, false);
});
