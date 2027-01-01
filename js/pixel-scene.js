/* =========================================================
   有限ミュージック — 統合ピクセル風景＆テレビ／スクリーン投影エンジン (v23)
   正方形ドット比率・getBoundingClientRect 座標逆算・ResizeObserver 追従
   1pxアウトライン＆接地影・1.5倍拡大アクター・YouTube領域完全非遮蔽
   ========================================================= */
window.YugenPixelScene = (function () {
  const BASE_W = 176;
  const TARGET_FPS = 18;
  const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

  let W = BASE_W;
  let H = 128;

  let stageEl = null;
  let ytEl = null;
  let canvas = null;
  let ctx = null;
  let resizeObserver = null;
  let rafId = null;
  let running = false;
  let pausedByHidden = false;
  let currentTheme = 'calm';
  let lastFrameMs = 0;
  let tick = 0;

  // 座標逆算で得た YouTube スクリーン矩形（論理ピクセル座標系）
  let screenRect = null;

  // 刻みリアクション状態
  let pulseEnergy = 0;
  let holdGlow = 0;
  let particles = [];

  // テーマ別アクター状態
  const forestActors = {
    rabbitX: 30,
    rabbitDir: 1,
    rabbitHop: 0,
    squirrelX: 132,
    squirrelDir: -1,
    birdX: 16,
    birdY: 14,
    fireflies: Array.from({ length: 14 }, (_, i) => ({
      x: 10 + ((i * 27) % 156),
      y: 16 + ((i * 19) % 82),
      phase: i * 0.85
    })),
    leaves: Array.from({ length: 7 }, (_, i) => ({
      x: (i * 29 + 8) % BASE_W,
      y: (i * 15) % 90,
      speed: 0.3 + (i % 3) * 0.14
    }))
  };

  const cuteActors = {
    steam: Array.from({ length: 5 }, (_, i) => ({
      y: i * 4
    })),
    cat: {
      mode: 'walk',          // 'walk' | 'sleep' | 'jump' | 'landed'（待機時はy=0完全接地）
      x: 38,
      y: 0,
      vx: 0,
      vy: 0,
      dir: 1,
      squash: 0,
      airJumpsUsed: 0,       // 0:地上 / 1:1段目ジャンプ中 / 2:二段ジャンプ済み
      bufferedJumpUntil: 0,  // airJumpsUsed===2 の着地直前先行入力（最大100ms）
      landIdleTimer: 0,      // 着地後の静かな待機（約1.2秒でwalk/sleepへ復帰）
      modeTimer: 84,
      wakeFlashTimer: 0,
      doubleJumpFx: null,    // 二段ジャンプ発動時の足元リング＆キラキラ粒
      lastTapMs: 0,          // 短時間重複イベント抑止ガード
      homeX: 38
    }
  };

  const ROBOT_IDLE_SPEED = 0.032; // ノータップ待機時はノロノロ漂う超低速（旧0.14の約1/4.4）

  const cyberActors = {
    cars: [
      { x: 10, y: 12, speed: 1.55, color: '#22D3EE', dir: 1 },
      { x: 140, y: 24, speed: 1.25, color: '#E879F9', dir: -1 },
      { x: 74, y: 8, speed: 2.0, color: '#FACC15', dir: 1 }
    ],
    people: [
      { x: 24, dir: 1, speed: 0.34, coat: '#38BDF8' },
      { x: 132, dir: -1, speed: 0.28, coat: '#F472B6' }
    ],
    robot: {
      x: 84,
      vx: ROBOT_IDLE_SPEED,
      dir: 1,
      dashStage: 0,         // 0:待機 / 1:1段目キレ加速 / 2:2段目オーバードライブ
      boostTimer: 0,
      comboWindowTimer: 0,  // 1段目中〜減速直後の2タップ目受付窓
      bufferedDashUntil: 0, // 2段目終盤の短い先行入力（110ms）
      hopY: 0,              // 2段目ブースト時の上方向ホップ高さ（3〜5px）
      hopVy: 0,
      overdriveFx: null,    // 2段目発動時の衝撃リング＆シアンゴールド火花
      targetSpeed: ROBOT_IDLE_SPEED,
      idlePauseTimer: 0,
      lastTapMs: 0,
      trail: []
    },
    sparks: Array.from({ length: 12 }, (_, i) => ({
      x: 10 + i * 14,
      y: 28 + (i % 4) * 16,
      phase: i * 0.65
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

  // 1pxアウトライン込みのスプライト描画（左右反転対応）
  function drawSprite(c, ox, oy, rows, palette, flipX) {
    const x0 = Math.floor(ox);
    const y0 = Math.floor(oy);
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const len = row.length;
      for (let col = 0; col < len; col++) {
        const ch = row[col];
        if (ch === '.' || ch === ' ') continue;
        const color = palette[ch];
        if (!color) continue;
        const dx = flipX ? (len - 1 - col) : col;
        c.fillStyle = color;
        c.fillRect(x0 + dx, y0 + r, 1, 1);
      }
    }
  }

  function drawShadow(c, cx, cy, rw, alpha) {
    c.save();
    c.globalAlpha = typeof alpha === 'number' ? alpha : 0.38;
    px(c, cx - rw, cy, rw * 2, 2, '#07090F');
    if (rw >= 3) {
      px(c, cx - rw + 2, cy - 1, rw * 2 - 4, 1, '#07090F');
    }
    c.restore();
  }

  // ステージ実寸＆YouTube枠の座標逆算（正方形ドット維持＋1pxズレなし）
  function syncGeometry() {
    stageEl = document.getElementById('mediaStageWrap');
    ytEl = document.getElementById('ytPlayerHost');
    canvas = document.getElementById('pixelSceneCanvas');
    if (!stageEl || !canvas) return;

    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width < 10 || stageRect.height < 10) return;

    const nextW = BASE_W;
    const nextH = Math.max(96, Math.min(180, Math.round(nextW * (stageRect.height / stageRect.width))));

    if (W !== nextW || H !== nextH || canvas.width !== nextW || canvas.height !== nextH) {
      W = nextW;
      H = nextH;
      canvas.width = W;
      canvas.height = H;
      ctx = canvas.getContext('2d');
    }

    // YouTube iframe が表示されているときだけ実座標から論理矩形を逆算
    if (ytEl && ytEl.classList.contains('active')) {
      const ytRect = ytEl.getBoundingClientRect();
      if (ytRect.width >= 40 && ytRect.height >= 24) {
        const sx = Math.round(((ytRect.left - stageRect.left) / stageRect.width) * W);
        const sy = Math.round(((ytRect.top - stageRect.top) / stageRect.height) * H);
        const sw = Math.round((ytRect.width / stageRect.width) * W);
        const sh = Math.round((ytRect.height / stageRect.height) * H);
        screenRect = { sx, sy, sw, sh };
        return;
      }
    }

    // デモ音源などYouTube非表示時は中央やや上に仮想スクリーン矩形を確保
    const fallbackSw = Math.round(W * 0.56);
    const fallbackSh = Math.round(fallbackSw * 9 / 16);
    screenRect = {
      sx: Math.round((W - fallbackSw) / 2),
      sy: 14,
      sw: fallbackSw,
      sh: fallbackSh,
      isVirtual: true
    };
  }

  function isInsideScreen(x, y, pad) {
    if (!screenRect || screenRect.isVirtual) return false;
    const p = pad || 0;
    return x >= screenRect.sx - p
      && x <= screenRect.sx + screenRect.sw + p
      && y >= screenRect.sy - p
      && y <= screenRect.sy + screenRect.sh + p;
  }

  function spawnParticles(theme, type) {
    const count = theme === 'cute'
      ? (type === 'burst' ? 18 : (type === 'hold' ? 5 : 10))
      : (type === 'burst' ? 16 : (type === 'hold' ? 4 : 8));
    const paletteMap = {
      calm: ['#FFF3A1', '#A7F3A0', '#FFD166', '#FFFFFF'],
      cute: ['#FF5FA2', '#FFD166', '#FF99C8', '#FFF3A1', '#7DD3FC'],
      futuristic: ['#22D3EE', '#E879F9', '#7DD3FC', '#FDE047'],
      night: ['#FCE588', '#93C5FD', '#FFFFFF']
    };
    const colors = paletteMap[theme] || paletteMap.calm;

    const floorY = H - 22;
    for (let i = 0; i < count; i++) {
      let ox = 16 + Math.random() * (W - 32);
      let oy = floorY - Math.random() * 14;
      let vx = (Math.random() - 0.5) * (type === 'burst' ? 1.9 : 1.0);
      let vy = -(0.55 + Math.random() * (type === 'burst' ? 1.45 : 0.8));
      let kind = 'spark';

      if (theme === 'cute') {
        // 女の子・机の左右・窓の下・テレビ右脇まで従来の2〜2.5倍の広範囲から音符をふんわり散らす
        const minNoteX = screenRect ? Math.max(18, screenRect.sx + screenRect.sw - 22) : Math.floor(W * 0.42);
        const spanX = Math.max(58, (W - 8) - minNoteX);
        ox = minNoteX + Math.random() * spanX;
        oy = (H - 18) - Math.random() * Math.max(46, Math.floor(H * 0.52));
        // 画面領域内になった場合はテレビ右脇〜下部へ逃がす
        if (isInsideScreen(ox, oy, 3)) {
          oy = screenRect ? Math.min(H - 14, screenRect.sy + screenRect.sh + 8 + Math.random() * 18) : floorY;
        }
        vx = (Math.random() - 0.5) * (type === 'burst' ? 2.2 : 1.45);
        vy = -(0.45 + Math.random() * (type === 'burst' ? 1.15 : 0.72));
        kind = i % 3 === 0 ? 'note_double' : (i % 3 === 1 ? 'note' : 'spark');
      } else if (theme === 'calm') {
        ox = W * 0.5 + (Math.random() - 0.5) * 90;
        oy = floorY - Math.random() * 10;
      }

      particles.push({
        x: ox,
        y: oy,
        vx,
        vy,
        life: 1,
        decay: theme === 'cute' ? (0.024 + Math.random() * 0.018) : (0.032 + Math.random() * 0.022),
        color: colors[i % colors.length],
        kind
      });
    }
    if (particles.length > 64) {
      particles = particles.slice(particles.length - 64);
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
      // YouTube画面領域の内側には絶対に被せない
      if (isInsideScreen(p.x, p.y, 1)) continue;

      c.globalAlpha = Math.max(0.25, Math.min(1, p.life));
      if (p.kind === 'note_double') {
        // 1px黒輪郭付きの連桁音符 ♫
        px(c, p.x - 1, p.y - 1, 4, 4, '#2A1424');
        px(c, p.x + 4, p.y - 2, 4, 4, '#2A1424');
        px(c, p.x + 1, p.y - 6, 7, 3, '#2A1424');
        px(c, p.x + 1, p.y - 5, 2, 5, '#2A1424');
        px(c, p.x + 6, p.y - 6, 2, 5, '#2A1424');
        px(c, p.x, p.y, 2, 2, p.color);
        px(c, p.x + 5, p.y - 1, 2, 2, p.color);
        px(c, p.x + 1, p.y - 4, 1, 4, p.color);
        px(c, p.x + 6, p.y - 5, 1, 4, p.color);
        px(c, p.x + 1, p.y - 5, 6, 1, p.color);
      } else if (p.kind === 'note') {
        // 1px黒輪郭付きのクッキリ音符 ♪
        px(c, p.x - 1, p.y - 1, 5, 4, '#2A1424');
        px(c, p.x + 1, p.y - 5, 4, 6, '#2A1424');
        px(c, p.x, p.y, 3, 2, p.color);
        px(c, p.x + 2, p.y - 4, 1, 5, p.color);
        px(c, p.x + 2, p.y - 4, 3, 1, p.color);
      } else {
        // 1px暗輪郭付きの光粒／蛍
        const sz = p.life > 0.45 ? 2 : 1;
        px(c, p.x - 1, p.y - 1, sz + 2, sz + 2, 'rgba(8,10,16,0.65)');
        px(c, p.x, p.y, sz, sz, p.color);
      }
    }
    c.globalAlpha = 1;
  }

  /* =========================================================
     高視認性 1px アウトライン付きドットスプライト定義（従来比 約1.5倍）
     ========================================================= */
  const SPRITE_RABBIT = [
    '....KK..KK..',
    '...KWWKKWWK.',
    '...KWPKKWPK.',
    '...KWWKKWWK.',
    '..KWWWWWWK..',
    '.KWWKWWWWWK.',
    'KWWWWWWWWWWK',
    'KWWWWWWWWWWK',
    '.KWWWWWWWWK.',
    '..KKK..KKK..'
  ];
  const PAL_RABBIT = { K: '#111914', W: '#FFFDF6', P: '#F9A8D4' };

  const SPRITE_SQUIRREL = [
    '..KKK.......',
    '.KOOOK..KKK.',
    'KOOOOOKKOOOK',
    'KOOBOOKOKWOK',
    '.KOOOKOOOOOK',
    '..KOOOOOOOK.',
    '..KOOCCCCOK.',
    '...KOOOOOK..',
    '...KK..KK...'
  ];
  const PAL_SQUIRREL = { K: '#14100C', O: '#F59E42', B: '#C2591D', C: '#FDE6B8', W: '#FFFDF6' };

  const SPRITE_OWL_OPEN = [
    '..KK..KK..',
    '.KBBKKBBK.',
    'KBBBBBBBBK',
    'KBYYKBYYBK',
    'KBBBOOBBBK',
    'KBCCCCCCBK',
    'KBCCCCCCBK',
    '.KBBBBBBK.',
    '..K.KK.K..'
  ];
  const SPRITE_OWL_BLINK = [
    '..KK..KK..',
    '.KBBKKBBK.',
    'KBBBBBBBBK',
    'KBBBBBBBBK',
    'KBBBOOBBBK',
    'KBCCCCCCBK',
    'KBCCCCCCBK',
    '.KBBBBBBK.',
    '..K.KK.K..'
  ];
  const PAL_OWL = { K: '#111412', B: '#8C6244', C: '#EBD9BE', Y: '#FFE866', O: '#F59E0B' };

  const SPRITE_BIRD_UP = [
    '...KKK...',
    '..KSSSK..',
    '.KSSSSSK.',
    'KSSWSSSYK',
    '.KSSSSKK.',
    '..KKKK...'
  ];
  const SPRITE_BIRD_DOWN = [
    '.........',
    '.KKKKK...',
    'KSSWSSSYK',
    '.KSSSSSK.',
    '..KSSSK..',
    '...KKK...'
  ];
  const PAL_BIRD = { K: '#0D1724', S: '#7DD3FC', W: '#FFFFFF', Y: '#FACC15' };

  // 可愛らしいお部屋の女の子（イスに座って膝・脚・靴下・靴まで床に接地して見える姿・タップ非反応）
  const SPRITE_GIRL_SEATED_OPEN = [
    '...KKKKKKK......',
    '..KHHHHHHHK.....',
    '.KHHRRRHHHHK....',
    '.KHHHHHHHHHK....',
    '.KHHSSSSSSHK....',
    '.KHHSSKSSKHK....',
    '.KHHSPSSSSHK....',
    '.KHHSSSSSSHK....',
    '..KHHKKKKKK.....',
    '..KPPPPPPPK.....',
    '..KPPWPPPPPK....',
    '..KPPPPPPSSK....',
    '..KPPPPPPPK.....',
    '..KDDDDDDDDK....',
    '..KDDDDDDDDDK...',
    '...KKKKKKKSSK...',
    '.........KSSK...',
    '.........KWWK...',
    '.........KWWK...',
    '.........KBBBK..',
    '.........KKKKK..'
  ];
  const SPRITE_GIRL_SEATED_BLINK = [
    '...KKKKKKK......',
    '..KHHHHHHHK.....',
    '.KHHRRRHHHHK....',
    '.KHHHHHHHHHK....',
    '.KHHSSSSSSHK....',
    '.KHHSSSSSSHK....',
    '.KHHSPSSSSHK....',
    '.KHHSSSSSSHK....',
    '..KHHKKKKKK.....',
    '..KPPPPPPPK.....',
    '..KPPWPPPPPK....',
    '..KPPPPPPSSK....',
    '..KPPPPPPPK.....',
    '..KDDDDDDDDK....',
    '..KDDDDDDDDDK...',
    '...KKKKKKKSSK...',
    '.........KSSK...',
    '.........KWWK...',
    '.........KWWK...',
    '.........KBBBK..',
    '.........KKKKK..'
  ];
  const PAL_GIRL = {
    K: '#24121D',
    H: '#4E2A3B',
    R: '#FACC15',
    S: '#FFE4D6',
    P: '#FF6BA8',
    W: '#FFFFFF',
    D: '#9D4E7B',
    B: '#6B3A4E'
  };

  // 可愛らしいお部屋の猫（三角耳2つ・目・鼻・4本足・上に伸びたしっぽ・濃い1px輪郭）
  const SPRITE_CAT_IDLE_OPEN = [
    '..KK.....KK..KK.',
    '.KCCK...KCCKKCCK',
    '.KCCK...KCPKKPCK',
    '..KCCK.KCCCCCCCCK',
    '...KCCKKCCCKCCKCK',
    '...KCCCCCCCHCCCCK',
    '..KCCCCWWCCCCWWCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCWWWWWWWWCCCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCKKCCCCKKCCK.',
    '..KCCK.KKKK.KCCK.',
    '..KWWK......KWWK.',
    '..KKKK......KKKK.'
  ];
  const SPRITE_CAT_IDLE_BLINK = [
    '..KK.....KK..KK.',
    '.KCCK...KCCKKCCK',
    '.KCCK...KCPKKPCK',
    '..KCCK.KCCCCCCCCK',
    '...KCCKKCCCCCCCCK',
    '...KCCCCCCCHCCCCK',
    '..KCCCCWWCCCCWWCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCWWWWWWWWCCCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCKKCCCCKKCCK.',
    '..KCCK.KKKK.KCCK.',
    '..KWWK......KWWK.',
    '..KKKK......KKKK.'
  ];
  const SPRITE_CAT_JUMP = [
    '.KK......KK..KK.',
    'KCCK....KCCKKCCK',
    '.KCCK...KCPKKPCK',
    '..KCCK.KCCCCCCCCK',
    '...KCCKKCCCKCCKCK',
    '...KCCCCCCCHCCCCK',
    '..KCCCCWWCCCCWWCK',
    '..KCCCCCCCCCCCCCK',
    '.KCCCWWWWWWWWCCCK',
    'KCCCKCCCCCCCCKCCK',
    'KWWK..KKKKKK..KWWK',
    'KKKK..........KKKK',
    '..................',
    '..................'
  ];
  // 可愛らしい猫：トコトコ歩き2フレーム（y=0完全接地・足がパタパタ動く）
  const SPRITE_CAT_WALK_A = [
    '..KK.....KK..KK.',
    '.KCCK...KCCKKCCK',
    '.KCCK...KCPKKPCK',
    '..KCCK.KCCCCCCCCK',
    '...KCCKKCCCKCCKCK',
    '...KCCCCCCCHCCCCK',
    '..KCCCCWWCCCCWWCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCWWWWWWWWCCCK',
    '..KCCCCCCCCCCCCCK',
    '.KCCKKCCCCCCKKCCK',
    '.KCCK.KKKKKK..KCCK',
    '.KWWK.........KWWK',
    '.KKKK.........KKKK'
  ];
  const SPRITE_CAT_WALK_B = [
    '...KK....KK..KK.',
    '..KCCK..KCCKKCCK',
    '..KCCK..KCPKKPCK',
    '..KCCK.KCCCCCCCCK',
    '...KCCKKCCCKCCKCK',
    '...KCCCCCCCHCCCCK',
    '..KCCCCWWCCCCWWCK',
    '..KCCCCCCCCCCCCCK',
    '..KCCWWWWWWWWCCCK',
    '..KCCCCCCCCCCCCCK',
    '...KCCKKCCKKCCK..',
    '...KCCK.KK.KCCK..',
    '...KWWK....KWWK..',
    '...KKKK....KKKK..'
  ];
  // 可愛らしい猫：ラグの上で丸くうずくまって寝る（呼吸上下2フレーム）
  const SPRITE_CAT_SLEEP_A = [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '....KKKK.KK..KK.',
    '..KKCCCCKCCKKCCK',
    '.KCCCCCCCPKKPCKK',
    'KCCCCWWCCCCCCCCK',
    'KCCCWWWWCCKKCKCK',
    'KCCCCCCCCCCCHCCK',
    '.KCCCWWWWWWCCCK.',
    '..KKKKKKKKKKKK..'
  ];
  const SPRITE_CAT_SLEEP_B = [
    '................',
    '................',
    '................',
    '................',
    '................',
    '....KKKK........',
    '..KKCCCCKKK..KK.',
    '.KCCCCCCCCCKKCCK',
    'KCCCCCCCCCPKKPCK',
    'KCCCCWWCCCCCCCCK',
    'KCCCWWWWCCKKCKCK',
    'KCCCCCCCCCCCHCCK',
    '.KCCCWWWWWWCCCK.',
    '..KKKKKKKKKKKK..'
  ];
  const PAL_CAT = { K: '#241510', C: '#FFB85C', P: '#FFA0B8', H: '#FF6B93', W: '#FFFDF6' };

  // 近未来の浮遊ロボット（1px濃紺輪郭＋発光シアンバイザー・ブースト時発光パレット切替対応）
  const SPRITE_ROBOT = [
    '....KK....',
    '....KM....',
    '..KKKKKK..',
    '.KWWWWWWK.',
    'KWKKKKKKWK',
    'KWKCCCCKWK',
    'KWKKKKKKWK',
    '.KWWWWWWK.',
    '..KWWWWK..',
    '...KCCK...'
  ];
  const PAL_ROBOT = { K: '#081020', W: '#F1F5F9', C: '#22D3EE', M: '#E879F9' };
  const PAL_ROBOT_BOOST = { K: '#081020', W: '#FFFFFF', C: '#A5F3FC', M: '#FDE047' };

  // 近未来の歩く人（1px濃紺輪郭＋明るいネオンコート）
  const SPRITE_WALKER_A = [
    '..KKKK..',
    '.KSSSSK.',
    '..KKKK..',
    '.KCCCCK.',
    'KCCWWCCK',
    'KCCCCCCK',
    '.KCCCCK.',
    '.KK..KK.',
    'KK....KK'
  ];
  const SPRITE_WALKER_B = [
    '..KKKK..',
    '.KSSSSK.',
    '..KKKK..',
    '.KCCCCK.',
    'KCCWWCCK',
    'KCCCCCCK',
    '.KCCCCK.',
    '..KKKK..',
    '..K..K..'
  ];

  /* =========================================================
     1. 🌿 森と木 (calm)：丸太＆ツルの野外映画スクリーン＋焚き火＋大きく跳ねる動物
     ========================================================= */
  function renderForestScene(c, t, reduced) {
    const floorY = H - 28;
    // 落ち着いた深森の夕夜空（主役の白ウサギ・蛍・焚き火が映える低彩度トーン）
    px(c, 0, 0, W, Math.floor(floorY * 0.4), '#0C1713');
    px(c, 0, Math.floor(floorY * 0.4), W, Math.floor(floorY * 0.6), '#13241D');

    // 三日月と控えめな星
    px(c, W - 20, 7, 6, 6, '#FFF2B2');
    px(c, W - 18, 7, 5, 5, '#0C1713');
    [[14, 8], [38, 12], [92, 6], [134, 9], [164, 15]].forEach(([sx, sy], idx) => {
      if (isInsideScreen(sx, sy, 2)) return;
      c.globalAlpha = reduced ? 0.8 : (Math.sin(t * 0.14 + idx) > -0.2 ? 0.95 : 0.35);
      px(c, sx, sy, 1, 1, '#FFF7CC');
    });
    c.globalAlpha = 1;

    // 遠景の木々シルエット（暗く抑えて背景に徹する）
    const sway = reduced ? 0 : Math.round(Math.sin(t * 0.05));
    [4, 20, 36, 134, 150, 164].forEach((tx, idx) => {
      const th = 36 + (idx % 3) * 8;
      const ty = floorY - th;
      px(c, tx + 4, floorY - 12, 3, 14, '#0D1A14');
      px(c, tx + 1 + sway, ty + 10, 9, th - 16, '#10221A');
      px(c, tx + 2 + sway, ty + 4, 7, 8, '#142A20');
      px(c, tx + 4 + sway, ty, 3, 5, '#193528');
    });

    // 苔の地面
    px(c, 0, floorY, W, H - floorY, '#183321');
    px(c, 0, floorY, W, 2, '#254B31');
    // さりげない草花
    [[14, floorY + 18, '#FDE68A'], [54, floorY + 21, '#FCA5A5'], [122, floorY + 19, '#FDE68A'], [156, floorY + 16, '#BBF7D0']].forEach(([fx, fy, fc]) => {
      px(c, fx, fy, 2, 1, fc);
    });

    // ★ 座標逆算：丸太とツル・葉っぱの野外映画スクリーン筐体（YouTube外周のみ描画）
    if (screenRect) {
      const { sx, sy, sw, sh } = screenRect;
      // 左右の丸太支柱（地面までしっかり届く）
      const postL = sx - 5;
      const postR = sx + sw + 1;
      px(c, postL - 1, sy - 6, 6, floorY - (sy - 6) + 4, '#18100A');
      px(c, postL, sy - 5, 4, floorY - (sy - 5) + 3, '#6B4426');
      px(c, postL + 1, sy - 5, 1, floorY - (sy - 5) + 3, '#8A5B36');

      px(c, postR - 1, sy - 6, 6, floorY - (sy - 6) + 4, '#18100A');
      px(c, postR, sy - 5, 4, floorY - (sy - 5) + 3, '#6B4426');
      px(c, postR + 1, sy - 5, 1, floorY - (sy - 5) + 3, '#8A5B36');

      // 上下の丸太ビーム
      px(c, sx - 7, sy - 5, sw + 14, 5, '#18100A');
      px(c, sx - 6, sy - 4, sw + 12, 3, '#7C4F2C');
      px(c, sx - 6, sy - 4, sw + 12, 1, '#9E6A3E');

      px(c, sx - 7, sy + sh, sw + 14, 5, '#18100A');
      px(c, sx - 6, sy + sh + 1, sw + 12, 3, '#6B4426');

      // 四隅の縄結び目＋絡まるツルの葉
      [[sx - 4, sy - 4], [sx + sw + 1, sy - 4], [sx - 4, sy + sh + 1], [sx + sw + 1, sy + sh + 1]].forEach(([kx, ky]) => {
        px(c, kx, ky, 3, 3, '#C4A478');
      });
      [[sx + 10, sy - 5], [sx + 16, sy - 4], [sx + sw - 18, sy - 5], [postL - 1, sy + 16], [postR + 2, sy + 24]].forEach(([vx, vy]) => {
        px(c, vx, vy, 3, 2, '#34D399');
        px(c, vx + 1, vy + 1, 2, 1, '#10B981');
      });

      // 上部左右の吊るしランタン（刻みで温かく輝く）
      const lanGlow = 0.25 + pulseEnergy * 0.45 + holdGlow * 0.25;
      [sx - 10, sx + sw + 7].forEach((lx) => {
        const ly = sy + 2;
        px(c, lx + 1, sy - 4, 1, 6, '#3B281A');
        c.globalAlpha = Math.min(0.85, lanGlow);
        px(c, lx - 3, ly - 1, 9, 9, '#FBBF24');
        c.globalAlpha = 1;
        px(c, lx - 1, ly, 5, 6, '#1A120A');
        px(c, lx, ly + 1, 3, 4, '#F59E0B');
        px(c, lx + 1, ly + 2, 1, 2, '#FFFBEB');
      });

      // 支柱の付け根に可愛いキノコ（1px輪郭）
      [[postL - 3, floorY - 3], [postR + 3, floorY - 2]].forEach(([mx, my]) => {
        px(c, mx, my, 5, 3, '#18100A');
        px(c, mx + 1, my, 3, 2, '#EF4444');
        px(c, mx + 2, my, 1, 1, '#FFFDF6');
        px(c, mx + 2, my + 2, 1, 2, '#FDE6C4');
      });

      // 上部丸太にとまるフクロウ（大きく1px輪郭・まばたき）
      const owlBlink = !reduced && (t % 72 < 4);
      drawSprite(c, sx + 4, sy - 13, owlBlink ? SPRITE_OWL_BLINK : SPRITE_OWL_OPEN, PAL_OWL, false);

      // 仮想スクリーン時（デモ音源モード）は内側を星空フィルム風に描画
      if (screenRect.isVirtual) {
        px(c, sx, sy, sw, sh, '#101C18');
        px(c, sx + 4, sy + 4, sw - 8, sh - 8, '#162922');
      }
    }

    // 中央手前の焚き火（大きく明るい炎＋刻み連動）
    const fireX = Math.floor(W / 2);
    const fireY = H - 14;
    const fireBoost = Math.round(pulseEnergy * 4 + holdGlow * 2);
    const flicker = reduced ? 0 : (t % 6 < 3 ? 0 : 1);
    c.globalAlpha = 0.25 + pulseEnergy * 0.22;
    px(c, fireX - 12 - fireBoost, fireY - 8 - fireBoost, 24 + fireBoost * 2, 14 + fireBoost, '#F59E0B');
    c.globalAlpha = 1;
    drawShadow(c, fireX, fireY + 3, 9);
    px(c, fireX - 7, fireY, 14, 3, '#29170C');
    px(c, fireX - 6, fireY + 1, 12, 2, '#7C4D2B');
    px(c, fireX - 5, fireY - 6 - flicker - fireBoost, 10, 7 + flicker + fireBoost, '#EA580C');
    px(c, fireX - 3, fireY - 8 - fireBoost, 6, 8 + fireBoost, '#FBBF24');
    px(c, fireX - 1, fireY - 4, 2, 4, '#FFFBEB');

    // 主役1：跳ねる白いウサギ（1px輪郭＋接地影・左〜中央手前）
    if (!reduced) {
      forestActors.rabbitX += forestActors.rabbitDir * 0.42;
      if (forestActors.rabbitX > fireX - 24) forestActors.rabbitDir = -1;
      if (forestActors.rabbitX < 14) forestActors.rabbitDir = 1;
      forestActors.rabbitHop = Math.abs(Math.sin(t * 0.30)) * (3.2 + pulseEnergy * 4.5);
    }
    const rx = Math.floor(forestActors.rabbitX);
    const rBaseY = H - 11;
    drawShadow(c, rx + 6, rBaseY, 5);
    drawSprite(c, rx, rBaseY - 10 - forestActors.rabbitHop, SPRITE_RABBIT, PAL_RABBIT, forestActors.rabbitDir < 0);

    // 主役2：歩くリス（1px輪郭＋接地影・右側手前）
    if (!reduced) {
      forestActors.squirrelX += forestActors.squirrelDir * 0.34;
      if (forestActors.squirrelX > W - 24) forestActors.squirrelDir = -1;
      if (forestActors.squirrelX < fireX + 16) forestActors.squirrelDir = 1;
    }
    const sqx = Math.floor(forestActors.squirrelX);
    const sqHop = pulseEnergy > 0.25 ? Math.round(pulseEnergy * 4) : 0;
    drawShadow(c, sqx + 6, H - 11, 5);
    drawSprite(c, sqx, H - 20 - sqHop, SPRITE_SQUIRREL, PAL_SQUIRREL, forestActors.squirrelDir < 0);

    // 主役3：空を飛ぶ青い小鳥（YouTube画面より上を飛ぶ）
    if (!reduced) {
      forestActors.birdX = (forestActors.birdX + 0.65) % (W + 20);
      forestActors.birdY = 6 + Math.sin(t * 0.18) * 2.5 - pulseEnergy * 2;
    }
    const bx = Math.floor(forestActors.birdX) - 10;
    const by = Math.max(1, Math.floor(forestActors.birdY));
    if (!isInsideScreen(bx + 4, by + 3, 2)) {
      const wingUp = !reduced && (t % 8 < 4);
      drawSprite(c, bx, by, wingUp ? SPRITE_BIRD_UP : SPRITE_BIRD_DOWN, PAL_BIRD, false);
    }

    // 舞う葉っぱ＆光る蛍（YouTube画面内は避けて描画）
    forestActors.leaves.forEach((lf) => {
      if (!reduced) {
        lf.y += lf.speed;
        lf.x += Math.sin(t * 0.1 + lf.y * 0.15) * 0.4;
        if (lf.y > H - 12) { lf.y = 4; lf.x = (lf.x + 41) % W; }
      }
      if (!isInsideScreen(lf.x, lf.y, 2)) {
        px(c, lf.x, lf.y, 2, 2, '#6EE7B7');
      }
    });

    forestActors.fireflies.forEach((ff, idx) => {
      const fx = ff.x + (reduced ? 0 : Math.sin(t * 0.09 + ff.phase) * 5);
      const fy = ff.y + (reduced ? 0 : Math.cos(t * 0.08 + ff.phase) * 4);
      if (isInsideScreen(fx, fy, 2)) return;
      const glow = reduced ? 0.8 : (0.4 + 0.6 * Math.abs(Math.sin(t * 0.14 + idx)));
      c.globalAlpha = Math.min(1, glow + pulseEnergy * 0.35);
      px(c, fx, fy, 2, 2, '#FEF08A');
      if (glow > 0.7 || pulseEnergy > 0.3) {
        c.globalAlpha = 0.28;
        px(c, fx - 1, fy - 1, 4, 4, '#FDE047');
      }
    });
    c.globalAlpha = 1;
  }

  /* =========================================================
     2. 🎀 可愛らしい (cute)：レトロTV筐体＋女の子＆机＋猫＆ラグ
     ========================================================= */
  function renderCozyRoomScene(c, t, reduced) {
    const floorY = H - 30;
    // 落ち着いたくすみピンク壁紙＆温かな木床（主役の女の子・猫・TVがクッキリ映える）
    px(c, 0, 0, W, floorY, '#D9B6C5');
    for (let x = 0; x < W; x += 14) {
      px(c, x, 0, 4, floorY, '#CFA7B9');
    }
    px(c, 0, floorY - 3, W, 3, '#F2E2EA'); // 巾木
    px(c, 0, floorY, W, H - floorY, '#9E7358');
    px(c, 0, floorY, W, 2, '#7D5841');

    // 右上の小さな可愛い窓＆揺れるレースカーテン
    const winX = W - 40;
    const winY = 8;
    if (!isInsideScreen(winX + 14, winY + 14, 4)) {
      px(c, winX, winY, 32, 26, '#FFFDF9');
      px(c, winX + 2, winY + 2, 28, 12, '#6E8BC4');
      px(c, winX + 2, winY + 14, 28, 10, '#E89EB5');
      px(c, winX + 15, winY + 2, 2, 22, '#FFFDF9');
      px(c, winX + 2, winY + 13, 28, 2, '#FFFDF9');
      const sw = reduced ? 0 : Math.round(Math.sin(t * 0.08));
      px(c, winX - 1, winY, 6 + sw, 27, '#FFF3F8');
      px(c, winX + 27 - sw, winY, 6 + sw, 27, '#FFF3F8');
      px(c, winX - 2, winY - 1, 36, 2, '#C06C92');
    }

    // ふわふわ丸ラグ（下部）
    px(c, 16, H - 18, 66, 12, '#B66A8E');
    px(c, 20, H - 16, 58, 8, '#EBC5D6');

    // ★ 座標逆算：丸角パステル／木目調のレトロテレビ筐体（YouTube画面のすぐ外側）
    if (screenRect) {
      const { sx, sy, sw, sh } = screenRect;
      const rightPanelW = 10;

      // V字アンテナ2本（ステージ上端で切れない角度・長さに自動収め）
      const antBaseX = sx + Math.floor(sw * 0.48);
      const antBaseY = sy - 5;
      const antH = Math.max(4, Math.min(6, antBaseY - 2));
      for (let i = 0; i < antH; i++) {
        const dx = Math.round(i * 1.4);
        px(c, antBaseX - dx, antBaseY - i, 1, 1, '#3B2330');
        px(c, antBaseX + 2 + dx, antBaseY - i, 1, 1, '#3B2330');
      }
      const tipDx = Math.round(antH * 1.4);
      const tipY = Math.max(1, antBaseY - antH);
      px(c, antBaseX - tipDx - 1, tipY, 2, 2, '#FCE38A');
      px(c, antBaseX + 2 + tipDx, tipY, 2, 2, '#FCE38A');
      px(c, antBaseX - 2, antBaseY - 1, 6, 2, '#4E2A3B');

      // テレビ外枠（1px濃色アウトライン＋温かなパステルクリーム／木目ベゼル）
      px(c, sx - 5, sy - 5, sw + 5 + rightPanelW + 1, sh + 10, '#2B1622');
      px(c, sx - 4, sy - 4, sw + 4 + rightPanelW, sh + 8, '#E598B2'); // パステルピンク外装
      px(c, sx - 4, sy - 4, sw + 4 + rightPanelW, 2, '#FBCFE0'); // 上面ハイライト
      // 画面すぐ外側のダークベゼル
      px(c, sx - 2, sy - 2, sw + 4, sh + 4, '#3B2330');

      // 右側のレトロダイヤル＆スピーカー孔＆電源LED
      const px0 = sx + sw + 2;
      px(c, px0, sy + 2, rightPanelW - 3, sh - 4, '#C97B97');
      // チャンネルダイヤル 2つ
      px(c, px0 + 1, sy + 5, 5, 5, '#2B1622');
      px(c, px0 + 2, sy + 6, 3, 3, '#FFF5E1');
      px(c, px0 + 1, sy + 13, 5, 5, '#2B1622');
      px(c, px0 + 2, sy + 14, 3, 3, '#FFF5E1');
      // スピーカー孔ドット
      for (let gy = sy + 22; gy < sy + sh - 10; gy += 3) {
        px(c, px0 + 1, gy, 5, 1, '#52283B');
      }
      // 電源LED（刻み連動で明るく光る）
      const ledColor = pulseEnergy > 0.25 ? '#FEF08A' : '#4ADE80';
      px(c, px0 + 2, sy + sh - 7, 3, 3, '#2B1622');
      px(c, px0 + 3, sy + sh - 6, 1, 1, ledColor);

      // テレビの上の小さな観葉鉢
      const potX = sx + 4;
      const potY = sy - 11;
      px(c, potX, potY + 3, 6, 3, '#2B1622');
      px(c, potX + 1, potY + 3, 4, 2, '#F59E0B');
      px(c, potX, potY, 6, 3, '#10B981');
      px(c, potX + 2, potY - 1, 2, 2, '#6EE7B7');

      // テレビ台（ローボード）
      const standY = sy + sh + 5;
      const standH = Math.max(8, floorY - standY + 3);
      px(c, sx - 6, standY, sw + 6 + rightPanelW + 2, standH, '#2B1622');
      px(c, sx - 5, standY + 1, sw + 4 + rightPanelW + 2, standH - 2, '#8F5D40');
      px(c, sx - 5, standY + 1, sw + 4 + rightPanelW + 2, 2, '#B67F5B');
      px(c, sx + 2, standY + 4, Math.max(10, sw - 4), 2, '#5C3A26');

      if (screenRect.isVirtual) {
        px(c, sx, sy, sw, sh, '#2A1D2B');
        px(c, sx + 3, sy + 3, sw - 6, sh - 6, '#3D293E');
      }
    }

    // 右側：イスに座って膝〜脚・靴まで床に接地して見える女の子（タップ反応完全オフ）＋横のサイド机＆湯気マグ
    const groundY = H - 5;
    const chairX = W - 40;
    const deskX = W - 21;
    const deskY = groundY - 14;

    // イス（背もたれ・座面・床まで届く脚）
    drawShadow(c, chairX + 7, groundY, 7, 0.3);
    px(c, chairX, groundY - 19, 3, 19, '#2B1622'); // 背もたれ＆後脚アウトライン
    px(c, chairX + 1, groundY - 18, 1, 18, '#B87B56');
    px(c, chairX + 1, groundY - 9, 13, 3, '#2B1622'); // 座面
    px(c, chairX + 2, groundY - 8, 11, 1, '#E89AB8');
    px(c, chairX + 11, groundY - 7, 3, 7, '#2B1622'); // 前脚
    px(c, chairX + 12, groundY - 6, 1, 6, '#B87B56');

    // 女の子（イスに静かに座る固定姿・まばたきのみ・タップ／ホールド／バーストで一切動かさない）
    const girlBlink = !reduced && (t % 84 < 3);
    drawSprite(
      c,
      chairX + 1,
      groundY - 21,
      girlBlink ? SPRITE_GIRL_SEATED_BLINK : SPRITE_GIRL_SEATED_OPEN,
      PAL_GIRL,
      false
    );

    // サイド机（女の子のすぐ横・足を塞がない位置、床に接地）
    px(c, deskX, deskY, 17, 4, '#2B1622');
    px(c, deskX + 1, deskY + 1, 15, 2, '#D9A077');
    px(c, deskX + 2, deskY + 4, 3, groundY - (deskY + 4), '#2B1622');
    px(c, deskX + 3, deskY + 4, 1, groundY - (deskY + 4), '#A66F4C');
    px(c, deskX + 12, deskY + 4, 3, groundY - (deskY + 4), '#2B1622');
    px(c, deskX + 13, deskY + 4, 1, groundY - (deskY + 4), '#A66F4C');

    // 湯気の立つマグカップ
    const mugX = deskX + 5;
    const mugY = deskY - 5;
    px(c, mugX - 1, mugY - 1, 7, 6, '#2B1622');
    px(c, mugX, mugY, 5, 4, '#FFFFFF');
    px(c, mugX + 5, mugY + 1, 1, 2, '#FFFFFF');
    cuteActors.steam.forEach((st, idx) => {
      const syOff = reduced ? (idx * 3) : ((st.y + t * 0.22) % 12);
      c.globalAlpha = 0.68;
      px(c, mugX + 1 + Math.round(Math.sin(t * 0.14 + idx)), mugY - 2 - syOff, 2, 1, '#FFFFFF');
    });
    c.globalAlpha = 1;

    // 左の猫（v28）：1タップ＝ちょうど1回ジャンプ、空中タップ＝キレのある二段ジャンプ（自動2回目ジャンプ完全廃止）
    const cat = cuteActors.cat;
    const catMinX = 10;
    const catMaxX = Math.max(50, chairX - 24);
    const rugMinX = 20;
    const rugMaxX = Math.min(catMaxX, 64);
    const catGroundY = H - 6;
    const maxJumpH = (screenRect && !screenRect.isVirtual)
      ? Math.max(10, (catGroundY - 14) - (screenRect.sy + screenRect.sh + 3))
      : 28;

    if (cat.wakeFlashTimer > 0) cat.wakeFlashTimer -= 1;
    if (cat.doubleJumpFx) {
      cat.doubleJumpFx.life -= 1;
      if (cat.doubleJumpFx.life <= 0) cat.doubleJumpFx = null;
    }

    if (!reduced) {
      if (cat.squash > 0) cat.squash -= 1;

      if (cat.mode === 'jump') {
        // 放物線物理更新（YouTube画面領域には絶対に重ねない）
        if (cat.y > 0 || cat.vy < 0) {
          cat.x += cat.vx;
          cat.y -= cat.vy;
          cat.vy += 0.62; // メリハリのある重力
          if (cat.y > maxJumpH) {
            cat.y = maxJumpH;
            cat.vy = Math.max(0.25, cat.vy);
          }
          if (cat.x <= catMinX) {
            cat.x = catMinX;
            cat.dir = 1;
            cat.vx = Math.abs(cat.vx);
          } else if (cat.x >= catMaxX) {
            cat.x = catMaxX;
            cat.dir = -1;
            cat.vx = -Math.abs(cat.vx);
          }

          // 着地判定：自動再ジャンプは一切せず、1px潰れて着地待機へ（100ms先行入力がある場合のみ次1回を発動）
          if (cat.y <= 0) {
            cat.y = 0;
            cat.vy = 0;
            cat.vx = 0;
            cat.squash = 2; // 着地時の1px潰れ
            cat.airJumpsUsed = 0;

            const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            if (cat.bufferedJumpUntil > nowMs) {
              cat.bufferedJumpUntil = 0;
              if (cat.x > catMaxX - 12) cat.dir = -1;
              else if (cat.x < catMinX + 12) cat.dir = 1;
              else if (Math.random() < 0.38) cat.dir *= -1;
              cat.airJumpsUsed = 1;
              cat.vx = cat.dir * (1.85 + Math.random() * 0.55);
              cat.vy = -(4.15 + Math.random() * 0.55);
            } else {
              cat.bufferedJumpUntil = 0;
              cat.mode = 'landed';
              cat.landIdleTimer = 22; // 約1.2秒（18fps × 22f）静かに着地待機→walk/sleepへ
            }
          }
        } else {
          // 地上なら即座に着地待機へ戻す
          cat.y = 0;
          cat.vy = 0;
          cat.vx = 0;
          cat.airJumpsUsed = 0;
          cat.bufferedJumpUntil = 0;
          cat.mode = 'landed';
          cat.landIdleTimer = 22;
        }
      } else if (cat.mode === 'landed') {
        // 着地後の静かな待機（y=0完全接地・約1.2秒タップが無ければ穏やかなwalk/sleepへ戻る）
        cat.y = 0;
        cat.vy = 0;
        cat.vx = 0;
        cat.airJumpsUsed = 0;
        cat.landIdleTimer -= 1;
        if (cat.landIdleTimer <= 0) {
          const onRug = cat.x >= rugMinX && cat.x <= rugMaxX;
          cat.mode = (onRug && Math.random() < 0.45) ? 'sleep' : 'walk';
          cat.modeTimer = cat.mode === 'sleep'
            ? (95 + Math.floor(Math.random() * 40))
            : (76 + Math.floor(Math.random() * 38));
        }
      } else if (cat.mode === 'sleep') {
        // 寝ている状態：y=0完全固定・移動ゼロ・数秒後に穏やかにwalkへ
        cat.y = 0;
        cat.vy = 0;
        cat.vx = 0;
        cat.airJumpsUsed = 0;
        cat.modeTimer -= 1;
        if (cat.modeTimer <= 0) {
          cat.mode = 'walk';
          cat.dir = cat.x > (rugMinX + rugMaxX) / 2 ? -1 : 1;
          cat.modeTimer = 76 + Math.floor(Math.random() * 36);
        }
      } else {
        // walk状態（トコトコ歩く）：y=0完全固定で低い一定速度の左右移動
        cat.mode = 'walk';
        cat.y = 0;
        cat.vy = 0;
        cat.airJumpsUsed = 0;
        const walkSpeed = 0.28;
        cat.x += cat.dir * walkSpeed;
        if (cat.x <= catMinX) {
          cat.x = catMinX;
          cat.dir = 1;
        } else if (cat.x >= catMaxX) {
          cat.x = catMaxX;
          cat.dir = -1;
        }

        cat.modeTimer -= 1;
        if (cat.modeTimer <= 0) {
          if (cat.x >= rugMinX && cat.x <= rugMaxX) {
            cat.mode = 'sleep';
            cat.vx = 0;
            cat.modeTimer = 96 + Math.floor(Math.random() * 42);
          } else {
            // ラグの外にいたらラグ方向へ穏やかに向かってから寝る
            cat.dir = cat.x < cat.homeX ? 1 : -1;
          }
        }
      }
    } else {
      // reduced-motion時は常に地上固定
      cat.y = 0;
      cat.vy = 0;
      cat.vx = 0;
      cat.airJumpsUsed = 0;
      cat.bufferedJumpUntil = 0;
      if (cat.mode === 'jump' || cat.mode === 'landed') cat.mode = 'walk';
    }

    const cx = Math.floor(cat.x);
    const jumpH = cat.mode === 'jump' ? Math.max(0, Math.round(cat.y)) : 0;
    const shadowW = cat.mode === 'sleep'
      ? 8
      : Math.max(3, Math.round(7 - jumpH * 0.22));
    const shadowAlpha = Math.max(0.12, 0.38 - jumpH * 0.014);
    drawShadow(c, cx + 8, catGroundY, shadowW, shadowAlpha);

    let catSprite = SPRITE_CAT_IDLE_OPEN;
    if (cat.mode === 'jump' && jumpH > 1) {
      catSprite = SPRITE_CAT_JUMP;
    } else if (cat.mode === 'sleep') {
      const breathe = !reduced && (Math.floor(t / 18) % 2 === 1);
      catSprite = breathe ? SPRITE_CAT_SLEEP_B : SPRITE_CAT_SLEEP_A;
    } else if (!reduced && cat.mode === 'walk') {
      catSprite = (Math.floor(t / 5) % 2 === 0) ? SPRITE_CAT_WALK_A : SPRITE_CAT_WALK_B;
    } else {
      const catBlink = !reduced && (t % 70 < 4);
      catSprite = catBlink ? SPRITE_CAT_IDLE_BLINK : SPRITE_CAT_IDLE_OPEN;
    }
    const squashOffsetY = cat.squash > 0 && jumpH === 0 ? 1 : 0;
    drawSprite(c, cx, catGroundY - 14 - jumpH + squashOffsetY, catSprite, PAL_CAT, cat.dir < 0);

    // 二段ジャンプ／バースト発動時の足元リング＆キラキラ粒（2〜4ドット・YouTube画面外のみ描画）
    if (cat.doubleJumpFx && !reduced) {
      const fx = cat.doubleJumpFx;
      const p = 1 - fx.life / 9;
      const spread = Math.round(3 + p * 6);
      const fy = Math.floor(fx.y + p * 2);
      const fcx = Math.floor(fx.x);
      c.globalAlpha = Math.max(0.15, (fx.life / 9) * 0.95);
      if (!isInsideScreen(fcx - spread, fy, 2)) px(c, fcx - spread, fy, 2, 1, '#FFFFFF');
      if (!isInsideScreen(fcx + spread - 1, fy, 2)) px(c, fcx + spread - 1, fy, 2, 1, '#FEF08A');
      if (!isInsideScreen(fcx - 1, fy + 1, 2)) px(c, fcx - 1, fy + 1, 3, 1, '#FF6BA8');
      if (!isInsideScreen(fcx - Math.round(spread * 0.6), fy - 2, 2)) px(c, fcx - Math.round(spread * 0.6), fy - 2, 1, 1, '#7DD3FC');
      if (!isInsideScreen(fcx + Math.round(spread * 0.6), fy - 2, 2)) px(c, fcx + Math.round(spread * 0.6), fy - 2, 1, 1, '#FFFFFF');
      c.globalAlpha = 1;
    }

    // 睡眠中：控えめな小さな「z」ドットが1つゆっくり浮かんで消える
    if (cat.mode === 'sleep' && !reduced) {
      const zCycle = t % 44;
      if (zCycle < 30) {
        const zp = zCycle / 30;
        const zx = cx + (cat.dir < 0 ? 2 : 12) + Math.round(Math.sin(zp * Math.PI) * 1.5);
        const zy = catGroundY - 10 - Math.round(zp * 7);
        if (!isInsideScreen(zx, zy, 2)) {
          c.globalAlpha = Math.sin(zp * Math.PI) * 0.78;
          px(c, zx, zy, 3, 1, '#FFFDF6');
          px(c, zx + 1, zy + 1, 1, 1, '#FDE68A');
          px(c, zx, zy + 2, 3, 1, '#FFFDF6');
          c.globalAlpha = 1;
        }
      }
    }

    // タップで目覚め／ジャンプ開始した瞬間の小さな「！」輝き粒
    if (cat.wakeFlashTimer > 0) {
      const wx = cx + 7;
      const wy = catGroundY - 18 - jumpH;
      if (!isInsideScreen(wx, wy, 2)) {
        c.globalAlpha = Math.min(1, cat.wakeFlashTimer / 6);
        px(c, wx, wy, 1, 3, '#FEF08A');
        px(c, wx, wy + 4, 1, 1, '#FF6BA8');
        px(c, wx - 3, wy + 1, 1, 1, '#FFFFFF');
        px(c, wx + 3, wy + 1, 1, 1, '#FFFFFF');
        c.globalAlpha = 1;
      }
    }
  }

  /* =========================================================
     3. ⚡ 近未来的 (futuristic)：ビル壁面LEDビジョン＋ホバー車＋人＆ロボット
     ========================================================= */
  function renderCyberCityScene(c, t, reduced) {
    const walkY = H - 22;
    // 深いサイバー夜空（低彩度でネオン・アクターを際立たせる）
    px(c, 0, 0, W, Math.floor(walkY * 0.45), '#040712');
    px(c, 0, Math.floor(walkY * 0.45), W, Math.floor(walkY * 0.55), '#0A1024');

    // 背景の遠景ビル群（暗め）
    [
      { x: 2, w: 20, h: 74, col: '#0E1730' },
      { x: 24, w: 16, h: 52, col: '#121D3A' },
      { x: 136, w: 18, h: 60, col: '#111C38' },
      { x: 156, w: 18, h: 78, col: '#0C142B' }
    ].forEach((b, bIdx) => {
      const topY = walkY - b.h;
      px(c, b.x, topY, b.w, b.h, b.col);
      for (let wy = topY + 6; wy < walkY - 4; wy += 6) {
        for (let wx = b.x + 3; wx < b.x + b.w - 3; wx += 5) {
          if ((wx + wy + bIdx) % 3 === 0) continue;
          c.globalAlpha = 0.35;
          px(c, wx, wy, 2, 2, (wx + wy) % 2 === 0 ? '#38BDF8' : '#C084FC');
        }
      }
    });
    c.globalAlpha = 1;

    // ★ 座標逆算：高層ビル壁面の大型ネオンLEDビジョン筐体
    if (screenRect) {
      const { sx, sy, sw, sh } = screenRect;
      // 背後のメイン高層ビル壁面
      px(c, sx - 8, Math.max(0, sy - 8), sw + 16, walkY - Math.max(0, sy - 8), '#0B1328');
      px(c, sx - 7, Math.max(0, sy - 7), sw + 14, walkY - Math.max(0, sy - 7), '#121E3D');

      // ダークメタリック外枠
      px(c, sx - 4, sy - 4, sw + 8, sh + 8, '#050812');
      px(c, sx - 3, sy - 3, sw + 6, sh + 6, '#263554');
      px(c, sx - 1, sy - 1, sw + 2, sh + 2, '#070B16');

      // 四隅のシアン／マゼンタ発光LEDブラケット（刻みで鮮やかに脈動）
      const ledAlpha = Math.min(1, 0.72 + pulseEnergy * 0.28 + holdGlow * 0.2);
      c.globalAlpha = ledAlpha;
      const bLen = 8;
      // 左上・右下：シアン
      px(c, sx - 4, sy - 4, bLen, 2, '#22D3EE');
      px(c, sx - 4, sy - 4, 2, bLen, '#22D3EE');
      px(c, sx + sw + 4 - bLen, sy + sh + 2, bLen, 2, '#22D3EE');
      px(c, sx + sw + 2, sy + sh + 4 - bLen, 2, bLen, '#22D3EE');
      // 右上・左下：マゼンタ
      px(c, sx + sw + 4 - bLen, sy - 4, bLen, 2, '#E879F9');
      px(c, sx + sw + 2, sy - 4, 2, bLen, '#E879F9');
      px(c, sx - 4, sy + sh + 2, bLen, 2, '#E879F9');
      px(c, sx - 4, sy + sh + 4 - bLen, 2, bLen, '#E879F9');
      c.globalAlpha = 1;

      // 屋上アンテナ＋点滅ビーコン
      px(c, sx + 8, sy - 11, 1, 7, '#64748B');
      px(c, sx + sw - 10, sy - 13, 1, 9, '#64748B');
      if (!reduced && (t % 20 < 10)) {
        px(c, sx + 8, sy - 12, 2, 2, '#F43F5E');
        px(c, sx + sw - 10, sy - 14, 2, 2, '#22D3EE');
      }

      // 下部の鉄骨トラス構造
      const trussY = sy + sh + 4;
      const trussH = Math.max(4, walkY - trussY);
      px(c, sx + 6, trussY, 2, trussH, '#334155');
      px(c, sx + sw - 8, trussY, 2, trussH, '#334155');
      for (let ty = trussY + 2; ty < walkY - 2; ty += 5) {
        px(c, sx + 8, ty, sw - 16, 1, '#1E293B');
      }

      if (screenRect.isVirtual) {
        px(c, sx, sy, sw, sh, '#070E20');
        px(c, sx + 3, sy + 3, sw - 6, sh - 6, '#0E1C3D');
      }
    }

    // 空を横切るネオンホバー車（YouTube画面より上・外を疾走）
    cyberActors.cars.forEach((car) => {
      if (!reduced) {
        car.x += car.dir * (car.speed + pulseEnergy * 1.6);
        if (car.dir > 0 && car.x > W + 18) car.x = -18;
        if (car.dir < 0 && car.x < -18) car.x = W + 18;
      }
      const cx = Math.floor(car.x);
      if (isInsideScreen(cx + 5, car.y + 2, 3)) return;
      c.globalAlpha = 0.45;
      px(c, cx - car.dir * 12, car.y + 2, 12, 2, car.color);
      c.globalAlpha = 1;
      px(c, cx - 1, car.y - 1, 12, 6, '#050812'); // 1px輪郭
      px(c, cx, car.y, 10, 4, '#E2E8F0');
      px(c, cx + 2, car.y + 1, 6, 2, '#1E293B');
      px(c, cx + (car.dir > 0 ? 9 : 0), car.y + 1, 2, 2, car.color);
    });

    // 高架ネオン遊歩道
    px(c, 0, walkY, W, H - walkY, '#0A1226');
    c.globalAlpha = Math.min(1, 0.78 + pulseEnergy * 0.22);
    px(c, 0, walkY, W, 2, '#22D3EE');
    px(c, 0, walkY + 12, W, 1, '#E879F9');
    c.globalAlpha = 1;

    // 1) 奥レイヤー：遊歩道を歩く2人の人物
    const groundY = H - 5;
    cyberActors.people.forEach((p, idx) => {
      if (!reduced) {
        p.x += p.dir * p.speed;
        if (p.x > W - 18) p.dir = -1;
        if (p.x < 10) p.dir = 1;
      }
      const wx = Math.floor(p.x);
      const stepA = !reduced && ((t + idx * 6) % 10 < 5);
      drawShadow(c, wx + 4, groundY - 2, 4, 0.34);
      drawSprite(
        c,
        wx,
        groundY - 11,
        stepA ? SPRITE_WALKER_A : SPRITE_WALKER_B,
        { K: '#050812', S: '#FFE4D6', C: p.coat, W: '#F8FAFC' },
        p.dir < 0
      );
    });

    // 2) 手前レイヤー：ノータップ時はノロノロ待機 → 1タップ目で短いキレ加速(0.45s) → 2タップ目で二段ジャンプ風オーバードライブ(0.58s)
    const bot = cyberActors.robot;
    const botMinX = 8;
    const botMaxX = W - 20;
    const isBoosted = bot.boostTimer > 0;

    if (bot.overdriveFx) {
      bot.overdriveFx.life -= 1;
      if (bot.overdriveFx.life <= 0) bot.overdriveFx = null;
    }

    if (!reduced) {
      if (bot.comboWindowTimer > 0) bot.comboWindowTimer -= 1;

      // 2段目ホップ（約4.8px フワッと跳ね上がる二段ジャンプ感）
      if (bot.hopY > 0 || bot.hopVy < 0) {
        bot.hopY -= bot.hopVy;
        bot.hopVy += 0.52;
        if (bot.hopY <= 0) {
          bot.hopY = 0;
          bot.hopVy = 0;
        }
      }

      if (bot.boostTimer > 0) {
        bot.boostTimer -= 1;
        bot.idlePauseTimer = 0;
      } else if (bot.dashStage > 0) {
        // 18fps基準で1段目 約0.44秒(8f)・2段目 約0.56秒(10f)でキレよく待機速度へ戻す
        const decay = 0.62;
        bot.targetSpeed = ROBOT_IDLE_SPEED + (bot.targetSpeed - ROBOT_IDLE_SPEED) * decay;
        if (bot.targetSpeed < ROBOT_IDLE_SPEED + 0.14 && bot.hopY === 0) {
          bot.targetSpeed = ROBOT_IDLE_SPEED;
          const prevStage = bot.dashStage;
          bot.dashStage = 0;
          // 2段目終盤の短い先行入力(110ms)があれば滑らかに次の1段目を発動
          const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
          if (prevStage >= 2 && bot.bufferedDashUntil > nowMs) {
            bot.bufferedDashUntil = 0;
            bot.dashStage = 1;
            bot.boostTimer = 2;
            bot.comboWindowTimer = 10;
            bot.targetSpeed = 1.95;
            bot.vx = bot.dir * 1.65;
            bot.idlePauseTimer = 0;
          } else {
            bot.bufferedDashUntil = 0;
          }
        }
      } else {
        bot.targetSpeed = ROBOT_IDLE_SPEED;
      }

      // 端付近で折り返し
      if (bot.x >= botMaxX && bot.dir > 0) {
        bot.dir = -1;
      } else if (bot.x <= botMinX && bot.dir < 0) {
        bot.dir = 1;
      }

      // 完全待機中はときどき1〜2秒ゆっくりホバー停止して静けさを演出（v33維持）
      let effectiveSpeed = bot.targetSpeed;
      if (bot.dashStage === 0 && !isBoosted) {
        if (bot.idlePauseTimer > 0) {
          bot.idlePauseTimer -= 1;
          effectiveSpeed = 0;
        } else if ((t % 90) === 45) {
          bot.idlePauseTimer = 26; // 約1.4秒の静かなホバー停止
          effectiveSpeed = 0;
        }
      }

      const desiredVx = bot.dir * effectiveSpeed;
      const lerpRate = bot.dashStage >= 2 ? 0.45 : (bot.dashStage === 1 ? 0.36 : 0.24);
      bot.vx += (desiredVx - bot.vx) * lerpRate;
      bot.x = Math.max(botMinX, Math.min(botMaxX, bot.x + bot.vx));

      // 光跡：待機中は0粒、1段目は最大2粒、2段目オーバードライブは4〜5粒
      const trailLimit = bot.dashStage >= 2 ? 5 : (bot.dashStage === 1 ? 2 : 0);
      if (trailLimit > 0 && Math.abs(bot.vx) > 0.28) {
        bot.trail.unshift({ x: bot.x, yOff: Math.round(bot.hopY), dir: bot.dir, stage: bot.dashStage });
        while (bot.trail.length > trailLimit) bot.trail.pop();
      } else if (bot.trail.length > 0) {
        bot.trail.pop();
      }
    } else {
      bot.hopY = 0;
      bot.hopVy = 0;
      bot.dashStage = 0;
      bot.trail = [];
    }

    const bx = Math.floor(bot.x);
    const isStage2 = !reduced && bot.dashStage >= 2;
    const isStage1 = !reduced && bot.dashStage === 1;
    const isFast = isStage1 || isStage2;
    const hover = reduced ? 0 : Math.round(Math.sin(t * (isFast ? 0.42 : 0.09)) * (isFast ? 1.6 : 0.85));
    const hopPx = reduced ? 0 : Math.round(bot.hopY);
    const botY = groundY - 12 - hover - hopPx;

    // 2段目発動時の足元／背面の衝撃リング＆5粒のシアンゴールド火花
    if (bot.overdriveFx && !reduced) {
      const fx = bot.overdriveFx;
      const p = 1 - fx.life / 9;
      const ringR = Math.round(3 + p * 7);
      const rx = Math.floor(fx.x);
      const ry = Math.floor(fx.y);
      c.globalAlpha = Math.max(0.15, (fx.life / 9) * 0.92);
      if (!isInsideScreen(rx - ringR, ry, 2)) px(c, rx - ringR, ry, 2, 1, '#22D3EE');
      if (!isInsideScreen(rx + ringR - 1, ry, 2)) px(c, rx + ringR - 1, ry, 2, 1, '#22D3EE');
      if (!isInsideScreen(rx - 1, ry - Math.round(ringR * 0.55), 2)) px(c, rx - 1, ry - Math.round(ringR * 0.55), 3, 1, '#FDE047');
      if (!isInsideScreen(rx - 1, ry + Math.round(ringR * 0.45), 2)) px(c, rx - 1, ry + Math.round(ringR * 0.45), 3, 1, '#E879F9');
      fx.sparks.forEach((sp) => {
        const sx = Math.floor(rx + sp.dx * p);
        const sy = Math.floor(ry + sp.dy * p);
        if (!isInsideScreen(sx, sy, 2)) {
          px(c, sx, sy, sp.sz, sp.sz, sp.col);
        }
      });
      c.globalAlpha = 1;
    }

    // 光跡描画（1段目：控えめ2粒、2段目：鮮やか4〜5粒＋ゴールド混色）
    const trailDenom = Math.max(2, bot.trail.length + 1);
    bot.trail.forEach((tr, idx) => {
      const fade = (bot.trail.length - idx) / trailDenom;
      const tailX = Math.floor(tr.x) + (tr.dir > 0 ? -3 - idx * 3 : 10 + idx * 3);
      const tailY = groundY - 12 - hover - (tr.yOff || 0);
      c.globalAlpha = fade * (tr.stage >= 2 ? 0.90 : 0.62);
      px(c, tailX, tailY + 5, tr.stage >= 2 ? 4 : 3, 2, tr.stage >= 2 && idx === 0 ? '#FDE047' : '#22D3EE');
      px(c, tailX + (tr.dir > 0 ? -1 : 2), tailY + 8, 2, 1, idx % 2 === 0 ? '#E879F9' : '#7DD3FC');
    });
    c.globalAlpha = 1;

    // 影（2段目ホップで軽く縮小・薄化）
    const botShadowW = isStage2 ? Math.max(3, 5 - Math.round(hopPx * 0.35)) : (isStage1 ? 6 : 5);
    const botShadowAlpha = isStage2 ? Math.max(0.22, 0.42 - hopPx * 0.03) : 0.42;
    drawShadow(c, bx + 5, groundY, botShadowW, botShadowAlpha);

    // 1段目：控えめ発光 / 2段目：強いシアンゴールド発光
    if (isStage2) {
      c.globalAlpha = 0.52;
      px(c, bx + 1, botY - 3, 8, 5, '#FDE047');
      px(c, bx, botY + 3, 10, 6, '#22D3EE');
      c.globalAlpha = 1;
    } else if (isStage1) {
      c.globalAlpha = 0.24;
      px(c, bx + 2, botY - 2, 6, 3, '#FDE047');
      px(c, bx + 1, botY + 4, 8, 4, '#22D3EE');
      c.globalAlpha = 1;
    }
    const leanX = isFast ? (bot.vx >= 0 ? 1 : -1) : 0;
    const activePal = isFast ? PAL_ROBOT_BOOST : PAL_ROBOT;
    // 上半身のみ1px前傾描画（待機時は0px）
    drawSprite(c, bx + leanX, botY, SPRITE_ROBOT.slice(0, 6), activePal, bot.dir < 0);
    drawSprite(c, bx, botY + 6, SPRITE_ROBOT.slice(6), activePal, bot.dir < 0);

    // 漂う光粒
    cyberActors.sparks.forEach((sp, idx) => {
      const sy = reduced ? sp.y : (walkY - 2 - ((t * 0.45 + idx * 11) % (walkY - 10)));
      if (isInsideScreen(sp.x, sy, 2)) return;
      c.globalAlpha = 0.55 + pulseEnergy * 0.4;
      px(c, sp.x, sy, 2, 2, idx % 2 === 0 ? '#22D3EE' : '#E879F9');
    });
    c.globalAlpha = 1;
  }

  /* =========================================================
     4. 🌙 その他テーマ用 (night)：真鍮フレームの静かな屋外スクリーン
     ========================================================= */
  function renderStarryNightScene(c, t, reduced) {
    const floorY = H - 24;
    px(c, 0, 0, W, floorY, '#080C17');
    px(c, 0, floorY, W, H - floorY, '#111829');
    for (let i = 0; i < 18; i++) {
      const sx = (i * 23 + 7) % W;
      const sy = (i * 13 + 5) % (floorY - 8);
      if (isInsideScreen(sx, sy, 2)) continue;
      c.globalAlpha = reduced ? 0.75 : (0.35 + 0.65 * Math.abs(Math.sin(t * 0.1 + i)));
      px(c, sx, sy, 1, 1, '#FEF08A');
    }
    c.globalAlpha = 1;

    if (screenRect) {
      const { sx, sy, sw, sh } = screenRect;
      px(c, sx - 4, sy - 4, sw + 8, sh + 8, '#1A1308');
      px(c, sx - 3, sy - 3, sw + 6, sh + 6, '#C89B3C');
      px(c, sx - 1, sy - 1, sw + 2, sh + 2, '#0A0D16');
      // 足元ライト
      [sx + 6, sx + sw - 10].forEach((lx) => {
        px(c, lx, floorY - 3, 4, 3, '#F4D57A');
      });
    }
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

    pulseEnergy = Math.max(0, pulseEnergy * 0.85 - 0.01);
    holdGlow = Math.max(0, holdGlow * 0.88 - 0.01);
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

  function attachObservers() {
    detachObservers();
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        if (!running) return;
        syncGeometry();
        drawFrame();
      });
      if (stageEl) resizeObserver.observe(stageEl);
      if (ytEl) resizeObserver.observe(ytEl);
    }
    window.addEventListener('resize', handleWindowResize, { passive: true });
    window.addEventListener('orientationchange', handleWindowResize, { passive: true });
  }

  function detachObservers() {
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch (_) {}
      resizeObserver = null;
    }
    window.removeEventListener('resize', handleWindowResize);
    window.removeEventListener('orientationchange', handleWindowResize);
  }

  function handleWindowResize() {
    if (!running) return;
    syncGeometry();
    drawFrame();
  }

  function resetCuteCatIdle() {
    cuteActors.cat.mode = 'walk';
    cuteActors.cat.airJumpsUsed = 0;
    cuteActors.cat.bufferedJumpUntil = 0;
    cuteActors.cat.landIdleTimer = 0;
    cuteActors.cat.modeTimer = 84;
    cuteActors.cat.wakeFlashTimer = 0;
    cuteActors.cat.doubleJumpFx = null;
    cuteActors.cat.lastTapMs = 0;
    cuteActors.cat.y = 0;
    cuteActors.cat.vx = 0;
    cuteActors.cat.vy = 0;
    cuteActors.cat.squash = 0;
  }

  function resetCyberRobotIdle() {
    const bot = cyberActors.robot;
    bot.dashStage = 0;
    bot.boostTimer = 0;
    bot.comboWindowTimer = 0;
    bot.bufferedDashUntil = 0;
    bot.hopY = 0;
    bot.hopVy = 0;
    bot.overdriveFx = null;
    bot.idlePauseTimer = 0;
    bot.lastTapMs = 0;
    bot.targetSpeed = ROBOT_IDLE_SPEED;
    bot.vx = bot.dir * ROBOT_IDLE_SPEED;
    bot.trail = [];
  }

  function spawnRobotOverdriveFx(bot) {
    const backDir = bot.dir > 0 ? -1 : 1;
    bot.overdriveFx = {
      x: bot.x + 5,
      y: H - 12,
      life: 9,
      sparks: [
        { dx: backDir * 12, dy: -6, sz: 2, col: '#FDE047' },
        { dx: backDir * 14, dy: 2,  sz: 2, col: '#22D3EE' },
        { dx: backDir * 9,  dy: -10, sz: 1, col: '#FFFFFF' },
        { dx: -backDir * 7, dy: -7, sz: 1, col: '#E879F9' },
        { dx: backDir * 6,  dy: 6,  sz: 1, col: '#7DD3FC' }
      ]
    };
  }

  function start(themeName) {
    currentTheme = SCENE_RENDERERS[themeName] ? themeName : 'calm';
    // 再生開始・再表示時は猫・ロボットを落ち着いた待機状態へ初期化
    resetCuteCatIdle();
    resetCyberRobotIdle();
    syncGeometry();
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    if (!ctx) return;

    running = true;
    pausedByHidden = false;
    lastFrameMs = 0;
    attachObservers();
    drawFrame();

    // 初回レイアウト確定直後に1フレーム遅れて座標を再計測（1pxズレ防止）
    requestAnimationFrame(() => {
      if (!running) return;
      syncGeometry();
      drawFrame();
    });

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    pausedByHidden = false;
    detachObservers();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    particles = [];
    pulseEnergy = 0;
    holdGlow = 0;
    resetCuteCatIdle();
    resetCyberRobotIdle();
  }

  function setTheme(themeName) {
    currentTheme = SCENE_RENDERERS[themeName] ? themeName : 'calm';
    if (running) {
      syncGeometry();
      drawFrame();
    }
  }

  function refreshLayout() {
    if (!running) return;
    syncGeometry();
    drawFrame();
  }

  function pulse(type) {
    if (!running) return;
    if (type === 'burst') {
      pulseEnergy = 1.0;
      holdGlow = 0.7;
    } else if (type === 'hold') {
      holdGlow = 0.9;
      pulseEnergy = Math.max(pulseEnergy, 0.5);
    } else {
      pulseEnergy = Math.min(1, pulseEnergy + 0.72);
    }
    if (!prefersReducedMotion()) {
      spawnParticles(currentTheme, type || 'tap');

      // 可愛らしい（cute）：1タップ＝1回ジャンプ、空中タップ＝キレのある二段ジャンプ（女の子は一切動かさない）
      if (currentTheme === 'cute') {
        const cat = cuteActors.cat;
        const catGroundY = H - 6;
        const catMinX = 10;
        const catMaxX = Math.max(50, (W - 40) - 24);
        const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

        if (type === 'burst') {
          // 解放バースト：大きめの単発スーパージャンプ（airJumpsUsed=2 固定で着地後の余計な2回目なし）
          cat.wakeFlashTimer = 11;
          cat.mode = 'jump';
          cat.airJumpsUsed = 2;
          cat.bufferedJumpUntil = 0;
          cat.landIdleTimer = 0;
          if (cat.x > catMaxX - 12) cat.dir = -1;
          else if (cat.x < catMinX + 12) cat.dir = 1;
          else if (Math.random() < 0.5) cat.dir *= -1;
          cat.vx = cat.dir * (2.6 + Math.random() * 0.5);
          cat.vy = -(5.05 + Math.random() * 0.4);
          cat.doubleJumpFx = { x: cat.x + 8, y: catGroundY - Math.round(cat.y) - 2, life: 9 };
        } else if (type === 'hold') {
          // ホールド刻み（250ms間隔）：地上なら1段目、下降中なら二段ジャンプのみ（自動連鎖なし）
          if (cat.y <= 0 && cat.airJumpsUsed === 0) {
            if (cat.mode === 'sleep' || cat.mode === 'walk') cat.wakeFlashTimer = 8;
            cat.mode = 'jump';
            cat.airJumpsUsed = 1;
            cat.bufferedJumpUntil = 0;
            cat.landIdleTimer = 0;
            if (cat.x > catMaxX - 12) cat.dir = -1;
            else if (cat.x < catMinX + 12) cat.dir = 1;
            else if (Math.random() < 0.42) cat.dir *= -1;
            cat.vx = cat.dir * (2.05 + Math.random() * 0.45);
            cat.vy = -(4.25 + Math.random() * 0.45);
          } else if (cat.mode === 'jump' && cat.airJumpsUsed === 1 && cat.vy > 0.35) {
            cat.airJumpsUsed = 2;
            if (cat.x > catMaxX - 12) cat.dir = -1;
            else if (cat.x < catMinX + 12) cat.dir = 1;
            else if (Math.random() < 0.5) cat.dir *= -1;
            cat.vx = cat.dir * (2.25 + Math.random() * 0.45);
            cat.vy = -(4.2 + Math.random() * 0.4);
            cat.doubleJumpFx = { x: cat.x + 8, y: catGroundY - Math.round(cat.y) - 2, life: 9 };
          }
        } else {
          // 短タップ（tap）：35ms以内の同一イベント重複のみ抑止
          if (nowMs - cat.lastTapMs >= 35) {
            cat.lastTapMs = nowMs;
            if (cat.y <= 0 && cat.airJumpsUsed === 0) {
              // 地上タップ：ちょうど1回の放物線ジャンプ
              if (cat.mode === 'sleep' || cat.mode === 'walk') cat.wakeFlashTimer = 9;
              cat.mode = 'jump';
              cat.airJumpsUsed = 1;
              cat.bufferedJumpUntil = 0;
              cat.landIdleTimer = 0;
              if (cat.x > catMaxX - 12) cat.dir = -1;
              else if (cat.x < catMinX + 12) cat.dir = 1;
              else if (Math.random() < 0.38) cat.dir *= -1;
              cat.vx = cat.dir * (1.85 + Math.random() * 0.55);
              cat.vy = -(4.15 + Math.random() * 0.55);
            } else if (cat.mode === 'jump' && cat.airJumpsUsed === 1) {
              // 1回目ジャンプ中の空中タップ：キレのある二段ジャンプ＋足元キラキラ粒
              cat.airJumpsUsed = 2;
              cat.bufferedJumpUntil = 0;
              if (cat.x > catMaxX - 12) cat.dir = -1;
              else if (cat.x < catMinX + 12) cat.dir = 1;
              else if (Math.random() < 0.55) cat.dir *= -1;
              cat.vx = cat.dir * (2.25 + Math.random() * 0.5);
              cat.vy = -(4.25 + Math.random() * 0.45);
              cat.doubleJumpFx = { x: cat.x + 8, y: catGroundY - Math.round(cat.y) - 2, life: 9 };
            } else if (cat.mode === 'jump' && cat.airJumpsUsed >= 2) {
              // 二段ジャンプ中の連打：破綻防止のため基本無視、着地直前100msのみ先行入力を受付
              if (cat.vy > 0 && cat.y <= 9) {
                cat.bufferedJumpUntil = nowMs + 100;
              }
            }
          }
        }
      }

      // 近未来的（futuristic）：1タップ目＝短いキレ加速(0.45s・dashStage=1)、加速中の2タップ目＝二段ジャンプ風オーバードライブ(0.58s・dashStage=2)
      if (currentTheme === 'futuristic') {
        const bot = cyberActors.robot;
        const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        bot.idlePauseTimer = 0;

        if (type === 'burst') {
          // 解放バースト：方向反転＋2段目級オーバードライブ（単発で約0.61秒にキレよく収束）
          bot.dir *= -1;
          bot.dashStage = 2;
          bot.boostTimer = 4;
          bot.comboWindowTimer = 0;
          bot.bufferedDashUntil = 0;
          bot.targetSpeed = 3.20;
          bot.vx = bot.dir * 2.75;
          bot.hopY = Math.max(bot.hopY, 1);
          bot.hopVy = -2.05;
          spawnRobotOverdriveFx(bot);
        } else if (type === 'hold') {
          // 長押し刻み（250ms間隔）：1段目をリフレッシュ、すでに1段目中なら2段目へ昇格
          if (bot.dashStage === 0) {
            bot.dashStage = 1;
            bot.boostTimer = 2;
            bot.comboWindowTimer = 9;
            bot.targetSpeed = 1.95;
            bot.vx = bot.dir * Math.max(Math.abs(bot.vx), 1.60);
          } else if (bot.dashStage === 1 && bot.boostTimer <= 1) {
            bot.dashStage = 2;
            bot.boostTimer = 3;
            bot.comboWindowTimer = 0;
            bot.targetSpeed = 2.85;
            bot.vx = bot.dir * 2.45;
            bot.hopVy = -1.95;
            spawnRobotOverdriveFx(bot);
          }
        } else {
          // 短タップ（tap）：35ms以内の同一イベント重複のみ抑止
          if (nowMs - bot.lastTapMs >= 35) {
            bot.lastTapMs = nowMs;
            if (bot.dashStage === 0 && bot.comboWindowTimer === 0) {
              // 1タップ目：短くキレのある1段加速（約0.44秒で待機速度へ戻る）
              bot.dashStage = 1;
              bot.boostTimer = 2;
              bot.comboWindowTimer = 10; // 約0.56秒の2段目受付窓
              bot.bufferedDashUntil = 0;
              bot.targetSpeed = 1.95;
              bot.vx = bot.dir * 1.65;
            } else if (bot.dashStage === 1 || (bot.dashStage === 0 && bot.comboWindowTimer > 0)) {
              // 2タップ目：二段ジャンプ風オーバードライブ（1.51倍速＋約4.9pxホップ＋衝撃リング＆火花・約0.56秒）
              bot.dashStage = 2;
              bot.boostTimer = 3;
              bot.comboWindowTimer = 0;
              bot.bufferedDashUntil = 0;
              bot.targetSpeed = 2.95;
              bot.vx = bot.dir * 2.55;
              bot.hopVy = -2.0;
              spawnRobotOverdriveFx(bot);
            } else if (bot.dashStage >= 2) {
              // 2段目中の連打：基本無視し、減速終盤の110msのみ次の1段目として先行入力
              if (bot.boostTimer === 0 && Math.abs(bot.vx) < 0.75) {
                bot.bufferedDashUntil = nowMs + 110;
              }
            }
          }
        }
      }
    } else {
      // reduced-motion時は激しいジャンプをせず穏やかな反応（起床＋控えめな輝きのみ）
      if (currentTheme === 'cute') {
        const cat = cuteActors.cat;
        cat.mode = 'walk';
        cat.y = 0;
        cat.vy = 0;
        cat.wakeFlashTimer = 8;
      }
      drawFrame();
    }
  }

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
      syncGeometry();
      rafId = requestAnimationFrame(loop);
    }
  });

  return {
    start,
    stop,
    setTheme,
    refreshLayout,
    pulse,
    SCENE_RENDERERS
  };
})();
