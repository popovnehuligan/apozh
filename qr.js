// Маленький генератор QR-кода: байтовый режим, уровень L, версии 1–5 (до 106 байт) —
// ровно столько, сколько нужно для локального адреса.
(() => {
  const DATA = [19, 34, 55, 80, 108], ECC = [7, 10, 15, 20, 26];
  const exp = [1], log = [];
  for (let i = 1; i < 255; i++) exp[i] = exp[i - 1] * 2 ^ (exp[i - 1] > 127 ? 0x11d : 0);
  exp.forEach((v, i) => log[v] = i);
  const mul = (a, b) => a && b ? exp[(log[a] + log[b]) % 255] : 0;

  function remainder(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) gen = [...gen, 0].map((v, j) => v ^ mul(gen[j - 1] ?? 0, exp[i]));
    const r = [...data, ...Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) { const f = r[i]; gen.forEach((g, j) => r[i + j] ^= mul(g, f)); }
    return r.slice(data.length);
  }

  function matrix(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const v = DATA.findIndex(n => bytes.length <= n - 2);
    if (v < 0) throw new Error('Адрес слишком длинный для QR-кода');
    let bits = '0100' + [bytes.length, ...bytes].map(b => b.toString(2).padStart(8, '0')).join('') + '0000';
    const data = bits.match(/.{8}/g).map(b => parseInt(b, 2));
    for (let pad = 0xec; data.length < DATA[v]; pad ^= 0xec ^ 0x11) data.push(pad);
    bits = [...data, ...remainder(data, ECC[v])].map(b => b.toString(2).padStart(8, '0')).join('');

    const n = 21 + v * 4, m = Array.from({ length: n }, () => Array(n).fill(null));
    const ring = (r, c, size) => { // вложенные квадраты: искатель (3) или выравниватель (2)
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
        const d = Math.max(Math.abs(x), Math.abs(y));
        if (d > size + (size === 3) || m[r + y]?.[c + x] === undefined) continue;
        m[r + y][c + x] = size === 3 ? d !== 2 && d !== 4 : d !== 1;
      }
    };
    ring(3, 3, 3); ring(3, n - 4, 3); ring(n - 4, 3, 3);
    if (v) ring(n - 7, n - 7, 2);
    for (let i = 8; i < n - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;
    m[n - 8][8] = true;

    const fmt = 0b111011111000100; // уровень L, маска 0
    for (let i = 0; i < 15; i++) {
      const on = !!(fmt >> i & 1);
      m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
      m[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = on;
    }
    let k = 0;
    for (let c = n - 1, up = true; c > 0; c -= 2, up = !up) {
      if (c === 6) c--;
      for (let i = 0; i < n; i++) for (const x of [c, c - 1]) {
        const y = up ? n - 1 - i : i;
        if (m[y][x] === null) m[y][x] = (bits[k++] === '1') !== ((x + y) % 2 === 0);
      }
    }
    return m;
  }

  globalThis.ApozhQr = text => {
    const m = matrix(text), n = m.length + 8;
    const d = m.flatMap((row, y) => row.map((on, x) => on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('');
    return `<svg viewBox="0 0 ${n} ${n}" role="img" aria-label="QR-код с адресом игры" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
  };
})();
