window.YugenSound = (function () {
  let ctx = null;
  let master = null;
  let delayNode = null;
  let demoTimer = null;
  let kizamuSacred = true;
  let userInteracted = false;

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
    userInteracted = true;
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
  window.addEventListener('keydown', unlockAudio, { once: true, passive: true });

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
    userInteracted = true;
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
    userInteracted = true;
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
    userInteracted = true;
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
    userInteracted = true;
    if (!kizamuSacred) return;
    const scale = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0];
    const freq = scale[Math.floor(Math.random() * scale.length)];
    playTone(freq, 0, 0.45, 'sine', 0.08, true);
  }

  function playKizamuHoldTick(step) {
    if (!kizamuSacred || !userInteracted) return;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const freq = scale[(step || 0) % scale.length];
    playTone(freq, 0, 0.22, 'sine', 0.048, true);
  }

  function playKizamuHoldRelease() {
    if (!kizamuSacred || !userInteracted) return;
    playTone(783.99, 0, 0.36, 'sine', 0.075, true);
    playTone(1174.66, 0.045, 0.52, 'sine', 0.085, true);
    playTone(1567.98, 0.09, 0.62, 'triangle', 0.055, true);
  }

  // レコード針落ち＆回転立ち上がり音（2タップ目：効果音OFF時は無音・durationMs に追従）
  function playRecordSpinStart(durationMs) {
    userInteracted = true;
    if (!kizamuSacred) return;
    const ac = ensureCtx();
    if (!ac) return;

    const totalSec = Math.max(0.5, Math.min(1.6, (Number(durationMs) || 960) / 1000));
    const now = ac.currentTime;
    // 1. 針が盤面に落ちるごく軽いクリック＋微細なスクラッチ感
    try {
      const clickDur = 0.026;
      const len = Math.max(1, Math.floor(ac.sampleRate * clickDur));
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      const src = ac.createBufferSource();
      src.buffer = buf;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.Q.setValueAtTime(1.4, now);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + clickDur);
      src.connect(bp);
      bp.connect(g);
      g.connect(master);
      src.start(now);
      src.stop(now + clickDur + 0.01);
    } catch (_) {}

    // 2. ターンテーブルが加速回転する穏やかな立ち上がりトーン（回転時間に同期）
    const spinRampEnd = totalSec * 0.62;
    const spinFadeEnd = totalSec * 0.78;
    const spinOsc = ac.createOscillator();
    const spinGain = ac.createGain();
    spinOsc.type = 'sine';
    spinOsc.frequency.setValueAtTime(104, now + 0.02);
    spinOsc.frequency.exponentialRampToValueAtTime(226, now + spinRampEnd);
    spinGain.gain.setValueAtTime(0.0001, now + 0.02);
    spinGain.gain.linearRampToValueAtTime(0.06, now + totalSec * 0.24);
    spinGain.gain.exponentialRampToValueAtTime(0.0001, now + spinFadeEnd);
    spinOsc.connect(spinGain);
    spinGain.connect(master);
    spinOsc.start(now + 0.02);
    spinOsc.stop(now + spinFadeEnd + 0.05);

    playTone(587.33, totalSec * 0.1, totalSec * 0.42, 'sine', 0.036, true);
    playTone(880.0, totalSec * 0.22, totalSec * 0.52, 'sine', 0.032, true);
  }

  // スタンプ着弾前の「溜め（タメ）」の控えめな上昇気配音
  function playStampTensionCue() {
    if (!kizamuSacred || !userInteracted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(250, now);
    osc.frequency.exponentialRampToValueAtTime(470, now + 0.44);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.34);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.5);
  }

  // 感性カード保存時の「物理スタンプ着弾音」（効果音OFF時は無音・ユーザー操作後のみ発音）
  function playStampSound() {
    if (!kizamuSacred || !userInteracted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const now = ac.currentTime;

    // 1. 重みのある低い着弾ドン音（152Hz → 42Hz へのパンチある急降下）
    const bodyOsc = ac.createOscillator();
    const bodyGain = ac.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(152, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(0.26, now + 0.007);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    bodyOsc.connect(bodyGain);
    bodyGain.connect(master);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.25);

    const punchOsc = ac.createOscillator();
    const punchGain = ac.createGain();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(140, now);
    punchOsc.frequency.exponentialRampToValueAtTime(46, now + 0.085);
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(0.11, now + 0.005);
    punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    punchOsc.connect(punchGain);
    punchGain.connect(master);
    punchOsc.start(now);
    punchOsc.stop(now + 0.13);

    // 2. 乾いた印影・紙打ちの短いアタック音（フィルタ整形ノイズバースト）
    try {
      const noiseDur = 0.065;
      const sampleCount = Math.max(1, Math.floor(ac.sampleRate * noiseDur));
      const noiseBuf = ac.createBuffer(1, sampleCount, ac.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        const env = Math.pow(1 - i / sampleCount, 2.2);
        ch[i] = (Math.random() * 2 - 1) * env;
      }
      const noiseSrc = ac.createBufferSource();
      noiseSrc.buffer = noiseBuf;

      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.Q.setValueAtTime(1.1, now);

      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1850, now);

      const noiseGain = ac.createGain();
      noiseGain.gain.setValueAtTime(0.001, now);
      noiseGain.gain.linearRampToValueAtTime(0.22, now + 0.004);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + noiseDur);

      noiseSrc.connect(bp);
      bp.connect(lp);
      lp.connect(noiseGain);
      noiseGain.connect(master);
      noiseSrc.start(now);
      noiseSrc.stop(now + noiseDur + 0.01);
    } catch (_) {}

    // 3. ごく控えめな金属／箔の余韻
    playTone(1318.51, 0.025, 0.52, 'sine', 0.032, true);
    playTone(1975.53, 0.06, 0.62, 'triangle', 0.024, true);
  }

  function startDemoLoop() {
    userInteracted = true;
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
    playKizamuHoldTick,
    playKizamuHoldRelease,
    playRecordSpinStart,
    playStampTensionCue,
    playStampSound,
    startDemoLoop,
    stopDemoLoop,
    setKizamuSacred(flag) { kizamuSacred = !!flag; },
    isKizamuSacred() { return kizamuSacred; }
  };
})();
