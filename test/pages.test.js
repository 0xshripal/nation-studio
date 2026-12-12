import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { makeApp } from '../src/server.js';

const allowed = 'https://0xshripal.github.io';

for (const pages of [true, false]) {
  test(
    'GitHub Pages access is ' + (pages ? 'limited to the chosen origin' : 'off by default'),
    async (t) => {
      let calls = 0;
      const catalog = {
        lookup: async () => {
          calls++;
          return { choices: [] };
        },
      };
      const server = makeApp({ catalog, pages }).listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      t.after(() => new Promise((resolve) => server.close(resolve)));
      const send = (origin, method, host = '127.0.0.1:3000') =>
        new Promise((resolve, reject) => {
          const req = request(
            {
              host: '127.0.0.1',
              port: server.address().port,
              path: '/api/lookup',
              method,
              headers: {
                Host: host,
                Origin: origin,
                'Content-Type': 'application/json',
                'Sec-Fetch-Site': 'cross-site',
                'Access-Control-Request-Private-Network': 'true',
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res));
            },
          );
          req.on('error', reject);
          req.end(method === 'POST' ? '{"query":"test"}' : undefined);
        });
      for (const origin of [
        'null',
        'https://example.com',
        allowed + '.example.org',
        'http://0xshripal.github.io',
      ]) {
        assert.equal((await send(origin, 'POST')).statusCode, 403);
        assert.equal((await send(origin, 'OPTIONS')).headers['access-control-allow-origin'], undefined);
      }
      assert.equal((await send(allowed, 'POST', 'example.org:3000')).statusCode, 403);
      assert.equal(calls, 0);
      const preflight = await send(allowed, 'OPTIONS');
      assert.equal(preflight.headers['access-control-allow-origin'], pages ? allowed : undefined);
      assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
      if (pages) {
        assert.equal(preflight.statusCode, 204);
        assert.equal(preflight.headers['access-control-allow-private-network'], 'true');
      }
      const response = await send(allowed, 'POST');
      assert.equal(response.statusCode, pages ? 200 : 403);
      assert.equal(response.headers['access-control-allow-origin'], pages ? allowed : undefined);
      assert.equal(calls, pages ? 1 : 0);
    },
  );
}
