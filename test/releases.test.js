import test from 'node:test';
import assert from 'node:assert/strict';
import { garenaRelease, fdroidReleases, makeReleaseLookup } from '../src/releases.js';
import { indexedRelease } from '../src/releases.js';
import { asPlan, matchingBuilds, safeApk } from '../public/published.js';
import { systems } from '../src/config.js';

const ffi = 'com.garena.game.ffi',
  vlc = 'org.videolan.vlc';
const head = {
  status: 200,
  headers: { 'content-length': '567145201', etag: '"10c2b7cabdca972718b751910e58d875"' },
};
test('Free Fire India is one original file for both ARM ABIs, not an x86 APK', () => {
  const { builds } = garenaRelease(head);
  assert.equal(builds.length, 1);
  assert.equal(builds[0].version, '1.134.1');
  assert.equal(builds[0].versionCode, 2019121268);
  assert.equal(builds[0].size, 567145201);
  assert.equal(safeApk(builds[0], ffi), true);
  for (const arch of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
    for (const sdk of Object.keys(systems)) {
      const matches = matchingBuilds(builds, { arch, sdk, dpi: 480 }, systems);
      assert.equal(matches.length, arch === 'x86_64' ? 0 : 1);
    }
  }
  const plan = asPlan(builds[0], 'Garena');
  assert.equal(plan.files[0].name, 'FreeFireIndia.apk');
  assert.deepEqual(plan.formats, ['apk']);
  assert.ok(plan.direct);
  assert.equal(safeApk(builds[0], vlc), false);
});
test('source changes invalidate labels, network failures are dated', () => {
  assert.ok(garenaRelease(null).snapshot);
  assert.deepEqual(garenaRelease({ status: 404 }).builds, []);
  for (const change of [{ etag: '"other"' }, { 'content-length': '123' }]) {
    const result = garenaRelease({ ...head, headers: { ...head.headers, ...change } });
    assert.ok(result.changed);
    assert.equal(result.builds.length, 0);
  }
});
function row(
  code,
  abi = 'arm64-v8a',
  url = 'https://f-droid.org/repo/' + vlc + '_' + code + '.apk',
  extra = '',
) {
  return (
    '<li class="package-version"><div class="package-version-header"><b>Version 3.7.2</b> (' +
    code +
    ') ' +
    extra +
    '</div><code class="package-nativecode">' +
    abi +
    '</code><p class="package-version-requirement">This version requires Android 12 or newer.</p><p class="package-version-download"><a href="' +
    url +
    '">Download APK</a> 46 MiB</p></li>'
  );
}
test('F-Droid filters versions, Android, CPU, duplicates and untrusted links', () => {
  const html =
    row(1001) +
    row(1001) +
    row(1002, 'x86_64') +
    row(1003, 'arm64-v8a', 'https://example.com/repo/' + vlc + '_1003.apk') +
    row(1004, 'arm64-v8a', 'https://f-droid.org/repo/org.wrong.app_1004.apk') +
    row(1005, 'x86', undefined, 'beta');
  const { builds } = fdroidReleases(vlc, html);
  assert.deepEqual(
    builds.map((b) => b.versionCode),
    [1001, 1002],
  );
  assert.equal(builds[0].sizeLabel, '46 MiB');
  assert.equal(matchingBuilds(builds, { sdk: 30, arch: 'arm64-v8a' }, systems).length, 0);
  assert.equal(matchingBuilds(builds, { sdk: 31, arch: 'x86_64' }, systems)[0].versionCode, 1002);
  assert.ok(safeApk(builds[0], vlc));
  assert.ok(!safeApk({ ...builds[0], url: builds[0].url + '?x=1' }, vlc));
  assert.ok(!safeApk({ ...builds[0], versionCode: 1002 }, vlc));
  assert.deepEqual(fdroidReleases(vlc, '<p>Nothing</p>').builds, []);
});
test('release lookup coalesces requests and only accepts package names', async () => {
  let calls = 0;
  const lookup = makeReleaseLookup(async () => {
    calls++;
    return { builds: [] };
  });
  await assert.rejects(lookup('https://other.test/x'), { status: 400 });
  await Promise.all([lookup(vlc), lookup(vlc), lookup(vlc)]);
  await lookup(vlc);
  assert.equal(calls, 1);
  await lookup(vlc, true);
  assert.equal(calls, 2);
});

test('the offline index supplies distinct APK URLs for VLC even if the website times out', async () => {
  const release = await makeReleaseLookup()(vlc);
  assert.equal(release.source, 'F-Droid');
  assert.ok(release.snapshot);
  const links = new Set();
  for (const arch of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
    const [build] = matchingBuilds(release.builds, { sdk: 35, arch }, systems);
    assert.ok(build.size > 0);
    assert.ok(safeApk(build, vlc));
    links.add(build.url);
  }
  assert.equal(links.size, 3);
  assert.deepEqual(indexedRelease('com.example.not.a.real.app').builds, []);
  assert.throws(() => indexedRelease('invalid-url/'), { status: 400 });
});
