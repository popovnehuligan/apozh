// Правила: очередь ходов, очки, выбор слов. Без экрана и звука.
(() => {
  const createGame = ({ names, rounds }) => ({ names, rounds, turn: 0, scores: names.map(() => 0), used: [] });

  function roles({ names, turn }) {
    const n = names.length, circle = Math.floor(turn / n), host = turn % n;
    return { host, singer: (host + 1 + circle % (n - 1)) % n, circle };
  }

  const worth = (listens, hinted) => hinted ? 1 : Math.min(3, Math.max(1, 4 - listens));

  function award(game, guesser, points) {
    const { host, singer } = roles(game);
    if (guesser === host) throw new Error('Загадавший не может угадывать своё слово');
    const scores = [...game.scores];
    if (guesser !== null) { scores[guesser] += points; scores[host]++; scores[singer]++; }
    return { ...game, scores, turn: game.turn + 1 };
  }

  const isOver = g => g.turn >= g.rounds * g.names.length;

  const standings = ({ names, scores }) => names
    .map((name, i) => ({ name, score: scores[i], place: 1 + scores.filter(s => s > scores[i]).length }))
    .sort((a, b) => b.score - a.score);

  function drawWord(decks, ids, used) {
    const all = ids.flatMap(id => decks[id].items.map(text => ({ deck: id, text })));
    const fresh = all.filter(w => !used.includes(w.text));
    const pool = fresh.length ? fresh : all;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  const hint = text => text.replace(/[\p{L}\p{N}]+/gu, w => w[0] + '•'.repeat(w.length - 1));

  globalThis.ApozhGame = { createGame, roles, worth, award, isOver, standings, drawWord, hint };
})();
