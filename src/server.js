import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  architectures,
  densities,
  jobTimeoutMs,
  profiles,
  systems,
  Problem,
  root,
  tempRoot,
  validPackage,
  variantFrom,
} from './config.js';
import * as store from './store.js';
import { formats, parseFormat } from './formats.js';
import { makeJobs } from './jobs.js';
import { checkProvider, prepare, inspectVariant } from './provider.js';

import { makeCloud } from './cloud.js';
import { makePreviews } from './previews.js';
import { makePairing, privateHostname, servePrivately } from './pair.js';
const pagesOrigin = 'https://0xshripal.github.io';

export function makeApp({
  jobs,
  catalog = store,
  readiness = checkProvider,
  pages = false,
  pairing = null,
  cloud = null,
  inspect = inspectVariant,
}) {
  if (cloud && (pages || pairing)) throw new Error('Cloud access cannot use PC pairing.');
  const app = express();
  if (cloud) app.set('trust proxy', 1);
  const previews = makePreviews(inspect);
  app.disable('x-powered-by');
  if (!cloud && !pages && !pairing && process.env.TRUST_LOOPBACK_PROXY === '1')
    app.set('trust proxy', 'loopback');
  // Third-party scripts are isolated from the access-code and admin forms.
  if (cloud)
    app.get(
      '/signin/google',
      helmet({
        referrerPolicy: { policy: 'strict-origin' },
        crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
        contentSecurityPolicy: {
          directives: {
            'default-src': ["'self'"],
            'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
            'connect-src': ["'self'", 'https://accounts.google.com/gsi/'],
            'style-src': ["'self'", 'https://accounts.google.com/gsi/style'],
            'frame-src': ['https://accounts.google.com/gsi/'],
            'frame-ancestors': ["'none'"],
            'form-action': ["'self'"],
          },
        },
      }),
    );
  const standardHeaders = helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'font-src': ["'self'"],
        'img-src': ["'self'", 'https://*.googleusercontent.com', 'https://*.ggpht.com'],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': null,
      },
    },
    strictTransportSecurity: cloud || process.env.NODE_ENV === 'production' ? undefined : false,
  });
  app.use((req, res, next) =>
    res.hasHeader('Content-Security-Policy') ? next() : standardHeaders(req, res, next),
  );
  const limit = (max, windowMs) =>
    rateLimit({
      windowMs,
      limit: max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests. Wait a moment and try again.' },
    });
  app.use(['/api', '/files'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Only the opt-in loopback server accepts API calls from the hosted UI.
  // Never expose account files, auth headers, browser cookies or the CLI on the web.
  if (pages || pairing) {
    if (!pairing)
      app.use((req, _res, next) => {
        if (!['127.0.0.1:3000', 'localhost:3000'].includes(req.get('host')))
          throw new Problem(403, 'Use the local Nation address.');
        next();
      });
    app.use('/api', (req, res, next) => {
      res.vary('Origin');
      const origin = req.get('origin');
      if (origin === pagesOrigin) {
        res.locals.fromPages = true;
        res.set('Access-Control-Allow-Origin', pagesOrigin);
        if (req.method === 'OPTIONS') {
          res.set('Access-Control-Allow-Methods', 'GET, POST');
          res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
          if (req.get('access-control-request-private-network') === 'true')
            res.set('Access-Control-Allow-Private-Network', 'true');
          return res.status(204).end();
        }
      } else if (origin && (pairing || origin !== 'http://' + req.get('host'))) {
        throw new Problem(403, 'Unknown site.');
      }
      next();
    });
    if (!pairing) app.get('/api/companion', (_req, res) => res.json({ service: 'nation', protocol: 2 }));
  }
  app.use('/api', express.json({ limit: '4kb' }));
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && !req.is('application/json'))
      throw new Problem(415, 'Send application/json.');
    if (req.method === 'POST' && req.get('sec-fetch-site') === 'cross-site' && !res.locals.fromPages)
      throw new Problem(403, 'Open this tool directly to start a job.');
    next();
  });

  if (cloud) cloud.attach(app, limit, readiness);
  if (pairing) {
    app.post('/api/pair', limit(15, 60_000), (req, res) => {
      const session = pairing.exchange(req.body?.code);
      res.json({ session, service: 'nation', protocol: 2 });
    });
    app.use('/api', (req, res, next) => {
      res.locals.session = pairing.authorize(req.get('authorization'));
      next();
    });
    app.post('/api/disconnect', (_req, res) => {
      pairing.disconnect(res.locals.session);
      res.json({ ok: true });
    });
  }
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.get('/api/options', (_req, res) =>
    res.json({
      profiles,
      architectures,
      systems,
      densities,
      formats,
      ...(cloud && { cloud: cloud.state(res.locals.member) }),
    }),
  );
  app.post('/api/lookup', limit(100, 60_000), async (req, res) =>
    res.json(await catalog.lookup(req.body?.query)),
  );
  app.post('/api/preview', limit(40, 60_000), async (req, res) => {
    const input = req.body || {};
    if (!validPackage(input.id)) throw new Problem(400, 'Invalid package ID.');
    const variant = variantFrom(input);
    await readiness(res.locals.provider);
    res.json(
      await previews.check(
        input.id,
        variant,
        input.refresh === true,
        res.locals.member?.owner,
        res.locals.provider,
      ),
    );
  });
  app.post('/api/jobs', limit(12, 10 * 60_000), async (req, res) => {
    const { id, ...input } = req.body || {};
    if (!validPackage(id)) throw new Problem(400, 'Invalid package ID.');
    const variant = variantFrom(input);
    const format = parseFormat(input.format);
    const expected = previews.match(id, variant, input, format, res.locals.member?.owner);
    await readiness(res.locals.provider);
    const listing = await catalog.getApp(id);
    const token = jobs.start({
      id,
      variant,
      format,
      expected,
      app: listing,
      owner: res.locals.member?.owner,
      provider: res.locals.provider,
    });
    res.status(202).json({ token, jobTimeoutMs });
  });
  app.get('/api/jobs/:token', limit(180, 60_000), (req, res) => {
    const job = jobs.get(req.params.token);
    if (cloud && (!res.locals.member || res.locals.member.owner !== job.owner))
      throw new Problem(404, 'File not found.');
    if (job.state === 'failed')
      return res.status(job.status).json({ error: job.message, alternatives: job.alternatives });
    if (job.state === 'pending')
      return res.json({ state: job.state, message: job.message, progress: job.progress });
    const { filename, version, versionCode, ext, parts, obbCount, size } = job.artifact;
    res.json({
      state: 'ready',
      app: job.app,
      variant: job.variant,
      filename,
      version,
      versionCode,
      ext,
      parts,
      obbCount,
      size,
      expires: job.expires,
      download: '/files/' + job.token,
    });
  });
  app.get('/files/:token', limit(60, 60_000), (req, res, next) => {
    const job = jobs.get(req.params.token);
    if (cloud && (!res.locals.member || res.locals.member.owner !== job.owner))
      throw new Problem(404, 'File not found.');
    if (job.state !== 'ready') throw new Problem(409, 'The file is not ready.');
    job.readers++;
    const { file, filename, ext } = job.artifact;
    res.type(ext === 'apk' ? 'application/vnd.android.package-archive' : 'application/zip');
    res.download(file, filename, { cacheControl: false, lastModified: false }, (err) => {
      job.readers--;
      if (err) next(err);
    });
  });
  if (!pairing) app.use(express.static(path.join(root, 'public')));
  app.use((_req, _res, next) => next(new Problem(404, 'Page not found.')));
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status =
      err instanceof Problem ? err.status : err.status >= 400 && err.status < 500 ? err.status : 500;
    const message =
      err instanceof Problem
        ? err.message
        : status === 500
          ? 'The server could not complete this request.'
          : 'Invalid request.';
    res
      .status(status)
      .json({ error: message, alternatives: err instanceof Problem ? err.alternatives : undefined });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.umask(0o077);
  const remote = process.argv.includes('--pair');
  const useCloud =
    process.argv.includes('--cloud') ||
    process.env.RENDER === 'true' ||
    Boolean(process.env.RENDER_EXTERNAL_HOSTNAME);
  const cloud = useCloud ? makeCloud() : null;
  if (cloud && (remote || process.argv.includes('--pages')))
    throw new Error('Select a single hosting mode.');
  let pairing = null;
  if (remote) {
    const host = await privateHostname().catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
    pairing = makePairing(host, (code) => {
      console.log('\nOne-time Studio code (expires in 10 minutes). Keep it private.\n' + code);
      console.log(
        'Open ' +
          pagesOrigin +
          '/nation-studio/desktop.html on the second device, choose Other PC and paste the code.',
      );
    });
  }
  const jobs = await makeJobs({ directory: remote ? path.join(tempRoot, 'paired') : tempRoot, prepare });
  const pages = process.argv.includes('--pages');
  const app = makeApp({ jobs, pages, pairing, cloud });
  let stopServe;
  const host = cloud ? '0.0.0.0' : pages || remote ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
  const port = remote ? 3100 : pages ? 3000 : Number(process.env.PORT || 3000);
  const server = app.listen(port, host, () => {
    if (remote) {
      stopServe = servePrivately(pairing, server);
      return;
    }
    console.log('Nation Studio listening at http://' + host + ':' + port);
    if (pages)
      console.log(
        'Open ' +
          pagesOrigin +
          '/nation-studio/desktop.html on this computer. Press Ctrl+C to disconnect.',
      );
  });
  server.once('error', async (err) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is busy. Stop the other server first.'
        : 'Could not start Nation.',
    );
    process.exitCode = 1;
    await jobs.close();
  });
  server.once('close', () => {
    cloud?.close();
    stopServe?.();
    jobs.close().catch(() => {
      process.exitCode = 1;
    });
  });
  const stop = () => {
    stopServe?.();
    server.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
