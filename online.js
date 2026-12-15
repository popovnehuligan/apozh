// Игра по сети: у каждого свой экран. Комнату ведёт телефон создателя (см. room.js),
// остальные шлют ему действия и получают от него общее состояние.
(() => {
  const U = globalThis.ApozhUI, N = globalThis.ApozhNet, R = globalThis.ApozhRoom, S = globalThis.ApozhSound, G = globalThis.ApozhGame, A = globalThis.ApozhAudio;
  const { VIEWS, DO, DECKS, esc, btn, playBtn, wave, bigWord, points } = U;
  const $ = s => document.querySelector(s);
  const PUBLIC = 'https://popovnehuligan.github.io/apozh/';
  const BEAT = 4000, LOST = 15_000;

  let net = null;

  // ---------- Память: пережить перезагрузку и случайно закрытую вкладку ----------
  const read = store => { try { return JSON.parse(store.getItem('apozh-net')); } catch { return null; } };
  const write = (store, v) => { try { v ? store.setItem('apozh-net', JSON.stringify(v)) : store.removeItem('apozh-net'); } catch { /* не страшно */ } };
  function remember() {
    const { key, id, name, primary, v } = net, mem = { key, id, name, v, room: net.leader ? net.room : null };
    write(sessionStorage, mem);
    if (primary) write(localStorage, mem);
  }
  // Один игрок — одна вкладка: вторая вкладка того же браузера должна стать другим игроком.
  const claim = id => new Promise(ok => {
    if (!navigator.locks) return ok(true);
    navigator.locks.request(`apozh-${id}`, { ifAvailable: true }, lock => { ok(!!lock); return lock && new Promise(() => {}); });
  });
  const pause = ms => new Promise(r => setTimeout(r, ms));

  // ---------- Вход и выход ----------
  async function enter(key, name, create = false) {
    U.turn = null;
    U.show('netSearch');
    const mine = read(sessionStorage), old = read(localStorage);
    let mem = null, primary = true;
    if (mine?.key === key) { // перезагрузка: старая страница ещё может отпускать замок
      for (let k = 0; k < 10 && !mem; k++) { if (await claim(mine.id)) mem = mine; else await pause(150); }
      primary = !old || old.id === mine.id;
    } else if (old) {
      const free = await claim(old.id);
      if (free && old.key === key) mem = old;
      primary = free;
    }
    if (!mem) { mem = { key, id: N.token(10), name, v: 0, room: null }; await claim(mem.id); }
    net = {
      key, id: mem.id, name: name || mem.name, primary, v: mem.v ?? 0, leader: create || !!mem.room,
      room: create ? R.create(mem.id, name) : mem.room, stamp: null, turnNo: null, sending: null,
      clips: new Map(), wanted: new Map(), sentAt: new Map(), out: [], acks: [], seen: new Map(),
      born: Date.now(), leaderAt: Date.now(), castAt: 0, hereAt: 0, tickAt: Date.now(), wire: null, timer: 0,
    };
    U.saved.me = net.name;
    U.save();
    history.replaceState(null, '', `#${key}`);
    remember();
    const here = net;
    here.wire = await N.connect({ key, id: net.id, onMessage: (h, b) => net === here && receive(h, b), onStatus: () => net === here && status() });
    if (net !== here) return here.wire.close();
    here.timer = setInterval(tick, 1000);
    update();
  }

  function leave() {
    if (!net) return;
    if (net.leader) { net.room = { ...net.room, phase: 'closed' }; net.v++; cast(); }
    else if (net.room) net.wire?.send({ t: 'act', id: N.token(8), a: { do: 'leave' } });
    const { wire, timer } = net;
    clearInterval(timer);
    setTimeout(() => wire?.close(), 1500); // дать прощанию уйти
    write(sessionStorage, null);
    if (net.primary) write(localStorage, null);
    net = null;
    history.replaceState(null, '', location.pathname + location.search);
    status();
    toHome();
  }
  const toHome = DO.home;
  DO.home = () => {
    if (!net) return toHome();
    if (net.leader && net.room.players.length > 1 && net.room.phase !== 'final')
      return U.dialog('<h2>Закрыть комнату?</h2><p>Комната живёт на твоём телефоне. Если выйдешь, игра закончится у всех.</p>' + `<p>${btn('netLeave', 'Закрыть комнату')}</p>`, 'Остаться');
    leave();
  };
  DO.netLeave = () => { $('#dialog').close(); leave(); };

  // ---------- Обмен ----------
  const me = () => net.room?.players.find(p => p.id === net.id);
  const named = id => esc(net.room.players.find(p => p.id === id)?.name ?? 'Кто-то');

  function cast() {
    net.castAt = Date.now();
    net.wire?.send({ t: 'state', v: net.v, acks: net.acks, room: net.room });
  }
  function apply(from, action) { // только у создателя
    const next = R.act(net.room, from, action);
    if (next === net.room) return;
    net.room = next;
    net.v++;
    remember();
    cast();
    update();
  }
  function send(action) {
    if (net.leader) return apply(net.id, action);
    net.out.push({ id: N.token(8), a: action, at: 0 });
    flush();
  }
  function flush() { // повторяем, пока создатель не подтвердит
    for (const m of net.out) if (Date.now() - m.at > 2500) { m.at = Date.now(); net.wire?.send({ t: 'act', id: m.id, a: m.a }); }
  }
  function share(pcm) {
    const id = N.token(10), bytes = S.pack(pcm);
    net.clips.set(id, { bytes, pcm });
    net.wire.send({ t: 'clip', id }, bytes);
    return id;
  }

  function receive(head, body) {
    net.seen.set(head.from, Date.now());
    if (head.t === 'clip') {
      if (net.clips.has(head.id)) return;
      net.clips.set(head.id, { bytes: body, pcm: S.unpack(body) });
      return update();
    }
    if (head.t === 'need') {
      const c = net.clips.get(head.id);
      if (!c || Date.now() - (net.sentAt.get(head.id) ?? 0) < 3000) return;
      net.sentAt.set(head.id, Date.now());
      return void net.wire.send({ t: 'clip', id: head.id }, c.bytes, { everywhere: true });
    }
    if (net.leader) {
      if (head.t === 'here') { apply(head.from, { do: 'join', name: head.name }); if (Date.now() - net.castAt > 1000) cast(); }
      if (head.t === 'act') {
        if (!net.acks.includes(head.id)) { net.acks = [...net.acks.slice(-40), head.id]; apply(head.from, head.a); }
        cast();
      }
      return;
    }
    if (head.t === 'state' && head.v >= net.v) {
      net.leaderAt = Date.now();
      net.v = head.v;
      net.room = head.room;
      net.out = net.out.filter(m => !head.acks.includes(m.id));
      remember();
      status();
      update();
    }
  }

  function tick() {
    const now = Date.now();
    // Телефон спал: о тех, кто «молчал» всё это время, мы просто ничего не знаем.
    if (now - net.tickAt > 5000) { net.born = net.leaderAt = now; net.seen.clear(); }
    net.tickAt = now;
    if (net.leader) {
      for (const p of net.room.players) if (p.id !== net.id)
        apply(net.id, { do: 'presence', id: p.id, off: now - (net.seen.get(p.id) ?? net.born) > LOST });
      if (now - net.castAt > BEAT) cast();
    } else {
      if (now - net.hereAt > BEAT && net.wire.online()) { net.hereAt = now; net.wire.send({ t: 'here', name: net.name }); }
      flush();
    }
    const cur = net.room?.cur;
    for (const id of [cur?.clip, cur?.result]) {
      if (!id || net.clips.has(id)) continue;
      if (!net.wanted.has(id)) net.wanted.set(id, now);
      if (now - net.wanted.get(id) > 4000 && !net.wire.busy()) { net.wanted.set(id, now); net.wire.send({ t: 'need', id }); }
    }
    status();
    live();
  }

  function status() {
    const box = $('#link');
    let text = '';
    if (net?.wire && net.room && net.room.phase !== 'closed') {
      if (!net.wire.online() && Date.now() - net.born > 4000) text = 'Нет связи. Переподключаюсь…';
      else if (!net.leader && Date.now() - net.leaderAt > LOST) text = `Жду создателя комнаты: ${net.room.players.find(p => p.id === net.room.leader)?.name ?? ''} не в сети`;
    }
    if (box.textContent !== text) box.textContent = text;
    box.hidden = !text;
  }

  // ---------- Какой экран показать ----------
  function pick() {
    const r = net.room;
    if (!r) return 'netSearch';
    const plain = { closed: 'netClosed', lobby: 'netLobby', final: 'netFinal', reveal: 'netReveal' }[r.phase];
    if (plain) return plain;
    if (net.sending === `${r.turn}${r.phase}`) return 'netWait';
    const host = R.host(r) === net.id, singer = R.singer(r) === net.id;
    if (r.phase === 'secret' && host) return 'secret';
    if (r.phase === 'repeat' && singer && net.clips.has(r.cur.clip)) return 'repeat';
    if (r.phase === 'guess' && host) return 'netJudge';
    if (r.phase === 'guess' && me() && net.clips.has(r.cur.result)) return 'netGuess';
    return 'netWait';
  }

  // Ход на этом устройстве: те же экраны записи и повтора, что и в обычной игре.
  function prepareTurn(view) {
    const r = net.room;
    if (['lobby', 'final', 'closed'].includes(r.phase)) { net.turnNo = null; U.turn = null; return; }
    if (net.turnNo !== r.turn) {
      net.turnNo = r.turn;
      for (const id of net.clips.keys()) if (id !== r.cur.clip && id !== r.cur.result) net.clips.delete(id);
      const turnNo = r.turn;
      U.newTurn({ net: {
        settings: r.settings, used: [...r.used],
        label: () => `<span>Ход ${turnNo + 1} из ${r.schedule.length}</span>`,
        recorded() {
          const t = U.turn;
          net.sending = `${turnNo}secret`;
          send({ do: 'recorded', turn: turnNo, text: t.word.text, deck: t.word.deck, clip: share(t.original) });
          update();
        },
        piece: () => send({ do: 'piece', turn: turnNo, i: U.turn.i + 1, n: U.turn.heard.length }),
        sung() {
          net.sending = `${turnNo}repeat`;
          send({ do: 'sung', turn: turnNo, clip: share(U.turn.result) });
          update();
        },
        listened() {
          const label = $('[data-clip=result] span');
          if (label && U.screen === 'netGuess') label.textContent = 'Послушать ещё раз';
          live();
        },
      } });
    }
    const t = U.turn, clip = id => net.clips.get(id)?.pcm ?? null;
    if (r.cur.text && r.phase !== 'secret') { t.word = { text: r.cur.text, deck: r.cur.deck }; t.own = !r.cur.deck; }
    if (r.cur.clip && clip(r.cur.clip)) t.original = clip(r.cur.clip);
    if (r.cur.result && !t.file && clip(r.cur.result)) { t.result = clip(r.cur.result); U.makeFile(); }
    if (view === 'repeat') { U.cutPieces(); t.net.piece(); }
  }

  function update() {
    const r = net.room, view = pick();
    const has = id => Number(net.clips.has(id));
    const stamp = [view, r?.phase, r?.turn, view === 'netWait' && net.sending, ['netJudge', 'netReveal'].includes(view) && has(r.cur.clip) + has(r.cur.result)].join();
    if (stamp !== net.stamp) {
      net.stamp = stamp; // до подготовки: она сама может вызвать update
      if (r) prepareTurn(view);
      if (net.stamp !== stamp) return;
      $('#dialog').open && view !== 'netLobby' && $('#dialog').close();
      U.show(view);
    }
    live();
  }

  // ---------- Куски экрана, которые меняются сами ----------
  function live() {
    for (const el of document.querySelectorAll('[data-live]')) {
      const html = LIVE[el.dataset.live]();
      if (el.shown === html) continue;
      const old = el.querySelector('input'), draft = old?.value, typing = old && old === document.activeElement;
      el.innerHTML = html;
      el.shown = html;
      const now = el.querySelector('input'); // недописанный ответ не должен пропасть
      if (now && draft) now.value = draft;
      if (now && typing) now.focus();
    }
  }
  const slot = name => `<div data-live="${name}"></div>`;
  const away = p => p.gone ? ' <small>вышел из игры</small>' : p.off ? ' <small>нет связи</small>' : '';
  const misses = () => net.room.cur.guesses.filter(g => g.who === net.id && g.ok === false).length;
  const price = extra => G.worth(U.turn.listens + misses() + (extra ?? 0), U.turn.hinted);

  const LIVE = {
    people: () => `<ul class="people">${net.room.players.map(p => `<li>${esc(p.name)}${p.id === net.id ? ' <small>это ты</small>' : p.id === net.room.leader ? ' <small>создатель комнаты</small>' : ''}${away(p)}</li>`).join('')}</ul>`,
    begin: () => net.room.players.filter(R.here).length < 2
      ? btn('netStart', 'Ждём хотя бы ещё одного', 'main', 'disabled')
      : btn('netStart', 'Начать игру', 'main'),
    score: () => `<div class="panel"><h2>Счёт</h2>${scores()}</div>`,
    search: () => Date.now() - (net?.born ?? Date.now()) < 10_000 ? ''
      : 'Комната не отвечает. Проверь, что у того, кто прислал ссылку, открыта игра, и что интернет работает.',
    piece: () => {
      const p = net.room.cur.piece;
      return p && p[1] > 1 ? `<p class="lead">Кусочек ${p[0]} из ${p[1]}</p><div class="steps" aria-hidden="true">${Array.from({ length: p[1] }, (_, k) => `<i class="${k < p[0] ? 'on' : ''}"></i>`).join('')}</div>` : '';
    },
    skip: () => net.leader ? '<button type="button" class="link" data-do="netSkip">Пропустить этот ход</button>' : '',
    price: () => {
      const n = U.turn.listens, w = price(), next = price(1);
      return !n ? `Ответишь с первого прослушивания — ${points(3)}.` : `Ответ сейчас стоит ${points(w)}.${next < w ? ` Послушаешь ещё раз — будет ${next}.` : ''}`;
    },
    answer: () => {
      const cur = net.room.cur, mine = cur.guesses.filter(g => g.who === net.id), last = mine.at(-1), host = named(R.host(net.room));
      if (!U.turn.listens) return '';
      if (last?.ok) return `<p class="verdict">Верно! +${last.worth}</p><p>Ждём остальных.</p>`;
      if (cur.passed.includes(net.id)) return '<p class="verdict">Ладно, сейчас узнаем.</p><p>Ждём остальных.</p>';
      if (net.out.some(m => m.a.do === 'guess')) return '<p class="verdict">Отправляю…</p>';
      if (last && last.ok === null) return `<p class="verdict">«${esc(last.text)}»</p><p>${host} проверяет ответ.</p>`;
      return `${last ? `<p class="verdict">«${esc(last.text)}» — нет. Попробуй ещё.</p>` : ''}
        <form class="foot" data-submit="netGuess" novalidate><input class="field" id="guess" maxlength="80" autocomplete="off" enterkeyhint="send" placeholder="Что это было?" aria-label="Твой ответ">
        ${btn('netGuess', 'Ответить', 'main')}</form>
        <div class="row">${U.turn.hinted ? '' : btn('netHint', price() > 1 ? 'Подсказка: ответ будет стоить 1' : 'Подсказка')}${btn('netPass', 'Сдаюсь')}</div>`;
    },
    hint: () => U.turn.hinted ? `<p class="small">${U.turn.own ? 'Своё слово' : DECKS[U.turn.word.deck]?.title ?? ''}</p>${bigWord(G.hint(U.turn.word.text)).replace(/h1/g, 'p')}` : '',
    others: () => {
      const cur = net.room.cur, host = R.host(net.room);
      const rows = net.room.players.filter(p => p.id !== host && p.id !== net.id && !p.gone).map(p => {
        const last = cur.guesses.filter(g => g.who === p.id).at(-1);
        return `<li>${esc(p.name)} <small>${cur.passed.includes(p.id) ? 'сдаётся' : !last ? (p.off ? 'нет связи' : 'думает') : last.ok ? 'есть верный ответ!' : last.ok === null ? 'ждёт проверки' : `мимо: «${esc(last.text)}»`}</small></li>`;
      });
      return rows.length ? `<ul class="people">${rows.join('')}</ul>` : '';
    },
    judge: () => {
      const cur = net.room.cur, wait = net.room.players.filter(p => p.id !== net.id && R.here(p) && !cur.passed.includes(p.id) && !cur.guesses.some(g => g.who === p.id && g.ok !== false));
      const list = cur.guesses.map((g, i) => `<li><span><b>${named(g.who)}</b>: «${esc(g.text)}»</span>${g.ok === null
        ? `<span class="row">${btn('netJudge', 'Верно', 'main', `data-i="${i}" data-ok="1"`)}${btn('netJudge', 'Нет', '', `data-i="${i}"`)}</span>`
        : `<small>${g.ok ? 'верно' : 'нет'}</small>`}</li>`).join('');
      return `${list ? `<ul class="answers" aria-live="polite">${list}</ul>` : ''}${wait.length ? `<p>Думают: ${wait.map(p => esc(p.name)).join(', ')}.</p>` : ''}`;
    },
  };
  const scores = () => U.score({ names: net.room.players.map(p => p.name), scores: net.room.players.map(p => p.score) });

  // ---------- Экраны ----------
  const nameForm = (act, title, lead, label, note = '') => `<main class="screen">${U.bar('<span></span>')}
    <form class="body" data-submit="${act}" novalidate><h1 tabindex="-1">${title}</h1><p class="lead">${lead}</p>
      <label class="panel"><span><b>Как тебя зовут?</b></span><input class="field" id="me" maxlength="20" autocomplete="nickname" value="${esc(U.saved.me ?? '')}" placeholder="Имя"></label>
      ${U.error()}<div class="foot">${btn(act, label, 'main')}</div><p class="small">${note}</p></form></main>`;
  const SAFE = 'Голоса шифруются на телефоне. Расшифровать их могут только те, у кого есть ссылка на комнату.';
  const invite = () => {
    const open = location.protocol === 'https:' && !/^[\d.]+$/.test(location.hostname);
    return `${open ? location.origin + location.pathname : PUBLIC}#${net.key}`;
  };
  const tone = () => ({ secret: 'blue', repeat: 'orange', guess: 'pink' })[net.room.phase];

  Object.assign(VIEWS, {
    netHome: ['yellow', () => nameForm('netCreate', 'Игра по сети', 'Каждый играет со своего телефона, хоть из разных городов. Создай комнату и отправь друзьям ссылку.', 'Создать комнату', SAFE)],
    netJoin: ['yellow', () => nameForm('netEnter', 'Тебя зовут в игру', 'Один записывает слово, другой повторяет его задом наперёд, остальные угадывают. Понадобится микрофон.', 'Войти', SAFE)],
    netSearch: ['yellow', () => `<main class="screen">${U.bar('<span></span>')}<div class="body middle"><h1 tabindex="-1">Захожу в комнату…</h1><p class="lead" role="status" data-live="search"></p></div></main>`],
    netClosed: ['yellow', () => `<main class="screen"><div class="body middle"><h1 tabindex="-1">Комната закрыта</h1><p class="lead">Создатель вышел из игры. Можно собрать новую комнату.</p></div><div class="foot">${btn('home', 'На главную', 'main')}</div></main>`],

    netLobby: ['yellow', () => {
      const link = invite();
      return `<main class="screen">${U.bar('<span></span>')}
      <div class="body">
        <h1 tabindex="-1">Зови друзей</h1>
        <div class="invite"><div class="qr">${globalThis.ApozhQr(link)}</div>
          <div class="foot">${navigator.share ? btn('netShare', 'Отправить ссылку', 'main') : ''}${btn('netCopy', 'Скопировать ссылку', navigator.share ? '' : 'main')}
          <p class="small addr">${esc(link)}</p></div></div>
        <div class="panel"><h2>В комнате</h2>${slot('people')}</div>
        ${net.leader ? `<form class="body" id="setup" novalidate>${U.options()}${U.rounds()}${U.error()}</form>` : `<p class="lead">Игру начнёт ${named(net.room.leader)}.</p>`}
      </div>
      ${net.leader ? `<div class="foot" data-live="begin"></div>` : ''}</main>`;
    }],

    netWait: [tone, () => {
      const r = net.room, host = R.host(r), singer = R.singer(r), name = id => id === net.id ? 'ты' : named(id);
      const busy = net.sending === `${r.turn}${r.phase}`;
      const [title, text] = busy ? ['Отправляю запись…', 'Обычно это пара секунд.']
        : r.phase === 'secret' ? [`Загадывает ${name(host)}`, singer === net.id ? 'Запись придёт сюда задом наперёд, и повторять её будешь ты.' : `Потом слово задом наперёд повторит ${name(singer)}.`]
        : r.phase === 'repeat' && singer === net.id ? ['Получаю запись…', 'Обычно это пара секунд.']
        : r.phase === 'repeat' ? [`Повторяет ${name(singer)}`, host === net.id ? 'Твоё слово теперь звучит задом наперёд. Скоро все услышат, что из этого вышло.' : 'Слушает запись задом наперёд и повторяет. Скоро угадывать.']
        : ['Переворачиваем…', 'Сейчас придёт запись.'];
      return `<main class="screen">${U.turn.net.label ? U.bar() : ''}<div class="body middle"><h1 tabindex="-1">${title}</h1><p class="lead">${text}</p>${slot('piece')}${slot('score')}</div>${slot('skip')}</main>`;
    }],

    netJudge: ['pink', () => `<main class="screen">${U.bar()}<div class="body">
        <p class="lead">Угадывают твоё слово</p>${bigWord(U.turn.word.text)}
        ${U.turn.result ? `<div class="panel">${wave('result', U.turn.result)}${playBtn('result', 'Послушать, что вышло')}</div>` : ''}
        <div class="panel"><h2>Ответы</h2>${slot('judge')}</div></div>
      <div class="foot">${btn('netFinish', 'Показать ответ всем')}</div></main>`],

    netGuess: ['pink', () => `<main class="screen">${U.bar()}<div class="body">
        <h1 tabindex="-1">Что это было?</h1>
        ${wave('result', U.turn.result, `big ${U.turn.flipped ? '' : 'mirrored'}`)}
        ${playBtn('result', 'Перевернуть и слушать', 'main')}
        <p class="lead" role="status" data-live="price"></p>${slot('hint')}${slot('answer')}${slot('others')}</div>${slot('skip')}</main>`],

    netReveal: ['yellow', () => {
      const r = net.room, t = U.turn, got = Object.entries(r.gains), last = r.turn === r.schedule.length - 1;
      return `<main class="screen">${U.bar()}<div class="body">${bigWord(t.word.text)}
        <p class="gain">${got.length ? got.map(([id, n]) => `${named(id)} +${n}`).join(', ') : 'Никто не угадал, очков нет.'}</p>
        ${r.cur.guesses.some(g => !g.ok) ? `<p>Ещё варианты: ${r.cur.guesses.filter(g => !g.ok).map(g => `«${esc(g.text)}» (${named(g.who)})`).join(', ')}.</p>` : ''}
        ${t.original ? `<div class="panel">${wave('original', t.original)}${playBtn('said', 'Как было')}</div>` : ''}
        ${t.result ? `<div class="panel">${wave('result', t.result)}${playBtn('result', 'Что получилось')}<a class="link" href="${t.file}" download="апож.wav" style="line-height:44px">Сохранить запись</a></div>` : ''}
        ${slot('score')}</div>
      <div class="foot">${btn('netNext', last ? 'Кто победил?' : 'Следующий ход', 'main')}</div></main>`;
    }],

    netFinal: ['yellow', () => {
      const r = net.room, top = Math.max(...r.players.map(p => p.score)), win = r.players.filter(p => p.score === top).map(p => esc(p.name));
      return `<main class="screen">${U.bar('<span></span>')}<div class="body middle"><h1 tabindex="-1">${win.length > 1 ? `Ничья: ${win.join(', ')}` : `Победа: ${win[0]}`}</h1>${scores()}</div>
        <div class="foot">${net.leader ? btn('netAgain', 'Сыграть ещё', 'main') : `<p class="lead">Новую игру начнёт ${named(r.leader)}.</p>`}</div></main>`;
    }],
  });

  // ---------- Действия ----------
  const myName = () => {
    const name = $('#me').value.trim();
    if (!name) { $('#me').focus(); U.fail('Напиши имя, чтобы друзья тебя узнали.'); }
    return name;
  };
  const canPlay = () => {
    if (globalThis.crypto?.subtle && globalThis.WebSocket) return true;
    U.fail('По этому адресу браузер не даёт шифрование и микрофон. Открой игру по адресу, который начинается с https.');
  };
  const turnDo = (what, more) => send({ do: what, turn: net.room.turn, ...more });

  Object.assign(DO, {
    online: () => U.show('netHome'),
    netCreate: () => { const name = myName(); if (name && canPlay()) enter(N.newKey(), name, true); },
    netEnter: () => { const name = myName(); if (name && canPlay()) enter(location.hash.slice(1), name); },
    netShare: () => navigator.share({ title: 'АПОЖ', text: 'Заходи в игру АПОЖ', url: invite() }).catch(() => {}),
    async netCopy(b) {
      try { await navigator.clipboard.writeText(invite()); b.textContent = 'Скопировано'; }
      catch { getSelection().selectAllChildren($('.addr')); b.textContent = 'Выделено: скопируй вручную'; }
    },
    netStart() {
      if (!U.readSetup()) return U.fail('Выбери хотя бы один набор слов.');
      const { decks, chunk, rounds } = U.saved;
      send({ do: 'start', settings: { decks, chunk, rounds } });
    },
    netGuess() {
      const text = $('#guess')?.value.trim();
      if (!text) return $('#guess')?.focus();
      turnDo('guess', { text, worth: price() });
      live();
    },
    netHint: () => { U.turn.hinted = true; live(); },
    netPass: () => turnDo('pass'),
    netJudge: b => turnDo('judge', { guess: Number(b.dataset.i), ok: !!b.dataset.ok }),
    netFinish: () => turnDo('finish'),
    netSkip: () => turnDo('skip'),
    netNext: b => { b.disabled = true; turnDo('next'); },
    netAgain: () => send({ do: 'again' }),
  });

  // ---------- Ссылка-приглашение ----------
  function followLink() {
    const key = location.hash.slice(1);
    if (!N.isKey(key) || net?.key === key) return;
    if (net) { // открыли другую комнату поверх этой
      const next = location.hash;
      leave();
      history.replaceState(null, '', next);
    }
    const mem = [read(sessionStorage), read(localStorage)].find(m => m?.key === key);
    if (mem) enter(key, mem.name); else U.show('netJoin');
  }
  addEventListener('hashchange', followLink);
  followLink();
})();
