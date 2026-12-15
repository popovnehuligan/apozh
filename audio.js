// Микрофон и воспроизведение. Пишем сырой PCM, без MediaRecorder: так нет
// задержек и склеек кодека, и одинаково работает в Chrome, Safari и Firefox.
(() => {
  const S = globalThis.ApozhSound, RATE = 48000;
  const Context = window.AudioContext || window.webkitAudioContext;
  // На iPhone «playback» звучит громко и при выключенном звонке; с микрофоном нужен другой режим.
  const session = type => { try { navigator.audioSession.type = type; } catch { /* есть только в Safari */ } };
  const problem = name => Object.assign(new Error(name), { name });

  let out = null, now = null, ticket = 0;

  function stop() {
    ticket++;
    if (!now) return;
    const { source, frame, done } = now;
    now = null;
    source.onended = null;
    source.stop();
    cancelAnimationFrame(frame);
    done(false);
  }

  function wake() {
    out ??= new Context();
    return out.state === 'running' ? Promise.resolve() : out.resume();
  }

  // Возвращает true, если доиграло до конца, и false, если остановили.
  async function play(pcm, { speed = 1, onTime = () => {} } = {}) {
    stop();
    const mine = ticket;
    session('playback');
    await wake();
    if (mine !== ticket) return false;
    const buffer = out.createBuffer(1, pcm.length, RATE);
    buffer.copyToChannel(pcm, 0);
    const source = out.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = speed;
    source.connect(out.destination);
    const start = out.currentTime;
    return new Promise(done => {
      const run = now = { source, done, frame: 0 };
      const tick = () => {
        onTime(Math.min(1, (out.currentTime - start) * speed / buffer.duration));
        run.frame = requestAnimationFrame(tick);
      };
      source.onended = () => { cancelAnimationFrame(run.frame); now = null; onTime(1); done(true); };
      source.start();
      tick();
    });
  }

  const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor {
    process(inputs) { const c = inputs[0][0]; if (c) this.port.postMessage(c.slice()); return true; } })`;

  async function tapNode(ctx, onChunk) {
    try {
      const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'tap');
      node.port.onmessage = e => onChunk(e.data);
      return node;
    } catch {
      const node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = e => onChunk(e.inputBuffer.getChannelData(0).slice());
      return node;
    }
  }

  // Обещание исполняется, когда микрофон уже пишет: только тогда можно говорить.
  async function record({ onLevel = () => {} } = {}) {
    if (!navigator.mediaDevices?.getUserMedia) throw problem('NoSecureContext');
    stop();
    session('play-and-record');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
    });
    // После микрофона старый контекст на iPhone может молчать, поэтому для следующего звука будет новый.
    out?.close();
    out = null;
    const ctx = new Context(), chunks = [];
    let open = true;
    const close = () => {
      if (!open) return;
      open = false;
      stream.getTracks().forEach(t => t.stop());
      ctx.close();
      session('playback');
    };
    try {
      let begun;
      const first = new Promise(ok => begun = ok);
      const node = await tapNode(ctx, c => {
        if (!open) return;
        chunks.push(c);
        onLevel(Math.sqrt(c.reduce((a, v) => a + v * v, 0) / c.length));
        begun();
      });
      ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination);
      await ctx.resume();
      await Promise.race([first, new Promise((_, no) => setTimeout(() => no(problem('MicSilent')), 5000))]);
    } catch (e) { close(); throw e; }

    return {
      cancel: close,
      finish() {
        const rate = ctx.sampleRate;
        close();
        const raw = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
        let at = 0;
        for (const c of chunks) { raw.set(c, at); at += c.length; }
        return S.normalize(S.trim(S.resample(raw, rate, RATE), RATE));
      },
    };
  }

  globalThis.ApozhAudio = { RATE, wake, play, stop, record };
})();
