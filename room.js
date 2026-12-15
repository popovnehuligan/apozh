// Правила игры по сети. Состояние комнаты живёт у создателя; все остальные присылают
// действия, а act() возвращает новое состояние или то же самое, если действие не по правилам.
(() => {
  const G = globalThis.ApozhGame;
  const plain = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
  const here = p => !p.off && !p.gone;

  const create = (id, name) => ({
    leader: id, phase: 'lobby', players: [{ id, name, score: 0, off: false, gone: false }],
    settings: null, schedule: [], turn: 0, cur: null, gains: null, used: [],
  });

  const host = r => r.schedule[r.turn]?.[0];
  const singer = r => r.schedule[r.turn]?.[1];
  const player = (r, id) => r.players.find(p => p.id === id);

  function open(r, turn) {
    // Пара, в которой кто-то вышел насовсем, сыграть не сможет.
    while (turn < r.schedule.length && r.schedule[turn].some(id => !player(r, id) || player(r, id).gone)) turn++;
    r.turn = turn;
    r.gains = null;
    r.cur = { text: null, deck: null, clip: null, result: null, piece: null, guesses: [], passed: [] };
    r.phase = turn < r.schedule.length ? 'secret' : 'final';
  }

  function finish(r) {
    const gains = {};
    for (const g of r.cur.guesses) if (g.ok) gains[g.who] = g.worth;
    if (Object.keys(gains).length) for (const id of [host(r), singer(r)]) gains[id] = (gains[id] ?? 0) + 1;
    for (const p of r.players) p.score += gains[p.id] ?? 0;
    r.gains = gains;
    r.used.push(r.cur.text);
    r.phase = 'reveal';
  }

  function finishIfAllDone(r) {
    if (r.phase !== 'guess') return;
    const done = p => r.cur.passed.includes(p.id) || r.cur.guesses.some(g => g.who === p.id && g.ok);
    const rest = r.players.filter(p => p.id !== host(r) && here(p));
    if (rest.length && rest.every(done)) finish(r);
  }

  // Каждое правило возвращает false, если действие не подходит.
  const RULES = {
    join(r, from, a) {
      const known = player(r, from), name = String(a.name ?? '').trim().slice(0, 20);
      if (known) {
        if (here(known)) return false;
        known.off = known.gone = false;
        return true;
      }
      if (!name) return false;
      const lost = r.players.find(p => p.name === name && !here(p));
      if (lost) { // вернулся с другого браузера или после закрытия вкладки
        Object.assign(r, JSON.parse(JSON.stringify(r).replaceAll(JSON.stringify(lost.id), JSON.stringify(from))));
        Object.assign(player(r, from), { off: false, gone: false });
        return true;
      }
      const taken = n => r.players.some(p => p.name === n);
      let unique = name;
      for (let k = 2; taken(unique); k++) unique = `${name} ${k}`;
      r.players.push({ id: from, name: unique, score: 0, off: false, gone: false });
      return true;
    },
    leave(r, from) {
      const p = player(r, from);
      if (!p || p.gone) return false;
      if (r.phase === 'lobby') { r.players = r.players.filter(x => x !== p); return true; }
      p.gone = true;
      if ((r.phase === 'secret' && [host(r), singer(r)].includes(from)) || (r.phase === 'repeat' && singer(r) === from)) open(r, r.turn + 1);
      finishIfAllDone(r);
      return true;
    },
    presence(r, from, a) {
      const p = player(r, a.id);
      if (from !== r.leader || !p || p.off === !!a.off) return false;
      p.off = !!a.off;
      finishIfAllDone(r);
      return true;
    },
    start(r, from, a) {
      const ids = r.players.filter(here).map(p => p.id);
      if (from !== r.leader || r.phase !== 'lobby' || ids.length < 2 || !a.settings?.decks?.length) return false;
      const rounds = Math.max(1, Math.min(5, Number(a.settings.rounds) || 1));
      r.settings = { ...a.settings, rounds };
      r.schedule = Array.from({ length: ids.length * rounds }, (_, turn) => {
        const { host, singer } = G.roles({ names: ids, turn });
        return [ids[host], ids[singer]];
      });
      for (const p of r.players) p.score = 0;
      open(r, 0);
      return true;
    },
    recorded(r, from, a) {
      if (r.phase !== 'secret' || from !== host(r) || !a.text || !a.clip) return false;
      Object.assign(r.cur, { text: String(a.text).slice(0, 120), deck: a.deck ?? null, clip: a.clip });
      r.phase = 'repeat';
      return true;
    },
    piece(r, from, a) {
      if (r.phase !== 'repeat' || from !== singer(r)) return false;
      r.cur.piece = [Number(a.i), Number(a.n)];
      return true;
    },
    sung(r, from, a) {
      if (r.phase !== 'repeat' || from !== singer(r) || !a.clip) return false;
      r.cur.result = a.clip;
      r.phase = 'guess';
      return true;
    },
    guess(r, from, a) {
      const mine = r.cur?.guesses.filter(g => g.who === from) ?? [], text = String(a.text ?? '').trim().slice(0, 120);
      if (r.phase !== 'guess' || from === host(r) || !player(r, from) || !text) return false;
      if (r.cur.passed.includes(from) || mine.some(g => g.ok !== false)) return false;
      const same = plain(text) === plain(r.cur.text);
      r.cur.guesses.push({ who: from, text, worth: Math.max(1, Math.min(3, Number(a.worth) || 1)), ok: same ? true : null });
      finishIfAllDone(r);
      return true;
    },
    judge(r, from, a) {
      const g = r.cur?.guesses[a.guess];
      if (r.phase !== 'guess' || from !== host(r) || !g || g.ok !== null) return false;
      g.ok = !!a.ok;
      finishIfAllDone(r);
      return true;
    },
    pass(r, from) {
      if (r.phase !== 'guess' || from === host(r) || !player(r, from) || r.cur.passed.includes(from)) return false;
      r.cur.passed.push(from);
      finishIfAllDone(r);
      return true;
    },
    finish(r, from) {
      if (r.phase !== 'guess' || ![host(r), r.leader].includes(from)) return false;
      finish(r);
      return true;
    },
    skip(r, from) {
      if (from !== r.leader || !['secret', 'repeat', 'guess'].includes(r.phase)) return false;
      open(r, r.turn + 1);
      return true;
    },
    next(r, from) {
      if (r.phase !== 'reveal' || !player(r, from)) return false;
      open(r, r.turn + 1);
      return true;
    },
    again(r, from) {
      if (from !== r.leader) return false;
      Object.assign(r, { phase: 'lobby', schedule: [], turn: 0, cur: null, gains: null, players: r.players.filter(p => !p.gone) });
      return true;
    },
  };
  const BOUND = ['recorded', 'piece', 'sung', 'guess', 'judge', 'pass', 'finish', 'skip', 'next']; // относятся к конкретному ходу

  function act(room, from, action) {
    if (!action || !Object.hasOwn(RULES, action.do)) return room;
    if (BOUND.includes(action.do) && action.turn !== room.turn) return room;
    const next = structuredClone(room);
    return RULES[action.do](next, from, action) ? next : room;
  }

  globalThis.ApozhRoom = { create, act, host, singer, player, here };
})();
