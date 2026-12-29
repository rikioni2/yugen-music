window.YugenSound = (function () {
  let ctx = null;
  let master = null;
  let delayNode = null;
  let demoTimer = null;
  let kizamuSacred = true;

  // MP3効果音のプリロード（近未来テーマ用）
  const mp3Bank = {
    futuristicOpen: null,
    futuristicClose: null
  };

  function initMp3() {
    try {
      mp3Bank.futuristicOpen = new Audio('./sounds/futuristic-open.mp3');
      mp3Bank.futuristicOpen.preload = 'auto';
      mp3Bank.futuristicOpen.volume = 0.3;
      mp3Bank.futuristicClose = new Audio('./sounds/futuristic-close.mp3');
      mp3Bank.futuristicClose.preload = 'auto';
      mp3Bank.futuristicClose.volume = 0.3;
    } catch (_) {}
  }
  initMp3();

  function ensureCtx() {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.72;

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.ratio.value = 4;

        delayNode = ctx.createDelay(1.0);
        delayNode.delayTime.value = 0.24;
        const fb = ctx.createGain();
        fb.gain.value = 0.34;
        const wet = ctx.createGain();
        wet.gain.value = 0.32;

        delayNode.connect(fb);
        fb.connect(delayNode);
        delayNode.connect(wet);
        wet.connect(comp);
        master.connect(comp);
        comp.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch (_) {
      return null;
    }
  }

  // スマホブラウザ対策：最初のタップで確実にAudioContextをアンロック
  function unlockAudio() {
    const ac = ensureCtx();
    if (!ac) return;
    try {
      const buf = ac.createBuffer(1, 1, 22050);
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(ac.destination);
      src.start(0);
    } catch (_) {}
  }
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });

  function playTone(freq, startOffset, dur, type, vol, toDelay) {
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime + startOffset;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(master);
    if (toDelay && delayNode) g.connect(delayNode);
    osc.start(now);
    osc.stop(now + dur + 0.04);
  }

  function playMp3(key) {
    try {
      const audio = mp3Bank[key];
      if (!audio) return false;
      audio.currentTime = 0;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return true;
    } catch (_) {
      return false;
    }
  }

  function playEnvelopeCharge(theme) {
    const ac = ensureCtx();
    if (!ac) return;
    if (theme === 'futuristic') {
      playTone(1320, 0, 0.05, 'sine', 0.07, false);
      return;
    }
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = theme === 'cute' ? 'triangle' : 'sine';
    const startF = theme === 'cute' ? 520 : 180;
    const endF = theme === 'cute' ? 980 : 340;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + 0.42);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.36);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  function playEnvelopeOpen(theme) {
    if (theme === 'futuristic') {
      if (playMp3('futuristicOpen')) return;
    }
    if (theme === 'cute') {
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
      notes.forEach((n, i) => playTone(n, i * 0.055, 0.65, 'triangle', 0.14, true));
      return;
    }
    const notes = [174.61, 261.63, 329.63, 392.00, 440.00, 523.25];
    notes.forEach((n, i) => playTone(n, i * 0.06, 0.9, 'sine', 0.14, true));
  }

  function playEnvelopeClose(theme) {
    if (theme === 'futuristic') {
      if (playMp3('futuristicClose')) return;
    }
    if (theme === 'cute') {
      playTone(783.99, 0, 0.16, 'triangle', 0.11, true);
      playTone(523.25, 0.08, 0.24, 'triangle', 0.10, true);
      return;
    }
    playTone(329.63, 0, 0.22, 'sine', 0.11, true);
    playTone(220.00, 0.09, 0.32, 'sine', 0.10, true);
  }

  function playKizamu() {
    if (!kizamuSacred) return;
    const scale = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0];
    const freq = scale[Math.floor(Math.random() * scale.length)];
    playTone(freq, 0, 0.45, 'sine', 0.08, true);
  }

  function startDemoLoop() {
    stopDemoLoop();
    const chords = [
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 392.0],
      [164.81, 246.94, 293.66, 329.63]
    ];
    let step = 0;
    const trigger = () => {
      const chord = chords[step % chords.length];
      chord.forEach((f, i) => playTone(f, i * 0.04, 2.2, 'sine', 0.055, true));
      step++;
    };
    trigger();
    demoTimer = setInterval(trigger, 2400);
  }

  function stopDemoLoop() {
    if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
  }

  return {
    playEnvelopeCharge,
    playEnvelopeOpen,
    playEnvelopeClose,
    playKizamu,
    startDemoLoop,
    stopDemoLoop,
    setKizamuSacred(flag) { kizamuSacred = !!flag; },
    isKizamuSacred() { return kizamuSacred; }
  };
})();
