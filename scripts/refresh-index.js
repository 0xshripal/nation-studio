import { readFile, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { validPackage } from '../src/config.js';

// Keep only factual release metadata. No binaries, descriptions, or signing keys
// are copied into the server. Check the mirror against F-Droid's own entry.
const [entryFile, indexFile] = process.argv.slice(2);
const repo = 'https://f-droid.org/repo';
async function read(url, limit) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000), redirect: 'error' });
  if (!response.ok) throw new Error('Unable to fetch release metadata (' + response.status + ').');
  const buffers = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.length;
    if (bytes > limit) throw new Error('Index exceeds its declared size.');
    buffers.push(part);
  }
  return Buffer.concat(buffers);
}
const entry = JSON.parse(
  entryFile ? await readFile(entryFile) : await read(repo + '/entry.json', 1024 * 1024),
);
const { size, sha256, name } = entry.index;
if (name !== '/index-v2.json' || !Number.isSafeInteger(size) || size > 160 * 1024 * 1024)
  throw new Error('Invalid entry.');
const raw = indexFile
  ? await readFile(indexFile)
  : await read('https://ftp.fau.de/fdroid/repo/index-v2.json', size);
if (raw.length !== size || createHash('sha256').update(raw).digest('hex') !== sha256)
  throw new Error('F-Droid index checksum mismatch. Keep the current catalog.');
const data = JSON.parse(raw);
if (data.repo.address !== repo || data.repo.timestamp !== entry.timestamp)
  throw new Error('Unexpected F-Droid metadata.');
const packages = Object.create(null);
for (const [id, pkg] of Object.entries(data.packages)) {
  if (!validPackage(id) || pkg.metadata.antiFeatures?.KnownVuln) continue;
  const rows = [];
  for (const v of Object.values(pkg.versions)) {
    const { manifest: m, file } = v,
      code = m?.versionCode,
      sdk = m?.usesSdk?.minSdkVersion;
    if (
      v.releaseChannels?.length ||
      v.antiFeatures?.KnownVuln ||
      !Number.isSafeInteger(code) ||
      code < 1 ||
      !Number.isSafeInteger(sdk) ||
      sdk < 1 ||
      sdk > 35 ||
      !m.versionName ||
      file?.name !== '/' + id + '_' + code + '.apk' ||
      !Number.isSafeInteger(file.size) ||
      file.size <= 0
    )
      continue;
    const cpu = m.nativecode || [];
    if (cpu.length && !cpu.some((a) => ['arm64-v8a', 'armeabi-v7a', 'x86_64'].includes(a))) continue;
    rows.push([code, String(m.versionName).slice(0, 75), file.size, sdk, cpu]);
  }
  if (rows.length) packages[id] = rows;
}
if (!Object.keys(packages).length) throw new Error('No public packages in index.');
const output = gzipSync(JSON.stringify({ timestamp: entry.timestamp, sha256, packages }), { level: 9 });
const tmp = new URL('../data/fdroid.json.gz.tmp', import.meta.url);
await writeFile(tmp, output);
await rename(tmp, new URL('../data/fdroid.json.gz', import.meta.url));
console.log(
  'Verified ' + Object.keys(packages).length + ' packages, ' + output.length + ' compressed bytes.',
);
