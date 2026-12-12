import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const stateDir = path.resolve(process.env.STATE_DIR || path.join(root, '.state'));
export const binary =
  process.env.PLAYFETCH_BIN ||
  path.join(root, 'bin', process.platform === 'win32' ? 'playfetch.exe' : 'playfetch');
export const account = process.env.PLAYFETCH_ACCOUNT || 'studio';
export const credentials = path.resolve(
  process.env.PLAYFETCH_CREDENTIALS || path.join(stateDir, 'credentials.json'),
);
export const tempRoot = path.resolve(
  process.env.CACHE_DIR || path.join(os.tmpdir(), 'variant-studio-cache'),
);
// A zero limit lets the cache volume determine the maximum size of a job.
export const maxMiB = Number(process.env.MAX_DOWNLOAD_MIB || 0);
export const maxBytes = maxMiB * 1024 * 1024;
if (!Number.isSafeInteger(maxMiB) || maxMiB < 0 || !Number.isSafeInteger(maxBytes))
  throw new Error('Set MAX_DOWNLOAD_MIB to 0 or a positive whole number of MiB.');
export const timeoutMinutes = Number(process.env.DOWNLOAD_TIMEOUT_MINUTES || 120);
if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 1440)
  throw new Error('DOWNLOAD_TIMEOUT_MINUTES must be an integer from 1 to 1440.');
export const jobTimeoutMs = timeoutMinutes * 60_000;
export const ttl = 15 * 60 * 1000;

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const profiles = [
  { id: 'px_9a', name: 'Android', arch: 'arm64-v8a', sdk: 35, dpi: 420 },
  { id: 'px_tablet', name: 'Tablet', arch: 'arm64-v8a', sdk: 33, dpi: 320 },
  { id: 'google_kiwi_x86_64', name: 'Google Play Games', arch: 'x86_64', sdk: 34, dpi: 240 },
];
export const architectures = ['arm64-v8a', 'armeabi-v7a', 'x86_64'];
export const systems = { 29: '10', 30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15' };
export const densities = ['auto', 'nodpi', '120', '160', '213', '240', '320', '420', '480', '640'];
export const packagePattern = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
export function validPackage(id) {
  return typeof id === 'string' && id.length <= 200 && packagePattern.test(id);
}

export function variantFrom(input = {}) {
  const profile = profiles.find((p) => p.id === input.device);
  if (
    !profile ||
    !architectures.includes(input.arch) ||
    !Number.isInteger(input.sdk) ||
    !Object.hasOwn(systems, input.sdk) ||
    !densities.includes(input.dpi)
  ) {
    throw new Problem(400, 'Select a supported device, architecture, Android version and DPI.');
  }
  return {
    device: profile.id,
    arch: input.arch,
    sdk: input.sdk,
    dpi: input.dpi,
    density: ['auto', 'nodpi'].includes(input.dpi) ? profile.dpi : Number(input.dpi),
  };
}
