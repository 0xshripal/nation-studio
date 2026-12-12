import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { jobTimeoutMs, Problem, ttl } from './config.js';

export async function makeJobs({ directory, prepare, lifetime = ttl }) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // The documented deployment runs one process with its own cache directory.
  const entries = new Map();
  async function cleanOrphans() {
    const known = new Set([...entries.values()].map((j) => j.dir));
    for (const name of await readdir(directory)) {
      if (!/^job-[a-zA-Z0-9]{6}$/.test(name)) continue;
      const p = path.join(directory, name);
      if (known.has(p)) continue;
      const info = await stat(p).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
      if (info && info.mtimeMs < Date.now() - 3600_000) await rm(p, { recursive: true, force: true });
    }
  }
  await cleanOrphans();
  let active = 0;
  let closed = false;

  async function clean() {
    const now = Date.now();
    await Promise.all(
      [...entries.values()].map(async (job) => {
        if (job.state === 'pending' || job.readers || job.expires > now) return;
        if (job.dir) await rm(job.dir, { recursive: true, force: true });
        entries.delete(job.token);
      }),
    );
  }
  const timer = setInterval(
    () => clean().catch(() => console.error('Cache cleanup failed.')),
    30_000,
  ).unref();
  const orphanTimer = setInterval(
    () => cleanOrphans().catch(() => console.error('Orphan cleanup failed.')),
    ttl,
  ).unref();

  async function run(job, input) {
    const deadline = setTimeout(() => job.controller.abort(), jobTimeoutMs).unref();
    try {
      job.dir = await mkdtemp(path.join(directory, 'job-'));
      job.artifact = await prepare({
        ...input,
        dir: job.dir,
        signal: job.controller.signal,
        update: (msg, progress) => {
          job.message = msg;
          job.progress = progress;
        },
      });
      job.state = 'ready';
    } catch (err) {
      job.state = 'failed';
      if (job.controller.signal.aborted)
        err = new Problem(
          504,
          'The preparation deadline expired. Try again or increase DOWNLOAD_TIMEOUT_MINUTES on the host.',
        );
      if (err.code === 'ENOSPC' || err.code === 'EDQUOT')
        err = new Problem(
          507,
          'The cache drive ran out of space. Free space or set CACHE_DIR to another drive.',
        );
      job.status = err instanceof Problem ? err.status : 502;
      if (err instanceof Problem) job.alternatives = err.alternatives;
      job.message =
        err instanceof Problem ? err.message : 'Could not prepare a complete download. Please retry.';
      if (job.dir) await rm(job.dir, { recursive: true, force: true });
    } finally {
      clearTimeout(deadline);
      job.expires = Date.now() + (job.state === 'failed' ? 60_000 : lifetime);
      active--;
    }
  }
  return {
    start(input) {
      if (closed || active >= 2 || entries.size >= 12)
        throw new Problem(503, 'The download queue is full. Try again after a current link expires.');
      const token = randomBytes(24).toString('hex');
      const job = {
        token,
        owner: input.owner,
        app: input.app,
        variant: input.variant,
        state: 'pending',
        readers: 0,
        message: 'Contacting Google Play…',
        controller: new AbortController(),
      };
      entries.set(token, job);
      active++;
      job.done = run(job, input).catch(() => console.error('Job cleanup failed.'));
      return token;
    },
    get(token) {
      const job = entries.get(token);
      if (!job || job.expires <= Date.now())
        throw new Problem(410, 'This link expired. Generate a new one.');
      return job;
    },
    async close() {
      closed = true;
      clearInterval(timer);
      clearInterval(orphanTimer);
      for (const job of entries.values()) job.controller.abort();
      await Promise.all([...entries.values()].map((j) => j.done));
      for (const job of entries.values()) job.expires = 0;
      await clean();
    },
  };
}
