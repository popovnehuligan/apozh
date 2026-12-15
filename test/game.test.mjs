import test from 'node:test';
import assert from 'node:assert/strict';
import '../words.js';
import '../game.js';
const { createGame, roles, worth, award, isOver, standings, drawWord, hint } = globalThis.ApozhGame;
const DECKS = globalThis.ApozhWords;
const game = (names, rounds = 1) => createGame({ names, rounds });

test('в каждом круге каждый загадывает ровно один раз', () => {
  let g = game(['А', 'Б', 'В'], 2);
  const hosts = [];
  while (!isOver(g)) { hosts.push(roles(g).host); g = award(g, null, 0); }
  assert.deepEqual(hosts, [0, 1, 2, 0, 1, 2]);
});

test('никто не повторяет за самим собой, а пары меняются от круга к кругу', () => {
  let g = game(['А', 'Б', 'В', 'Г'], 3);
  const pairs = new Set();
  while (!isOver(g)) {
    const { host, singer } = roles(g);
    assert.notEqual(host, singer);
    pairs.add(`${host}>${singer}`);
    g = award(g, null, 0);
  }
  assert.equal(pairs.size, 12);
});

test('чем меньше раз слушали, тем дороже ответ; подсказка сбивает до 1', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(n => worth(n, false)), [3, 3, 2, 1, 1]);
  assert.equal(worth(1, true), 1);
});

test('угадали: очки угадавшему, по одному загадавшему и повторившему', () => {
  const g = award(game(['А', 'Б', 'В']), 2, 3);
  assert.deepEqual(g.scores, [1, 1, 3]);
});

test('повторявший угадал сам: получает и за ответ, и за повтор', () => {
  assert.deepEqual(award(game(['А', 'Б']), 1, 2).scores, [1, 3]);
});

test('не угадал никто: счёт не меняется, ход переходит', () => {
  const g = award(game(['А', 'Б']), null, 3);
  assert.deepEqual(g.scores, [0, 0]);
  assert.equal(roles(g).host, 1);
});

test('загадавший не может угадать своё', () => {
  assert.throws(() => award(game(['А', 'Б']), 0, 3));
});

test('standings сортирует и при ничьей даёт общее место', () => {
  const g = { ...game(['А', 'Б', 'В']), scores: [2, 5, 5] };
  assert.deepEqual(standings(g).map(s => [s.name, s.place]), [['Б', 1], ['В', 1], ['А', 3]]);
});

test('drawWord не повторяет слова, пока они не кончатся', () => {
  const decks = { a: { title: 'A', items: ['1', '2', '3'] } };
  const used = [];
  for (let i = 0; i < 3; i++) used.push(drawWord(decks, ['a'], used).text);
  assert.deepEqual([...used].sort(), ['1', '2', '3']);
  assert.ok(drawWord(decks, ['a'], used).text);
});

test('подсказка открывает первые буквы и длину слов', () => {
  assert.equal(hint('Чёрный кот'), 'Ч••••• к••');
  assert.equal(hint('Иван-чай'), 'И•••-ч••');
});

test('в колодах нет повторов и пустых строк', () => {
  for (const [id, d] of Object.entries(DECKS)) {
    assert.ok(d.title && d.task, id);
    assert.ok(d.items.length >= 40, `${id}: ${d.items.length}`);
    assert.equal(new Set(d.items).size, d.items.length, id);
    assert.ok(d.items.every(s => s.trim() === s && s), id);
  }
});
