window.YugenVisuals = (function () {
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
    const palette = getBurstPalette(theme);
    for (let r = 0; r < 3; r++) {
      rings.push({
        x, y,
        radius: 10 + r * 8,
        speed: 4.5 + r * 2.2,
        alpha: 0.78 - r * 0.16,
        color: palette[r % palette.length]
      });
    }
    for (let i = 0; i < 95; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 11.5;
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        size: 3 + Math.random() * 5.5,
        alpha: 1,
        decay: 0.008 + Math.random() * 0.011,
        color: palette[i % palette.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.18,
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

  /* ---- 2. Player 2D Fluid Simulation ---- */
  const fCanvas = document.getElementById('fluidCanvas');
  const fCtx = fCanvas ? fCanvas.getContext('2d') : null;
  let blobs = [];
  let fActive = false;
  let currentTheme = 'calm';

  function resizeFluidCanvas() {
    if (!fCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    fCanvas.width = window.innerWidth * dpr;
    fCanvas.height = window.innerHeight * dpr;
    if (fCtx) fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeFluidCanvas);
  resizeFluidCanvas();

  function splashFluid(x, y, power) {
    const palette = getBurstPalette(currentTheme);
    const count = power ? 16 : 5;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (power ? 3.5 : 1.5) + Math.random() * (power ? 7 : 3);
      blobs.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: (power ? 28 : 18) + Math.random() * 32,
        alpha: power ? 0.55 : 0.35,
        color: palette[Math.floor(Math.random() * palette.length)]
      });
    }
    if (blobs.length > 140) blobs = blobs.slice(-140);
  }

  function stepFluid() {
    if (!fActive || !fCtx) return;
    fCtx.fillStyle = 'rgba(8, 12, 18, 0.14)';
    fCtx.fillRect(0, 0, window.innerWidth, window.innerHeight);

    blobs = blobs.filter((b) => b.alpha > 0.015);
    fCtx.globalCompositeOperation = 'lighter';
    blobs.forEach((b) => {
      b.x += b.vx;
      b.y += b.vy;
      b.vx *= 0.96;
      b.vy *= 0.96;
      b.r += 0.55;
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
      resizeFluidCanvas();
      if (!fActive) {
        fActive = true;
        requestAnimationFrame(stepFluid);
      }
      splashFluid(window.innerWidth / 2, window.innerHeight * 0.65, true);
    },
    stopFluid() {
      fActive = false;
      blobs = [];
    },
    splashFluid
  };
})();
