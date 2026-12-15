// Связь между телефонами без своего сервера. Сообщения идут через публичные ретрансляторы MQTT,
// но зашифрованы ключом комнаты. Ключ есть только в ссылке-приглашении (после #), поэтому
// ретранслятор видит лишь случайные байты. Двух ретрансляторов хватает, если один упал.
(() => {
  const RELAYS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt']; // первый быстрее
  const enc = new TextEncoder(), dec = new TextDecoder();
  const ABC = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 знака без похожих l, o, 0, 1

  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const token = n => [...random(n)].map(b => ABC[b % 32]).join('');
  const newKey = () => token(20); // 100 бит
  const isKey = s => /^[a-z2-9]{20}$/.test(s);
  const glue = parts => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };

  // ---------- Шифрование ----------
  async function cipher(key) {
    const hash = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
    const aes = await crypto.subtle.importKey('raw', await hash(`apozh:key:${key}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const topic = 'apozh/1/' + [...(await hash(`apozh:topic:${key}`)).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
    return {
      topic,
      async seal(head, body = new Uint8Array(0)) {
        const h = enc.encode(JSON.stringify(head)), size = new Uint8Array(4), iv = random(12);
        new DataView(size.buffer).setUint32(0, h.length);
        return glue([iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, glue([size, h, body])))]);
      },
      async open(bytes) {
        try {
          const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, aes, bytes.slice(12)));
          const n = new DataView(raw.buffer).getUint32(0);
          return { head: JSON.parse(dec.decode(raw.subarray(4, 4 + n))), body: raw.slice(4 + n) };
        } catch { return null; } // чужое или испорченное
      },
    };
  }

  // ---------- Нарезка больших сообщений: [8 байт id][номер][сколько всего][данные] ----------
  function split(bytes, size) {
    const id = random(8), count = Math.max(1, Math.ceil(bytes.length / size));
    return Array.from({ length: count }, (_, i) =>
      glue([id, Uint8Array.of(i >> 8, i & 255, count >> 8, count & 255), bytes.subarray(i * size, (i + 1) * size)]));
  }
  function assembler() {
    const parts = new Map(), done = [];
    return {
      add(packet) {
        if (packet.length < 13) return null;
        const id = packet.slice(0, 8).join(), i = packet[8] << 8 | packet[9], count = packet[10] << 8 | packet[11];
        if (done.includes(id) || i >= count || count > 400) return null;
        for (const [k, p] of parts) if (Date.now() - p.at > 60_000) parts.delete(k);
        const p = parts.get(id) ?? { got: new Map(), at: 0 };
        parts.set(id, p);
        p.at = Date.now();
        p.got.set(i, packet.slice(12));
        if (p.got.size < count) return null;
        parts.delete(id);
        done.push(id);
        if (done.length > 300) done.shift();
        return glue(Array.from({ length: count }, (_, k) => p.got.get(k)));
      },
      busy: () => [...parts.values()].some(p => Date.now() - p.at < 4000),
    };
  }

  // ---------- MQTT 3.1.1: ровно столько, сколько нужно ----------
  function packet(type, ...body) {
    const size = [];
    let n = body.reduce((a, b) => a + b.length, 0);
    do { const d = n % 128; n = Math.floor(n / 128); size.push(n ? d | 128 : d); } while (n);
    return glue([Uint8Array.of(type, ...size), ...body]);
  }
  function parser(onPacket) {
    let buf = new Uint8Array(0);
    return chunk => {
      buf = glue([buf, chunk]);
      for (;;) {
        let n = 0, i = 1, k = 1, b;
        do { b = buf[i++]; if (b === undefined) return; n += (b & 127) * k; k *= 128; } while (b & 128);
        if (buf.length < i + n) return;
        const type = buf[0] >> 4, body = buf.slice(i, i + n);
        buf = buf.slice(i + n);
        onPacket(type, body);
      }
    };
  }
  const text = s => { const b = enc.encode(s); return glue([Uint8Array.of(b.length >> 8, b.length & 255), b]); };

  // Держит соединение с одним ретранслятором и само восстанавливает его.
  function relay(url, topic, onData, onChange) {
    let ws = null, ready = false, heard = 0, wait = 1000, retry = 0, closed = false;
    const drop = () => {
      clearTimeout(retry);
      if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch { /* уже закрыт */ } }
      ws = null;
      if (ready) { ready = false; onChange(); }
    };
    const again = () => { drop(); if (!closed) { retry = setTimeout(connect, wait); wait = Math.min(wait * 2, 15_000); } };
    function connect() {
      drop();
      heard = Date.now();
      try { ws = new WebSocket(url, 'mqtt'); } catch { return again(); }
      ws.binaryType = 'arraybuffer';
      const feed = parser((type, body) => {
        if (type === 2) body[1] ? again() : ws.send(packet(0x82, Uint8Array.of(0, 1), text(topic), Uint8Array.of(0)));
        if (type === 9) { ready = true; wait = 1000; onChange(); }
        if (type === 3) onData(body.slice(2 + (body[0] << 8 | body[1])));
      });
      ws.onopen = () => ws.send(packet(0x10, text('MQTT'), Uint8Array.of(4, 2, 0, 40), text(`apozh-${token(12)}`)));
      ws.onmessage = e => { heard = Date.now(); feed(new Uint8Array(e.data)); };
      ws.onclose = ws.onerror = again;
    }
    const beat = setInterval(() => {
      if (!ws) return;
      const quiet = Date.now() - heard;
      if (quiet > (ready ? 25_000 : 10_000)) again();
      else if (ready && quiet > 9000) ws.send(packet(0xc0)); // ping
    }, 3000);
    connect();
    return {
      ready: () => ready,
      send: data => { if (ready) ws.send(packet(0x30, text(topic), data)); },
      // Телефон проснулся: старое соединение могло умереть молча.
      wake: () => { if (!ready || Date.now() - heard > 8000) { wait = 1000; connect(); } },
      close: () => { closed = true; clearInterval(beat); drop(); },
    };
  }

  async function connect({ key, id, onMessage, onStatus = () => {} }) {
    const box = await cipher(key), parts = assembler();
    let line = Promise.resolve(); // сообщения разбираются строго по порядку
    const onData = data => {
      const whole = parts.add(data);
      if (whole) line = line.then(async () => {
        const m = await box.open(whole);
        if (m && m.head.from !== id) onMessage(m.head, m.body);
      }).catch(e => console.error(e));
    };
    const links = RELAYS.map(url => relay(url, box.topic, onData, () => onStatus(links.some(l => l.ready()))));
    const wake = () => { if (document.visibilityState === 'visible') links.forEach(l => l.wake()); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    return {
      online: () => links.some(l => l.ready()),
      busy: parts.busy,
      // Голос тяжёлый, поэтому обычно идёт одним путём; everywhere — когда с первого раза не дошло.
      async send(head, body, { everywhere = !body } = {}) {
        const packets = split(await box.seal({ ...head, from: id }, body), 24_000);
        const live = links.filter(l => l.ready());
        for (const l of everywhere ? live : live.slice(0, 1)) packets.forEach(l.send);
      },
      close() {
        links.forEach(l => l.close());
        document.removeEventListener('visibilitychange', wake);
        removeEventListener('online', wake);
      },
    };
  }

  globalThis.ApozhNet = { newKey, isKey, token, cipher, split, assembler, packet, parser, connect };
})();
