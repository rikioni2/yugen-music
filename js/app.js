(function () {
  const MAX_BOOST = 20;
  const PLAY_CONSUME_SEC = 15;
  const DENSITY_BINS = 60;

  const state = {
    tab: 'home',
    theme: 'calm',
    influence: 'balanced',
    dailyTracks: JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks)),
    openEnvelopes: {},
    animatingEnvelopes: {},
    savedCards: JSON.parse(JSON.stringify(window.YUGEN_DATA.initialSavedCards)),
    creatorLoggedIn: false,
    creatorTracks: JSON.parse(JSON.stringify(window.YUGEN_DATA.creatorTracks)),
    creatorSearch: '',
    creatorFilter: 'all',
    expandedTrackId: null,
    ytApiReady: false,
    ytPlayer: null,
    player: {
      track: null,
      mode: 'youtube',
      playing: false,
      sec: 0,
      duration: 60,
      listenedSec: 0,
      consumed: false,
      timer: null,
      taps: [],
      density: new Array(DENSITY_BINS).fill(0),
      startAtSec: 0
    }
  };

  window.onYouTubeIframeAPIReady = function () {
    state.ytApiReady = true;
  };
  if (window.YT && window.YT.Player) {
    state.ytApiReady = true;
  }

  try {
    const savedTheme = localStorage.getItem('yugen_theme');
    if (savedTheme) state.theme = savedTheme;
    const savedInf = localStorage.getItem('yugen_influence');
    if (savedInf) state.influence = savedInf;
  } catch (_) {}

  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;

  function extractYouTubeId(urlOrId) {
    if (!urlOrId) return 'jfKfPfyJRdk';
    const m = urlOrId.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : urlOrId.slice(0, 11);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  /* ---- Extract TOP 3 Peak Timestamps ---- */
  function extractTopPeaks(bins, duration, count) {
    const dur = Math.max(1, duration || 60);
    const n = bins.length;
    const minGap = Math.max(2, Math.floor(n / 10));
    const candidates = bins.map((v, i) => ({ idx: i, val: v }))
      .filter((x) => x.val > 0)
      .sort((a, b) => b.val - a.val);

    const selected = [];
    for (const c of candidates) {
      if (selected.length >= (count || 3)) break;
      const tooClose = selected.some((s) => Math.abs(s.idx - c.idx) < minGap);
      if (!tooClose) {
        selected.push({
          idx: c.idx,
          sec: Math.round((c.idx / Math.max(1, n - 1)) * dur),
          taps: Math.max(1, Math.round(c.val))
        });
      }
    }
    return selected;
  }

  /* ---- 5-Point Time Axis HTML ---- */
  function buildTimeTicksHtml(duration) {
    const dur = Math.max(1, duration || 60);
    const pts = [0, 0.25, 0.5, 0.75, 1].map((r) => fmtTime(Math.round(dur * r)));
    return `<div class="time-ticks">${pts.map((p) => `<span>${p}</span>`).join('')}</div>`;
  }

  /* ---- Sharp Mountain Density SVG Builder ---- */
  function buildDensitySvg(bins, options) {
    const opts = options || {};
    const W = 320;
    const H = 76;
    const padTop = 14;
    const baseLine = H - 4;
    const usableH = baseLine - padTop;
    const n = bins.length;
    const maxVal = Math.max(opts.minScale || 1, ...bins);

    const pts = bins.map((v, i) => {
      const x = (i / Math.max(1, n - 1)) * W;
      const y = baseLine - (v / maxVal) * usableH;
      return { x, y, v };
    });

    // Crisp polyline-like curve for sharp peak visibility
    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      lineD += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${W} ${baseLine} L 0 ${baseLine} Z`;

    const gradId = 'dg-' + (opts.id || 'live');
    const strokeCol = opts.stroke || '#F5C66C';
    const fillTop = opts.fillTop || 'rgba(245, 198, 108, 0.85)';
    const fillBot = opts.fillBot || 'rgba(245, 198, 108, 0.05)';

    // Subtle vertical grid lines at 25%, 50%, 75%
    const gridHtml = [0.25, 0.5, 0.75].map((r) => {
      const gx = (W * r).toFixed(1);
      return `<line x1="${gx}" y1="4" x2="${gx}" y2="${baseLine}" stroke="rgba(160,160,160,0.18)" stroke-width="1" stroke-dasharray="2 3" />`;
    }).join('');

    let playheadHtml = '';
    if (typeof opts.progress === 'number') {
      const px = Math.max(0, Math.min(W, opts.progress * W));
      playheadHtml = `
        <line x1="0" y1="${baseLine}" x2="${px.toFixed(1)}" y2="${baseLine}" stroke="${strokeCol}" stroke-width="2.5" />
        <line x1="${px.toFixed(1)}" y1="2" x2="${px.toFixed(1)}" y2="${baseLine}" stroke="rgba(255,255,255,0.75)" stroke-width="1.5" />
        <circle cx="${px.toFixed(1)}" cy="${baseLine}" r="3.5" fill="#FFFFFF" />
      `;
    }

    let peakHtml = '';
    if (opts.showPeak) {
      const actualMax = Math.max(...bins);
      if (actualMax > 0) {
        const pIdx = bins.indexOf(actualMax);
        const p = pts[pIdx];
        const labelX = Math.max(44, Math.min(W - 44, p.x));
        const labelText = opts.peakLabel || '★ 最高潮';
        peakHtml = `
          <line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${baseLine}" stroke="${strokeCol}" stroke-width="1.2" stroke-dasharray="2 2" opacity="0.8" />
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${strokeCol}" stroke="#fff" stroke-width="1.5" />
          <text x="${labelX.toFixed(1)}" y="11" text-anchor="middle" font-size="9.5" font-weight="800" fill="${strokeCol}">${labelText}</text>
        `;
      }
    }

    return `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${fillTop}" />
            <stop offset="100%" stop-color="${fillBot}" />
          </linearGradient>
        </defs>
        ${gridHtml}
        <line x1="0" y1="${baseLine}" x2="${W}" y2="${baseLine}" stroke="rgba(160,160,160,0.3)" stroke-width="1" />
        <path d="${areaD}" fill="url(#${gradId})" />
        <path d="${lineD}" fill="none" stroke="${strokeCol}" stroke-width="2.2" stroke-linecap="round" />
        ${playheadHtml}
        ${peakHtml}
      </svg>
    `;
  }

  /* ---- Interactive Scrub Tooltip for Any Graph ---- */
  function handleGraphScrub(container, clientX) {
    const binsRaw = container.dataset.bins;
    const dur = Number(container.dataset.duration || 60);
    if (!binsRaw) return;
    const bins = binsRaw.split(',').map(Number);
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const sec = Math.round(ratio * dur);
    const idx = Math.min(bins.length - 1, Math.floor(ratio * bins.length));
    const taps = Math.round(bins[idx] || 0);

    let tip = container.querySelector('.scrub-tooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'scrub-tooltip';
      container.appendChild(tip);
    }
    const clampedPct = Math.max(14, Math.min(86, ratio * 100));
    tip.style.left = clampedPct + '%';
    tip.textContent = `${fmtTime(sec)} ｜ ${taps}刻み`;
    tip.classList.add('show');
  }

  function hideGraphScrub(container) {
    const tip = container.querySelector('.scrub-tooltip');
    if (tip) tip.classList.remove('show');
  }

  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-scrub-graph]');
    if (g) handleGraphScrub(g, e.clientX);
  });
  document.addEventListener('pointermove', (e) => {
    if (e.buttons === 0 && e.pointerType === 'mouse') return;
    const g = e.target.closest('[data-scrub-graph]');
    if (g) handleGraphScrub(g, e.clientX);
  });
  document.addEventListener('pointerup', () => {
    document.querySelectorAll('[data-scrub-graph]').forEach(hideGraphScrub);
  });

  /* ---- Theme & Countdown ---- */
  function applyTheme() {
    document.body.classList.remove('theme-calm', 'theme-cute', 'theme-futuristic', 'mode-creator');
    document.body.classList.add('theme-' + state.theme);
    if (state.tab === 'creator') document.body.classList.add('mode-creator');

    document.querySelectorAll('.theme-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.theme === state.theme);
    });
  }

  function updateCountdown() {
    const el = document.getElementById('countdownPill');
    if (!el) return;
    const now = new Date();
    const target = new Date();
    target.setHours(21, 0, 0, 0);
    if (now >= target) target.setDate(target.getDate() + 1);
    const diff = Math.max(0, Math.floor((target - now) / 1000));
    const h = String(Math.floor(diff / 3600)).padStart(2, '0');
    const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
    const s = String(diff % 60).padStart(2, '0');
    el.textContent = `次回 21:00 まで ${h}:${m}:${s}`;
  }
  setInterval(updateCountdown, 1000);
  updateCountdown();

  function syncInfluenceUI() {
    document.querySelectorAll('.influence-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.level === state.influence);
    });
  }

  /* ---- Render Home Envelopes ---- */
  function renderEnvelopes() {
    const container = document.getElementById('envelopesList');
    if (!container) return;
    container.innerHTML = state.dailyTracks.map((t) => {
      const isOpen = !!state.openEnvelopes[t.id];
      return `
        <div class="envelope-wrapper ${isOpen ? 'is-open is-spinning' : ''}" id="env-${t.id}" data-track-id="${t.id}">
          <div class="envelope-stage" data-action="toggle-envelope" data-id="${t.id}">
            <div class="env-back"></div>
            <span class="cyber-status">${isOpen ? 'UNLOCKED' : 'ENCRYPTED // 21:00'}</span>

            <div class="env-vinyl">
              <div class="env-vinyl-label">
                <span>${t.icon}</span>
                <span>${t.slot.replace('枠', '')}</span>
              </div>
            </div>

            <div class="env-card" data-action="noop">
              <div class="env-card-top">
                <span class="slot-badge">${t.icon} ${t.slot}｜${t.slotSub}</span>
                <span class="genre-badge">${t.genre}</span>
              </div>
              <h3 class="env-card-title">${t.title}</h3>
              <p class="env-card-artist">${t.artist}</p>
              <p class="env-card-note">${t.note}</p>
              <div class="env-card-foot">
                <span class="plays-left">残り再生: ${t.playsLeft}回</span>
                <button class="listen-btn" data-action="open-player" data-id="${t.id}">
                  ▶ この曲を聴く
                </button>
              </div>
            </div>

            <div class="env-front">
              <div class="env-front-meta">
                <div>
                  <div class="env-slot-title">${t.icon} ${t.slot}｜${t.slotSub}</div>
                  <div class="env-slot-sub">${t.genre} ・ 残り${t.playsLeft}回</div>
                </div>
                <span class="env-tap-hint">${isOpen ? 'タップでしまう' : 'タップで開封'}</span>
              </div>
            </div>

            <div class="env-flap"></div>
            <div class="env-seal">${t.icon}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function handleToggleEnvelope(id) {
    if (state.animatingEnvelopes[id]) return;
    const wrapper = document.getElementById('env-' + id);
    if (!wrapper) return;

    const currentlyOpen = !!state.openEnvelopes[id];
    if (currentlyOpen) {
      state.openEnvelopes[id] = false;
      window.YugenSound.playEnvelopeClose(state.theme);
      wrapper.classList.remove('is-spinning', 'is-open');
      renderEnvelopes();
      return;
    }

    state.animatingEnvelopes[id] = true;
    wrapper.classList.add('is-charging');
    window.YugenSound.playEnvelopeCharge(state.theme);

    const rect = wrapper.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + 88;

    setTimeout(() => {
      wrapper.classList.remove('is-charging');
      state.openEnvelopes[id] = true;
      window.YugenSound.playEnvelopeOpen(state.theme);
      window.YugenVisuals.triggerEnvelopeBurst(cx, cy, state.theme);
      wrapper.classList.add('is-open');
      const statusEl = wrapper.querySelector('.cyber-status');
      if (statusEl) statusEl.textContent = 'UNLOCKED';
      const hintEl = wrapper.querySelector('.env-tap-hint');
      if (hintEl) hintEl.textContent = 'タップでしまう';

      setTimeout(() => {
        wrapper.classList.add('is-spinning');
        state.animatingEnvelopes[id] = false;
      }, 360);
    }, 440);
  }

  /* ---- Build TOP3 Peak Chips HTML ---- */
  function buildPeakChipsHtml(bins, duration, meta) {
    const peaks = extractTopPeaks(bins, duration, 3);
    if (peaks.length === 0) return '';
    const medals = ['🥇', '🥈', '🥉'];
    return `
      <div class="peak-chips">
        ${peaks.map((p, i) => `
          <button class="peak-chip ${i === 0 ? 'rank-1' : ''}"
            data-action="seek-preview"
            data-yt="${meta.youtubeId}"
            data-title="${meta.title}"
            data-artist="${meta.artist}"
            data-genre="${meta.genre}"
            data-duration="${duration}"
            data-sec="${p.sec}">
            ${medals[i]} ${fmtTime(p.sec)} (${p.taps}刻み) ▶
          </button>
        `).join('')}
      </div>
    `;
  }

  /* ---- Render Saved Kansei Cards ---- */
  function renderSavedCards() {
    const el = document.getElementById('savedCardsList');
    if (!el) return;
    el.innerHTML = state.savedCards.map((c) => {
      const dur = c.duration || 60;
      const ytUrl = `https://www.youtube.com/watch?v=${c.youtubeId}`;
      const svgHtml = buildDensitySvg(c.bins, {
        id: c.id,
        stroke: 'var(--accent)',
        fillTop: 'var(--primary)',
        fillBot: 'rgba(200, 138, 59, 0.04)',
        showPeak: true,
        peakLabel: `★ ${fmtTime(c.peakSec)} 最高潮`
      });
      const chipsHtml = buildPeakChipsHtml(c.bins, dur, {
        youtubeId: c.youtubeId,
        title: c.title,
        artist: c.artist,
        genre: c.genre
      });
      return `
        <article class="kansei-card">
          <div class="kansei-head">
            <div>
              <h3 class="kansei-title">${c.title}</h3>
              <div class="kansei-meta">${c.artist} ・ ${c.genre} ・ ${c.date}</div>
            </div>
            <span class="kansei-count">✦ ${c.totalTaps}刻み</span>
          </div>
          <div class="kansei-svg-wrap" data-scrub-graph="1" data-bins="${c.bins.join(',')}" data-duration="${dur}">
            ${svgHtml}
            ${buildTimeTicksHtml(dur)}
          </div>
          <div class="kansei-meta">盛り上がりTOP3（タップで2秒前から再生）：</div>
          ${chipsHtml}
          <div class="kansei-actions">
            <a class="btn-outline" href="${ytUrl}" target="_blank" rel="noopener">YouTubeで開く・保存</a>
            <button class="btn-outline" data-action="copy-url" data-url="${ytUrl}">URLコピー</button>
          </div>
        </article>
      `;
    }).join('');
  }

  /* ---- Render Creator Studio ---- */
  function renderCreator() {
    const root = document.getElementById('creatorRoot');
    if (!root) return;

    if (!state.creatorLoggedIn) {
      root.innerHTML = `
        <div class="creator-box">
          <h3>クリエイタースタジオへログイン</h3>
          <p style="font-size:0.8rem; color:var(--text-sub); line-height:1.55; margin:0 0 14px;">
            YouTubeチャンネルと同じGoogleアカウントでログインすると、楽曲URLの登録や秒単位の感情ヒートマップ確認ができます。
          </p>
          <button class="google-btn" data-action="creator-login">Googleアカウントでログイン（デモ）</button>
        </div>
      `;
      return;
    }

    const boostCount = state.creatorTracks.filter((t) => t.boosted).length;
    const filtered = state.creatorTracks.filter((t) => {
      const q = state.creatorSearch.trim().toLowerCase();
      const matchQ = !q || t.title.toLowerCase().includes(q) || t.genre.toLowerCase().includes(q);
      const matchF = state.creatorFilter === 'all'
        || (state.creatorFilter === 'boosted' && t.boosted)
        || (state.creatorFilter === 'normal' && !t.boosted);
      return matchQ && matchF;
    });

    const listHtml = filtered.map((t) => {
      const expanded = state.expandedTrackId === t.id;
      const dur = t.duration || 180;
      const ytId = extractYouTubeId(t.youtubeUrl);
      const svgHtml = buildDensitySvg(t.bins, {
        id: 'cr-' + t.id,
        stroke: '#F3D179',
        fillTop: 'rgba(212, 175, 55, 0.72)',
        fillBot: 'rgba(212, 175, 55, 0.04)',
        showPeak: true,
        peakLabel: '★ 最多反応'
      });
      const chipsHtml = buildPeakChipsHtml(t.bins, dur, {
        youtubeId: ytId,
        title: t.title,
        artist: 'Creator Studio',
        genre: t.genre
      });
      return `
        <div class="creator-track ${expanded ? 'expanded' : ''}">
          <div class="creator-track-head">
            <div style="cursor:pointer; flex:1;" data-action="toggle-heatmap" data-id="${t.id}">
              <div class="creator-track-title">${t.title}</div>
              <div class="creator-track-sub">${t.genre} ・ 配信 ${t.deliveries}回 ・ ✦ ${t.taps}刻み</div>
            </div>
            <button class="boost-toggle ${t.boosted ? 'on' : ''}" data-action="toggle-boost" data-id="${t.id}">
              ${t.boosted ? '★ ブーストON' : '☆ 通常枠'}
            </button>
          </div>
          <div class="heatmap-drawer">
            <div style="font-size:0.74rem; color:var(--text-sub); margin-bottom:4px;">秒単位 感情ヒートマップ（なぞると秒数表示）</div>
            <div class="kansei-svg-wrap" data-scrub-graph="1" data-bins="${t.bins.join(',')}" data-duration="${dur}">
              ${svgHtml}
              ${buildTimeTicksHtml(dur)}
            </div>
            <div style="font-size:0.72rem; color:var(--text-sub); margin-top:6px;">反応TOP3（タップで2秒前から頭出し確認）：</div>
            ${chipsHtml}
          </div>
        </div>
      `;
    }).join('');

    root.innerHTML = `
      <div class="creator-box">
        <h3>新規楽曲の登録（YouTube埋め込み）</h3>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <input id="newTitle" class="input-field" placeholder="曲タイトル（例：Aurora Signal）" />
          <input id="newGenre" class="input-field" placeholder="ジャンル（例：IDM / Ambient）" />
          <input id="newUrl" class="input-field" placeholder="YouTube URL（https://www.youtube.com/watch?v=...）" />
          <button class="google-btn" data-action="add-creator-track">楽曲を登録する（スパイス枠保証）</button>
        </div>
      </div>

      <div class="creator-box">
        <h3>登録楽曲の管理 ＆ 公平性ブースト上限</h3>
        <div class="boost-meter">
          <div class="boost-meter-top">
            <span>ブースト適用中（1アーティスト上限20曲）</span>
            <span style="color:var(--accent);">${boostCount} / ${MAX_BOOST} 曲</span>
          </div>
          <div class="boost-bar-bg">
            <div class="boost-bar-fill" style="width:${(boostCount / MAX_BOOST) * 100}%"></div>
          </div>
        </div>

        <div class="filter-row">
          <input id="creatorSearchInput" class="input-field" placeholder="曲名・ジャンルで検索..." value="${state.creatorSearch}" />
          <select id="creatorFilterSelect" class="input-field" style="max-width:130px;">
            <option value="all" ${state.creatorFilter === 'all' ? 'selected' : ''}>すべて (${state.creatorTracks.length})</option>
            <option value="boosted" ${state.creatorFilter === 'boosted' ? 'selected' : ''}>ブーストON</option>
            <option value="normal" ${state.creatorFilter === 'normal' ? 'selected' : ''}>通常枠</option>
          </select>
        </div>

        <div>${listHtml || '<p style="font-size:0.8rem; color:var(--text-sub);">該当する楽曲がありません。</p>'}</div>
      </div>
    `;
  }

  /* ---- YouTube IFrame Player API Helpers ---- */
  function destroyYouTubePlayer() {
    if (state.ytPlayer) {
      try { state.ytPlayer.destroy(); } catch (_) {}
      state.ytPlayer = null;
    }
    const host = document.getElementById('ytPlayerHost');
    if (host) {
      host.innerHTML = '';
      host.classList.remove('active');
    }
  }

  function mountYouTubePlayer(videoId, startSec) {
    destroyYouTubePlayer();
    const host = document.getElementById('ytPlayerHost');
    if (!host) return;
    host.classList.add('active');

    const inner = document.createElement('div');
    inner.id = 'ytPlayerInner';
    host.appendChild(inner);

    if (!state.ytApiReady || !window.YT || !window.YT.Player) {
      showToast('YouTubeプレイヤーを読み込み中です…');
      return;
    }

    const seekStart = Math.max(0, Math.floor(startSec || 0));

    state.ytPlayer = new window.YT.Player('ytPlayerInner', {
      width: '100%',
      height: '100%',
      videoId: videoId,
      playerVars: {
        autoplay: 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        start: seekStart
      },
      events: {
        onReady: (ev) => {
          const dur = ev.target.getDuration();
          if (dur && dur > 0) state.player.duration = Math.floor(dur);
          if (seekStart > 0) {
            try { ev.target.seekTo(seekStart, true); } catch (_) {}
          }
          renderLiveDensity();
          try { ev.target.playVideo(); } catch (_) {}
        },
        onStateChange: (ev) => {
          if (ev.data === window.YT.PlayerState.PLAYING) {
            state.player.playing = true;
            const dur = ev.target.getDuration();
            if (dur && dur > 0) state.player.duration = Math.floor(dur);
          } else if (ev.data === window.YT.PlayerState.PAUSED) {
            state.player.playing = false;
          } else if (ev.data === window.YT.PlayerState.ENDED) {
            state.player.playing = false;
            finishAndSaveCard();
          }
        }
      }
    });
  }

  /* ---- Player Modal ---- */
  function openPlayerWithTrack(track, startAtSec) {
    state.player.track = track;
    state.player.sec = startAtSec || 0;
    state.player.duration = track.duration || 60;
    state.player.listenedSec = 0;
    state.player.consumed = !!track.isPreview;
    state.player.taps = [];
    state.player.density = new Array(DENSITY_BINS).fill(0);
    state.player.playing = false;
    state.player.mode = 'youtube';

    document.getElementById('playerTitle').textContent = track.title;
    document.getElementById('playerSub').textContent = `${track.artist} ・ ${track.genre}`;
    document.getElementById('modeToggleBtn').textContent = 'デモ音源へ切替';
    document.getElementById('kizamuCounter').textContent = '0 回刻みました';

    const hint = document.getElementById('kizamuHint');
    if (hint) hint.classList.remove('hidden');

    renderLiveDensity();
    document.getElementById('playerModal').classList.add('open');
    window.YugenVisuals.startFluid(state.theme);
    window.YugenSound.stopDemoLoop();
    mountYouTubePlayer(track.youtubeId, startAtSec || 0);

    clearInterval(state.player.timer);
    state.player.timer = setInterval(() => {
      if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
        if (state.player.playing) {
          state.player.sec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
          state.player.listenedSec += 0.5;
          checkPlayConsume();
          renderLiveDensity();
        }
      } else if (state.player.mode === 'demo' && state.player.playing) {
        state.player.sec += 0.5;
        state.player.listenedSec += 0.5;
        checkPlayConsume();
        renderLiveDensity();
        if (state.player.sec >= state.player.duration) {
          finishAndSaveCard();
        }
      }
    }, 500);
  }

  function openPlayer(trackId) {
    const track = state.dailyTracks.find((t) => t.id === trackId);
    if (!track) return;
    if (track.playsLeft <= 0) {
      showToast('この曲の本日の再生回数上限に達しました');
      return;
    }
    openPlayerWithTrack(track, 0);
  }

  function checkPlayConsume() {
    const t = state.player.track;
    if (!t || state.player.consumed) return;
    if (state.player.listenedSec >= PLAY_CONSUME_SEC) {
      state.player.consumed = true;
      t.playsLeft = Math.max(0, t.playsLeft - 1);
      renderEnvelopes();
      showToast(`再生回数を1回消費しました（残り${t.playsLeft}回）`);
    }
  }

  function renderLiveDensity() {
    const wrap = document.getElementById('densityWrap');
    if (!wrap) return;
    const dur = Math.max(1, state.player.duration);
    const sec = Math.floor(state.player.sec);
    const progress = Math.min(1, sec / dur);

    wrap.dataset.scrubGraph = '1';
    wrap.dataset.bins = state.player.density.map((v) => v.toFixed(1)).join(',');
    wrap.dataset.duration = String(dur);

    wrap.innerHTML = buildDensitySvg(state.player.density, {
      id: 'live',
      progress,
      minScale: 2.2,
      stroke: '#F5C66C',
      fillTop: 'rgba(245, 198, 108, 0.88)',
      fillBot: 'rgba(245, 198, 108, 0.05)'
    });

    document.getElementById('timeNow').textContent = fmtTime(sec);
    document.getElementById('timeTotal').textContent = fmtTime(dur);
  }

  function spawnRipple(zone, clientX, clientY) {
    if (!zone) return;
    const rect = zone.getBoundingClientRect();
    const rip = document.createElement('span');
    rip.className = 'tap-ripple';
    rip.style.left = (clientX - rect.left) + 'px';
    rip.style.top = (clientY - rect.top) + 'px';
    zone.appendChild(rip);
    setTimeout(() => rip.remove(), 580);
  }

  function handleKizamuTap(evt) {
    const t = state.player.track;
    if (!t) return;

    const hint = document.getElementById('kizamuHint');
    if (hint) hint.classList.add('hidden');

    let currentSec = Math.floor(state.player.sec);
    if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
      currentSec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
      state.player.sec = currentSec;
    }

    state.player.taps.push(currentSec);
    document.getElementById('kizamuCounter').textContent = `${state.player.taps.length} 回刻みました`;

    // Sharp pinpoint spike for immediate visual punch
    const dur = Math.max(1, state.player.duration);
    const centerIdx = Math.min(DENSITY_BINS - 1, Math.floor((currentSec / dur) * DENSITY_BINS));
    const kernel = [0.22, 1.0, 0.22];
    for (let k = -1; k <= 1; k++) {
      const idx = centerIdx + k;
      if (idx >= 0 && idx < DENSITY_BINS) {
        state.player.density[idx] += kernel[k + 1];
      }
    }
    renderLiveDensity();

    const wrap = document.getElementById('densityWrap');
    if (wrap) {
      wrap.classList.remove('pulse-hit');
      void wrap.offsetWidth;
      wrap.classList.add('pulse-hit');
      setTimeout(() => wrap.classList.remove('pulse-hit'), 220);
    }

    window.YugenSound.playKizamu();
    if (navigator.vibrate) {
      try { navigator.vibrate(16); } catch (_) {}
    }

    const x = evt && evt.clientX ? evt.clientX : window.innerWidth / 2;
    const y = evt && evt.clientY ? evt.clientY : window.innerHeight * 0.72;
    window.YugenVisuals.splashFluid(x, y, true);
    spawnRipple(document.getElementById('kizamuZone'), x, y);
  }

  function closePlayer() {
    clearInterval(state.player.timer);
    state.player.playing = false;
    window.YugenSound.stopDemoLoop();
    window.YugenVisuals.stopFluid();
    destroyYouTubePlayer();
    document.getElementById('playerModal').classList.remove('open');
  }

  function finishAndSaveCard() {
    const t = state.player.track;
    if (t && state.player.taps.length > 0 && !t.isPreview) {
      const dur = Math.max(1, state.player.duration);
      const bins = state.player.density.slice();
      const maxVal = Math.max(...bins);
      const peakIdx = bins.indexOf(maxVal);
      const peakSec = Math.round((peakIdx / (DENSITY_BINS - 1)) * dur);
      state.savedCards.unshift({
        id: 'card-' + Date.now(),
        title: t.title,
        artist: t.artist,
        genre: t.genre,
        youtubeId: t.youtubeId,
        duration: dur,
        date: 'たった今',
        totalTaps: state.player.taps.length,
        bins,
        peakSec
      });
      renderSavedCards();
      showToast('感性カードを保存しました！');
    }
    closePlayer();
  }

  /* ---- Fluid Drag on Kizamu Zone ---- */
  const kizamuZone = document.getElementById('kizamuZone');
  if (kizamuZone) {
    let dragging = false;
    kizamuZone.addEventListener('pointerdown', () => { dragging = true; });
    kizamuZone.addEventListener('pointermove', (e) => {
      if (dragging) window.YugenVisuals.splashFluid(e.clientX, e.clientY, false);
    });
    window.addEventListener('pointerup', () => { dragging = false; });
  }

  /* ---- Global Event Delegation ---- */
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'noop') { e.stopPropagation(); return; }
    if (action === 'set-theme') {
      state.theme = target.dataset.theme;
      try { localStorage.setItem('yugen_theme', state.theme); } catch (_) {}
      applyTheme();
      return;
    }
    if (action === 'switch-tab') {
      state.tab = target.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
      document.querySelectorAll('.view-section').forEach((v) => v.classList.toggle('active', v.id === 'view-' + state.tab));
      applyTheme();
      if (state.tab === 'creator') renderCreator();
      if (state.tab === 'cards') renderSavedCards();
      return;
    }
    if (action === 'set-influence') {
      state.influence = target.dataset.level;
      try { localStorage.setItem('yugen_influence', state.influence); } catch (_) {}
      syncInfluenceUI();
      showToast('次回オススメへの反映度を更新しました');
      return;
    }
    if (action === 'toggle-envelope') { handleToggleEnvelope(target.dataset.id); return; }
    if (action === 'open-player') { e.stopPropagation(); openPlayer(target.dataset.id); return; }
    if (action === 'seek-preview') {
      const sec = Number(target.dataset.sec || 0);
      const startFrom = Math.max(0, sec - 2);
      showToast(`${fmtTime(sec)} の2秒前（${fmtTime(startFrom)}）から頭出し再生します`);
      openPlayerWithTrack({
        id: 'preview-' + Date.now(),
        title: target.dataset.title || 'Preview',
        artist: target.dataset.artist || '',
        genre: target.dataset.genre || '',
        youtubeId: target.dataset.yt,
        duration: Number(target.dataset.duration || 180),
        isPreview: true
      }, startFrom);
      return;
    }
    if (action === 'close-player') { closePlayer(); return; }
    if (action === 'finish-card') { finishAndSaveCard(); return; }
    if (action === 'kizamu') { handleKizamuTap(e); return; }
    if (action === 'toggle-kizamu-sound') {
      const next = !window.YugenSound.isKizamuSacred();
      window.YugenSound.setKizamuSacred(next);
      target.textContent = next ? '刻み音：神聖モード' : '刻み音：OFF';
      return;
    }
    if (action === 'toggle-player-mode') {
      if (state.player.mode === 'youtube') {
        state.player.mode = 'demo';
        destroyYouTubePlayer();
        state.player.duration = state.player.track.duration || 60;
        state.player.sec = 0;
        state.player.playing = true;
        window.YugenSound.startDemoLoop();
        target.textContent = 'YouTube再生へ戻す';
      } else {
        state.player.mode = 'youtube';
        window.YugenSound.stopDemoLoop();
        state.player.sec = 0;
        state.player.playing = false;
        mountYouTubePlayer(state.player.track.youtubeId, 0);
        target.textContent = 'デモ音源へ切替';
      }
      renderLiveDensity();
      return;
    }
    if (action === 'copy-url') {
      const url = target.dataset.url;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(url).then(() => showToast('YouTube URLをコピーしました'));
      } else {
        showToast('URL: ' + url);
      }
      return;
    }
    if (action === 'creator-login') {
      state.creatorLoggedIn = true;
      showToast('Googleアカウントでログインしました');
      renderCreator();
      return;
    }
    if (action === 'toggle-heatmap') {
      state.expandedTrackId = state.expandedTrackId === target.dataset.id ? null : target.dataset.id;
      renderCreator();
      return;
    }
    if (action === 'toggle-boost') {
      const track = state.creatorTracks.find((t) => t.id === target.dataset.id);
      if (!track) return;
      if (!track.boosted) {
        const count = state.creatorTracks.filter((t) => t.boosted).length;
        if (count >= MAX_BOOST) {
          showToast('公平性ルールにより、ブースト上限は1アーティスト20曲までです');
          return;
        }
        track.boosted = true;
      } else {
        track.boosted = false;
      }
      renderCreator();
      return;
    }
    if (action === 'add-creator-track') {
      const title = (document.getElementById('newTitle')?.value || '').trim();
      const genre = (document.getElementById('newGenre')?.value || 'Electronic').trim();
      const url = (document.getElementById('newUrl')?.value || '').trim();
      if (!title) { showToast('曲タイトルを入力してください'); return; }
      state.creatorTracks.unshift({
        id: 'cr-' + Date.now(),
        title,
        genre,
        youtubeUrl: url || 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
        duration: 180,
        boosted: false,
        deliveries: 1,
        taps: 0,
        bins: [1, 2, 1, 3, 2, 4, 2, 1, 1, 0, 1, 0]
      });
      showToast(`「${title}」を登録しました（スパイス枠配信保証）`);
      renderCreator();
      return;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'creatorSearchInput') {
      state.creatorSearch = e.target.value;
      renderCreator();
      const input = document.getElementById('creatorSearchInput');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target && e.target.id === 'creatorFilterSelect') {
      state.creatorFilter = e.target.value;
      renderCreator();
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  applyTheme();
  syncInfluenceUI();
  renderEnvelopes();
  renderSavedCards();
})();
