window.YugenSound = (function () {
  let ctx = null;
  let master = null;
  let openBoostBus = null;
  let stampBoostBus = null;
  let mailboxBoostBus = null;
  let customSfxBus = null;
  let delayNode = null;
  let demoTimer = null;
  let kizamuSacred = true;
  let userInteracted = false;
  let activeSpinSession = null;
  let activeMailboxSources = [];
  let activeMailboxNodes = [];
  let activeMailboxTimers = [];

  // v34: カスタムMP3効果音（Web Audio API AudioBuffer 低遅延再生・1行微調整用ゲイン定数）
  const CUSTOM_SFX_PATHS = {
    stampDon: '/assets/sfx/stamp-don.mp3',
    gemPickaxe: '/assets/sfx/gem-pickaxe.mp3'
  };
  const CUSTOM_SFX_GAIN = {
    stampDon: 1.45,        // 刻印「ドン！」（押印着弾 1040ms）
    gemPickaxeDrop: 0.88,  // 2:00 原石落下開始（YouTube再生中でも驚かせず気づける音量）
    gemPickaxePlate: 1.18  // 刻印後 1400ms 原石プレート浮上（「ドン！→カンッ！」2ビート）
  };
  const customSfxRaw = { stampDon: null, gemPickaxe: null };
  const customSfxFetchPromises = { stampDon: null, gemPickaxe: null };
  const customSfxDecoded = { stampDon: null, gemPickaxe: null };
  const customSfxDecodePromises = { stampDon: null, gemPickaxe: null };
  const customSfxActive = { stampDon: [], gemPickaxe: [] };
  const customSfxLastPlayMs = { stampDon: 0, gemPickaxe: 0 };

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

        // 「森と木」「可愛らしい」開封音の+6dB実効増幅＆ピーク音割れ防止リミッター経路
        const openLimiter = ctx.createDynamicsCompressor();
        openLimiter.threshold.value = -1.5;
        openLimiter.knee.value = 3;
        openLimiter.ratio.value = 16;
        openLimiter.attack.value = 0.0015;
        openLimiter.release.value = 0.05;

        openBoostBus = ctx.createGain();
        openBoostBus.gain.value = 1.25;
        openBoostBus.connect(openLimiter);
        openLimiter.connect(ctx.destination);

        // 押印（スタンプ）音の専用ブースト＆ソフト飽和＋ピーク保護リミッター経路（master/comp非経由）
        // 過度なデジタルクリップを防ぎつつスマホスピーカーで「ドン！」の体感音圧を約3倍化
        const stampShaper = ctx.createWaveShaper();
        const shaperSamples = 1024;
        const shaperCurve = new Float32Array(shaperSamples);
        for (let i = 0; i < shaperSamples; i++) {
          const x = (i * 2) / (shaperSamples - 1) - 1;
          shaperCurve[i] = Math.tanh(x * 1.85);
        }
        stampShaper.curve = shaperCurve;
        stampShaper.oversample = '2x';

        const stampLimiter = ctx.createDynamicsCompressor();
        stampLimiter.threshold.value = -0.5;
        stampLimiter.knee.value = 2;
        stampLimiter.ratio.value = 20;
        stampLimiter.attack.value = 0.001;
        stampLimiter.release.value = 0.045;

        stampBoostBus = ctx.createGain();
        stampBoostBus.gain.value = 3.9;
        stampBoostBus.connect(stampShaper);
        stampShaper.connect(stampLimiter);
        stampLimiter.connect(ctx.destination);

        // ポスト開閉「ガチャッ！」＆紙スライド音専用リミッター経路（master/comp非経由・既存効果音とは完全独立）
        const mailboxLimiter = ctx.createDynamicsCompressor();
        mailboxLimiter.threshold.value = -3;
        mailboxLimiter.knee.value = 4;
        mailboxLimiter.ratio.value = 12;
        mailboxLimiter.attack.value = 0.002;
        mailboxLimiter.release.value = 0.06;

        mailboxBoostBus = ctx.createGain();
        mailboxBoostBus.gain.value = 1.45;
        mailboxBoostBus.connect(mailboxLimiter);
        mailboxLimiter.connect(ctx.destination);

        // v34: カスタムMP3効果音専用リミッター経路（master/comp非経由・既存バスとは完全独立）
        const customSfxLimiter = ctx.createDynamicsCompressor();
        customSfxLimiter.threshold.value = -3;
        customSfxLimiter.knee.value = 4;
        customSfxLimiter.ratio.value = 12;
        customSfxLimiter.attack.value = 0.002;
        customSfxLimiter.release.value = 0.06;

        customSfxBus = ctx.createGain();
        customSfxBus.gain.value = 1.0;
        customSfxBus.connect(customSfxLimiter);
        customSfxLimiter.connect(ctx.destination);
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
    preloadCustomSfx();
  }
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: true, passive: true });

  /* ---- v34: Web Audio API MP3 SFX ローダー・先頭無音トリム・低遅延再生 ---- */
  function detectLeadingSilenceSec(audioBuffer) {
    if (!audioBuffer || !audioBuffer.numberOfChannels || !audioBuffer.length) return 0;
    const threshold = 0.008;
    const sr = audioBuffer.sampleRate || 44100;
    const len = audioBuffer.length;
    const chCount = audioBuffer.numberOfChannels;
    let firstIdx = len;

    for (let ch = 0; ch < chCount; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < Math.min(len, firstIdx); i++) {
        if (Math.abs(data[i]) >= threshold) {
          firstIdx = i;
          break;
        }
      }
    }
    if (firstIdx >= len) return 0;
    const rawSec = firstIdx / sr;
    // アタック頭を切らないよう 2ms の安全余白を残し、最大 0.35 秒までトリム
    const maxTrim = Math.min(0.35, (audioBuffer.duration || 0) * 0.4);
    return Math.max(0, Math.min(maxTrim, rawSec - 0.002));
  }

  function fetchCustomSfxRaw(key) {
    const url = CUSTOM_SFX_PATHS[key];
    if (!url || typeof fetch !== 'function') return Promise.resolve(null);
    if (customSfxRaw[key]) return Promise.resolve(customSfxRaw[key]);
    if (customSfxFetchPromises[key]) return customSfxFetchPromises[key];

    customSfxFetchPromises[key] = fetch(url)
      .then((res) => (res && res.ok ? res.arrayBuffer() : null))
      .then((ab) => {
        if (ab && ab.byteLength > 0) {
          customSfxRaw[key] = ab;
          return ab;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        customSfxFetchPromises[key] = null;
      });
    return customSfxFetchPromises[key];
  }

  function ensureCustomSfxDecoded(key, ac) {
    if (customSfxDecoded[key]) return Promise.resolve(customSfxDecoded[key]);
    const targetAc = ac || ctx;
    if (!targetAc) {
      fetchCustomSfxRaw(key);
      return Promise.resolve(null);
    }
    if (customSfxDecodePromises[key]) return customSfxDecodePromises[key];

    customSfxDecodePromises[key] = fetchCustomSfxRaw(key)
      .then((raw) => {
        if (!raw) return null;
        const copy = raw.slice(0);
        return targetAc.decodeAudioData(copy);
      })
      .then((audioBuffer) => {
        if (!audioBuffer) return null;
        const entry = {
          buffer: audioBuffer,
          startOffset: detectLeadingSilenceSec(audioBuffer)
        };
        customSfxDecoded[key] = entry;
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        customSfxDecodePromises[key] = null;
      });
    return customSfxDecodePromises[key];
  }

  function preloadCustomSfx() {
    const ac = ctx || null;
    ['stampDon', 'gemPickaxe'].forEach((key) => {
      if (ac) {
        ensureCustomSfxDecoded(key, ac);
      } else {
        fetchCustomSfxRaw(key);
      }
    });
  }
  // 起動時に ArrayBuffer のみ先行取得しておき、初回タップで即時デコード可能にする
  preloadCustomSfx();

  function stopCustomSfx(targetKey) {
    const keys = targetKey ? [targetKey] : Object.keys(customSfxActive);
    keys.forEach((key) => {
      const list = customSfxActive[key];
      if (!Array.isArray(list) || list.length === 0) return;
      customSfxActive[key] = [];
      list.forEach((voice) => {
        try {
          if (voice.gain && voice.ac) {
            const now = voice.ac.currentTime;
            voice.gain.gain.cancelScheduledValues(now);
            voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value || 0.0001), now);
            voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
          }
        } catch (_) {}
        try { voice.source.stop((voice.ac ? voice.ac.currentTime : 0) + 0.022); } catch (_) {
          try { voice.source.stop(); } catch (__) {}
        }
      });
    });
  }

  function playDecodedCustomSfx(ac, key, entry, gainVal) {
    if (!kizamuSacred || !ac || !entry || !entry.buffer) return false;
    try {
      stopCustomSfx(key);
      const now = ac.currentTime;
      const src = ac.createBufferSource();
      src.buffer = entry.buffer;
      const g = ac.createGain();
      const targetGain = Math.max(0.001, Number(gainVal) || 1.0);
      g.gain.setValueAtTime(targetGain, now);

      src.connect(g);
      g.connect(customSfxBus || master);

      const voice = { ac, source: src, gain: g };
      customSfxActive[key].push(voice);
      src.onended = () => {
        customSfxActive[key] = customSfxActive[key].filter((v) => v !== voice);
        try { src.disconnect(); } catch (_) {}
        try { g.disconnect(); } catch (_) {}
      };

      const offset = Math.max(0, Math.min(entry.startOffset || 0, Math.max(0, entry.buffer.duration - 0.02)));
      src.start(now, offset);
      return true;
    } catch (_) {
      return false;
    }
  }

  function playTone(freq, startOffset, dur, type, vol, toDelay, targetBus) {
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
    g.connect(targetBus || master);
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
    const ac = ensureCtx();
    const destBus = (ac && openBoostBus) ? openBoostBus : master;
    if (theme === 'cute') {
      // 「可愛らしい」開封音：openBoostBus 0.72→1.25 × 各音 0.28→0.34（実効約2.1倍 / +6.4dB）
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
      notes.forEach((n, i) => playTone(n, i * 0.055, 0.65, 'triangle', 0.34, true, destBus));
      return;
    }
    // 「森と木」（calm）開封音：openBoostBus 0.72→1.25 × 各音 0.28→0.36 ＋ スマホ聴感用2倍音レイヤー（実効2倍以上 / +6dB超）
    const notes = [174.61, 261.63, 329.63, 392.00, 440.00, 523.25];
    notes.forEach((n, i) => {
      playTone(n, i * 0.06, 0.9, 'sine', 0.36, true, destBus);
      playTone(n * 2, i * 0.06 + 0.008, 0.52, 'sine', 0.14, false, destBus);
    });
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

  function stopRecordSpinSound() {
    if (!activeSpinSession) return;
    const sess = activeSpinSession;
    activeSpinSession = null;

    if (sess.cleanupTimer) {
      clearTimeout(sess.cleanupTimer);
    }
    sess.timers.forEach((tid) => clearTimeout(tid));

    try {
      if (sess.bus && sess.ac) {
        const now = sess.ac.currentTime;
        sess.bus.gain.cancelScheduledValues(now);
        sess.bus.gain.setValueAtTime(Math.max(0.0001, sess.bus.gain.value || 0.0001), now);
        sess.bus.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
      }
    } catch (_) {}

    sess.sources.forEach((node) => {
      try { node.stop(); } catch (_) {}
      try { node.disconnect(); } catch (_) {}
    });
    sess.nodes.forEach((node) => {
      try { node.disconnect(); } catch (_) {}
    });
  }

  // レコード回転中の合成効果音（1500ms基準・実効+6dB強化＋スマホスピーカー向け中高域350Hz-3kHz存在感アップ）
  function playRecordSpinSound(durationMs) {
    stopRecordSpinSound();
    if (!kizamuSacred || !userInteracted) {
      return { stop: stopRecordSpinSound };
    }
    const ac = ensureCtx();
    if (!ac) {
      return { stop: stopRecordSpinSound };
    }

    const totalSec = Math.max(0.45, Math.min(2.5, (Number(durationMs) || 1500) / 1000));
    const fadeTailSec = Math.min(0.15, totalSec * 0.2);
    const fadeStartSec = Math.max(0.15, totalSec - fadeTailSec);
    const now = ac.currentTime;

    // 0dBFS直前のクリップのみ確実に抑える透明ピークリミッター
    const spinLimiter = ac.createDynamicsCompressor();
    spinLimiter.threshold.setValueAtTime(-1.2, now);
    spinLimiter.knee.setValueAtTime(3, now);
    spinLimiter.ratio.setValueAtTime(16, now);
    spinLimiter.attack.setValueAtTime(0.0015, now);
    spinLimiter.release.setValueAtTime(0.05, now);

    // バスゲイン 0.72 → 1.0（+2.85dB）
    const bus = ac.createGain();
    bus.gain.setValueAtTime(1.0, now);
    bus.gain.setValueAtTime(1.0, now + fadeStartSec);
    bus.gain.exponentialRampToValueAtTime(0.0001, now + totalSec);
    bus.connect(spinLimiter);
    spinLimiter.connect(ac.destination);

    const sess = {
      ac,
      bus,
      sources: [],
      nodes: [bus, spinLimiter],
      timers: [],
      cleanupTimer: null
    };
    activeSpinSession = sess;

    // 1. 0-110ms：スリーブ摩擦ノイズ（1800Hz帯域・0.26→0.52）＋針落ち音（低域0.58＋中域380→190Hzアタック0.34）
    try {
      const slideDur = 0.095;
      const slideLen = Math.max(1, Math.floor(ac.sampleRate * slideDur));
      const slideBuf = ac.createBuffer(1, slideLen, ac.sampleRate);
      const slideCh = slideBuf.getChannelData(0);
      for (let i = 0; i < slideLen; i++) {
        const env = Math.sin((i / slideLen) * Math.PI);
        slideCh[i] = (Math.random() * 2 - 1) * env;
      }
      const slideSrc = ac.createBufferSource();
      slideSrc.buffer = slideBuf;
      const slideBp = ac.createBiquadFilter();
      slideBp.type = 'bandpass';
      slideBp.frequency.setValueAtTime(1800, now);
      slideBp.Q.setValueAtTime(1.1, now);
      const slideGain = ac.createGain();
      slideGain.gain.setValueAtTime(0.001, now);
      slideGain.gain.linearRampToValueAtTime(0.52, now + 0.024);
      slideGain.gain.exponentialRampToValueAtTime(0.0001, now + slideDur);
      slideSrc.connect(slideBp);
      slideBp.connect(slideGain);
      slideGain.connect(bus);
      slideSrc.start(now);
      slideSrc.stop(now + slideDur + 0.01);
      sess.sources.push(slideSrc);
      sess.nodes.push(slideBp, slideGain);
    } catch (_) {}

    const needleOsc = ac.createOscillator();
    const needleGain = ac.createGain();
    needleOsc.type = 'sine';
    needleOsc.frequency.setValueAtTime(115, now + 0.015);
    needleOsc.frequency.exponentialRampToValueAtTime(58, now + 0.11);
    needleGain.gain.setValueAtTime(0.0001, now + 0.015);
    needleGain.gain.linearRampToValueAtTime(0.58, now + 0.024);
    needleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    needleOsc.connect(needleGain);
    needleGain.connect(bus);
    needleOsc.start(now + 0.015);
    needleOsc.stop(now + 0.13);
    sess.sources.push(needleOsc);
    sess.nodes.push(needleGain);

    // スマホスピーカーで「コトッ」が明瞭に聴こえる中域針落ちボディ（380→190Hz）
    const needleMidOsc = ac.createOscillator();
    const needleMidGain = ac.createGain();
    needleMidOsc.type = 'triangle';
    needleMidOsc.frequency.setValueAtTime(380, now + 0.014);
    needleMidOsc.frequency.exponentialRampToValueAtTime(190, now + 0.085);
    needleMidGain.gain.setValueAtTime(0.0001, now + 0.014);
    needleMidGain.gain.linearRampToValueAtTime(0.34, now + 0.021);
    needleMidGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    needleMidOsc.connect(needleMidGain);
    needleMidGain.connect(bus);
    needleMidOsc.start(now + 0.014);
    needleMidOsc.stop(now + 0.105);
    sess.sources.push(needleMidOsc);
    sess.nodes.push(needleMidGain);

    // 2. 0-durationMs：回転中の空気感（中高域 950→2400Hz へ広げ Gain 0.22→0.46、トレモロ 0.056→0.12）
    try {
      const airLen = Math.max(1, Math.floor(ac.sampleRate * (totalSec + 0.04)));
      const airBuf = ac.createBuffer(1, airLen, ac.sampleRate);
      const airCh = airBuf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < airLen; i++) {
        const w = Math.random() * 2 - 1;
        prev = prev * 0.55 + w * 0.45;
        airCh[i] = prev;
      }
      const airSrc = ac.createBufferSource();
      airSrc.buffer = airBuf;

      const airBp = ac.createBiquadFilter();
      airBp.type = 'bandpass';
      airBp.frequency.setValueAtTime(950, now);
      airBp.frequency.exponentialRampToValueAtTime(2400, now + fadeStartSec);
      airBp.Q.setValueAtTime(0.85, now);

      const airGain = ac.createGain();
      airGain.gain.setValueAtTime(0.001, now);
      airGain.gain.linearRampToValueAtTime(0.46, now + 0.15);
      airGain.gain.setValueAtTime(0.46, now + fadeStartSec);

      const lfo = ac.createOscillator();
      const lfoDepth = ac.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(4.5, now);
      lfo.frequency.exponentialRampToValueAtTime(12.5, now + fadeStartSec);
      lfoDepth.gain.setValueAtTime(0.12, now);
      lfo.connect(lfoDepth);
      lfoDepth.connect(airGain.gain);

      airSrc.connect(airBp);
      airBp.connect(airGain);
      airGain.connect(bus);

      airSrc.start(now);
      airSrc.stop(now + totalSec + 0.02);
      lfo.start(now);
      lfo.stop(now + totalSec + 0.02);

      sess.sources.push(airSrc, lfo);
      sess.nodes.push(airBp, airGain, lfoDepth);
    } catch (_) {}

    // 3. 回転モーター＆中域倍音ドライブ（200Hz未満の割れを抑えつつ 350Hz-1.35kHz の存在感を大幅強化）
    const motorSine = ac.createOscillator();
    const motorSineGain = ac.createGain();
    motorSine.type = 'sine';
    motorSine.frequency.setValueAtTime(90, now + 0.03);
    motorSine.frequency.exponentialRampToValueAtTime(215, now + fadeStartSec);
    motorSineGain.gain.setValueAtTime(0.0001, now + 0.03);
    motorSineGain.gain.linearRampToValueAtTime(0.24, now + 0.24);
    motorSineGain.gain.setValueAtTime(0.22, now + fadeStartSec);
    motorSine.connect(motorSineGain);
    motorSineGain.connect(bus);
    motorSine.start(now + 0.03);
    motorSine.stop(now + totalSec + 0.02);
    sess.sources.push(motorSine);
    sess.nodes.push(motorSineGain);

    const motorTri = ac.createOscillator();
    const motorTriLp = ac.createBiquadFilter();
    const motorTriGain = ac.createGain();
    motorTri.type = 'triangle';
    motorTri.frequency.setValueAtTime(175, now + 0.04);
    motorTri.frequency.exponentialRampToValueAtTime(425, now + fadeStartSec);
    motorTriLp.type = 'lowpass';
    motorTriLp.frequency.setValueAtTime(1100, now);
    motorTriGain.gain.setValueAtTime(0.0001, now + 0.04);
    motorTriGain.gain.linearRampToValueAtTime(0.18, now + 0.26);
    motorTriGain.gain.setValueAtTime(0.16, now + fadeStartSec);
    motorTri.connect(motorTriLp);
    motorTriLp.connect(motorTriGain);
    motorTriGain.connect(bus);
    motorTri.start(now + 0.04);
    motorTri.stop(now + totalSec + 0.02);
    sess.sources.push(motorTri);
    sess.nodes.push(motorTriLp, motorTriGain);

    // スマホスピーカーで回転加速がクッキリ聴こえる中域ハーモニックドライブ（350Hz → 840Hz）
    const motorMid = ac.createOscillator();
    const motorMidBp = ac.createBiquadFilter();
    const motorMidGain = ac.createGain();
    motorMid.type = 'triangle';
    motorMid.frequency.setValueAtTime(350, now + 0.05);
    motorMid.frequency.exponentialRampToValueAtTime(840, now + fadeStartSec);
    motorMidBp.type = 'bandpass';
    motorMidBp.frequency.setValueAtTime(520, now);
    motorMidBp.frequency.exponentialRampToValueAtTime(1350, now + fadeStartSec);
    motorMidBp.Q.setValueAtTime(1.2, now);
    motorMidGain.gain.setValueAtTime(0.0001, now + 0.05);
    motorMidGain.gain.linearRampToValueAtTime(0.24, now + 0.28);
    motorMidGain.gain.setValueAtTime(0.22, now + fadeStartSec);
    motorMid.connect(motorMidBp);
    motorMidBp.connect(motorMidGain);
    motorMidGain.connect(bus);
    motorMid.start(now + 0.05);
    motorMid.stop(now + totalSec + 0.02);
    sess.sources.push(motorMid);
    sess.nodes.push(motorMidBp, motorMidGain);

    // 4. 加速感を引き立てる中高域クラックル音（1.6k-2.8kHz・0.192→0.40）
    const crackleRatios = [0.14, 0.29, 0.43, 0.56, 0.67, 0.77, 0.85];
    crackleRatios.forEach((r, idx) => {
      const tAt = now + totalSec * r;
      if (tAt >= now + fadeStartSec) return;
      try {
        const cDur = idx % 2 === 0 ? 0.008 : 0.014;
        const cLen = Math.max(1, Math.floor(ac.sampleRate * cDur));
        const cBuf = ac.createBuffer(1, cLen, ac.sampleRate);
        const cCh = cBuf.getChannelData(0);
        for (let i = 0; i < cLen; i++) {
          cCh[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / cLen, 2.6);
        }
        const cSrc = ac.createBufferSource();
        cSrc.buffer = cBuf;
        const cBp = ac.createBiquadFilter();
        cBp.type = 'bandpass';
        cBp.frequency.setValueAtTime(idx % 2 === 0 ? 2600 : 1750, tAt);
        cBp.Q.setValueAtTime(1.1, tAt);
        const cGain = ac.createGain();
        cGain.gain.setValueAtTime(0.40, tAt);
        cGain.gain.exponentialRampToValueAtTime(0.0001, tAt + cDur);
        cSrc.connect(cBp);
        cBp.connect(cGain);
        cGain.connect(bus);
        cSrc.start(tAt);
        cSrc.stop(tAt + cDur + 0.005);
        sess.sources.push(cSrc);
        sess.nodes.push(cBp, cGain);
      } catch (_) {}
    });

    sess.cleanupTimer = setTimeout(() => {
      if (activeSpinSession === sess) {
        activeSpinSession = null;
      }
    }, Math.ceil((totalSec + 0.08) * 1000));

    return { stop: stopRecordSpinSound };
  }

  function playRecordSpinStart(durationMs) {
    return playRecordSpinSound(durationMs);
  }

  // スタンプ着弾前の「溜め（タメ）」の控えめな上昇気配音（専用バス経由でスマホでも聴き取れる音量へ）
  function playStampTensionCue() {
    if (!kizamuSacred || !userInteracted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const triggerCue = () => {
      if (!kizamuSacred) return;
      const now = ac.currentTime;
      const target = stampBoostBus || master;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.44);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.085, now + 0.34);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
      osc.connect(g);
      g.connect(target);
      osc.start(now);
      osc.stop(now + 0.5);
    };

    if (ac.state === 'suspended') {
      ac.resume().then(triggerCue).catch(() => {});
    } else {
      triggerCue();
    }
  }

  function triggerStampImpactNodes(ac) {
    if (!kizamuSacred || !ac) return;
    const now = ac.currentTime;
    const target = stampBoostBus || master;

    // 1. 重みのある低域着弾ボディ（155Hz → 42Hz：旧1.0×2.6 → 新2.0×3.9 = 実効3.0倍）
    const bodyOsc = ac.createOscillator();
    const bodyGain = ac.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(155, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(2.0, now + 0.005);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    bodyOsc.connect(bodyGain);
    bodyGain.connect(target);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.30);

    // 2. スマホ内蔵スピーカー向け中低域パンチ（210Hz → 78Hz：旧0.88×2.6 → 新1.76×3.9 = 実効3.0倍）
    const punchOsc = ac.createOscillator();
    const punchGain = ac.createGain();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(210, now);
    punchOsc.frequency.exponentialRampToValueAtTime(78, now + 0.12);
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(1.76, now + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    punchOsc.connect(punchGain);
    punchGain.connect(target);
    punchOsc.start(now);
    punchOsc.stop(now + 0.18);

    // 2b. 印鑑の硬質な着弾アタック（340Hz → 110Hz、音程感のない65ms打撃：旧0.55×2.6 → 新1.10×3.9 = 実効3.0倍）
    const crackOsc = ac.createOscillator();
    const crackGain = ac.createGain();
    crackOsc.type = 'triangle';
    crackOsc.frequency.setValueAtTime(340, now);
    crackOsc.frequency.exponentialRampToValueAtTime(110, now + 0.052);
    crackGain.gain.setValueAtTime(0.001, now);
    crackGain.gain.linearRampToValueAtTime(1.10, now + 0.003);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    crackOsc.connect(crackGain);
    crackGain.connect(target);
    crackOsc.start(now);
    crackOsc.stop(now + 0.075);

    // 3. 乾いた印影・紙打ちローパス系ノイズアタック（高域の「ピ」を排し中低域打撃を強調：旧0.92×2.6 → 新1.84×3.9 = 実効3.0倍）
    try {
      const noiseDur = 0.095;
      const sampleCount = Math.max(1, Math.floor(ac.sampleRate * noiseDur));
      const noiseBuf = ac.createBuffer(1, sampleCount, ac.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        const env = Math.pow(1 - i / sampleCount, 1.75);
        ch[i] = (Math.random() * 2 - 1) * env;
      }
      const noiseSrc = ac.createBufferSource();
      noiseSrc.buffer = noiseBuf;

      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(720, now);
      bp.Q.setValueAtTime(0.7, now);

      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1450, now);

      const noiseGain = ac.createGain();
      noiseGain.gain.setValueAtTime(0.001, now);
      noiseGain.gain.linearRampToValueAtTime(1.84, now + 0.003);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + noiseDur);

      noiseSrc.connect(bp);
      bp.connect(lp);
      lp.connect(noiseGain);
      noiseGain.connect(target);
      noiseSrc.start(now);
      noiseSrc.stop(now + noiseDur + 0.01);
    } catch (_) {}

    // ※高域チャイム／箔の余韻（「ピロン」成分：1318.51Hz / 1975.53Hz）はv21で完全削除
  }

  // 感性カード保存時の「物理スタンプ着弾音」（MP3優先＋未ロード／失敗時は既存シンセへ安全フォールバック）
  function playStampSound() {
    if (!kizamuSacred || !userInteracted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const trigger = () => {
      if (!kizamuSacred) return;
      const decoded = customSfxDecoded.stampDon;
      if (decoded && playDecodedCustomSfx(ac, 'stampDon', decoded, CUSTOM_SFX_GAIN.stampDon)) {
        return;
      }
      // MP3 未デコード・失敗時は既存の重厚シンセ押印音へ安全フォールバックしつつ次回用にデコード
      ensureCustomSfxDecoded('stampDon', ac);
      triggerStampImpactNodes(ac);
    };

    // setTimeout内でsuspendedになっていた場合はresume完了直後に発音（無音落ち防止）
    if (ac.state === 'suspended') {
      ac.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  }

  // v34: 原石「つるはしで掘る」音（2:00原石落下開始 / 1400ms原石プレート出現）
  function playGemPickaxeSound(options) {
    const opts = options || {};
    if (opts.fromUserAction) userInteracted = true;
    if (!kizamuSacred || !userInteracted) return;
    const ac = ensureCtx();
    if (!ac) return;

    const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (nowMs - customSfxLastPlayMs.gemPickaxe < 70) return;
    customSfxLastPlayMs.gemPickaxe = nowMs;

    const gainVal = opts.mode === 'plate'
      ? CUSTOM_SFX_GAIN.gemPickaxePlate
      : CUSTOM_SFX_GAIN.gemPickaxeDrop;

    const trigger = () => {
      if (!kizamuSacred) return;
      const decoded = customSfxDecoded.gemPickaxe;
      if (decoded) {
        playDecodedCustomSfx(ac, 'gemPickaxe', decoded, gainVal);
        return;
      }
      // 初回のみオンデマンドデコード完了直後に再生
      ensureCustomSfxDecoded('gemPickaxe', ac).then((entry) => {
        if (entry && kizamuSacred) {
          playDecodedCustomSfx(ac, 'gemPickaxe', entry, gainVal);
        }
      });
    };

    if (ac.state === 'suspended') {
      ac.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  }

  /* ---- ポスト開閉「ガチャッ！」＆3通スライド音（v26・既存バス/効果音とは独立） ---- */
  function stopMailboxSound() {
    activeMailboxTimers.forEach((tid) => clearTimeout(tid));
    activeMailboxTimers = [];

    activeMailboxSources.forEach((src) => {
      try { src.stop(); } catch (_) {}
      try { src.disconnect(); } catch (_) {}
    });
    activeMailboxSources = [];

    activeMailboxNodes.forEach((node) => {
      try { node.disconnect(); } catch (_) {}
    });
    activeMailboxNodes = [];
  }

  function trackMailboxAudio(sources, nodes, cleanupMs) {
    const srcList = sources || [];
    const nodeList = nodes || [];
    srcList.forEach((s) => activeMailboxSources.push(s));
    nodeList.forEach((n) => activeMailboxNodes.push(n));

    const tid = setTimeout(() => {
      activeMailboxTimers = activeMailboxTimers.filter((id) => id !== tid);
      srcList.forEach((s) => {
        try { s.disconnect(); } catch (_) {}
        activeMailboxSources = activeMailboxSources.filter((x) => x !== s);
      });
      nodeList.forEach((n) => {
        try { n.disconnect(); } catch (_) {}
        activeMailboxNodes = activeMailboxNodes.filter((x) => x !== n);
      });
    }, Math.max(80, cleanupMs || 260));
    activeMailboxTimers.push(tid);
  }

  function triggerMailboxOpenNodes(ac) {
    if (!kizamuSacred || !ac) return;
    const now = ac.currentTime;
    const dest = mailboxBoostBus || master;
    const sources = [];
    const nodes = [];

    // 1) 0-45ms「ガ」：硬めの中低域アタック（185Hz→82Hz）＋中域摩擦ノイズ（1150Hz帯域）
    const thudOsc = ac.createOscillator();
    const thudGain = ac.createGain();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(185, now);
    thudOsc.frequency.exponentialRampToValueAtTime(82, now + 0.042);
    thudGain.gain.setValueAtTime(0.001, now);
    thudGain.gain.linearRampToValueAtTime(0.95, now + 0.003);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.046);
    thudOsc.connect(thudGain);
    thudGain.connect(dest);
    thudOsc.start(now);
    thudOsc.stop(now + 0.052);
    sources.push(thudOsc);
    nodes.push(thudGain);

    try {
      const fricDur = 0.044;
      const fricLen = Math.max(1, Math.floor(ac.sampleRate * fricDur));
      const fricBuf = ac.createBuffer(1, fricLen, ac.sampleRate);
      const fricCh = fricBuf.getChannelData(0);
      for (let i = 0; i < fricLen; i++) {
        fricCh[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / fricLen, 1.5);
      }
      const fricSrc = ac.createBufferSource();
      fricSrc.buffer = fricBuf;
      const fricBp = ac.createBiquadFilter();
      fricBp.type = 'bandpass';
      fricBp.frequency.setValueAtTime(1150, now);
      fricBp.Q.setValueAtTime(1.0, now);
      const fricGain = ac.createGain();
      fricGain.gain.setValueAtTime(0.001, now);
      fricGain.gain.linearRampToValueAtTime(0.85, now + 0.003);
      fricGain.gain.exponentialRampToValueAtTime(0.0001, now + fricDur);
      fricSrc.connect(fricBp);
      fricBp.connect(fricGain);
      fricGain.connect(dest);
      fricSrc.start(now);
      fricSrc.stop(now + fricDur + 0.008);
      sources.push(fricSrc);
      nodes.push(fricBp, fricGain);
    } catch (_) {}

    // 2) 55-145ms「チャッ！」：フタ留め金の歯切れ良い2重クリック（2250Hz / 2950Hz 帯域ノイズ）
    const clickSpecs = [
      { offset: 0.055, dur: 0.050, freq: 2250, q: 1.35, gain: 1.05, pow: 2.2 },
      { offset: 0.088, dur: 0.054, freq: 2950, q: 1.60, gain: 0.68, pow: 2.5 }
    ];
    clickSpecs.forEach((sp) => {
      try {
        const len = Math.max(1, Math.floor(ac.sampleRate * sp.dur));
        const buf = ac.createBuffer(1, len, ac.sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, sp.pow);
        }
        const src = ac.createBufferSource();
        src.buffer = buf;
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(sp.freq, now + sp.offset);
        bp.Q.setValueAtTime(sp.q, now + sp.offset);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.001, now + sp.offset);
        g.gain.linearRampToValueAtTime(sp.gain, now + sp.offset + 0.0025);
        g.gain.exponentialRampToValueAtTime(0.0001, now + sp.offset + sp.dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(dest);
        src.start(now + sp.offset);
        src.stop(now + sp.offset + sp.dur + 0.008);
        sources.push(src);
        nodes.push(bp, g);
      } catch (_) {}
    });

    // 金具の短い硬質ボディ（音程感のない24ms帯域ノイズ・1650Hz）
    try {
      const latchOff = 0.056;
      const latchDur = 0.024;
      const latchLen = Math.max(1, Math.floor(ac.sampleRate * latchDur));
      const latchBuf = ac.createBuffer(1, latchLen, ac.sampleRate);
      const latchCh = latchBuf.getChannelData(0);
      for (let i = 0; i < latchLen; i++) {
        latchCh[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / latchLen, 2.0);
      }
      const latchSrc = ac.createBufferSource();
      latchSrc.buffer = latchBuf;
      const latchBp = ac.createBiquadFilter();
      latchBp.type = 'bandpass';
      latchBp.frequency.setValueAtTime(1650, now + latchOff);
      latchBp.Q.setValueAtTime(2.2, now + latchOff);
      const latchGain = ac.createGain();
      latchGain.gain.setValueAtTime(0.001, now + latchOff);
      latchGain.gain.linearRampToValueAtTime(0.55, now + latchOff + 0.002);
      latchGain.gain.exponentialRampToValueAtTime(0.0001, now + latchOff + latchDur);
      latchSrc.connect(latchBp);
      latchBp.connect(latchGain);
      latchGain.connect(dest);
      latchSrc.start(now + latchOff);
      latchSrc.stop(now + latchOff + latchDur + 0.006);
      sources.push(latchSrc);
      nodes.push(latchBp, latchGain);
    } catch (_) {}

    trackMailboxAudio(sources, nodes, 240);
  }

  function playMailboxOpenSound() {
    userInteracted = true;
    stopMailboxSound();
    if (!kizamuSacred) return;
    const ac = ensureCtx();
    if (!ac) return;

    if (ac.state === 'suspended') {
      ac.resume().then(() => triggerMailboxOpenNodes(ac)).catch(() => {});
    } else {
      triggerMailboxOpenNodes(ac);
    }
  }

  function triggerMailFlyNodes(ac, index) {
    if (!kizamuSacred || !ac) return;
    const now = ac.currentTime;
    const dest = mailboxBoostBus || master;
    const idx = Math.max(0, Math.min(2, Number(index) || 0));

    // 1通ずつ微妙に帯域を変えて「シュッ」「サッ」「サッ」の気持ちよいリズムにする
    const presets = [
      { f0: 1650, f1: 2450, q: 1.05, dur: 0.115, gain: 0.52 },
      { f0: 1950, f1: 2850, q: 1.10, dur: 0.105, gain: 0.48 },
      { f0: 2250, f1: 3200, q: 1.15, dur: 0.105, gain: 0.50 }
    ];
    const p = presets[idx];
    const sources = [];
    const nodes = [];

    try {
      const len = Math.max(1, Math.floor(ac.sampleRate * p.dur));
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.sin(Math.pow(u, 0.65) * Math.PI);
        ch[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ac.createBufferSource();
      src.buffer = buf;

      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(850, now);

      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(p.f0, now);
      bp.frequency.exponentialRampToValueAtTime(p.f1, now + p.dur * 0.85);
      bp.Q.setValueAtTime(p.q, now);

      const g = ac.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(p.gain, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

      src.connect(hp);
      hp.connect(bp);
      bp.connect(g);
      g.connect(dest);
      src.start(now);
      src.stop(now + p.dur + 0.01);

      sources.push(src);
      nodes.push(hp, bp, g);
    } catch (_) {}

    trackMailboxAudio(sources, nodes, Math.ceil((p.dur + 0.08) * 1000));
  }

  function playMailFlySound(index) {
    userInteracted = true;
    if (!kizamuSacred) return;
    const ac = ensureCtx();
    if (!ac) return;

    if (ac.state === 'suspended') {
      ac.resume().then(() => triggerMailFlyNodes(ac, index)).catch(() => {});
    } else {
      triggerMailFlyNodes(ac, index);
    }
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
    playRecordSpinSound,
    stopRecordSpinSound,
    playRecordSpinStart,
    playStampTensionCue,
    playStampSound,
    playGemPickaxeSound,
    preloadCustomSfx,
    stopCustomSfx,
    playMailboxOpenSound,
    playMailFlySound,
    stopMailboxSound,
    resumeCtx() {
      const ac = ensureCtx();
      if (ac && ac.state === 'suspended') {
        ac.resume().catch(() => {});
      }
      preloadCustomSfx();
    },
    startDemoLoop,
    stopDemoLoop,
    setKizamuSacred(flag) {
      kizamuSacred = !!flag;
      if (!kizamuSacred) {
        stopRecordSpinSound();
        stopMailboxSound();
        stopCustomSfx();
      }
    },
    isKizamuSacred() { return kizamuSacred; }
  };
})();
