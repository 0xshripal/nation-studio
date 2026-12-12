import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { makeReleaseLookup } from './releases.js';
import { OAuth2Client } from 'google-auth-library';
import { Problem, root, validPackage } from './config.js';

const hour = 3600_000;
const random = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const list = (s = '') =>
  new Set(
    s
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  );
const sessionCookie = '__Host-nation';
const challengeCookie = '__Host-nation-login';
const secure = { secure: true, httpOnly: true, sameSite: 'strict', path: '/' };
const cookie = (req, name) =>
  (req.get('cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1) || '';
const client = new OAuth2Client();
async function verifyGoogle(credential, audience) {
  const ticket = await client.verifyIdToken({ idToken: credential, audience });
  return ticket.getPayload();
}

// Keep the two provider identities completely independent. An omitted list denies all
// packages. Neither an HTTP parameter nor a Google sign-in can supply a provider path.
function source(env, kind) {
  const packages = list(env[kind + '_PACKAGES']);
  if (![...packages].every(validPackage)) throw new Error('Invalid package in ' + kind + '_PACKAGES.');
  const file = env[kind + '_PROVIDER_FILE'] || '/etc/secrets/nation-' + kind.toLowerCase() + '.json';
  const account = env[kind + '_PROVIDER_ACCOUNT'] || 'studio';
  if (!path.isAbsolute(file) || !/^[a-zA-Z0-9_@.+-]{1,128}$/.test(account))
    throw new Error('Invalid server provider settings for ' + kind);
  return { packages, provider: { credentials: path.resolve(file), account } };
}

export function makeCloud(
  env = process.env,
  { verify = verifyGoogle, now = Date.now, releases = makeReleaseLookup() } = {},
) {
  const origin =
    env.STUDIO_ORIGIN ||
    env.RENDER_EXTERNAL_URL ||
    (env.RENDER_EXTERNAL_HOSTNAME && 'https://' + env.RENDER_EXTERNAL_HOSTNAME);
  if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw new Error('Set STUDIO_ORIGIN to the exact HTTPS origin without a trailing slash.');
  const clientId = env.GOOGLE_CLIENT_ID || '';
  if (clientId && !/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId))
    throw new Error('Invalid Google Web client ID.');
  const adminKey = env.STUDIO_ADMIN_KEY;
  if (adminKey && !/^[a-zA-Z0-9_+\/-]{32,128}={0,2}$/.test(adminKey))
    throw new Error('Invalid Studio admin key.');
  const admins = list(env.STUDIO_ADMIN_SUBS),
    team = list(env.STUDIO_TEAM_SUBS);
  const sources = { public: source(env, 'PUBLIC'), team: source(env, 'TEAM') };
  if (sources.public.provider.credentials === sources.team.provider.credentials)
    throw new Error('Public and team providers must have different secret files.');

  // Only digests of session IDs, login challenges and one-time codes are stored.
  const sessions = new Map(),
    codes = new Map(),
    challenges = new Map();
  function sweep() {
    for (const map of [sessions, codes, challenges]) {
      for (const [key, row] of map) if (row.expires <= now()) map.delete(key);
    }
  }
  // Reclaim expired sessions even when the service has no API traffic.
  const cleanup = setInterval(sweep, 60_000);
  cleanup.unref();
  function available(map, max) {
    if (map.size >= max) throw new Problem(503, 'Studio is busy. Please try again later.');
  }
  function state(session) {
    if (!session) return { role: null, google: Boolean(clientId) };
    const src = sources[session.role === 'public' ? 'public' : 'team'];
    return {
      role: session.role,
      expires: session.expires,
      method: session.method,
      ...(session.sub && { subject: session.sub }),
      catalog: src.packages.size > 0,
    };
  }
  function open(req, res, role, method, sub) {
    available(sessions, 1024);
    sessions.delete(hash(cookie(req, sessionCookie)));
    const token = random(),
      duration = role === 'admin' ? hour : 2 * hour;
    const session = { role, method, sub, owner: random(), expires: now() + duration };
    sessions.set(hash(token), session);
    res.cookie(sessionCookie, token, { ...secure, maxAge: duration });
    res.json(state(session));
  }
  const unauthorized = () => new Problem(401, 'Sign in to Nation Studio to check variants.');
  function requireAdmin(req, res, next) {
    if (res.locals.member?.role !== 'admin') throw new Problem(403, 'Administrator access required.');
    next();
  }
  function attach(app, limit, readiness) {
    app.use(['/api', '/files'], (req, res, next) => {
      if (req.method === 'POST' && req.get('origin') !== origin)
        throw new Problem(403, 'Open the secure Studio site directly.');
      sweep();
      res.locals.member = sessions.get(hash(cookie(req, sessionCookie)));
      next();
    });
    app.get('/admin', (_req, res) =>
      res.set('Cache-Control', 'no-store').sendFile(path.join(root, 'cloud/admin.html')),
    );
    app.get('/signin/google', (_req, res) => {
      if (!clientId) throw new Problem(503, 'Google sign-in has not been configured.');
      res.set('Cache-Control', 'no-store').sendFile(path.join(root, 'cloud/google.html'));
    });
    // Decide availability per package. An empty private catalog must never
    // suppress public APKs or route public users through a team account.
    app.post('/api/releases', limit(45, 60_000), async (req, res) => {
      const id = req.body?.id;
      if (!validPackage(id)) throw new Problem(400, 'Invalid package ID.');
      const member = res.locals.member;
      const source = member && sources[member.role === 'public' ? 'public' : 'team'];
      if (source?.packages.has(id)) {
        try {
          await readiness(source.provider);
          return res.json({ play: true });
        } catch {
          // A missing provider must not break independent public releases.
        }
      }
      const data = await releases(id, req.body?.refresh === true);
      res.json({ play: false, ...data });
    });
    app.get('/api/session', (_req, res) => res.json(state(res.locals.member)));
    app.use('/api/auth', limit(25, 60_000));
    app.post('/api/auth/logout', (req, res) => {
      sessions.delete(hash(cookie(req, sessionCookie)));
      challenges.delete(hash(cookie(req, challengeCookie)));
      res.clearCookie(sessionCookie, secure).clearCookie(challengeCookie, secure).json({ ok: true });
    });
    app.post('/api/auth/code', (req, res) => {
      const value = req.body?.code;
      if (typeof value !== 'string' || !/^NS2-[A-Za-z0-9_-]{43}$/.test(value))
        throw new Problem(400, 'Enter a one-time NS2 Studio code. Never paste a Google token.');
      const key = hash(value),
        data = codes.get(key);
      if (!data) throw new Problem(401, 'Code expired or already used. Request a new code.');
      codes.delete(key);
      open(req, res, data.role, 'code');
    });
    app.post('/api/auth/admin', limit(6, 10 * 60_000), (req, res) => {
      const key = req.body?.key;
      if (
        !adminKey ||
        typeof key !== 'string' ||
        !timingSafeEqual(Buffer.from(hash(key)), Buffer.from(hash(adminKey)))
      )
        throw new Problem(401, 'Administrator key unavailable or invalid.');
      open(req, res, 'admin', 'key');
    });
    app.post('/api/auth/challenge', (req, res) => {
      if (!clientId) throw new Problem(503, 'Google sign-in is not configured.');
      challenges.delete(hash(cookie(req, challengeCookie)));
      available(challenges, 1024);
      const id = random(),
        nonce = random(),
        duration = 5 * 60_000;
      challenges.set(hash(id), { digest: hash(nonce), expires: now() + duration });
      res.cookie(challengeCookie, id, { ...secure, maxAge: duration }).json({ clientId, nonce });
    });
    app.post('/api/auth/google', async (req, res) => {
      const key = hash(cookie(req, challengeCookie));
      const challenge = challenges.get(key);
      challenges.delete(key);
      res.clearCookie(challengeCookie, secure);
      const credential = req.body?.credential;
      const denied = new Problem(
        401,
        'Google sign-in expired or could not be verified. Please try again.',
      );
      if (
        !clientId ||
        !challenge ||
        typeof credential !== 'string' ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(credential)
      )
        throw denied;
      let claims;
      try {
        claims = await verify(credential, clientId);
      } catch {
        throw denied;
      }
      if (
        !claims ||
        claims.aud !== clientId ||
        !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) ||
        !Number.isFinite(claims.exp) ||
        claims.exp * 1000 <= now() ||
        challenge.expires <= now() ||
        typeof claims.nonce !== 'string' ||
        hash(claims.nonce) !== challenge.digest ||
        typeof claims.sub !== 'string' ||
        !claims.sub ||
        claims.email_verified !== true
      )
        throw denied;
      const role = admins.has(claims.sub) ? 'admin' : team.has(claims.sub) ? 'team' : 'public';
      open(req, res, role, 'google', claims.sub);
    });
    app.use('/api/admin', requireAdmin, limit(50, 60_000));
    app.get('/api/admin/status', async (_req, res) => {
      async function report(src) {
        const installed = await readiness(src.provider).then(
          () => true,
          () => false,
        );
        return { packages: src.packages.size, filesPresent: installed };
      }
      res.json({
        google: Boolean(clientId),
        public: await report(sources.public),
        team: await report(sources.team),
        sessions: sessions.size,
        codes: codes.size,
      });
    });
    app.post('/api/admin/codes', (req, res) => {
      const role = req.body?.role;
      if (role !== 'team' && role !== 'public') throw new Problem(400, 'Choose public or team access.');
      available(codes, 200);
      const code = 'NS2-' + random(),
        expires = now() + 10 * 60_000;
      codes.set(hash(code), { role, expires });
      res.status(201).json({ code, role, expires });
    });
    app.post('/api/admin/revoke', (_req, res) => {
      codes.clear();
      for (const [id, s] of sessions) if (s.role !== 'admin') sessions.delete(id);
      res.json({ ok: true });
    });
    app.use(['/api/jobs', '/files', '/api/preview'], (req, res, next) => {
      const member = res.locals.member;
      if (!member) throw unauthorized();
      if (req.method === 'POST') {
        const src = sources[member.role === 'public' ? 'public' : 'team'];
        if (!src.packages.has(req.body?.id))
          throw new Problem(403, 'This app is outside your Studio catalog. Use View on Google Play.');
        res.locals.provider = src.provider;
      }
      next();
    });
  }
  return { attach, state, close: () => clearInterval(cleanup) };
}
