import test from 'node:test';
import assert from 'node:assert/strict';
import '../sound.js';
const { reverse, trim, normalize, split, join, resample, toWav, bars } = globalThis.ApozhSound;

const RATE = 8000;
const tone = (sec, amp = 0.5) => Float32Array.from({ length: sec * RATE }, (_, i) => amp * Math.sin(i * 0.9));
const hush = sec => new Float32Array(sec * RATE);
const glue = (...parts) => Float32Array.from(parts.flatMap(p => [...p]));
const sec = pcm => pcm.length / RATE;

test('reverse переворачивает запись и не портит исходную', () => {
  const a = Float32Array.of(1, 2, 3);
  assert.deepEqual([...reverse(a)], [3, 2, 1]);
  assert.deepEqual([...a], [1, 2, 3]);
});

test('trim срезает тишину по краям', () => {
  const t = trim(glue(hush(1), tone(0.5), hush(1)), RATE);
  assert.ok(sec(t) >= 0.5 && sec(t) < 0.7, `осталось ${sec(t)} с`);
});

test('trim сохраняет паузу внутри фразы', () => {
  const t = trim(glue(hush(0.5), tone(0.4), hush(0.6), tone(0.4), hush(0.5)), RATE);
  assert.ok(sec(t) >= 1.4 && sec(t) < 1.6, `осталось ${sec(t)} с`);
});

test('trim выбрасывает короткий щелчок кнопки в конце', () => {
  const t = trim(glue(hush(0.3), tone(0.6), hush(0.4), tone(0.02), hush(0.1)), RATE);
  assert.ok(sec(t) < 0.8, `осталось ${sec(t)} с`);
});

test('trim отдаёт пустоту, если никто ничего не сказал', () => {
  assert.equal(trim(tone(2, 0.001), RATE).length, 0);
  assert.equal(trim(new Float32Array(0), RATE).length, 0);
});

test('normalize поднимает тихий голос до 0.9 пика', () => {
  const peak = Math.max(...normalize(tone(0.2, 0.1)));
  assert.ok(Math.abs(peak - 0.9) < 0.01, `пик ${peak}`);
});

test('split не режет запись короче куска', () => {
  assert.equal(split(tone(1), RATE, 1.5).length, 1);
  assert.equal(split(tone(9), RATE, Infinity).length, 1);
});

test('split режет по паузе, а не посреди слова', () => {
  const pcm = glue(tone(0.8), hush(0.2), tone(1.2));
  const parts = split(pcm, RATE, 1.1);
  assert.equal(parts.length, 2);
  assert.ok(sec(parts[0]) > 0.8 && sec(parts[0]) < 1.0, `разрез на ${sec(parts[0])} с`);
});

test('split ничего не теряет и держит куски близко к нужной длине', () => {
  const pcm = tone(5);
  const parts = split(pcm, RATE, 1);
  assert.equal(parts.length, 5);
  assert.deepEqual(glue(...parts), pcm);
  for (const p of parts) assert.ok(sec(p) > 0.5 && sec(p) < 1.6, `кусок ${sec(p)} с`);
});

test('повторённые куски, склеенные и перевёрнутые, встают в исходном порядке', () => {
  const said = glue(tone(0.5, 0.2), tone(0.5, 0.8));
  const heard = split(reverse(said), RATE, 0.5);
  const result = reverse(join(heard, RATE));
  const loud = p => Math.max(...p);
  assert.ok(loud(result.subarray(0, RATE * 0.4)) < 0.3);
  assert.ok(loud(result.subarray(RATE * 0.6)) > 0.7);
});

test('join сглаживает стыки, чтобы не щёлкало', () => {
  const ones = new Float32Array(800).fill(1);
  const j = join([ones, ones], RATE);
  assert.equal(j[0], 0);
  assert.ok(Math.abs(j[800]) < 0.1);
  assert.equal(j[400], 1);
});

test('resample сохраняет длительность', () => {
  assert.equal(resample(tone(1), RATE, 16000).length, 16000);
  const same = tone(1);
  assert.equal(resample(same, RATE, RATE), same);
});

test('toWav пишет корректный заголовок и 16-битные отсчёты', () => {
  const v = new DataView(toWav(Float32Array.of(0, 1, -1, 2), RATE));
  const str = (o, n) => String.fromCharCode(...new Uint8Array(v.buffer, o, n));
  assert.equal(str(0, 4) + str(8, 4), 'RIFFWAVE');
  assert.equal(v.getUint32(24, true), RATE);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([44, 46, 48, 50].map(o => v.getInt16(o, true)), [0, 32767, -32767, 32767]);
});

test('bars даёт n столбиков, самый громкий равен 1', () => {
  const b = bars(glue(tone(0.5, 0.1), tone(0.5, 0.8)), 10);
  assert.equal(b.length, 10);
  assert.equal(Math.max(...b), 1);
  assert.ok(b[0] < 0.3);
});

test('pack/unpack: голос сжимается в 8 раз и остаётся узнаваемым', () => {
  const { pack, unpack } = globalThis.ApozhSound;
  const n = 48000, voice = Float32Array.from({ length: n }, (_, i) =>
    0.5 * Math.sin(i * 2 * Math.PI * 220 / 48000) + 0.2 * Math.sin(i * 2 * Math.PI * 3100 / 48000));
  const bytes = pack(voice);
  assert.ok(bytes instanceof Uint8Array && bytes.length === n / 2);
  const back = unpack(bytes);
  assert.equal(back.length, n);
  let err = 0, sig = 0;
  for (let i = 100; i < n - 100; i++) { err += (back[i] - voice[i]) ** 2; sig += voice[i] ** 2; }
  assert.ok(10 * Math.log10(sig / err) > 25, `сигнал/шум ${(10 * Math.log10(sig / err)).toFixed(1)} дБ`);
});

test('pack срезает частоты выше 12 кГц, чтобы они не превратились в свист', () => {
  const { pack, unpack } = globalThis.ApozhSound;
  const hiss = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin(i * 2 * Math.PI * 17000 / 48000));
  const rest = unpack(pack(hiss)).subarray(200, 47000);
  assert.ok(Math.max(...rest) < 0.03, `осталось ${Math.max(...rest)}`);
});
