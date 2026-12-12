import axios from 'axios';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { root } from '../src/config.js';

const version = 'v0.9.1';
const targets = {
  'linux-x64': ['linux-amd64', '7c91fa249309ee2e4105b12a7dedcbdba5d8c20d2f978442d59669c3e5350293'],
  'linux-arm64': ['linux-arm64', '847d69a40a240f779c213783af13e90e01a0b5adb500452be7a9ba87efd644dc'],
  'darwin-x64': ['darwin-amd64', '2dd8cb5535d9e5a06094cc26258b8285457ab2b4fec63c2acb0848f4410d607f'],
  'darwin-arm64': ['darwin-arm64', '1bdf7d068ef03cbd024771d305a1d04e59f3a9b61a462929446066fa2d9fd9e0'],
  'win32-x64': ['windows-amd64.exe', 'aa527dde825e6d93f32bcbd7d310b41bb40f074bd892b49d7633153c384d6a05'],
  'win32-arm64': ['windows-arm64.exe', 'd48a3f51e5c2cb21c5b34cf357d9a5c110b70938351cbc2973a2bc9b64714f'],
};
const target = targets[process.platform + '-' + process.arch];
if (!target)
  throw new Error('Build playfetch v0.9.1 from source and set PLAYFETCH_BIN to its absolute path.');
const [asset, digest] = target;
const url =
  'https://github.com/Exmeaning/playfetch/releases/download/' +
  version +
  '/playfetch-' +
  version +
  '-' +
  asset;
const binDir = path.join(root, 'bin');
await mkdir(binDir, { recursive: true });
const tmp = path.join(binDir, randomUUID() + '.tmp');
try {
  const { data } = await axios.get(url, {
    adapter: 'fetch',
    responseType: 'arraybuffer',
    timeout: 90_000,
    maxContentLength: 64 * 1024 * 1024,
  });
  const bytes = Buffer.from(data);
  if (createHash('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('Provider checksum mismatch.');
  await writeFile(tmp, bytes, { mode: 0o755, flag: 'wx' });
  await rename(tmp, path.join(binDir, process.platform === 'win32' ? 'playfetch.exe' : 'playfetch'));
  console.log('Installed playfetch ' + version + ' (SHA-256 verified).');
} catch (err) {
  console.error('Installation failed:', err.message);
  process.exitCode = 1;
} finally {
  await rm(tmp, { force: true });
}
