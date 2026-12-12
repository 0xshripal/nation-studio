import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { constants, createWriteStream } from 'node:fs';
import { access, lstat, readFile, readdir, statfs, unlink, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import yazl from 'yazl';
import { resolveFormat, xapkLayout } from './formats.js';
import {
  account,
  binary,
  credentials,
  jobTimeoutMs,
  maxBytes,
  maxMiB,
  Problem,
  timeoutMinutes,
  tempRoot,
} from './config.js';

const execute = promisify(execFile);
export async function checkProvider(provider) {
  try {
    await access(binary, constants.X_OK);
  } catch {
    throw new Problem(
      503,
      'The download provider is missing. Run npm run provider:install on the host.',
    );
  }
  try {
    await access(provider?.credentials ?? credentials, constants.R_OK);
  } catch {
    if (provider) throw new Problem(503, 'The Studio owner has not connected this catalog.');
    throw new Problem(503, 'Google Play sign-in is needed. Run npm run provider:login on the host.');
  }
}

async function invoke(command, args, signal) {
  try {
    const { stdout } = await execute(binary, [command, ...args], {
      shell: false,
      // Avoid passing unrelated environment secrets to the provider process.
      env: Object.fromEntries(
        [
          'PATH',
          'HOME',
          'USERPROFILE',
          'APPDATA',
          'LOCALAPPDATA',
          'SystemRoot',
          'TMP',
          'TEMP',
          'TMPDIR',
          'SSL_CERT_FILE',
          'SSL_CERT_DIR',
          'HTTPS_PROXY',
          'HTTP_PROXY',
          'NO_PROXY',
        ]
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
      windowsHide: true,
      signal,
      killSignal: 'SIGKILL',
      timeout: jobTimeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    // CLI diagnostics can contain account identifiers and signed CDN URLs.
    const diagnostic = String(err.stderr || '');
    if (/no space left|disk quota exceeded|not enough space on the disk/i.test(diagnostic))
      throw new Problem(507, 'The cache drive is full. Free space or change CACHE_DIR on the host.');
    if (/no stored account|unknown account|401|BadAuthentication|invalid_grant/i.test(diagnostic)) {
      throw new Problem(
        503,
        'Google Play sign-in needs attention. The server owner can run npm run provider:login.',
      );
    }
    if (/not available|cannot acquire|no download URL|403|DF-DFERH/i.test(diagnostic)) {
      throw new Problem(
        422,
        'Google Play did not offer this release to the selected device and account.',
      );
    }
    if (err.killed || signal.aborted || /deadline exceeded/i.test(diagnostic))
      throw new Problem(504, 'Google Play took too long to prepare this download.');
    throw new Problem(
      502,
      'The Google Play download provider failed. Retry later or check the account on the host.',
    );
  }
}

function checkIdentity(data, id, v) {
  if (
    data?.app?.package !== id ||
    data?.device?.profile !== v.device ||
    data.device.sdk !== v.sdk ||
    data.device.density !== v.density ||
    data.device.abis?.length !== 1 ||
    data.device.abis[0] !== v.arch
  ) {
    throw new Problem(502, 'The provider returned a different package or device configuration.');
  }
}

export function validatePlan(plan, id, v) {
  checkIdentity(plan, id, v);
  const { delivery, app } = plan;
  if (
    delivery?.package !== id ||
    !Number.isSafeInteger(app.version_code) ||
    app.version_code < 1 ||
    delivery.version_code !== app.version_code ||
    !Array.isArray(delivery.files)
  )
    throw new Problem(502, 'Invalid Play delivery plan.');
  const files = delivery.files;
  const names = new Set();
  if (files.length > 256 || files.filter((f) => f.role === 'base').length !== 1)
    throw new Problem(502, 'Invalid base or split file list.');
  let total = 0;
  for (const f of files) {
    const validName =
      (f.role === 'base' && f.name === 'base.apk') ||
      (f.role === 'split' && /^split_[\w.-]+\.apk$/.test(f.name)) ||
      (f.role === 'obb' && /^(main|patch)\.[\w.]+\.obb$/.test(f.name));
    if (!validName || names.has(f.name) || !Number.isSafeInteger(f.size) || f.size <= 0)
      throw new Problem(502, 'Play returned an incomplete file description.');
    names.add(f.name);
    total += f.size;
    if (
      v.dpi === 'nodpi' &&
      f.role === 'split' &&
      /(?:^|[._-])(?:[lmhx]+dpi|tvdpi|\d+dpi)(?:$|[._-])/i.test(f.split || f.name)
    ) {
      throw new Problem(
        422,
        'Play supplies a density-specific split for this release. Choose Auto or a numeric DPI.',
      );
    }
  }
  if (!Number.isSafeInteger(total * 2)) throw new Problem(502, 'The reported download size is invalid.');
  if (maxBytes && total > maxBytes)
    throw new Problem(
      413,
      'The download needs ' +
        Math.ceil(total / 1048576) +
        ' MiB. The host has MAX_DOWNLOAD_MIB=' +
        maxMiB +
        '. Increase it or set it to 0 and restart.',
    );
  return files;
}

// The two workers share a cache volume. Reserve pending writes, including the
// second copy that exists while the original splits are packed into an archive.
const reservations = new Map();
async function reserveSpace(dir, total, archive) {
  const disk = await statfs(dir, { bigint: true });
  const reserved = [...reservations.values()].reduce((sum, bytes) => sum + bytes, 0);
  const available = Number(disk.bavail * disk.bsize) - reserved;
  const required = total * (archive ? 2 : 1) + 64 * 1024 * 1024;
  if (required > available) {
    throw new Problem(
      507,
      'This job needs about ' +
        Math.ceil(required / 1048576) +
        ' MiB of temporary disk space. Free space or change CACHE_DIR on the host.',
    );
  }
  reservations.set(dir, required);
  return required;
}

async function bytesReceived(dir) {
  const names = (await readdir(dir)).filter((name) => /\.(apk|obb)(\.part)?$/.test(name));
  const sizes = await Promise.all(
    names.map(async (name) => {
      try {
        return (await lstat(path.join(dir, name))).size;
      } catch (err) {
        // The provider atomically renames .part files when each piece completes.
        if (err.code === 'ENOENT') return 0;
        throw err;
      }
    }),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

async function verify(dir, manifest, plan, id, v) {
  checkIdentity(manifest, id, v);
  if (
    manifest.schema !== 'playfetch/v1' ||
    manifest.source?.kind !== 'google-play' ||
    manifest.app.version_code !== plan.app.version_code ||
    manifest.app.version_name !== plan.app.version_name ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== plan.delivery.files.length
  )
    throw new Problem(502, 'Play changed the release during preparation. Generate a fresh link.');
  const records = new Map(manifest.files.map((f) => [f.name, f]));
  for (const expected of plan.delivery.files) {
    const f = records.get(expected.name);
    const stat = await lstat(path.join(dir, expected.name));
    if (
      !f ||
      !stat.isFile() ||
      stat.size !== expected.size ||
      f.size !== stat.size ||
      f.role !== expected.role
    )
      throw new Problem(502, 'The downloaded set is incomplete.');
    for (const hash of ['sha256', 'sha1']) {
      const expectedHash = expected['play_' + hash];
      const pullHash = f['play_' + hash];
      if (
        (expectedHash && expectedHash !== f.local?.[hash]) ||
        (pullHash && pullHash !== f.local?.[hash])
      ) {
        throw new Problem(502, 'A file failed Google Play’s integrity check.');
      }
    }
  }
}

async function pack(dir, files, dest, signal, xapk) {
  const zip = new yazl.ZipFile();
  zip.on('error', (err) => zip.outputStream.destroy(err));
  if (xapk)
    zip.addBuffer(Buffer.from(JSON.stringify(xapk.manifest)), 'manifest.json', { compress: false });
  // Stream the original signed APKs directly into the chosen container.
  const entries = xapk?.entries ?? files.map((f) => ({ source: f.name, target: f.name }));
  for (const { source, target } of entries)
    zip.addFile(path.join(dir, source), target, { compress: false });
  const done = pipeline(zip.outputStream, createWriteStream(dest, { flags: 'wx', mode: 0o600 }), {
    signal,
  });
  zip.end();
  await done;
  await Promise.all(files.map((f) => unlink(path.join(dir, f.name))));
}

function deviceArgs(id, variant, dir, timeout, provider) {
  return [
    id,
    '-profile',
    variant.device,
    '-abi',
    variant.arch,
    '-sdk',
    String(variant.sdk),
    '-dpi',
    String(variant.density),
    '-locale',
    'en_US',
    '-timeout',
    timeout,
    '-account',
    provider?.account ?? account,
    '-credentials',
    provider?.credentials ?? credentials,
    '-session',
    path.join(dir, 'session.json'),
  ];
}

// Only these stable fields are used to compare the preview with the final plan.
// Provider URLs, cookies and the check-in session stay on the host.
function fingerprint(plan, files) {
  const parts = files
    .map((f) => [f.role, f.name, f.size, f.play_sha256 || '', f.play_sha1 || ''])
    .sort((a, b) => a[1].localeCompare(b[1]));
  return createHash('sha256')
    .update(JSON.stringify([plan.app.version_code, plan.app.version_name, parts]))
    .digest('hex');
}

export async function inspectVariant({ id, variant, provider }, run = invoke) {
  await mkdir(tempRoot, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(path.join(tempRoot, 'job-'));
  try {
    const args = deviceArgs(id, variant, dir, '50s', provider);
    const plan = JSON.parse(await run('plan', [...args, '-json'], AbortSignal.timeout(55_000)));
    const files = validatePlan(plan, id, variant);
    const obbs = files.filter((f) => f.role === 'obb').length;
    const auto = resolveFormat('auto', files);
    return {
      fingerprint: fingerprint(plan, files),
      versionCode: plan.app.version_code,
      version: String(plan.app.version_name || plan.app.version_code),
      size: files.reduce((sum, f) => sum + f.size, 0),
      parts: files.length,
      obbs,
      auto,
      formats: obbs
        ? ['xapk', 'zip']
        : files.length === 1
          ? ['apk', 'apks', 'xapk', 'zip']
          : ['apks', 'xapk', 'zip'],
      files: files.map((f) => ({ name: f.name, size: f.size })),
    };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

export async function prepare(
  { id, variant, format, app, dir, signal, update, expected, provider },
  run = invoke,
) {
  const shared = deviceArgs(id, variant, dir, timeoutMinutes + 'm', provider);
  update('Checking the release for your device…');
  const pin = expected ? ['-vc', String(expected.versionCode)] : [];
  const plan = JSON.parse(await run('plan', [...shared, ...pin, '-json'], signal));
  const files = validatePlan(plan, id, variant);
  if (expected && fingerprint(plan, files) !== expected.fingerprint)
    throw new Problem(409, 'Play changed this release. Refresh the variants and confirm again.');
  const ext = resolveFormat(format, files);
  const xapk = ext === 'xapk' ? xapkLayout(files, plan.app, app?.name) : null;
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const required = await reserveSpace(dir, total, ext !== 'apk');
  const message =
    'Downloading ' + files.length + (files.length === 1 ? ' file' : ' files') + ' from Google Play…';
  let pulling = true;
  let reading = false;
  const monitor = setInterval(async () => {
    if (!pulling || reading) return;
    reading = true;
    try {
      const received = Math.min(await bytesReceived(dir), total);
      if (pulling) {
        reservations.set(dir, required - received);
        update(message, { received, total });
      }
    } catch {
      // A temporary progress read failure should not interrupt the download.
    } finally {
      reading = false;
    }
  }, 2000).unref();
  try {
    update(message, { received: 0, total });
    await run(
      'pull',
      [...shared, '-vc', String(plan.app.version_code), '-mode', 'split', '-out', dir],
      signal,
    );
    pulling = false;
    reservations.set(dir, required - total);
    update('Checking downloaded files…');
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    await verify(dir, manifest, plan, id, variant);
    const filename = id + '-' + plan.app.version_code + '.' + ext;
    let file = path.join(dir, 'base.apk');
    if (ext !== 'apk') {
      update('Preparing the ' + ext.toUpperCase() + ' archive…');
      file = path.join(dir, filename);
      await pack(dir, files, file, signal, xapk);
    }
    return {
      file,
      filename,
      ext,
      size: (await lstat(file)).size,
      parts: files.length,
      obbCount: files.filter((f) => f.role === 'obb').length,
      version: plan.app.version_name || String(plan.app.version_code),
      versionCode: plan.app.version_code,
    };
  } finally {
    pulling = false;
    clearInterval(monitor);
    reservations.delete(dir);
  }
}
