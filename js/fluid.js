window.YugenVisuals = (function () {
  function isReducedMotion() {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* ---- 1. Fullscreen Envelope Burst Particles ---- */
  const pCanvas = document.getElementById('particleCanvas');
  const pCtx = pCanvas ? pCanvas.getContext('2d') : null;
  let particles = [];
  let rings = [];
  let pRunning = false;

  function resizeParticleCanvas() {
    if (!pCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    pCanvas.width = window.innerWidth * dpr;
    pCanvas.height = window.innerHeight * dpr;
    if (pCtx) pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeParticleCanvas);
  resizeParticleCanvas();

  function getBurstPalette(theme) {
    if (theme === 'cute') return ['#FF85C0', '#FFD666', '#FFA39E', '#FFFFFF', '#D3ADF7'];
    if (theme === 'futuristic') return ['#22D3EE', '#E879F9', '#67E8F9', '#FFFFFF', '#38BDF8'];
    return ['#F5C66C', '#C88A3B', '#6FA87C', '#FFF3D6', '#E09F3E'];
  }

  function triggerEnvelopeBurst(x, y, theme) {
    if (!pCtx) return;
    const reduced = isReducedMotion();
    const palette = getBurstPalette(theme);
    const ringCount = reduced ? 1 : 3;
    for (let r = 0; r < ringCount; r++) {
      rings.push({
        x, y,
        radius: 10 + r * 8,
        speed: (reduced ? 2.5 : 4.5) + r * 2.2,
        alpha: 0.72 - r * 0.16,
        color: palette[r % palette.length]
      });
    }
    const pCount = reduced ? 18 : 95;
    for (let i = 0; i < pCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (reduced ? 1.2 : 2.5) + Math.random() * (reduced ? 3.5 : 11.5);
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (reduced ? 0.5 : 1.5),
        size: 3 + Math.random() * 5.5,
        alpha: 1,
        decay: (reduced ? 0.022 : 0.008) + Math.random() * 0.011,
        color: palette[i % palette.length],
        rot: Math.random() * Math.PI * 2,
        vrot: reduced ? 0 : (Math.random() - 0.5) * 0.18,
        shape: theme === 'futuristic' ? 'shard' : (theme === 'cute' ? 'star' : 'leaf')
      });
    }
    if (!pRunning) {
      pRunning = true;
      requestAnimationFrame(stepParticles);
    }
  }

  function stepParticles() {
    if (!pCtx) return;
    pCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    rings = rings.filter((r) => r.alpha > 0.02);
    rings.forEach((r) => {
      r.radius += r.speed;
      r.speed *= 0.96;
      r.alpha *= 0.93;
      pCtx.beginPath();
      pCtx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      pCtx.strokeStyle = r.color;
      pCtx.globalAlpha = r.alpha;
      pCtx.lineWidth = 2.5;
      pCtx.stroke();
    });

    particles = particles.filter((p) => p.alpha > 0.02);
    particles.forEach((p) => {
      p.vx *= 0.94;
      p.vy = p.vy * 0.94 + 0.08;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      p.alpha -= p.decay;

      pCtx.save();
      pCtx.translate(p.x, p.y);
      pCtx.rotate(p.rot);
      pCtx.globalAlpha = Math.max(0, p.alpha);
      pCtx.fillStyle = p.color;

      if (p.shape === 'shard') {
        pCtx.beginPath();
        pCtx.moveTo(0, -p.size);
        pCtx.lineTo(p.size * 0.6, 0);
        pCtx.lineTo(0, p.size);
        pCtx.lineTo(-p.size * 0.6, 0);
        pCtx.closePath();
        pCtx.fill();
      } else if (p.shape === 'leaf') {
        pCtx.beginPath();
        pCtx.ellipse(0, 0, p.size, p.size * 0.48, 0, 0, Math.PI * 2);
        pCtx.fill();
      } else {
        pCtx.beginPath();
        pCtx.arc(0, 0, p.size * 0.65, 0, Math.PI * 2);
        pCtx.fill();
      }
      pCtx.restore();
    });
    pCtx.globalAlpha = 1;

    if (particles.length > 0 || rings.length > 0) {
      requestAnimationFrame(stepParticles);
    } else {
      pRunning = false;
    }
  }

  /* ---- 2. Player 2D Fluid Simulation (Tap + Hold Convergence + Release Burst) ---- */
  const fCanvas = document.getElementById('fluidCanvas');
  const fCtx = fCanvas ? fCanvas.getContext('2d') : null;
  let blobs = [];
  let fActive = false;
  let currentTheme = 'calm';
  let holdState = {
    active: false,
    x: 0,
    y: 0,
    heat: 0
  };

  function resizeFluidCanvas() {
    if (!fCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    fCanvas.width = window.innerWidth * dpr;
    fCanvas.height = window.innerHeight * dpr;
    if (fCtx) fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeFluidCanvas);
  resizeFluidCanvas();

  function getWarmHoldColor(theme) {
    if (theme === 'futuristic') return '#F0ABFC';
    if (theme === 'cute') return '#FFD666';
    return '#FFCA64';
  }

  function splashFluid(x, y, power) {
    const reduced = isReducedMotion();
    const palette = getBurstPalette(currentTheme);
    const count = reduced ? (power ? 5 : 2) : (power ? 16 : 5);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (power ? (reduced ? 1.5 : 3.5) : (reduced ? 0.8 : 1.5)) + Math.random() * (power ? (reduced ? 2.5 : 7) : 3);
      blobs.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: (power ? 28 : 18) + Math.random() * 32,
        alpha: power ? 0.55 : 0.35,
        color: palette[Math.floor(Math.random() * palette.length)]
      });
    }
    if (blobs.length > 150) blobs = blobs.slice(-150);
  }

  function setHoldPoint(x, y, active) {
    holdState.active = !!active;
    if (active) {
      holdState.x = x;
      holdState.y = y;
      holdState.heat = Math.min(1, holdState.heat + 0.14);
      // Spawn inward-drifting particles around fingertip
      const reduced = isReducedMotion();
      const count = reduced ? 2 : 5;
      const warmCol = getWarmHoldColor(currentTheme);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 56 + Math.random() * 78;
        const sx = x + Math.cos(angle) * dist;
        const sy = y + Math.sin(angle) * dist;
        blobs.push({
          x: sx,
          y: sy,
          vx: (x - sx) * 0.06,
          vy: (y - sy) * 0.06,
          r: 18 + Math.random() * 20,
          alpha: 0.42 + holdState.heat * 0.2,
          color: i % 2 === 0 ? warmCol : '#FFE7A3'
        });
      }
      if (blobs.length > 160) blobs = blobs.slice(-160);
    } else {
      holdState.heat = 0;
    }
  }

  function burstHoldRelease(x, y) {
    holdState.active = false;
    holdState.heat = 0;
    const reduced = isReducedMotion();
    const palette = getBurstPalette(currentTheme).concat(['#FFF4D2', getWarmHoldColor(currentTheme)]);
    const count = reduced ? 10 : 34;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.18;
      const sp = (reduced ? 2.2 : 5.5) + Math.random() * (reduced ? 3 : 8.5);
      blobs.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 26 + Math.random() * 34,
        alpha: 0.72,
        color: palette[i % palette.length]
      });
    }
    if (blobs.length > 180) blobs = blobs.slice(-180);
  }

  function stepFluid() {
    if (!fActive || !fCtx) return;
    fCtx.fillStyle = 'rgba(8, 12, 18, 0.14)';
    fCtx.fillRect(0, 0, window.innerWidth, window.innerHeight);

    const reduced = isReducedMotion();
    blobs = blobs.filter((b) => b.alpha > 0.015);
    fCtx.globalCompositeOperation = 'lighter';

    // Hold convergence glow at fingertip
    if (holdState.active) {
      holdState.heat = Math.min(1, holdState.heat + 0.015);
      const glowR = 54 + holdState.heat * (reduced ? 24 : 58);
      const glow = fCtx.createRadialGradient(holdState.x, holdState.y, 4, holdState.x, holdState.y, glowR);
      glow.addColorStop(0, 'rgba(255, 240, 196, 0.65)');
      glow.addColorStop(0.45, 'rgba(245, 180, 72, 0.32)');
      glow.addColorStop(1, 'rgba(245, 150, 50, 0)');
      fCtx.globalAlpha = 0.75 + holdState.heat * 0.25;
      fCtx.fillStyle = glow;
      fCtx.beginPath();
      fCtx.arc(holdState.x, holdState.y, glowR, 0, Math.PI * 2);
      fCtx.fill();
    }

    blobs.forEach((b) => {
      if (holdState.active && !reduced) {
        // Pull nearby fluid blobs gently toward the held fingertip
        const dx = holdState.x - b.x;
        const dy = holdState.y - b.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 6 && dist < 240) {
          const pull = (0.38 + holdState.heat * 0.45) / Math.max(24, dist * 0.25);
          b.vx += (dx / dist) * pull;
          b.vy += (dy / dist) * pull;
        }
      }

      b.x += b.vx;
      b.y += b.vy;
      b.vx *= 0.96;
      b.vy *= 0.96;
      b.r += holdState.active ? 0.22 : 0.55;
      b.alpha *= 0.965;

      const grad = fCtx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      grad.addColorStop(0, b.color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      fCtx.globalAlpha = b.alpha;
      fCtx.fillStyle = grad;
      fCtx.beginPath();
      fCtx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      fCtx.fill();
    });
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.globalAlpha = 1;

    requestAnimationFrame(stepFluid);
  }

  if (fCanvas) {
    let dragging = false;
    const onMove = (e) => {
      if (!fActive) return;
      const pt = e.touches ? e.touches[0] : e;
      splashFluid(pt.clientX, pt.clientY, false);
    };
    fCanvas.addEventListener('pointerdown', (e) => { dragging = true; onMove(e); });
    fCanvas.addEventListener('pointermove', (e) => { if (dragging) onMove(e); });
    window.addEventListener('pointerup', () => { dragging = false; });
  }

  return {
    triggerEnvelopeBurst,
    startFluid(theme) {
      currentTheme = theme || 'calm';
      holdState.active = false;
      holdState.heat = 0;
      resizeFluidCanvas();
      if (!fActive) {
        fActive = true;
        requestAnimationFrame(stepFluid);
      }
      splashFluid(window.innerWidth / 2, window.innerHeight * 0.65, true);
    },
    stopFluid() {
      fActive = false;
      holdState.active = false;
      holdState.heat = 0;
      blobs = [];
    },
    splashFluid,
    setHoldPoint,
    burstHoldRelease
  };
})();
