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

