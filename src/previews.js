import { randomBytes } from 'node:crypto';
import { Problem } from './config.js';

// A preview is bound to one app and exact device settings. Different formats
// share the same original payload so changing the container needs no new check.
export function makePreviews(inspect, lifetime = 10 * 60_000) {
  const ready = new Map();
  const active = new Map();
  const keyOf = (id, v, owner) => JSON.stringify([owner, id, v.device, v.arch, v.sdk, v.dpi]);
  function cleanup() {
    for (const [key, value] of ready) if (value.expires <= Date.now()) ready.delete(key);
  }
  return {
    async check(id, variant, refresh = false, owner, provider) {
      cleanup();
      const key = keyOf(id, variant, owner);
      if (active.has(key)) return active.get(key);
      if (!refresh && ready.has(key)) return ready.get(key).data;
      if (active.size >= 6) throw new Problem(503, 'Too many checks in progress. Retry in a moment.');
      const pending = Promise.resolve()
        .then(() => inspect({ id, variant, provider }))
        .then((result) => {
          const { fingerprint, ...publicInfo } = result;
          const expires = Date.now() + lifetime;
          const ticket = randomBytes(24).toString('hex');
          const data = { ...publicInfo, ticket, expires };
          if (ready.size >= 96) ready.delete(ready.keys().next().value);
          ready.set(key, { data, expires, expected: { fingerprint, versionCode: result.versionCode } });
          return data;
        })
        .finally(() => active.delete(key));
      active.set(key, pending);
      return pending;
    },
    match(id, variant, input, format, owner) {
      cleanup();
      const hit = ready.get(keyOf(id, variant, owner));
      if (!hit || input.confirmed !== true || hit.data.ticket !== input.ticket)
        throw new Problem(409, 'Check and confirm this variant before downloading.');
      if (format !== 'auto' && !hit.data.formats.includes(format)) {
        const error = new Problem(422, 'Choose one of the available formats for this release.');
        error.alternatives = hit.data.formats;
        throw error;
      }
      return hit.expected;
    },
  };
}
