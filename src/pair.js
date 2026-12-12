import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Problem } from './config.js';

const execute = promisify(execFile);
const random = () => randomBytes(24).toString('base64url');
export async function privateHostname() {
  try {
    const { stdout } = await execute('tailscale', ['status', '--json'], {
      timeout: 10000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    const info = JSON.parse(stdout);
    const host = info.Self?.DNSName?.toLowerCase().replace(/\.$/, '');
    if (info.BackendState === 'Running' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$/.test(host))
      return host;
  } catch {
    /* Never print device lists or account details. */
  }
  throw new Error(
    'Pairing needs Tailscale running on this PC. Sign in to your private network and try again.',
  );
}

// Each invitation is random, usable once, and only accepted for ten minutes.
// Sessions are held in memory. Stopping the process revokes every session.
export function makePairing(host, display, lifetime = 10 * 60_000) {
  let code, until;
  const sessions = new Map();
  function issue() {
    code = random();
    until = Date.now() + lifetime;
    display('NS1-' + code + '@' + host);
  }
  function cleanup() {
    for (const [key, expires] of sessions) if (expires <= Date.now()) sessions.delete(key);
  }
  return {
    issue,
    renewIfExpired() {
      if (Date.now() >= until) issue();
    },
    exchange(input) {
      if (
        !code ||
        until <= Date.now() ||
        typeof input !== 'string' ||
        !/^[a-zA-Z0-9_-]{32}$/.test(input) ||
        !timingSafeEqual(Buffer.from(code), Buffer.from(input))
      )
        throw new Problem(
          401,
          'Code expired or already used. Copy the latest Studio code from the host.',
        );
      cleanup();
      if (sessions.size >= 4) throw new Problem(429, 'Disconnect another device or restart pairing.');
      const token = random();
      sessions.set(token, Date.now() + 8 * 60 * 60_000);
      issue();
      return token;
    },
    authorize(header) {
      cleanup();
      const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(header || '')?.[1];
      if (!token || !sessions.has(token))
        throw new Problem(401, 'Pair this device using a new Studio code.');
      return token;
    },
    disconnect(token) {
      sessions.delete(token);
    },
  };
}

// Foreground Serve publishes only within the user's tailnet. Never use Funnel.
export function servePrivately(pair, server) {
  const child = spawn('tailscale', ['serve', '--https=8443', 'http://127.0.0.1:3100'], {
    stdio: 'inherit',
    shell: false,
  });
  child.once('spawn', () => pair.issue());
  const renew = setInterval(() => pair.renewIfExpired(), 1000).unref();
  child.once('error', () => {
    console.error('Could not start Tailscale Serve.');
    process.exitCode = 1;
    server.close();
  });
  child.once('exit', (code) => {
    clearInterval(renew);
    if (code && server.listening) console.error('Check Tailscale HTTPS settings and port 8443.');
    if (server.listening) server.close();
  });
  return () => {
    clearInterval(renew);
    if (!child.killed) child.kill();
  };
}
