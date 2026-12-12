import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { parseInput, readListing, readSearch } from '../src/store.js';
import { jobTimeoutMs, profiles, variantFrom, Problem } from '../src/config.js';
import { prepare, inspectVariant, validatePlan } from '../src/provider.js';
import { formats, resolveFormat, xapkLayout } from '../src/formats.js';
import { makeJobs } from '../src/jobs.js';
import { makeApp } from '../src/server.js';

const id = 'com.poshantracker';
const v = variantFrom({ device: 'px_9a', arch: 'arm64-v8a', sdk: 35, dpi: '480' });
const app = { id, name: 'Poshan Tracker', developer: 'Example publisher', icon: null };
const opts = { device: v.device, arch: v.arch, sdk: v.sdk, dpi: v.dpi };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const jsonPost = (data) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

test('link, id and multi-word name take the appropriate paths', () => {
  assert.deepEqual(
    parseInput('https://play.google.com/store/apps/details?id=com.poshantracker&hl=en_IN&pli=1'),
    { id },
  );
  assert.deepEqual(parseInput('play.google.com/store/apps/details?id=' + id), { id });
  assert.deepEqual(parseInput(id), { id });
  assert.deepEqual(parseInput('Poshan Tracker'), { name: 'Poshan Tracker' });
  for (const input of [
    'https://play.google.com.evil.example/details?id=x.y',
    'https://play.google.com/store/apps/details?id=../secret',
    '//invalid',
  ]) {
    assert.throws(() => parseInput(input), Problem);
  }
  assert.throws(() => variantFrom({ ...opts, device: '/tmp/file' }), Problem);
});

test('scrapes structured listings and deduplicates app-name choices', () => {
  const ld = {
    '@type': 'SoftwareApplication',
    name: app.name,
    author: { name: app.developer },
    url: 'https://play.google.com/store/apps/details?id=' + id,
  };
  assert.deepEqual(
    readListing('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>', id),
    app,
  );
  assert.throws(() => readListing('<h1>Consent needed</h1>', id), Problem);
  const href = '/store/apps/details?id=' + id;
  const html =
    '<a href="' + href + '" aria-label="Poshan Tracker"></a><a href="' + href + '">duplicate</a>';
  assert.deepEqual(readSearch(html), [{ id, name: 'Poshan Tracker' }]);
});

// Model the documented v0.9.1 plan and manifest. Fixture bytes never reach the shipped web service.
function fixture(roles, mismatch = false) {
  const content = Buffer.from('fixture payload');
  const digest = createHash('sha256').update(content).digest('hex');
  const names = { base: 'base.apk', split: 'split_config.xxhdpi.apk', obb: 'main.42.' + id + '.obb' };
  const files = roles.map((role) => ({
    role,
    name: names[role],
    size: content.length,
    play_sha256: digest,
    ...(role === 'split' && { split: 'config.xxhdpi' }),
  }));
  const info = { package: id, version_code: 42, version_name: '2.0' };
  const device = { profile: v.device, sdk: 35, density: 480, abis: [v.arch] };
  const plan = { app: info, device, delivery: { package: id, version_code: 42, files } };
  const calls = [];
  async function invoke(command, args) {
    calls.push([command, args]);
    if (command === 'plan') return JSON.stringify(plan);
    const dir = args[args.indexOf('-out') + 1];
    for (const f of files) await writeFile(path.join(dir, f.name), content);
    const manifest = {
      schema: 'playfetch/v1',
      source: { kind: 'google-play' },
      device,
      app: info,
      files: files.map((f) => ({
        ...f,
        local: { sha256: mismatch ? 'wrong' : digest },
        verified: !mismatch,
      })),
    };
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    return '';
  }
  return { plan, calls, invoke, content };
}

for (const [ext, roles, format] of [
  ['apk', ['base']],
  ['apks', ['base', 'split']],
  ['zip', ['base', 'split', 'obb']],
  ['apk', ['base'], 'apk'],
  ['zip', ['base'], 'zip'],
  ['zip', ['base', 'split'], 'zip'],
  ['apks', ['base'], 'apks'],
  ['apks', ['base', 'split'], 'apks'],
  ['xapk', ['base'], 'xapk'],
  ['xapk', ['base', 'split'], 'xapk'],
  ['xapk', ['base', 'obb'], 'xapk'],
  ['xapk', ['base', 'split', 'obb'], 'xapk'],
]) {
  test('HTTP ' + (format || 'default') + ' for ' + roles.join('+') + ' delivers .' + ext, async (t) => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'variant-test-'));
    const fx = fixture(roles);
    const jobs = await makeJobs({
      directory: tmp,
      lifetime: 45_000,
      prepare: (input) => prepare(input, fx.invoke),
    });
    const catalog = { lookup: async () => ({ app }), getApp: async () => app };
    const server = makeApp({
      jobs,
      catalog,
      inspect: (input) => inspectVariant(input, fx.invoke),
      readiness: async () => {},
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      await jobs.close();
      await rm(tmp, { recursive: true, force: true });
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    const view = await (await fetch(base + '/api/preview', jsonPost({ id, ...opts }))).json();
    assert.equal(view.versionCode, 42);
    assert.equal(fx.calls.length, 1);
    assert.ok(!('fingerprint' in view));
    const started = await fetch(
      base + '/api/jobs',
      jsonPost({ id, ...opts, format, ticket: view.ticket, confirmed: true }),
    );
    assert.equal(started.status, 202);
    const { token } = await started.json();
    await jobs.get(token).done;
    const result = await (await fetch(base + '/api/jobs/' + token)).json();
    assert.equal(result.ext, ext);
    assert.equal(result.version, '2.0');
    assert.equal(result.parts, roles.length);
    assert.equal(result.obbCount, roles.includes('obb') ? 1 : 0);
    assert.equal(result.filename, id + '-42.' + ext);
    const download = await fetch(base + result.download);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.equal(download.status, 200);
    assert.equal(bytes.length, result.size);
    const disposition = download.headers.get('content-disposition');
    assert.match(disposition, /^attachment;/);
    assert.equal(/;\s*filename="?([^";]+)"?(?:;|$)/i.exec(disposition)?.[1], result.filename);
    assert.equal(
      download.headers.get('content-type'),
      ext === 'apk' ? 'application/vnd.android.package-archive' : 'application/zip',
    );
    if (ext === 'apk') assert.deepEqual(bytes, fx.content);
    else {
      assert.equal(bytes.subarray(0, 2).toString(), 'PK');
      if (ext === 'xapk') {
        // Read the first stored local header. Only the generated public manifest goes here.
        assert.equal(bytes.readUInt16LE(8), 0);
        const nameEnd = 30 + bytes.readUInt16LE(26);
        assert.equal(bytes.toString('utf8', 30, nameEnd), 'manifest.json');
        const start = nameEnd + bytes.readUInt16LE(28);
        const meta = JSON.parse(bytes.toString('utf8', start, start + bytes.readUInt32LE(18)));
        assert.equal(meta.package_name, id);
        assert.equal(meta.name, app.name);
        assert.equal(meta.xapk_version, 2);
        assert.equal(meta.version_code, '42');
        assert.equal(meta.total_size, fx.content.length * roles.length);
        assert.deepEqual(meta.split_apks[0], { file: id + '.apk', id: 'base' });
        assert.deepEqual(meta.split_configs, roles.includes('split') ? ['config.xxhdpi'] : []);
        assert.equal(meta.expansions.length, result.obbCount);
        if (result.obbCount)
          assert.equal(meta.expansions[0].install_path, 'Android/obb/' + id + '/main.42.' + id + '.obb');
        assert.ok(!bytes.includes(Buffer.from('play_sha256')));
      } else {
        for (const f of fx.plan.delivery.files) assert.ok(bytes.includes(Buffer.from(f.name)));
        assert.ok(!bytes.includes(Buffer.from('manifest.json')));
      }
      assert.ok(!bytes.includes(Buffer.from('session.json')));
    }
    for (const [, args] of fx.calls) {
      for (const [key, value] of [
        ['-profile', v.device],
        ['-abi', v.arch],
        ['-sdk', '35'],
        ['-dpi', '480'],
        ['-timeout', args === fx.calls[0][1] ? '50s' : jobTimeoutMs / 60_000 + 'm'],
      ]) {
        assert.equal(args[args.indexOf(key) + 1], value);
      }
    }
    assert.ok(fx.calls[1][1].includes('-vc'));
    assert.equal((await fetch(base + '/files/missing')).status, 410);
  });
}

test('invalid choices are rejected before login, and incompatible formats skip the file transfer', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nation-formats-'));
  let fx;
  let checks = 0;
  const jobs = await makeJobs({ directory, prepare: (input) => prepare(input, fx.invoke) });
  const server = makeApp({
    jobs,
    inspect: (input) => inspectVariant(input, fx.invoke),
    catalog: { getApp: async () => app },
    readiness: async () => {
      checks++;
    },
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await jobs.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const available = await (await fetch(base + '/api/options')).json();
  assert.deepEqual(available.formats, formats);
  const start = (format) => fetch(base + '/api/jobs', jsonPost({ id, ...opts, format }));
  for (const invalid of ['../apk', '.exe', 'aab', '', null, ['xapk']]) {
    assert.equal((await start(invalid)).status, 400);
  }
  assert.equal(checks, 0);
  for (const [format, roles, alternatives] of [
    ['apk', ['base', 'split'], ['apks', 'xapk', 'zip']],
    ['apk', ['base', 'obb'], ['xapk', 'zip']],
    ['apks', ['base', 'split', 'obb'], ['xapk', 'zip']],
  ]) {
    fx = fixture(roles);
    const view = await (
      await fetch(base + '/api/preview', jsonPost({ id, ...opts, refresh: true }))
    ).json();
    const failed = await fetch(
      base + '/api/jobs',
      jsonPost({ id, ...opts, ticket: view.ticket, confirmed: true, format }),
    );
    assert.equal(failed.status, 422);
    assert.deepEqual((await failed.json()).alternatives, alternatives);
    assert.deepEqual(
      fx.calls.map(([cmd]) => cmd),
      ['plan'],
    );
    for (const alt of alternatives) assert.equal(resolveFormat(alt, fx.plan.delivery.files), alt);
  }
});

test('XAPK preserves split ids and rejects collisions', () => {
  const fx = fixture(['base', 'split']);
  const files = fx.plan.delivery.files;
  files[1].split = 'feature.audio';
  assert.equal(xapkLayout(files, fx.plan.app).manifest.split_apks[1].id, 'feature.audio');
  files[1].split = 'base';
  assert.throws(() => xapkLayout(files, fx.plan.app), Problem);
});

test('rejects density splits, missing base, invalid sizes and wrong profiles', () => {
  const { plan } = fixture(['base', 'split']);
  assert.throws(() => validatePlan(plan, id, { ...v, dpi: 'nodpi' }), /density-specific/);
  assert.throws(() => validatePlan(plan, id, { ...v, arch: 'x86_64' }), /different/);
  plan.delivery.files[1].size = Number.MAX_SAFE_INTEGER;
  assert.throws(() => validatePlan(plan, id, v), /size is invalid/);
  plan.delivery.files.shift();
  assert.throws(() => validatePlan(plan, id, v), /Invalid base/);
});

test('all three profiles accept multi-file plans above 256 MiB', () => {
  assert.deepEqual(
    profiles.map((p) => p.name),
    ['Android', 'Tablet', 'Google Play Games'],
  );
  for (const profile of profiles) {
    const variant = variantFrom({
      device: profile.id,
      arch: profile.arch,
      sdk: profile.sdk,
      dpi: 'auto',
    });
    const { plan } = fixture(['base', 'split', 'obb']);
    plan.device = { profile: profile.id, abis: [profile.arch], sdk: profile.sdk, density: profile.dpi };
    plan.delivery.files[2].size = 5 * 1024 ** 3;
    assert.equal(validatePlan(plan, id, variant).length, 3);
  }
});

test('a host can explicitly limit total size across base and splits', () => {
  const { plan } = fixture(['base', 'split']);
  for (const f of plan.delivery.files) f.size = 150 * 1024 ** 2;
  const program = `
    import {validatePlan} from './src/provider.js';
    import assert from 'node:assert/strict';
    assert.throws(() => validatePlan(${JSON.stringify(plan)}, '${id}', ${JSON.stringify(v)}), {status:413});
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', program], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, MAX_DOWNLOAD_MIB: '256' },
  });
});

test('a 300 MiB APK supports HTTP resume beyond the old boundary', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nation-large-'));
  const { plan } = fixture(['base']);
  const file = plan.delivery.files[0];
  file.size = 300 * 1024 ** 2;
  delete file.play_sha256;
  async function simulate(command, args) {
    if (command === 'plan') return JSON.stringify(plan);
    const dir = args[args.indexOf('-out') + 1];
    const handle = await open(path.join(dir, file.name), 'wx');
    try {
      await handle.write(Buffer.from('END'), 0, 3, file.size - 3);
    } finally {
      await handle.close();
    }
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        schema: 'playfetch/v1',
        source: { kind: 'google-play' },
        app: plan.app,
        device: plan.device,
        files: [file],
      }),
    );
  }
  const jobs = await makeJobs({ directory, prepare: (input) => prepare(input, simulate) });
  const server = makeApp({
    jobs,
    inspect: (input) => inspectVariant(input, simulate),
    catalog: { getApp: async () => app },
    readiness: async () => {},
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await jobs.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const view = await (await fetch(base + '/api/preview', jsonPost({ id, ...opts }))).json();
  const started = await fetch(
    base + '/api/jobs',
    jsonPost({ id, ...opts, ticket: view.ticket, confirmed: true }),
  );
  const job = await started.json();
  assert.equal(job.jobTimeoutMs, jobTimeoutMs);
  await jobs.get(job.token).done;
  const result = await (await fetch(base + '/api/jobs/' + job.token)).json();
  assert.equal(result.size, file.size);
  const range = await fetch(base + result.download, { headers: { Range: 'bytes=-3' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'END');
});

test('low storage reports the disk requirement before the pull', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nation-space-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fx = fixture(['base', 'obb']);
  fx.plan.delivery.files[1].size = 1024 ** 5;
  await assert.rejects(
    prepare({ dir, id, variant: v, signal: new AbortController().signal, update() {} }, fx.invoke),
    { status: 507 },
  );
  assert.equal(fx.calls.length, 1);
});

test('a checksum mismatch never yields an artifact', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'variant-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fx = fixture(['base'], true);
  await assert.rejects(
    prepare({ dir, id, variant: v, signal: new AbortController().signal, update() {} }, fx.invoke),
    /integrity/,
  );
});

test('jobs enforce concurrency, expiry and clean partial files on failure', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'variant-test-'));
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const jobs = await makeJobs({
    directory: dir,
    lifetime: 10,
    prepare: async ({ id: name, dir: work }) => {
      await gate;
      await writeFile(path.join(work, 'partial'), 'x');
      if (name === 'fail') throw new Problem(422, 'unavailable');
      return {};
    },
  });
  t.after(async () => {
    await jobs.close();
    await rm(dir, { recursive: true, force: true });
  });
  const first = jobs.get(jobs.start({ id: 'ok' }));
  const other = jobs.get(jobs.start({ id: 'fail' }));
  assert.throws(() => jobs.start({ id: 'busy' }), /full/);
  release();
  await Promise.all([first.done, other.done]);
  assert.equal(other.state, 'failed');
  await assert.rejects(readFile(path.join(other.dir, 'partial')), { code: 'ENOENT' });
  await pause(30);
  assert.throws(() => jobs.get(first.token), /expired/);
});
