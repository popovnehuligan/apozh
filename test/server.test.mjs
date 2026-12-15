import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { handler } from '../server.mjs';

// Запрос с «сырым» путём: fetch сам схлопнул бы ../
const get = (port, path) => new Promise((ok, no) => http.get({ port, path, host: '127.0.0.1' }, r => {
  let body = ''; r.on('data', d => body += d).on('end', () => ok({ status: r.statusCode, type: r.headers['content-type'], body }));
}).on('error', no));

test('сервер раздаёт игру и ничего лишнего', async t => {
  const s = http.createServer(handler(() => 'https://10.0.0.5:8443/')).listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  t.after(() => s.close());
  const { port } = s.address();
  const home = await get(port, '/');
  assert.equal(home.status, 200);
  assert.match(home.type, /text\/html/);
  assert.match((await get(port, '/app.js')).type, /javascript/);
  assert.equal(JSON.parse((await get(port, '/lan.json')).body).url, 'https://10.0.0.5:8443/');
  for (const p of ['/.cert/key.pem', '/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/server.mjs', '/package.json', '/nope'])
    assert.equal((await get(port, p)).status, 404, p);
});
