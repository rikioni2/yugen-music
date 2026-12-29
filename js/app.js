(function () {
  const MAX_BOOST = 20;
  const PLAY_CONSUME_SEC = 15; // 15秒以上再生したら1回消費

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
      mode: 'youtube', // youtube | demo
      playing: false,
      sec: 0,
      duration: 60,
      listenedSec: 0,
      consumed: false,
      timer: null,
      taps: []
    }
  };

  // YouTube IFrame API 準備完了コールバック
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

  /* ---- Toast Helper ---- */
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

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

  /* ---- Render Saved Kansei Cards ---- */
  function renderSavedCards() {
    const el = document.getElementById('savedCardsList');
    if (!el) return;
    el.innerHTML = state.savedCards.map((c) => {
      const maxBin = Math.max(1, ...c.bins);
      const bars = c.bins.map((v) => {
        const h = Math.max(10, Math.round((v / maxBin) * 100));
        const isPeak = v === maxBin && v > 0;
        return `<div class="mini-bar ${isPeak ? 'peak' : ''}" style="height:${h}%"></div>`;
      }).join('');
      const ytUrl = `https://www.youtube.com/watch?v=${c.youtubeId}`;
      return `
        <article class="kansei-card">
          <div class="kansei-head">
            <div>
              <h3 class="kansei-title">${c.title}</h3>
              <div class="kansei-meta">${c.artist} ・ ${c.genre} ・ ${c.date}</div>
            </div>
            <span class="kansei-count">✦ ${c.totalTaps}刻み</span>
          </div>
          <div class="mini-graph" title="秒数ごとの刻み分布">${bars}</div>
          <div class="kansei-meta">最も心が動いた瞬間：<strong>${c.peakSec}秒付近</strong></div>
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
      const maxBin = Math.max(1, ...t.bins);
      const bars = t.bins.map((v) => {
        const h = Math.max(10, Math.round((v / maxBin) * 100));
        return `<div class="mini-bar ${v === maxBin ? 'peak' : ''}" style="height:${h}%"></div>`;
      }).join('');
      const expanded = state.expandedTrackId === t.id;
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
            <div style="font-size:0.74rem; color:var(--text-sub); margin-bottom:4px;">秒単位 感情ヒートマップ（ピーク箇所がゴールド表示）</div>
            <div class="mini-graph">${bars}</div>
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

  function mountYouTubePlayer(videoId) {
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

    state.ytPlayer = new window.YT.Player('ytPlayerInner', {
      width: '100%',
      height: '100%',
      videoId: videoId,
      playerVars: {
        autoplay: 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1
      },
      events: {
        onReady: (ev) => {
          const dur = ev.target.getDuration();
          if (dur && dur > 0) state.player.duration = Math.floor(dur);
          updateWaveProgress();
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
  function openPlayer(trackId) {
    const track = state.dailyTracks.find((t) => t.id === trackId);
    if (!track) return;
    if (track.playsLeft <= 0) {
      showToast('この曲の本日の再生回数上限に達しました');
      return;
    }

    state.player.track = track;
    state.player.sec = 0;
    state.player.duration = track.duration || 60;
    state.player.listenedSec = 0;
    state.player.consumed = false;
    state.player.taps = [];
    state.player.playing = false;
    state.player.mode = 'youtube';

    document.getElementById('playerTitle').textContent = track.title;
    document.getElementById('playerSub').textContent = `${track.artist} ・ ${track.genre}`;
    document.getElementById('modeToggleBtn').textContent = 'デモ音源へ切替';
    document.getElementById('kizamuCounter').textContent = '0 回刻みました';

    buildWaveform();
    document.getElementById('playerModal').classList.add('open');
    window.YugenVisuals.startFluid(state.theme);
    window.YugenSound.stopDemoLoop();
    mountYouTubePlayer(track.youtubeId);

    clearInterval(state.player.timer);
    state.player.timer = setInterval(() => {
      if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
        if (state.player.playing) {
          state.player.sec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
          state.player.listenedSec += 0.5;
          checkPlayConsume();
          updateWaveProgress();
        }
      } else if (state.player.mode === 'demo' && state.player.playing) {
        state.player.sec += 0.5;
        state.player.listenedSec += 0.5;
        checkPlayConsume();
        updateWaveProgress();
        if (state.player.sec >= state.player.duration) {
          finishAndSaveCard();
        }
      }
    }, 500);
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

  function buildWaveform() {
    const wrap = document.getElementById('waveWrap');
    if (!wrap) return;
    const heights = Array.from({ length: 30 }, (_, i) => 24 + ((i * 19 + 11) % 68));
    wrap.innerHTML = heights.map((h, i) => `<div class="wave-bar" id="wb-${i}" style="height:${h}%"></div>`).join('');
    updateWaveProgress();
  }

  function updateWaveProgress() {
    const dur = Math.max(1, state.player.duration);
    const sec = Math.floor(state.player.sec);
    const ratio = Math.min(1, sec / dur);
    const activeIdx = Math.floor(ratio * 30);
    for (let i = 0; i < 30; i++) {
      const bar = document.getElementById('wb-' + i);
      if (bar) bar.classList.toggle('played', i <= activeIdx);
    }
    const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
    document.getElementById('timeNow').textContent = fmt(sec);
    document.getElementById('timeTotal').textContent = fmt(dur);
  }

  function handleKizamuTap(evt) {
    const t = state.player.track;
    if (!t) return;
    let currentSec = Math.floor(state.player.sec);
    if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
      currentSec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
      state.player.sec = currentSec;
    }

    state.player.taps.push(currentSec);
    document.getElementById('kizamuCounter').textContent = `${state.player.taps.length} 回刻みました`;

    const dur = Math.max(1, state.player.duration);
    const barIdx = Math.min(29, Math.floor((currentSec / dur) * 30));
    const bar = document.getElementById('wb-' + barIdx);
    if (bar) bar.classList.add('marked');

    window.YugenSound.playKizamu();
    if (navigator.vibrate) {
      try { navigator.vibrate(18); } catch (_) {}
    }

    const x = evt && evt.clientX ? evt.clientX : window.innerWidth / 2;
    const y = evt && evt.clientY ? evt.clientY : window.innerHeight * 0.72;
    window.YugenVisuals.splashFluid(x, y, true);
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
    if (t && state.player.taps.length > 0) {
      const dur = Math.max(1, state.player.duration);
      const bins = Array(12).fill(0);
      state.player.taps.forEach((s) => {
        const b = Math.min(11, Math.floor((s / dur) * 12));
        bins[b]++;
      });
      const maxVal = Math.max(...bins);
      const peakIdx = bins.indexOf(maxVal);
      const peakSec = Math.round((peakIdx + 0.5) * (dur / 12));
      state.savedCards.unshift({
        id: 'card-' + Date.now(),
        title: t.title,
        artist: t.artist,
        genre: t.genre,
        youtubeId: t.youtubeId,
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
    if (action === 'toggle-envelope') {
      handleToggleEnvelope(target.dataset.id);
      return;
    }
    if (action === 'open-player') {
      e.stopPropagation();
      openPlayer(target.dataset.id);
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
        mountYouTubePlayer(state.player.track.youtubeId);
        target.textContent = 'デモ音源へ切替';
      }
      updateWaveProgress();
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
