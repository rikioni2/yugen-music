/* =========================================================
   有限ミュージック — テーマ連動ピクセル風景エンジン (v22)
   低解像度 (160x72) 純粋 Canvas 2D ドット絵 + 刻み連動リアクション
   将来 PNG / GIF アセットへ差し替えやすいテーマ別レンダラー分離設計
   ========================================================= */
window.YugenPixelScene = (function () {
  const W = 160;
  const H = 72;
  const TARGET_FPS = 18;
  const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let running = false;
  let pausedByHidden = false;
  let currentTheme = 'calm';
  let lastFrameMs = 0;
  let tick = 0;

  // 刻みリアクション状態
  let pulseEnergy = 0;
  let holdGlow = 0;
  let particles = [];

  // テーマ別アクター状態
  const forestActors = {
    rabbitX: 34,
    rabbitDir: 1,
    rabbitHop: 0,
    squirrelX: 118,
    squirrelDir: -1,
    birdX: 18,
    birdY: 16,
    fireflies: Array.from({ length: 12 }, (_, i) => ({
      x: 12 + ((i * 29) % 136),
      y: 22 + ((i * 17) % 34),
      phase: i * 0.9
    })),
    leaves: Array.from({ length: 7 }, (_, i) => ({
      x: (i * 25 + 10) % W,
      y: (i * 11) % 48,
      speed: 0.25 + (i % 3) * 0.12
    }))
  };

  const cuteActors = {
    steam: Array.from({ length: 5 }, (_, i) => ({
      x: 103 + (i % 2),
      y: 41 - i * 3,
      age: i * 0.2
    })),
    catTailPhase: 0,
    girlBob: 0
  };

  const cyberActors = {
    cars: [
      { x: 10, y: 20, speed: 1.5, color: '#22D3EE', dir: 1 },
      { x: 132, y: 28, speed: 1.15, color: '#E879F9', dir: -1 },
      { x: 64, y: 15, speed: 2.0, color: '#FACC15', dir: 1 }
    ],
    walkers: [
      { x: 26, dir: 1, speed: 0.28, isBot: false },
      { x: 98, dir: -1, speed: 0.22, isBot: false },
      { x: 64, dir: 1, speed: 0.34, isBot: true }
    ],
    sparks: Array.from({ length: 10 }, (_, i) => ({
      x: 10 + i * 15,
      y: 40 + (i % 4) * 7,
      phase: i * 0.7
    }))
  };

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  function px(c, x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), Math.floor(h));
  }

  function spawnParticles(theme, type) {
    const count = type === 'burst' ? 14 : (type === 'hold' ? 3 : 7);
    const paletteMap = {
      calm: ['#FCE588', '#A7F3A0', '#FFD166', '#FFF8C4'],
      cute: ['#FF7EB6', '#FFD166', '#FF9EC8', '#FFF2B2'],
      futuristic: ['#22D3EE', '#E879F9', '#7DD3FC', '#FDE047'],
      night: ['#FCE588', '#93C5FD', '#E2E8F0']
    };
    const colors = paletteMap[theme] || paletteMap.calm;

    for (let i = 0; i < count; i++) {
      const originX = theme === 'cute'
        ? 78 + (Math.random() - 0.5) * 34
        : (theme === 'calm' ? 78 + (Math.random() - 0.5) * 44 : 20 + Math.random() * 120);
      const originY = theme === 'futuristic' ? 30 + Math.random() * 28 : 48 + (Math.random() - 0.5) * 12;

      particles.push({
        x: originX,
        y: originY,
        vx: (Math.random() - 0.5) * (type === 'burst' ? 1.8 : 0.9),
        vy: -(0.45 + Math.random() * (type === 'burst' ? 1.3 : 0.7)),
        life: 1,
        decay: 0.035 + Math.random() * 0.025,
        color: colors[i % colors.length],
        kind: theme === 'cute' && i % 2 === 0 ? 'note' : 'dot'
      });
    }
    if (particles.length > 48) {
      particles = particles.slice(particles.length - 48);
    }
  }

  function updateAndDrawParticles(c) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= p.decay;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      c.globalAlpha = Math.max(0.15, Math.min(1, p.life));
      if (p.kind === 'note') {
        // 小さなドット音符 ♪
        px(c, p.x, p.y, 2, 2, p.color);
        px(c, p.x + 1, p.y - 3, 1, 4, p.color);
        px(c, p.x + 2, p.y - 3, 2, 1, p.color);
      } else {
        px(c, p.x, p.y, p.life > 0.55 ? 2 : 1, p.life > 0.55 ? 2 : 1, p.color);
      }
    }
    c.globalAlpha = 1;
  }

  /* =========================================================
     1. 🌿 森と木 (calm)：木漏れ日・揺れる木々・焚き火＆ランタン・動物・蛍
     ========================================================= */
  function renderForestScene(c, t, reduced) {
    // 夕暮れ〜深い森のグラデーション空
    px(c, 0, 0, W, 16, '#13241E');
    px(c, 0, 16, W, 16, '#1A342A');
    px(c, 0, 32, W, 20, '#224536');
    px(c, 0, 52, W, 20, '#1B3624');

    // 三日月と星
    px(c, 134, 8, 5, 5, '#FFF2B2');
    px(c, 136, 8, 4, 4, '#13241E');
    [[16, 7], [44, 11], [86, 6], [112, 10], [150, 14]].forEach(([sx, sy], idx) => {
      const blink = reduced ? 1 : (Math.sin(t * 0.14 + idx) > -0.3 ? 1 : 0.35);
      c.globalAlpha = blink;
      px(c, sx, sy, 1, 1, '#FFF7CC');
    });
    c.globalAlpha = 1;

    // 柔らかな木漏れ日（斜め光帯）
    c.globalAlpha = 0.08 + pulseEnergy * 0.08;
    for (let i = 0; i < 4; i++) {
      const bx = 26 + i * 32;
      for (let row = 0; row < 54; row += 3) {
        px(c, bx + row * 0.35, row, 10, 3, '#FCE588');
      }
    }
    c.globalAlpha = 1;

    // 遠景の針葉樹シルエット
    const swayFar = reduced ? 0 : Math.round(Math.sin(t * 0.05));
    [6, 24, 46, 70, 96, 122, 144].forEach((tx, idx) => {
      const h = 24 + (idx % 3) * 6;
      const topY = 54 - h;
      px(c, tx + 4, 46, 2, 10, '#122219');
      px(c, tx + 2 + swayFar, topY + 6, 6, h - 10, '#162D22');
      px(c, tx + 3 + swayFar, topY + 2, 4, 6, '#1B3829');
      px(c, tx + 4 + swayFar, topY, 2, 3, '#234734');
    });

    // 手前の大きな木（左・右）＋枝のフクロウ
    const swayNear = reduced ? 0 : Math.round(Math.sin(t * 0.08));
    // 左の大木
    px(c, 8, 20, 6, 36, '#3B2A1E');
    px(c, 13, 28, 12, 2, '#3B2A1E'); // 枝
    px(c, 0 + swayNear, 8, 24, 16, '#1F4B35');
    px(c, 4 + swayNear, 4, 18, 10, '#2B6144');
    // 枝の上のフクロウ（まばたき）
    px(c, 18, 23, 5, 5, '#7A5C44');
    px(c, 19, 25, 3, 2, '#D8C3A5');
    const owlBlink = !reduced && (t % 70 < 4);
    px(c, 19, 24, 1, 1, owlBlink ? '#7A5C44' : '#FFE066');
    px(c, 21, 24, 1, 1, owlBlink ? '#7A5C44' : '#FFE066');

    // 右の大木＋吊るされたランタン
    px(c, 144, 18, 7, 38, '#3B2A1E');
    px(c, 133, 30, 12, 2, '#3B2A1E');
    px(c, 134 + swayNear, 6, 26, 17, '#1F4B35');
    px(c, 138 + swayNear, 3, 20, 10, '#2B6144');
    // 小さなランタン
    px(c, 136, 32, 1, 4, '#8A7968');
    px(c, 135, 36, 3, 4, '#F5B841');
    px(c, 136, 37, 1, 2, '#FFF8D6');

    // 苔むした地面と小花
    px(c, 0, 54, W, 18, '#20422B');
    px(c, 0, 54, W, 2, '#2F5E3B');
    [[20, 59, '#FDE68A'], [52, 62, '#FCA5A5'], [104, 60, '#FDE68A'], [130, 63, '#BBF7D0']].forEach(([fx, fy, fc]) => {
      px(c, fx, fy, 2, 1, fc);
    });

    // 中央の温かな焚き火（刻み連動で炎が大きく揺らぐ）
    const fireBoost = Math.round(pulseEnergy * 3 + holdGlow * 2);
    const flicker = reduced ? 0 : (t % 6 < 3 ? 0 : 1);
    c.globalAlpha = 0.22 + pulseEnergy * 0.18;
    px(c, 71 - fireBoost, 49 - fireBoost, 18 + fireBoost * 2, 12 + fireBoost, '#F59E0B');
    c.globalAlpha = 1;
    px(c, 75, 57, 10, 2, '#5C3A21');
    px(c, 76, 56, 8, 2, '#7C4D2B');
    px(c, 77, 52 - flicker - fireBoost, 6, 5 + flicker + fireBoost, '#EA580C');
    px(c, 78, 50 - fireBoost, 4, 5 + fireBoost, '#FBBF24');
    px(c, 79, 53, 2, 3, '#FEF3C7');

    // 動物1：跳ねる白いウサギ
    if (!reduced) {
      forestActors.rabbitX += forestActors.rabbitDir * 0.28;
      if (forestActors.rabbitX > 62) forestActors.rabbitDir = -1;
      if (forestActors.rabbitX < 26) forestActors.rabbitDir = 1;
      forestActors.rabbitHop = Math.abs(Math.sin(t * 0.28)) * (2.2 + pulseEnergy * 3.5);
    }
    const rx = Math.floor(forestActors.rabbitX);
    const ry = Math.floor(53 - forestActors.rabbitHop);
    px(c, rx, ry, 5, 3, '#F8F4EA');
    px(c, rx + (forestActors.rabbitDir > 0 ? 3 : 0), ry - 2, 2, 2, '#F8F4EA');
    px(c, rx + (forestActors.rabbitDir > 0 ? 4 : 0), ry - 4, 1, 2, '#F8F4EA'); // 耳
    px(c, rx + (forestActors.rabbitDir > 0 ? 4 : 1), ry - 1, 1, 1, '#261C15'); // 目

    // 動物2：歩くリス（右側）
    if (!reduced) {
      forestActors.squirrelX += forestActors.squirrelDir * 0.22;
      if (forestActors.squirrelX > 130) forestActors.squirrelDir = -1;
      if (forestActors.squirrelX < 96) forestActors.squirrelDir = 1;
    }
    const sx = Math.floor(forestActors.squirrelX);
    const sy = Math.floor(54 - (pulseEnergy > 0.3 ? 2 : 0));
    px(c, sx, sy, 4, 3, '#C26A33');
    px(c, sx + (forestActors.squirrelDir > 0 ? -2 : 4), sy - 2, 2, 4, '#A85224'); // しっぽ
    px(c, sx + (forestActors.squirrelDir > 0 ? 3 : 0), sy, 1, 1, '#1E1510');

    // 動物3：空を飛ぶ小鳥
    if (!reduced) {
      forestActors.birdX = (forestActors.birdX + 0.55) % (W + 16);
      forestActors.birdY = 16 + Math.sin(t * 0.16) * 3 - pulseEnergy * 3;
    }
    const bx = Math.floor(forestActors.birdX) - 8;
    const by = Math.floor(forestActors.birdY);
    const wingUp = !reduced && (t % 8 < 4);
    px(c, bx, by, 4, 2, '#93C5FD');
    px(c, bx + 1, wingUp ? by - 2 : by + 1, 2, 2, '#DBEAFE');
    px(c, bx + 4, by, 1, 1, '#FBBF24');

    // 舞う葉っぱ＆蛍
    forestActors.leaves.forEach((lf) => {
      if (!reduced) {
        lf.y += lf.speed;
        lf.x += Math.sin(t * 0.1 + lf.y * 0.2) * 0.35;
        if (lf.y > 54) { lf.y = 6; lf.x = (lf.x + 37) % W; }
      }
      px(c, lf.x, lf.y, 2, 1, '#86EFAC');
    });

    forestActors.fireflies.forEach((ff, idx) => {
      const fx = ff.x + (reduced ? 0 : Math.sin(t * 0.08 + ff.phase) * 4);
      const fy = ff.y + (reduced ? 0 : Math.cos(t * 0.07 + ff.phase) * 3);
      const glow = reduced ? 0.75 : (0.35 + 0.65 * Math.abs(Math.sin(t * 0.12 + idx)));
      c.globalAlpha = Math.min(1, glow + pulseEnergy * 0.4);
      px(c, fx, fy, 1, 1, '#FEF08A');
      if (glow > 0.75 || pulseEnergy > 0.35) {
        c.globalAlpha = 0.25;
        px(c, fx - 1, fy - 1, 3, 3, '#FDE047');
      }
    });
    c.globalAlpha = 1;
  }

  /* =========================================================
     2. 🎀 可愛らしい (cute)：温かなお部屋・揺れるカーテン・女の子・マグ・猫
     ========================================================= */
  function renderCozyRoomScene(c, t, reduced) {
    // 温かなパステル壁紙と腰板・床
    px(c, 0, 0, W, 48, '#FDE8F0');
    // さりげない縦ストライプ壁紙
    for (let x = 0; x < W; x += 12) {
      px(c, x, 0, 4, 48, '#FBDCE8');
    }
    px(c, 0, 48, W, 24, '#D9A781'); // 木の床
    px(c, 0, 48, W, 2, '#BE8B66');
    // ふわふわ丸ラグ
    px(c, 16, 56, 46, 11, '#F9B4CE');
    px(c, 20, 58, 38, 7, '#FCE1EC');

    // 大きな窓（外の夕焼け・星）
    px(c, 14, 8, 42, 30, '#FFFDF9');
    px(c, 16, 10, 38, 26, '#93B4E8');
    px(c, 16, 22, 38, 14, '#F9B8C6');
    px(c, 24, 14, 2, 2, '#FFF7CC');
    px(c, 42, 13, 3, 3, '#FFF7CC');
    // 窓格子
    px(c, 34, 10, 2, 26, '#FFFDF9');
    px(c, 16, 22, 38, 2, '#FFFDF9');

    // 窓から差し込む柔らかな光
    c.globalAlpha = 0.16 + pulseEnergy * 0.12;
    for (let row = 0; row < 40; row += 4) {
      px(c, 18 + row * 0.65, 16 + row, 26, 4, '#FFF6CC');
    }
    c.globalAlpha = 1;

    // 揺れるレースカーテン
    const curtainSway = reduced ? 0 : Math.round(Math.sin(t * 0.08));
    px(c, 13, 8, 7 + curtainSway, 31, '#FFF6FA');
    px(c, 50 - curtainSway, 8, 7 + curtainSway, 31, '#FFF6FA');
    px(c, 12, 7, 46, 2, '#E28BB0');

    // 壁の小さな額縁と観葉植物棚
    px(c, 124, 12, 18, 14, '#E89AB8');
    px(c, 126, 14, 14, 10, '#FFFDF8');
    px(c, 130, 17, 6, 4, '#F59E0B');
    px(c, 122, 32, 26, 2, '#C88D66');
    px(c, 128, 27, 6, 5, '#F472B6'); // 鉢
    px(c, 127, 23, 8, 4, '#6EE7B7'); // 葉

    // 机・ランプ・スピーカー・マグカップ
    px(c, 68, 43, 52, 4, '#C98F67');
    px(c, 71, 47, 4, 16, '#B07752');
    px(c, 113, 47, 4, 16, '#B07752');
    // デスクランプ
    px(c, 72, 37, 2, 6, '#A37B63');
    px(c, 70, 32, 7, 5, '#FDE047');
    c.globalAlpha = 0.18 + pulseEnergy * 0.15;
    px(c, 67, 36, 14, 9, '#FEF08A');
    c.globalAlpha = 1;

    // ミニスピーカー（刻みで揺れる）
    const spPulse = pulseEnergy > 0.25 ? 1 : 0;
    px(c, 110, 35 - spPulse, 7, 8 + spPulse, '#7C4D68');
    px(c, 112, 37 - spPulse, 3, 3, '#F9A8D4');

    // 湯気の立つマグカップ
    px(c, 101, 39, 5, 4, '#FFFFFF');
    px(c, 106, 40, 1, 2, '#FFFFFF');
    cuteActors.steam.forEach((st, idx) => {
      if (!reduced) {
        st.y -= 0.18;
        if (st.y < 30) st.y = 39;
      }
      c.globalAlpha = 0.55;
      px(c, 102 + Math.round(Math.sin(t * 0.12 + idx)), st.y, 2, 1, '#FFFFFF');
    });
    c.globalAlpha = 1;

    // 机で音楽に合わせて揺れながら読書／日記を書く女の子
    const bob = reduced ? 0 : Math.round(Math.sin(t * 0.18) * (1 + pulseEnergy * 1.6));
    // 椅子
    px(c, 84, 49, 12, 3, '#E89AB8');
    px(c, 86, 52, 2, 10, '#B07752');
    px(c, 92, 52, 2, 10, '#B07752');
    // 体（ニット）
    px(c, 85, 36 + bob, 10, 10, '#F472B6');
    px(c, 88, 39 + bob, 6, 4, '#FDE2D2'); // 手・腕
    // 開いたノート／本
    px(c, 87, 41, 10, 2, '#FFFDF7');
    // 頭と髪
    px(c, 86, 26 + bob, 9, 9, '#FDE2D2');
    px(c, 85, 25 + bob, 11, 5, '#5C3A47');
    px(c, 84, 29 + bob, 3, 9, '#5C3A47');
    px(c, 94, 29 + bob, 2, 6, '#5C3A47');
    // ほっぺ＆目
    px(c, 90, 31 + bob, 1, 1, '#3B1F2B');
    px(c, 93, 31 + bob, 1, 1, '#3B1F2B');
    px(c, 89, 32 + bob, 1, 1, '#FB7185');
    // リボン
    px(c, 85, 25 + bob, 3, 2, '#FACC15');

    // ラグの上でしっぽを振る猫
    const catPerk = pulseEnergy > 0.35 ? 1 : 0;
    const tailWag = reduced ? 0 : Math.round(Math.sin(t * 0.22) * 2);
    px(c, 32, 56 - catPerk, 9, 5, '#F5B971'); // 体
    px(c, 38, 52 - catPerk, 6, 5, '#F5B971'); // 頭
    px(c, 38, 50 - catPerk, 2, 2, '#F5B971'); // 耳
    px(c, 42, 50 - catPerk, 2, 2, '#F5B971');
    const catBlink = !reduced && (t % 64 < 4);
    px(c, 40, 54 - catPerk, 1, 1, catBlink ? '#F5B971' : '#3B2314');
    px(c, 42, 54 - catPerk, 1, 1, catBlink ? '#F5B971' : '#3B2314');
    px(c, 29, 54 + tailWag, 3, 2, '#E69F52'); // しっぽ
  }

  /* =========================================================
     3. ⚡ 近未来的 (futuristic)：ネオン都市・高層ビル・歩く人＆ロボ・ホバー車
     ========================================================= */
  function renderCyberCityScene(c, t, reduced) {
    // 深いサイバー夜空
    px(c, 0, 0, W, 24, '#060A18');
    px(c, 0, 24, W, 26, '#0D1530');
    px(c, 0, 50, W, 22, '#090F22');

    // 遠くのネオン満月／データリング
    px(c, 122, 7, 16, 16, '#1E1B4B');
    px(c, 124, 9, 12, 12, '#312E81');
    px(c, 124, 14, 12, 1, '#E879F9');
    px(c, 124, 17, 12, 1, '#22D3EE');

    // 高層ビル群＋光る窓
    const buildings = [
      { x: 2, w: 18, h: 42, col: '#111C38', accent: '#22D3EE' },
      { x: 22, w: 15, h: 32, col: '#152244', accent: '#E879F9' },
      { x: 40, w: 22, h: 48, col: '#0F1A36', accent: '#22D3EE' },
      { x: 66, w: 16, h: 36, col: '#18244A', accent: '#FACC15' },
      { x: 86, w: 24, h: 45, col: '#101C3A', accent: '#E879F9' },
      { x: 114, w: 18, h: 34, col: '#162348', accent: '#22D3EE' },
      { x: 135, w: 22, h: 44, col: '#0E1833', accent: '#38BDF8' }
    ];

    const neonPulse = 0.55 + pulseEnergy * 0.45 + holdGlow * 0.25;
    buildings.forEach((b, bIdx) => {
      const topY = 54 - b.h;
      px(c, b.x, topY, b.w, b.h, b.col);
      // 屋上のネオンライン（刻みで強く脈動）
      c.globalAlpha = Math.min(1, neonPulse);
      px(c, b.x, topY, b.w, 1, b.accent);
      // アンテナ
      px(c, b.x + Math.floor(b.w / 2), topY - 4, 1, 4, '#64748B');
      if (!reduced && (t + bIdx * 7) % 24 < 12) {
        px(c, b.x + Math.floor(b.w / 2), topY - 5, 1, 1, '#F43F5E');
      }
      // 窓の明かり
      for (let wy = topY + 4; wy < 50; wy += 4) {
        for (let wx = b.x + 3; wx < b.x + b.w - 3; wx += 4) {
          const lit = ((wx * 7 + wy * 13 + bIdx) % 5) !== 0;
          if (!lit) continue;
          c.globalAlpha = ((wx + wy + (reduced ? 0 : Math.floor(t / 14))) % 9 === 0) ? 0.95 : 0.45;
          px(c, wx, wy, 2, 2, (wx + wy) % 3 === 0 ? b.accent : '#93C5FD');
        }
      }
    });
    c.globalAlpha = 1;

    // 空を横切るホバー車＋光跡
    cyberActors.cars.forEach((car) => {
      if (!reduced) {
        car.x += car.dir * (car.speed + pulseEnergy * 1.4);
        if (car.dir > 0 && car.x > W + 16) car.x = -16;
        if (car.dir < 0 && car.x < -16) car.x = W + 16;
      }
      const cx = Math.floor(car.x);
      c.globalAlpha = 0.35;
      px(c, cx - car.dir * 8, car.y + 1, 8, 1, car.color);
      c.globalAlpha = 1;
      px(c, cx, car.y, 6, 2, '#E2E8F0');
      px(c, cx + (car.dir > 0 ? 5 : 0), car.y, 1, 2, car.color);
    });

    // 高架ネオン遊歩道
    px(c, 0, 54, W, 18, '#0B1328');
    c.globalAlpha = Math.min(1, 0.7 + pulseEnergy * 0.3);
    px(c, 0, 54, W, 2, '#22D3EE');
    px(c, 0, 62, W, 1, '#E879F9');
    c.globalAlpha = 1;

    // 歩く人と浮遊ロボット
    cyberActors.walkers.forEach((w, idx) => {
      if (!reduced) {
        w.x += w.dir * w.speed;
        if (w.x > W - 12) w.dir = -1;
        if (w.x < 10) w.dir = 1;
      }
      const wx = Math.floor(w.x);
      if (w.isBot) {
        const hover = reduced ? 0 : Math.round(Math.sin(t * 0.25) * 1.5);
        px(c, wx, 55 + hover, 5, 4, '#CBD5E1');
        px(c, wx + 1, 56 + hover, 3, 2, '#22D3EE');
        px(c, wx + 2, 53 + hover, 1, 2, '#E879F9');
      } else {
        const step = !reduced && ((t + idx * 5) % 10 < 5);
        px(c, wx + 1, 52, 2, 2, '#E2E8F0');
        px(c, wx, 54, 4, 4, idx === 0 ? '#38BDF8' : '#C084FC');
        px(c, wx + (step ? 0 : 1), 58, 1, 3, '#94A3B8');
        px(c, wx + (step ? 2 : 3), 58, 1, 3, '#94A3B8');
      }
    });

    // 漂う光粒
    cyberActors.sparks.forEach((sp, idx) => {
      const sy = reduced ? sp.y : (54 - ((t * 0.4 + idx * 9) % 42));
      c.globalAlpha = 0.45 + pulseEnergy * 0.4;
      px(c, sp.x, sy, 1, 1, idx % 2 === 0 ? '#22D3EE' : '#E879F9');
    });
    c.globalAlpha = 1;
  }

  /* =========================================================
     4. 🌙 予備（ダーク／その他テーマ用）：星空と街灯の静かな夜
     ========================================================= */
  function renderStarryNightScene(c, t, reduced) {
    px(c, 0, 0, W, 46, '#0B0F1A');
    px(c, 0, 46, W, 26, '#141B2D');
    for (let i = 0; i < 16; i++) {
      const sx = (i * 23 + 7) % W;
      const sy = (i * 11 + 5) % 36;
      c.globalAlpha = reduced ? 0.7 : (0.35 + 0.65 * Math.abs(Math.sin(t * 0.1 + i)));
      px(c, sx, sy, 1, 1, '#FEF08A');
    }
    c.globalAlpha = 1;
    // 街灯とレコードベンチ
    px(c, 36, 20, 2, 34, '#64748B');
    px(c, 33, 18, 8, 3, '#FDE047');
    c.globalAlpha = 0.18 + pulseEnergy * 0.15;
    px(c, 26, 21, 22, 30, '#FEF08A');
    c.globalAlpha = 1;
    px(c, 0, 54, W, 18, '#0F1524');
  }

  const SCENE_RENDERERS = {
    calm: renderForestScene,
    cute: renderCozyRoomScene,
    futuristic: renderCyberCityScene,
    night: renderStarryNightScene
  };

  function drawFrame() {
    if (!ctx) return;
    const reduced = prefersReducedMotion();
    const renderer = SCENE_RENDERERS[currentTheme] || SCENE_RENDERERS.calm;

    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    renderer(ctx, tick, reduced);
    updateAndDrawParticles(ctx);

    pulseEnergy = Math.max(0, pulseEnergy * 0.86 - 0.01);
    holdGlow = Math.max(0, holdGlow * 0.9 - 0.01);
    tick += 1;
  }

  function loop(nowMs) {
    if (!running) return;
    rafId = requestAnimationFrame(loop);

    const reduced = prefersReducedMotion();
    const interval = reduced ? 650 : FRAME_INTERVAL_MS;
    if (nowMs - lastFrameMs < interval) return;
    lastFrameMs = nowMs;
    drawFrame();
  }

  function start(themeName) {
    currentTheme = SCENE_RENDERERS[themeName] ? themeName : 'calm';
    canvas = document.getElementById('pixelSceneCanvas');
    if (!canvas) return;
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
    if (!ctx) return;

    running = true;
    pausedByHidden = false;
    lastFrameMs = 0;
    drawFrame();

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    pausedByHidden = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    particles = [];
    pulseEnergy = 0;
    holdGlow = 0;
  }

  function setTheme(themeName) {
    currentTheme = SCENE_RENDERERS[themeName] ? themeName : 'calm';
    if (running) drawFrame();
  }

  function pulse(type) {
    if (!running) return;
    if (type === 'burst') {
      pulseEnergy = 1.0;
      holdGlow = 0.6;
    } else if (type === 'hold') {
      holdGlow = 0.85;
      pulseEnergy = Math.max(pulseEnergy, 0.45);
    } else {
      pulseEnergy = Math.min(1, pulseEnergy + 0.65);
    }
    if (!prefersReducedMotion()) {
      spawnParticles(currentTheme, type || 'tap');
    } else {
      drawFrame();
    }
  }

  // タブ非表示時はRAFを停止してバッテリー節約、復帰時に再開
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (running && rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
        pausedByHidden = true;
      }
    } else if (pausedByHidden && running) {
      pausedByHidden = false;
      lastFrameMs = 0;
      rafId = requestAnimationFrame(loop);
    }
  });

  return {
    start,
    stop,
    setTheme,
    pulse,
    SCENE_RENDERERS
  };
})();
