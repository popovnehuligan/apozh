// Раздаёт игру: по http этому компьютеру и по https телефонам в той же сети
// (микрофон в браузере работает только на localhost или по https).
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const run = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const FILES = {
  '/': 'index.html', '/index.html': 'index.html', '/style.css': 'style.css',
  '/sound.js': 'sound.js', '/game.js': 'game.js', '/words.js': 'words.js',
  '/audio.js': 'audio.js', '/qr.js': 'qr.js', '/app.js': 'app.js',
  '/room.js': 'room.js', '/net.js': 'net.js', '/online.js': 'online.js',
};
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

export const handler = lanUrl => async (req, res) => {
  const path = req.url.split('?')[0];
  const send = (status, type, body) => res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  }).end(body);
  if (path === '/lan.json') return send(200, 'application/json', JSON.stringify({ url: lanUrl() }));
  const file = Object.hasOwn(FILES, path) && FILES[path];
  if (!file) return send(404, 'text/plain', 'Здесь ничего нет');
  try { send(200, TYPES[file.split('.').pop()], await readFile(join(root, file))); }
  catch { send(500, 'text/plain', `Не читается файл ${file}`); }
};

const lanIp = () => Object.entries(os.networkInterfaces())
  .filter(([name]) => /^(en|eth|wl|Wi-?Fi|Ethernet)/i.test(name))
  .flatMap(([, list]) => list).find(a => a.family === 'IPv4' && !a.internal)?.address;

async function certificate(ip) {
  const dir = join(root, '.cert'), key = join(dir, `${ip}.key`), crt = join(dir, `${ip}.crt`);
  try { return { key: await readFile(key), cert: await readFile(crt) }; } catch { /* ещё не создан */ }
  await mkdir(dir, { recursive: true });
  const conf = join(dir, 'openssl.cnf');
  await writeFile(conf, `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=APOZH\n[ext]\nsubjectAltName=IP:${ip}\nextendedKeyUsage=serverAuth\n`);
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365', '-keyout', key, '-out', crt, '-config', conf]);
  return { key: await readFile(key), cert: await readFile(crt) };
}

// Занимает первый свободный порт, начиная с заданного.
const listen = (server, port, host) => new Promise((ok, no) => {
  let tries = 0;
  server.on('error', e => e.code === 'EADDRINUSE' && ++tries < 20 ? server.listen(port + tries, host) : no(e));
  server.on('listening', () => ok(server.address().port));
  server.listen(port, host);
});

async function main() {
  let phone = null;
  const local = `http://localhost:${await listen(http.createServer(handler(() => phone)), Number(process.env.PORT) || 8080, '127.0.0.1')}/`;
  console.log(`\n  АПОЖ запущен\n\n  На этом компьютере:  ${local}`);
  const ip = lanIp();
  if (!ip) console.log('  С телефона: сначала подключите компьютер к Wi-Fi и перезапустите игру.');
  else try {
    const port = await listen(https.createServer(await certificate(ip), handler(() => phone)), 8443, '0.0.0.0');
    phone = `https://${ip}:${port}/`;
    console.log(`  С телефона (тот же Wi-Fi):  ${phone}`);
  } catch (e) { console.log(`  С телефона сейчас не получится: ${e.message}`); }
  console.log('\n  Чтобы выключить игру, закройте это окно.\n');
  if (process.argv.includes('--open')) execFile('open', [local], () => {});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
