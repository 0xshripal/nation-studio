import test from 'node:test';
import assert from 'node:assert/strict';
import { makePairing } from '../src/pair.js';
import { makePreviews } from '../src/previews.js';
import { makeApp } from '../src/server.js';
import { inspectVariant, prepare } from '../src/provider.js';
import { variantFrom } from '../src/config.js';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const id = 'com.example.example',
  selection = { device: 'px_9a', arch: 'arm64-v8a', sdk: 35, dpi: 'auto' };
const variant = variantFrom(selection);
const plan = {
  app: { package: id, version_code: 125, version_name: '1.25' },
  device: { profile: 'px_9a', abis: ['arm64-v8a'], sdk: 35, density: 420 },
  delivery: { package: id, version_code: 125, files: [{ name: 'base.apk', role: 'base', size: 1234 }] },
};

test('preview coalesces identical checks, expires and binds every filter', async () => {
  let count = 0;
  const views = makePreviews(async () => {
    count++;
    return { formats: ['apk'], versionCode: 3, fingerprint: 'server-only' };
  });
  const [a, b] = await Promise.all([views.check(id, variant), views.check(id, variant)]);
  assert.deepEqual(a, b);
  assert.equal(count, 1);
  assert.ok(!a.fingerprint);
  const ok = { ticket: a.ticket, confirmed: true };
  assert.equal(views.match(id, variant, ok, 'apk').versionCode, 3);
  for (const changes of [{ device: 'px_tablet' }, { sdk: 30 }, { dpi: '480' }, { arch: 'x86_64' }])
    assert.throws(() => views.match(id, { ...variant, ...changes }, ok, 'apk'), { status: 409 });
  assert.throws(() => views.match('org.other.app', variant, ok, 'apk'), { status: 409 });
  assert.throws(() => views.match(id, variant, { ticket: a.ticket }, 'apk'), { status: 409 });
  await views.check(id, variant, true);
  assert.throws(() => views.match(id, variant, ok, 'apk'), { status: 409 });
  const expired = makePreviews(async () => ({ formats: ['apk'] }), 0);
  const view = await expired.check(id, variant);
  assert.throws(() => expired.match(id, variant, { ...ok, ticket: view.ticket }, 'apk'), {
    status: 409,
  });
});

test('a changed release cannot silently start a transfer', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'studio-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const seen = [];
  const run = async (cmd) => {
    seen.push(cmd);
    return JSON.stringify(plan);
  };
  const expected = await inspectVariant({ id, variant }, run);
  await assert.rejects(
    prepare(
      { dir, id, variant, expected, signal: new AbortController().signal, update() {} },
      async (cmd, args) => {
        assert.equal(args[args.indexOf('-vc') + 1], '125');
        const different = JSON.parse(await run(cmd));
        different.delivery.files[0].size++;
        return JSON.stringify(different);
      },
    ),
    { status: 409 },
  );
  assert.deepEqual(seen, ['plan', 'plan']);
});

test('a remote PC requires a one-use Studio pairing and an explicit confirmed download', async (t) => {
  let invite,
    started = 0,
    checks = 0;
  const pairing = makePairing('pc.private.ts.net', (v) => {
    invite = v;
  });
  pairing.issue();
  const code = invite.split('@')[0].slice(4);
  const server = makeApp({
    pairing,
    readiness: async () => {},
    catalog: {
      getApp: async () => ({ id }),
      lookup: async () => ({ choices: [{ id, name: 'Example' }] }),
    },
    inspect: async (input) =>
      inspectVariant(input, async (cmd) => {
        assert.equal(cmd, 'plan');
        checks++;
        return JSON.stringify(plan);
      }),
    jobs: {
      start: () => {
        started++;
        return 'test';
      },
    },
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/';
  const origin = 'https://0xshripal.github.io';
  let bearer = '';
  const call = (endpoint, data, site = origin) =>
    fetch(url + endpoint, {
      method: 'POST',
      headers: {
        origin: site,
        'Content-Type': 'application/json',
        'sec-fetch-site': 'cross-site',
        authorization: 'Bearer ' + bearer,
      },
      body: JSON.stringify(data),
    });
  assert.equal((await call('lookup', {})).status, 401);
  assert.equal((await call('pair', { code }, 'https://example.com')).status, 403);
  bearer = (await (await call('pair', { code })).json()).session;
  assert.equal(bearer.length, 32);
  assert.equal((await call('pair', { code })).status, 401);
  assert.equal((await call('lookup', { query: 'Ex' })).status, 200);
  const job = { id, ...selection, format: 'apk' };
  assert.equal((await call('jobs', job)).status, 409);
  const check = await (await call('preview', job)).json();
  assert.equal(checks, 1);
  assert.equal(check.size, 1234);
  assert.equal((await call('jobs', { ...job, ticket: check.ticket })).status, 409);
  assert.equal(started, 0);
  assert.equal((await call('jobs', { ...job, ticket: check.ticket, confirmed: true })).status, 202);
  assert.equal(started, 1);
  assert.equal((await call('disconnect', {})).status, 200);
  assert.equal((await call('lookup', {})).status, 401);
});
