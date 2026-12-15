// Экраны и ход игры.
(() => {
  const S = globalThis.ApozhSound, G = globalThis.ApozhGame, A = globalThis.ApozhAudio, DECKS = globalThis.ApozhWords;
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const CHUNKS = { short: ['Короткие', 1], mid: ['Подлиннее', 1.8], whole: ['Всё целиком', Infinity] };
  const MAX_PLAYERS = 12, MAX_SEC = { secret: 15, repeat: 10 }, LIVE = 40;

  // ---------- Состояние ----------
  const defaults = { names: ['', ''], decks: ['words', 'phrases'], chunk: 'short', rounds: 1, game: null };
  let saved = defaults;
  try { saved = { ...defaults, ...JSON.parse(localStorage.getItem('apozh')) }; } catch { /* начнём с чистого листа */ }
  if (saved.game && G.isOver(saved.game)) saved.game = null;
  const save = () => { try { localStorage.setItem('apozh', JSON.stringify(saved)); } catch { /* играем без сохранения */ } };

  let screen = 'home', turn = null, lan = null, lastGain = null;
  const mic = { state: 'idle', take: null, timer: 0, job: 0 };

  const game = () => saved.game;
  const people = () => { const { host, singer } = G.roles(game()); return { host: game().names[host], singer: game().names[singer] }; };

  // net — обработчики сетевой игры (см. online.js); без них ход играется на этом устройстве.
  function newTurn({ practice = false, net = null } = {}) {
    turn = { practice, net, word: null, own: false, original: null, heard: [], mine: [], i: 0, slow: false, result: null, flipped: false, listens: 0, hinted: false };
    draw();
  }
  function draw() {
    const used = turn.net ? turn.net.used : turn.practice ? practiceUsed : game().used;
    turn.word = G.drawWord(DECKS, turn.net?.settings.decks ?? saved.decks, used);
    used.push(turn.word.text);
    turn.own = false;
    turn.original = null;
    save();
  }
  const practiceUsed = [];

  // ---------- Кусочки разметки ----------
  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l16 9-16 9z"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 3L3 12l16 9z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4z"/></svg>',
    cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  };
  const btn = (act, label, cls = '', extra = '') => `<button type="button" class="btn ${cls}" data-do="${act}" ${extra}>${label}</button>`;
  const playBtn = (id, label, cls = '', icon = 'play') => `<button type="button" class="btn ${cls}" data-do="play" data-clip="${id}" data-icon="${icon}">${ICON[icon]}<span>${label}</span></button>`;
  const bars = hs => hs.map(h => `<i style="--h:${h.toFixed(3)}"></i>`).join('');
  const wave = (id, pcm, cls = '') => { const b = bars(S.bars(pcm, 48)); return `<div class="wave rest ${cls}" data-wave="${id}" aria-hidden="true"><div>${b}</div><div>${b}</div></div>`; };
  const bigWord = text => {
    const longest = Math.max(...text.split(/\s+/).map(w => w.length), 4);
    const cap = text.length > 34 ? 42 : text.length > 18 ? 54 : 84;
    return `<h1 class="word" tabindex="-1" style="--l:${longest};--cap:${cap}px">${esc(text)}</h1>`;
  };
  const recorder = idle => `<div class="rec">
      <button type="button" class="recbtn" data-do="rec" data-state="idle" aria-label="Записать"><i></i></button>
      <p role="status" id="say" data-idle="${idle}">${idle}</p></div>`;
  const live = () => `<div class="wave rest" id="live" aria-hidden="true"><div>${bars(Array(LIVE).fill(0))}</div></div>`;
  const error = () => '<p class="error" role="alert" id="error"></p>';
  const bar = right => `<div class="bar"><button type="button" class="link" data-do="home">Выйти</button>${right ?? (turn?.net ? turn.net.label() : turn?.practice ? '<span>Тренировка</span>' : `<span>Ход ${game().turn + 1} из ${game().rounds * game().names.length}</span>`)}</div>`;
  const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many;
  const points = n => `${n} ${plural(n, 'очко', 'очка', 'очков')}`;
  const score = (g = game()) => {
    const list = G.standings(g), top = Math.max(1, list[0].score);
    return `<ol class="score">${list.map(s => `<li><span>${esc(s.name)}</span><b>${s.score}</b><i style="--w:${s.score / top}"></i></li>`).join('')}</ol>`;
  };

  // ---------- Экраны ----------
  const VIEWS = {
    home: ['yellow', () => {
      const tape = Array.from({ length: 46 }, (_, i) => {
        const h = .12 + .88 * Math.abs(Math.sin(i * .55) * Math.sin(i * .17 + .6));
        return `<i style="--h:${h.toFixed(2)};--d:${(-i * .13).toFixed(2)}s"></i>`;
      }).join('');
      const g = game();
      return `<main class="screen home">
        <h1 tabindex="-1" aria-label="АПОЖ"><button type="button" class="logo" data-do="flipLogo" aria-label="Перевернуть название">${[...'АПОЖ'].map(c => `<span>${c}</span>`).join('')}</button></h1>
        <div class="tape" aria-hidden="true">${tape}</div>
        <div class="start">
          <p class="lead">Один записывает слово. Другой повторяет его задом наперёд. Запись переворачиваем ещё раз, и все гадают, что это было.</p>
          <div class="foot">
            ${g ? btn('resume', `Продолжить: ход ${g.turn + 1} из ${g.rounds * g.names.length}`, 'main') + btn('setup', 'Новая игра') : btn('setup', 'Играть на одном телефоне', 'main')}
            ${btn('online', 'Играть по сети')}
            <div class="row">${btn('practice', 'Потренироваться')}${btn('rules', 'Правила')}</div>
            ${lan ? '<button type="button" class="link" data-do="phone">Играть с телефона</button>' : ''}
          </div>
        </div></main>`;
    }],

    setup: ['yellow', () => `<main class="screen">
      ${bar('<span></span>')}
      <form class="body" id="setup" data-submit="begin" novalidate>
        <h1 tabindex="-1">Кто играет?</h1>
        <div class="panel">
          <ul class="names">${saved.names.map((n, i) => `<li><input class="field" name="name" maxlength="20" autocomplete="off" value="${esc(n)}" placeholder="Игрок ${i + 1}" aria-label="Имя, игрок ${i + 1}">
            ${saved.names.length > 2 ? `<button type="button" class="icon" data-do="drop" data-i="${i}" aria-label="Убрать игрока ${i + 1}">${ICON.cross}</button>` : ''}</li>`).join('')}</ul>
          ${saved.names.length < MAX_PLAYERS ? btn('add', 'Добавить игрока') : ''}
          <p class="small">Можно вписать и команды: тогда одна загадывает, другая повторяет хором.</p>
        </div>
        ${options()}
        ${rounds()}
        ${error()}
        <div class="foot">${btn('begin', 'Начать игру', 'main')}</div>
      </form></main>`],

    warmup: ['yellow', () => `<main class="screen">
      ${bar('<span></span>')}
      <form class="body" id="setup" novalidate>
        <h1 tabindex="-1">Тренировка</h1>
        <p class="lead">Запиши слово, повтори его задом наперёд и послушай, похоже ли вышло. Можно играть в одиночку.</p>
        ${options()}${error()}
        <div class="foot">${btn('beginPractice', 'Начать', 'main')}</div>
      </form></main>`],

    passHost: ['blue', () => { const p = people(); return pass(`Загадывает ${esc(p.host)}`,
      `Остальным нельзя ни видеть экран, ни слышать слово: отойди подальше или выгони всех. Повторять будет ${esc(p.singer)}.`, 'openSecret', 'Показать слово'); }],

    secret: ['blue', () => `<main class="screen">
      ${bar()}
      <div class="body">
        ${turn.own
          ? `<h1 tabindex="-1">Своё слово</h1><input class="field" id="own" maxlength="80" autocomplete="off" value="${esc(turn.word.text)}" placeholder="Что загадываем?" aria-label="Слово или фраза">`
          : `<p class="lead">${DECKS[turn.word.deck].task}</p>${bigWord(turn.word.text)}`}
        <div class="row">${btn('another', turn.own ? 'Взять из игры' : 'Другое')}${turn.own ? '' : btn('own', 'Придумать своё')}</div>
        <div class="panel" style="margin-top:auto">
          ${turn.original ? wave('original', S.reverse(turn.original)) : live()}
          ${recorder(turn.original ? 'Записано. Нажми, чтобы перезаписать' : 'Нажми и говори чётко')}
        </div>
        ${error()}
      </div>
      <div class="foot">
        ${turn.original ? playBtn('original', 'Послушать наоборот', '', 'back') : ''}
        ${btn('secretDone', 'Готово', 'main', turn.original ? '' : 'disabled')}
      </div></main>`],

    passSinger: ['orange', () => { const n = turn.heard.length; return pass(`Повторяет ${esc(people().singer)}`,
      `Запись перевёрнута${n > 1 ? ` и разрезана на ${n} ${plural(n, 'кусочек', 'кусочка', 'кусочков')}` : ''}. Слушай и повторяй ровно то, что слышишь, даже если это полная чушь.`, 'openRepeat', 'Слушать'); }],

    repeat: ['orange', () => {
      const { i, heard, mine } = turn, n = heard.length, last = i === n - 1;
      return `<main class="screen">
      ${bar(n > 1 ? `<div class="steps" role="img" aria-label="Кусочек ${i + 1} из ${n}">${heard.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>` : undefined)}
      <div class="body">
        <h1 tabindex="-1">${n > 1 ? `Кусочек ${i + 1} из ${n}` : 'Повтори это'}</h1>
        <div class="panel">
          ${wave('heard', heard[i])}
          <div class="row">${playBtn('heard', 'Слушать', 'main')}${btn('slow', turn.slow ? 'Обычная скорость' : 'Медленнее', '', `aria-pressed="${turn.slow}"`)}</div>
        </div>
        <div class="panel">
          ${mine[i] ? wave('mine', mine[i]) : live()}
          ${recorder(mine[i] ? 'Записано. Нажми, чтобы перезаписать' : 'Нажми и повтори')}
        </div>
        ${error()}
      </div>
      <div class="foot">
        ${mine[i] ? playBtn('mine', 'Послушать себя') : ''}
        ${btn('nextPiece', last ? 'Готово, переворачиваем' : 'Следующий кусочек', 'main', mine[i] ? '' : 'disabled')}
      </div></main>`;
    }],

    guess: ['pink', () => {
      const n = turn.listens, p = people(), w = G.worth(n, turn.hinted);
      const next = G.worth(n + 1, turn.hinted);
      return `<main class="screen">
      ${bar()}
      <div class="body">
        <h1 tabindex="-1">Что это было?</h1>
        ${wave('result', turn.result, `big ${turn.flipped ? '' : 'mirrored'}`)}
        ${playBtn('result', n ? 'Послушать ещё раз' : 'Перевернуть и слушать', 'main')}
        <p class="lead" role="status">${!n ? `Угадаете с первого прослушивания — ${points(3)}.`
          : `Ответ стоит ${points(w)}.${next < w ? ` Послушаете ещё раз — будет ${next}.` : ''}`}</p>
        ${turn.hinted ? `<div><p class="small">${turn.own ? 'Своё слово' : DECKS[turn.word.deck].title}</p>${bigWord(G.hint(turn.word.text)).replace(/h1/g, 'p')}</div>` : ''}
      </div>
      ${n ? `<div class="foot">
        ${turn.hinted ? '' : btn('hint', w > 1 ? 'Подсказка: ответ будет стоить 1 очко' : 'Подсказка')}
        <h2>Кто угадал?</h2>
        <p class="small">Правильный ответ знает ${esc(p.host)}.</p>
        <div class="row">${game().names.map((name, i) => i === G.roles(game()).host ? '' : btn('guessed', esc(name), '', `data-i="${i}"`)).join('')}${btn('guessed', 'Никто')}</div>
      </div>` : ''}</main>`;
    }],

    reveal: ['yellow', () => `<main class="screen">
      ${bar(turn.practice ? undefined : `<span>Ход ${game().turn} из ${game().rounds * game().names.length}</span>`)}
      <div class="body">
        ${bigWord(turn.word.text)}
        ${turn.practice ? '' : `<p class="gain">${lastGain}</p>`}
        <div class="panel">${wave('original', turn.original)}${playBtn('said', 'Как было')}</div>
        <div class="panel">${wave('result', turn.result)}${playBtn('result', 'Что получилось')}
          <a class="link" href="${turn.file}" download="апож.wav" style="line-height:44px">Сохранить запись</a></div>
        ${turn.practice ? '' : `<div class="panel"><h2>Счёт</h2>${score()}</div>`}
      </div>
      <div class="foot">${turn.practice
        ? btn('again', 'Ещё раз это же слово') + btn('practiceNext', 'Новое слово', 'main')
        : btn('next', G.isOver(game()) ? 'Кто победил?' : 'Следующий ход', 'main')}</div></main>`],

    final: ['yellow', () => {
      const win = G.standings(game()).filter(s => s.place === 1).map(s => esc(s.name));
      return `<main class="screen">${bar('<span></span>')}
        <div class="body middle"><h1 tabindex="-1">${win.length > 1 ? `Ничья: ${win.join(', ')}` : `Победа: ${win[0]}`}</h1>${score()}</div>
        <div class="foot">${btn('rematch', 'Сыграть ещё', 'main')}${btn('setup', 'Сменить игроков или слова')}</div></main>`;
    }],
  };

  const pass = (title, text, act, label) => `<main class="screen">${bar()}
    <div class="body middle"><h1 tabindex="-1">${title}</h1><p class="lead">${text}</p></div>
    <div class="foot">${btn(act, label, 'main')}</div></main>`;
  const chip = (type, name, value, label, on) => `<label class="chip"><input type="${type}" name="${name}" value="${value}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const options = () => `
    <fieldset><legend>Что загадываем</legend><div class="chips">${Object.entries(DECKS).map(([id, d]) => chip('checkbox', 'deck', id, d.title, saved.decks.includes(id))).join('')}</div></fieldset>
    <fieldset><legend>Кусочки для повтора</legend><div class="chips">${Object.entries(CHUNKS).map(([id, [t]]) => chip('radio', 'chunk', id, t, saved.chunk === id)).join('')}</div>
      <p class="small">Чем короче кусочек, тем легче повторить.</p></fieldset>`;

  const rounds = () => `<fieldset><legend>Сколько кругов</legend><div class="chips">${[1, 2, 3, 5].map(n => chip('radio', 'rounds', n, n, saved.rounds === n)).join('')}</div>
    <p class="small">В каждом круге каждый загадывает по одному разу.</p></fieldset>`;

  // ---------- Отрисовка ----------
  function show(name = screen) {
    A.stop();
    cancelMic();
    const moved = name !== screen;
    screen = name;
    const [color, html] = VIEWS[name], tone = typeof color === 'function' ? color() : color;
    document.documentElement.dataset.tone = tone;
    $('#app').innerHTML = html();
    $('meta[name=theme-color]').content = { yellow: '#ffc800', blue: '#2337e6', orange: '#ff5d2b', pink: '#ff9dcb' }[tone];
    if (moved) { scrollTo(0, 0); $('h1')?.focus({ preventScroll: true }); }
  }
  const fail = text => { const e = $('#error'); if (e) { e.textContent = text; if (text) e.scrollIntoView({ block: 'nearest' }); } };

  // ---------- Запись ----------
  const MIC_ERRORS = {
    NotAllowedError: 'Браузер не пускает игру к микрофону. Разреши микрофон в настройках сайта (значок слева от адреса) и нажми ещё раз.',
    NotFoundError: 'Микрофон не найден. Подключи его и нажми ещё раз.',
    NotReadableError: 'Микрофон занят другой программой. Закрой её и нажми ещё раз.',
    NoSecureContext: 'По этому адресу браузер не даёт микрофон. Открой игру через «Запустить АПОЖ» или по адресу, который начинается с https.',
    MicSilent: 'Микрофон включился, но звука нет. Проверь, какой микрофон выбран в браузере, и нажми ещё раз.',
  };
  function paintMic() {
    const b = $('.recbtn'), p = $('#say');
    if (!b) return;
    b.dataset.state = mic.state;
    b.setAttribute('aria-label', mic.state === 'rec' ? 'Остановить запись' : 'Записать');
    p.textContent = { idle: p.dataset.idle, wait: 'Включаю микрофон…', rec: 'Говори! Нажми ещё раз, когда закончишь' }[mic.state];
  }
  function cancelMic() {
    mic.job++;
    clearTimeout(mic.timer);
    mic.take?.cancel();
    mic.take = null;
    mic.state = 'idle';
  }
  function meter() {
    const box = $('#live > div'), b = $('.recbtn');
    const levels = Array(LIVE).fill(0);
    let top = 0, since = 0;
    return v => {
      top = Math.max(top, v);
      if (performance.now() - since < 60) return;
      since = performance.now();
      const h = Math.min(1, Math.sqrt(top) * 1.8);
      top = 0;
      b.style.setProperty('--level', h);
      levels.push(h); levels.shift();
      if (box) [...box.children].forEach((bar, i) => bar.style.setProperty('--h', levels[i]));
    };
  }
  async function startMic() {
    fail('');
    A.stop();
    const job = ++mic.job;
    mic.state = 'wait';
    paintMic();
    try {
      const take = await A.record({ onLevel: meter() });
      if (job !== mic.job) return take.cancel();
      mic.take = take;
      mic.state = 'rec';
      mic.timer = setTimeout(finishMic, MAX_SEC[screen] * 1000);
      navigator.vibrate?.(40);
      paintMic();
    } catch (e) {
      if (job !== mic.job) return;
      mic.state = 'idle';
      paintMic();
      fail(MIC_ERRORS[e.name] ?? `Не получилось включить микрофон (${e.name}). Перезагрузи страницу и попробуй снова.`);
    }
  }
  function finishMic() {
    const pcm = mic.take.finish();
    mic.take = null;
    cancelMic();
    if (pcm.length < A.RATE * 0.15) {
      paintMic();
      $('.recbtn').style.setProperty('--level', 0);
      return fail('Ничего не слышно. Говори громче и ближе к микрофону.');
    }
    keepOwn();
    if (screen === 'secret') turn.original = pcm; else turn.mine[turn.i] = pcm;
    show();
    $('.recbtn').focus({ preventScroll: true });
  }
  const keepOwn = () => { if (turn?.own && $('#own')) turn.word.text = $('#own').value.trim(); };

  // ---------- Воспроизведение ----------
  const clip = id => ({
    original: () => S.reverse(turn.original), said: () => turn.original, result: () => turn.result,
    heard: () => turn.heard[turn.i], mine: () => turn.mine[turn.i],
  })[id]();

  async function playClip(b) {
    const id = b.dataset.clip;
    const w = $(`[data-wave=${id === 'said' ? 'original' : id}]`), icon = b.querySelector('svg');
    if (b.dataset.on) return A.stop();
    if (mic.state !== 'idle') { cancelMic(); paintMic(); }
    b.dataset.on = 1;
    icon.outerHTML = ICON.stop;
    w.classList.remove('rest');
    const done = await A.play(clip(id), { speed: id === 'heard' && turn.slow ? 0.7 : 1, onTime: t => w.style.setProperty('--p', t) });
    if (!b.isConnected) return done;
    delete b.dataset.on;
    b.querySelector('svg').outerHTML = ICON[b.dataset.icon];
    w.classList.add('rest');
    return done;
  }

  // Переворот на глазах у всех, потом звук. Каждый запуск удешевляет ответ.
  async function listenResult(b) {
    if (b.dataset.on) return A.stop();
    A.wake(); // Safari включает звук только прямо по нажатию, до паузы на переворот
    const here = turn;
    if (!turn.flipped) {
      turn.flipped = true;
      b.disabled = true;
      $('[data-wave=result]').classList.remove('mirrored');
      await new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 750));
      if (!b.isConnected || turn !== here) return;
      b.disabled = false;
    }
    turn.listens++;
    await playClip(b);
    if (here.net) return turn === here && here.net.listened();
    if (screen === 'guess' && turn === here) { const y = scrollY; show(); scrollTo(0, y); }
  }

  // ---------- Действия ----------
  function readSetup() {
    const f = new FormData($('#setup'));
    if (f.has('name')) saved.names = f.getAll('name').map(s => s.trim());
    saved.decks = f.getAll('deck');
    saved.chunk = f.get('chunk');
    if (f.has('rounds')) saved.rounds = Number(f.get('rounds'));
    save();
    return saved.decks.length > 0;
  }
  function startGame() {
    const names = saved.names.map((n, i) => n || `Игрок ${i + 1}`);
    saved.game = G.createGame({ names, rounds: saved.rounds });
    newTurn();
    show('passHost');
  }
  function makeFile() {
    if (turn.file) URL.revokeObjectURL(turn.file);
    turn.file = URL.createObjectURL(new Blob([S.toWav(turn.result, A.RATE)], { type: 'audio/wav' }));
  }
  function cutPieces() {
    turn.heard = S.split(S.reverse(turn.original), A.RATE, CHUNKS[turn.net?.settings.chunk ?? saved.chunk][1]).map(p => S.normalize(p));
    turn.mine = [];
    turn.i = 0;
  }
  function finishSinging() {
    turn.result = S.reverse(S.join(turn.mine, A.RATE));
    makeFile();
    if (turn.net) return turn.net.sung();
    show(turn.practice ? 'reveal' : 'guess');
  }
  const dialog = (html, ok = 'Понятно') => { const d = $('#dialog'); d.innerHTML = html + btn('close', ok, 'main'); d.showModal(); };

  const DO = {
    home: () => { if (game() && G.isOver(game())) { saved.game = null; save(); } turn = null; show('home'); },
    flipLogo(b) {
      const s = [...b.children], back = b.toggleAttribute('data-back');
      const at = s.map(x => x.offsetLeft), w = s.map(x => x.offsetWidth), end = b.offsetWidth;
      s.forEach((x, i) => x.style.translate = back ? `${end - (at[i] - b.offsetLeft) - w[i] - (at[i] - b.offsetLeft)}px` : '0');
    },
    setup: () => show('setup'),
    practice: () => show('warmup'),
    resume: () => { newTurn(); show('passHost'); },
    rules: () => dialog(`<h2>Правила</h2><ol>
      <li>Первый игрок тайно записывает слово, фразу или строчку песни.</li>
      <li>Игра переворачивает запись и режет её на кусочки.</li>
      <li>Второй слушает кусочки и повторяет каждый как можно точнее.</li>
      <li>Повторы склеиваются и переворачиваются ещё раз: получается почти исходное слово.</li>
      <li>Все, кроме загадавшего, угадывают. С первого прослушивания ответ стоит 3 очка, со второго 2, дальше 1.</li>
      <li>Если угадали, загадавший и повторивший тоже получают по очку.</li></ol>`),
    phone: () => dialog(`<h2>Играть с телефона</h2><div class="qr">${globalThis.ApozhQr(lan)}</div><p class="addr">${esc(lan)}</p>
      <ol><li>Подключи телефон к тому же Wi-Fi, что и этот компьютер.</li>
      <li>Наведи камеру на код и открой ссылку.</li>
      <li>Телефон предупредит, что сертификат незнакомый: игра сделала его сама на этом компьютере. Нажми «Подробнее» и «Перейти на сайт».</li></ol>
      <p class="small">Не закрывай окно, в котором запущена игра.</p>`),
    close: () => $('#dialog').close(),

    add: () => { readSetup(); saved.names.push(''); save(); show(); [...document.querySelectorAll('[name=name]')].at(-1).focus(); },
    drop: b => { readSetup(); saved.names.splice(Number(b.dataset.i), 1); save(); show(); },
    begin: () => readSetup() ? startGame() : fail('Выбери хотя бы один набор слов.'),
    beginPractice: () => { if (!readSetup()) return fail('Выбери хотя бы один набор слов.'); newTurn({ practice: true }); show('secret'); },
    rematch: startGame,

    openSecret: () => show('secret'),
    another: () => { draw(); show(); },
    own: () => { turn.own = true; turn.word = { deck: null, text: '' }; turn.original = null; show(); $('#own').focus(); },
    rec: () => mic.state === 'rec' ? finishMic() : mic.state === 'idle' && startMic(),
    secretDone() {
      keepOwn();
      if (!turn.word.text) { $('#own').focus(); return fail('Напиши, что ты загадываешь: текст покажем в конце.'); }
      if (turn.net) return turn.net.recorded();
      cutPieces();
      show(turn.practice ? 'repeat' : 'passSinger');
    },
    openRepeat: () => show('repeat'),
    slow: b => { turn.slow = !turn.slow; A.stop(); b.textContent = turn.slow ? 'Обычная скорость' : 'Медленнее'; b.setAttribute('aria-pressed', turn.slow); },
    nextPiece() {
      if (turn.i === turn.heard.length - 1) return finishSinging();
      turn.i++;
      turn.net?.piece();
      show();
      scrollTo(0, 0);
      $('h1').focus({ preventScroll: true });
    },

    play: b => b.dataset.clip === 'result' && ['guess', 'netGuess'].includes(screen) ? listenResult(b) : playClip(b),
    hint: () => { turn.hinted = true; show(); },
    guessed(b) {
      const g = game(), who = b.dataset.i === undefined ? null : Number(b.dataset.i);
      saved.game = G.award(g, who, G.worth(turn.listens, turn.hinted));
      lastGain = who === null ? 'Никто не угадал, очков нет.'
        : g.names.map((n, i) => [n, saved.game.scores[i] - g.scores[i]]).filter(([, d]) => d).map(([n, d]) => `${esc(n)} +${d}`).join(', ');
      save();
      show('reveal');
    },
    next: () => { if (G.isOver(game())) return show('final'); newTurn(); show('passHost'); },
    again: () => { turn.mine = []; turn.i = 0; show('repeat'); },
    practiceNext: () => { newTurn({ practice: true }); show('secret'); },
  };

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-do]');
    if (b && !b.disabled) DO[b.dataset.do](b);
  });
  document.addEventListener('submit', e => { e.preventDefault(); DO[e.target.dataset.submit]?.(e.target); });

  // Телефон не должен гаснуть, пока его передают.
  const awake = () => navigator.wakeLock?.request('screen').catch(() => {});
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' ? awake() : (A.stop(), mic.state !== 'idle' && (cancelMic(), paintMic())));
  document.addEventListener('click', awake, { once: true });

  // Всё, что нужно сетевому режиму.
  globalThis.ApozhUI = {
    VIEWS, DO, DECKS, CHUNKS, ICON, esc, btn, playBtn, wave, bigWord, bar, points, score, options, rounds, error,
    show, fail, dialog, newTurn, cutPieces, makeFile, readSetup, saved, save,
    get screen() { return screen; }, get turn() { return turn; }, set turn(t) { turn = t; },
  };

  show('home');
  if (['localhost', '127.0.0.1'].includes(location.hostname))
    fetch('lan.json').then(r => r.json()).then(j => { lan = j.url; if (lan && screen === 'home') show(); }).catch(() => {});
})();
