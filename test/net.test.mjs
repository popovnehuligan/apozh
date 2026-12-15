import test from 'node:test';
import assert from 'node:assert/strict';
import '../net.js';
const N = globalThis.ApozhNet;
const bytes = n => Uint8Array.from({ length: n }, () => Math.random() * 256);

test('ключ комнаты длинный, случайный и годится для ссылки', () => {
  const a = N.newKey();
  assert.match(a, /^[a-z2-9]{20}$/);
  assert.notEqual(a, N.newKey());
  assert.equal(N.isKey(a), true);
  for (const bad of ['', 'abc', 'settings', a + 'x', a.toUpperCase()]) assert.equal(N.isKey(bad), false, bad);
});

test('свой расшифрует, чужой и ретранслятор — нет', async () => {
  const key = N.newKey(), mine = await N.cipher(key), other = await N.cipher(N.newKey());
  const sealed = await mine.seal({ t: 'act', text: 'секрет' }, Uint8Array.of(1, 2, 3));
  assert.ok(!new TextDecoder().decode(sealed).includes('секрет'));
  const open = await (await N.cipher(key)).open(sealed);
  assert.deepEqual(open.head, { t: 'act', text: 'секрет' });
  assert.deepEqual([...open.body], [1, 2, 3]);
  assert.equal(await other.open(sealed), null);
  sealed[sealed.length - 1] ^= 1;
  assert.equal(await mine.open(sealed), null, 'подделка');
  assert.ok(!mine.topic.includes(key));
  assert.notEqual(mine.topic, other.topic);
});

test('большая запись собирается из пакетов, пришедших вразнобой и с повторами', () => {
  const data = bytes(100_000), packets = N.split(data, 24_000), box = N.assembler();
  assert.equal(packets.length, 5);
  const mixed = [4, 0, 2, 2, 0, 3].map(i => packets[i]);
  for (const p of mixed) assert.equal(box.add(p), null);
  assert.ok(box.busy());
  assert.deepEqual(box.add(packets[1]), data);
  assert.equal(box.busy(), false);
  for (const p of packets) assert.equal(box.add(p), null, 'копия со второго ретранслятора не нужна');
});

test('мусор в канале не роняет сборщик', () => {
  const box = N.assembler();
  for (const n of [0, 3, 11, 12, 50]) assert.doesNotThrow(() => box.add(bytes(n)));
});

test('разбор MQTT: пакет, разрезанный на куски, и два пакета сразу', () => {
  const got = [], feed = N.parser((type, body) => got.push([type, body.length]));
  const big = N.packet(0x30, bytes(300)), ping = N.packet(0xd0);
  feed(big.subarray(0, 1)); feed(big.subarray(1, 2)); feed(big.subarray(2, 200));
  assert.equal(got.length, 0);
  const tail = new Uint8Array([...big.subarray(200), ...ping]);
  feed(tail);
  assert.deepEqual(got, [[3, 300], [13, 0]]);
});
