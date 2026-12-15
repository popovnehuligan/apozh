import test from 'node:test';
import assert from 'node:assert/strict';
import '../game.js';
import '../room.js';
const { create, act } = globalThis.ApozhRoom;
const SET = { decks: ['words'], chunk: 'short', rounds: 1 };
const play = (room, ...steps) => steps.reduce((r, [who, a]) => act(r, who, a), room);
const lobby = () => play(create('m', 'Маша'), ['p', { do: 'join', name: 'Петя' }], ['k', { do: 'join', name: 'Катя' }]);
const started = () => act(lobby(), 'm', { do: 'start', settings: SET });
const rec = { do: 'recorded', turn: 0, text: 'Чёрный кот!', deck: 'songs', clip: 'c1' };
const guessing = () => play(started(), ['m', rec], ['p', { do: 'sung', turn: 0, clip: 'c2' }]);
const score = r => Object.fromEntries(r.players.map(p => [p.name, p.score]));

test('начать может только создатель и только вдвоём и больше', () => {
  assert.equal(act(create('m', 'Маша'), 'm', { do: 'start', settings: SET }).phase, 'lobby');
  assert.equal(act(lobby(), 'p', { do: 'start', settings: SET }).phase, 'lobby');
  const r = started();
  assert.equal(r.phase, 'secret');
  assert.deepEqual(r.schedule, [['m', 'p'], ['p', 'k'], ['k', 'm']]);
});

test('повторный join ничего не меняет', () => {
  const r = lobby();
  assert.equal(act(r, 'p', { do: 'join', name: 'Петя' }), r);
});

test('ход идёт: запись, повтор, угадывание', () => {
  let r = act(started(), 'm', rec);
  assert.equal(r.phase, 'repeat');
  r = act(r, 'p', { do: 'piece', turn: 0, i: 2, n: 4 });
  assert.deepEqual(r.cur.piece, [2, 4]);
  r = act(r, 'p', { do: 'sung', turn: 0, clip: 'c2' });
  assert.equal(r.phase, 'guess');
});

test('чужие и запоздавшие действия не проходят', () => {
  const r = started();
  assert.equal(act(r, 'p', rec), r, 'записывает не загадывающий');
  assert.equal(act(r, 'm', { ...rec, turn: 5 }), r, 'не тот ход');
  const g = guessing();
  assert.equal(act(g, 'k', { do: 'sung', turn: 0, clip: 'x' }), g);
  assert.equal(act(g, 'm', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 3 }), g, 'загадавший не угадывает');
  assert.equal(act(g, 'чужой', { do: 'guess', turn: 0, text: 'а', worth: 3 }), g);
  assert.equal(act(g, 'p', { do: 'finish', turn: 0 }), g);
});

test('точный ответ засчитывается сам, без учёта регистра, «ё» и знаков', () => {
  const r = act(guessing(), 'k', { do: 'guess', turn: 0, text: ' черный  КОТ ', worth: 3 });
  assert.equal(r.cur.guesses[0].ok, true);
});

test('неточный ответ решает загадавший; пока он думает, второй раз ответить нельзя', () => {
  let r = act(guessing(), 'k', { do: 'guess', turn: 0, text: 'кот чёрный', worth: 3 });
  assert.equal(r.cur.guesses[0].ok, null);
  assert.equal(act(r, 'k', { do: 'guess', turn: 0, text: 'ещё', worth: 3 }), r);
  assert.equal(act(r, 'p', { do: 'judge', turn: 0, guess: 0, ok: true }), r, 'судит только загадавший');
  r = act(r, 'm', { do: 'judge', turn: 0, guess: 0, ok: false });
  assert.equal(r.cur.guesses[0].ok, false);
  r = act(r, 'k', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 2 });
  assert.equal(r.cur.guesses[1].ok, true);
});

test('все ответили или сдались: ответ открывается, очки начислены', () => {
  const r = play(guessing(), ['k', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 3 }], ['p', { do: 'pass', turn: 0 }]);
  assert.equal(r.phase, 'reveal');
  assert.deepEqual(score(r), { Маша: 1, Петя: 1, Катя: 3 });
  assert.deepEqual(r.gains, { m: 1, p: 1, k: 3 });
  assert.deepEqual(r.used, ['Чёрный кот!']);
});

test('никто не угадал: очков нет', () => {
  const r = play(guessing(), ['k', { do: 'pass', turn: 0 }], ['p', { do: 'pass', turn: 0 }]);
  assert.equal(r.phase, 'reveal');
  assert.deepEqual(score(r), { Маша: 0, Петя: 0, Катя: 0 });
});

test('цену ответа нельзя прислать больше трёх', () => {
  const r = act(guessing(), 'k', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 999 });
  assert.equal(act(r, 'm', { do: 'finish', turn: 0 }).gains.k, 3);
});

test('ушедших не ждём', () => {
  const r = play(guessing(), ['p', { do: 'pass', turn: 0 }], ['k', { do: 'leave' }]);
  assert.equal(r.phase, 'reveal');
});

test('двойное «Дальше» не перескакивает через ход; после последнего — итоги', () => {
  let r = act(guessing(), 'm', { do: 'finish', turn: 0 });
  r = play(r, ['p', { do: 'next', turn: 0 }], ['k', { do: 'next', turn: 0 }]);
  assert.equal(r.turn, 1);
  assert.equal(r.phase, 'secret');
  r = play(r, ['m', { do: 'skip', turn: 1 }], ['m', { do: 'skip', turn: 2 }]);
  assert.equal(r.phase, 'final');
});

test('пропустить ход может только создатель', () => {
  const r = started();
  assert.equal(act(r, 'p', { do: 'skip', turn: 0 }), r);
  assert.equal(act(r, 'm', { do: 'skip', turn: 0 }).turn, 1);
});

test('ходы ушедших игроков пропускаются сами', () => {
  const r = play(guessing(), ['p', { do: 'leave' }], ['m', { do: 'finish', turn: 0 }], ['m', { do: 'next', turn: 0 }]);
  assert.equal(r.turn, 2, 'в ходе 1 загадывал ушедший Петя');
});

test('опоздавший угадывает и получает очки, а загадывает со следующей игры', () => {
  let r = act(guessing(), 'z', { do: 'join', name: 'Зина' });
  assert.equal(r.schedule.flat().includes('z'), false);
  r = play(r, ['z', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 2 }], ['m', { do: 'finish', turn: 0 }]);
  assert.equal(score(r).Зина, 2);
  r = play(r, ['m', { do: 'again' }], ['m', { do: 'start', settings: SET }]);
  assert.equal(r.schedule.length, 4);
  assert.deepEqual(score(r), { Маша: 0, Петя: 0, Катя: 0, Зина: 0 });
});

test('вернулся с тем же именем после обрыва: место и очки на месте', () => {
  let r = play(guessing(), ['k', { do: 'guess', turn: 0, text: 'чёрный кот', worth: 3 }], ['m', { do: 'finish', turn: 0 }]);
  r = act(r, 'm', { do: 'presence', id: 'k', off: true });
  r = act(r, 'k2', { do: 'join', name: 'Катя' });
  assert.equal(r.players.length, 3);
  assert.equal(score(r).Катя, 3);
  assert.equal(r.schedule[2][0], 'k2');
});

test('однофамильца, который в сети, не вытесняет', () => {
  const r = act(lobby(), 'p2', { do: 'join', name: 'Петя' });
  assert.deepEqual(r.players.map(p => p.name), ['Маша', 'Петя', 'Катя', 'Петя 2']);
});

test('вышел из комнаты до начала: исчез из списка', () => {
  assert.deepEqual(act(lobby(), 'p', { do: 'leave' }).players.map(p => p.id), ['m', 'k']);
});

test('мусор вместо действия не роняет комнату', () => {
  const r = guessing();
  for (const a of [null, {}, { do: 'нет' }, { do: 'guess', turn: 0 }, { do: 'judge', turn: 0, guess: 99, ok: true }, { do: 'join' }, { do: 'constructor' }])
    assert.equal(act(r, 'k', a), r, JSON.stringify(a));
});
