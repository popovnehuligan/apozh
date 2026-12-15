// Обработка звука: чистые функции над Float32Array, без браузерных API.
(() => {
  const FRAME = 0.01; // с

  const rms = (pcm, from, to) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += pcm[i] ** 2;
    return Math.sqrt(sum / Math.max(1, to - from));
  };

  function envelope(pcm, rate) {
    const size = Math.max(1, Math.round(rate * FRAME));
    return Float32Array.from({ length: Math.ceil(pcm.length / size) },
      (_, i) => rms(pcm, i * size, Math.min(pcm.length, (i + 1) * size)));
  }

  const reverse = pcm => pcm.slice().reverse();

  function trim(pcm, rate) {
    const env = envelope(pcm, rate);
    const peak = env.reduce((a, b) => Math.max(a, b), 0);
    if (peak < 0.006) return new Float32Array(0);
    const floor = env.slice().sort()[Math.floor(env.length * 0.2)];
    const limit = Math.max(peak * 0.08, Math.min(floor * 3, peak * 0.25));

    // Громкие участки; паузы короче 120 мс — это ещё то же слово (смычка перед «т», «к»).
    const runs = [];
    env.forEach((v, i) => {
      if (v < limit) return;
      const last = runs.at(-1);
      if (last && i - last[1] <= 12) last[1] = i + 1;
      else runs.push([i, i + 1]);
    });
    // Всё, что короче 40 мс, — щелчок по кнопке, а не голос.
    const voice = runs.filter(([a, b]) => b - a >= 4);
    const kept = voice.length ? voice : runs;
    const size = Math.round(rate * FRAME), pad = Math.round(rate * 0.05);
    return pcm.slice(Math.max(0, kept[0][0] * size - pad), Math.min(pcm.length, kept.at(-1)[1] * size + pad));
  }

  function normalize(pcm) {
    const peak = pcm.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    return peak ? pcm.map(v => v * 0.9 / peak) : pcm;
  }

  // Делит запись на куски около target секунд, сдвигая разрезы в самые тихие места рядом.
  function split(pcm, rate, target) {
    const count = Math.max(1, Math.round(pcm.length / rate / target));
    if (count === 1) return [pcm];
    const env = envelope(pcm, rate), size = Math.round(rate * FRAME);
    const peak = env.reduce((a, b) => Math.max(a, b), 0);
    const calm = i => { // средняя громкость вокруг кадра, 50 мс
      const near = env.slice(Math.max(0, i - 2), i + 3);
      return near.reduce((a, b) => a + b, 0) / near.length;
    };
    const step = env.length / count, reach = step * 0.35, cuts = [0];
    for (let k = 1; k < count; k++) {
      const ideal = k * step;
      let best = Math.round(ideal), cost = Infinity;
      for (let i = Math.ceil(ideal - reach); i <= ideal + reach; i++) {
        const c = calm(i) + 0.05 * peak * Math.abs(i - ideal) / reach;
        if (c < cost) { cost = c; best = i; }
      }
      cuts.push(best * size);
    }
    cuts.push(pcm.length);
    return cuts.slice(1).map((end, i) => pcm.slice(cuts[i], end));
  }

  function join(parts, rate) {
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      const fade = Math.min(Math.round(rate * 0.008), p.length >> 1);
      for (let i = 0; i < p.length; i++)
        out[at + i] = p[i] * Math.min(1, i / fade || 0, (p.length - 1 - i) / fade || 0);
      at += p.length;
    }
    return out;
  }

  function resample(pcm, from, to) {
    if (from === to) return pcm;
    return Float32Array.from({ length: Math.round(pcm.length * to / from) }, (_, i) => {
      const x = i * from / to, j = Math.floor(x), a = pcm[j] ?? 0;
      return a + ((pcm[j + 1] ?? a) - a) * (x - j);
    });
  }

  function toWav(pcm, rate) {
    const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
    pcm.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
    return v.buffer;
  }

  function bars(pcm, n) {
    const w = pcm.length / n;
    const raw = Array.from({ length: n }, (_, i) => rms(pcm, Math.floor(i * w), Math.floor((i + 1) * w)));
    const peak = Math.max(...raw) || 1;
    return raw.map(v => v / peak);
  }

  // Для передачи по сети: 24 кГц, 8 бит на отсчёт (μ-law, как в телефонии) — 24 КБ за секунду речи.
  const TAPS = 47, LOW = Float32Array.from({ length: TAPS }, (_, i) => { // срез на 11 кГц при 48 кГц
    const x = i - (TAPS - 1) / 2, f = 11 / 48;
    const window = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (TAPS - 1));
    return window * (x ? Math.sin(2 * Math.PI * f * x) / (Math.PI * x) : 2 * f);
  });
  function lowpass(pcm) {
    const half = (TAPS - 1) / 2;
    return pcm.map((_, i) => {
      let sum = 0;
      for (let k = 0; k < TAPS; k++) sum += LOW[k] * (pcm[i + k - half] ?? 0);
      return sum;
    });
  }
  const MU = 255, LOG = Math.log1p(MU);

  function pack(pcm48) {
    const soft = lowpass(pcm48);
    return Uint8Array.from({ length: Math.ceil(pcm48.length / 2) }, (_, i) => {
      const v = Math.max(-1, Math.min(1, soft[i * 2]));
      return Math.round((Math.sign(v) * Math.log1p(MU * Math.abs(v)) / LOG + 1) * 127.5);
    });
  }
  function unpack(bytes) {
    const wide = new Float32Array(bytes.length * 2);
    bytes.forEach((b, i) => {
      const y = b / 127.5 - 1;
      wide[i * 2] = 2 * Math.sign(y) * Math.expm1(Math.abs(y) * LOG) / MU;
    });
    return lowpass(wide);
  }

  globalThis.ApozhSound = { reverse, trim, normalize, split, join, resample, toWav, bars, pack, unpack };
})();
