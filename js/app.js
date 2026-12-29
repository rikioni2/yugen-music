(function () {
  const DB = window.YugenDB;
  const MAX_BOOST = (DB && DB.MAX_BOOST) || 20;
  const MAX_TAGS = (DB && DB.MAX_TAGS) || 3;
  const GENRE_TAGS = (DB && DB.GENRE_TAGS) || [
    'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
  ];
  const MOOD_TAGS = (DB && DB.MOOD_TAGS) || [
    '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
  ];
  const PLAY_CONSUME_SEC = 15;
  const DENSITY_BINS = (DB && DB.DENSITY_BINS) || 60;

  const state = {
    tab: 'home',
    theme: 'calm',
    influence: 'balanced',
    dailyTracks: JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks)),
    openEnvelopes: {},
    animatingEnvelopes: {},
    savedCards: DB ? DB.getLocalCards() : JSON.parse(JSON.stringify(window.YUGEN_DATA.initialSavedCards)),
    cardsLoading: false,
    user: null,
    userProfile: null,
    authReady: false,
    authBusy: false,
    needsArtistNameSetup: false,
    editingArtistName: false,
    pendingCloudCard: null,
    creatorTracks: [],
    creatorLoading: false,
    creatorSaving: false,
    creatorSearch: '',
    creatorFilter: 'all',
    expandedTrackId: null,
    creatorForm: {
      title: '',
      artistName: '',
      artistOverridden: false,
      youtubeUrl: '',
      note: '',
      selectedGenres: [],
      selectedMoods: []
    },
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
      saved: false,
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

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function extractYouTubeId(urlOrId) {
    if (DB && typeof DB.extractYouTubeId === 'function') {
      return DB.extractYouTubeId(urlOrId);
    }
    if (!urlOrId) return null;
    const m = String(urlOrId).match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  }

  function getDefaultArtistName() {
    if (state.userProfile && state.userProfile.artistName) {
      return state.userProfile.artistName;
    }
    if (state.user && state.user.displayName) {
      return state.user.displayName;
    }
    return '';
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  /* ---- Extract TOP 3 Peak Timestamps ---- */
  function extractTopPeaks(bins, duration, count) {
    const dur = Math.max(1, duration || 60);
    const n = bins.length;
    if (n === 0) return [];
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
    const safeBins = Array.isArray(bins) && bins.length >= 2 ? bins : new Array(DENSITY_BINS).fill(0);
    const W = 320;
    const H = 76;
    const padTop = 14;
    const baseLine = H - 4;
    const usableH = baseLine - padTop;
    const n = safeBins.length;
    const maxVal = Math.max(opts.minScale || 1, ...safeBins);

    const pts = safeBins.map((v, i) => {
      const x = (i / Math.max(1, n - 1)) * W;
      const y = baseLine - (v / maxVal) * usableH;
      return { x, y, v };
    });

    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      lineD += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${W} ${baseLine} L 0 ${baseLine} Z`;

    const gradId = 'dg-' + String(opts.id || 'live').replace(/[^A-Za-z0-9_-]/g, '');
    const strokeCol = opts.stroke || '#F5C66C';
    const fillTop = opts.fillTop || 'rgba(245, 198, 108, 0.85)';
    const fillBot = opts.fillBot || 'rgba(245, 198, 108, 0.05)';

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
      const actualMax = Math.max(...safeBins);
      if (actualMax > 0) {
        const pIdx = safeBins.indexOf(actualMax);
        const p = pts[pIdx];
        const labelX = Math.max(44, Math.min(W - 44, p.x));
        const labelText = opts.peakLabel || '★ 最高潮';
        peakHtml = `
          <line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${baseLine}" stroke="${strokeCol}" stroke-width="1.2" stroke-dasharray="2 2" opacity="0.8" />
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${strokeCol}" stroke="#fff" stroke-width="1.5" />
          <text x="${labelX.toFixed(1)}" y="11" text-anchor="middle" font-size="9.5" font-weight="800" fill="${strokeCol}">${esc(labelText)}</text>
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

  /* ---- Header Auth UI & Modals ---- */
  function renderHeaderAuth() {
    const area = document.getElementById('headerAuthArea');
    const syncPill = document.getElementById('syncStatusPill');

    if (area) {
      if (state.user) {
        const displayName = getDefaultArtistName() || 'アカウント';
        const initial = displayName.slice(0, 1).toUpperCase();
        const avatarHtml = state.user.photoURL
          ? `<img class="auth-avatar" src="${esc(state.user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
          : `<span class="auth-avatar-fallback">${esc(initial)}</span>`;

        area.innerHTML = `
          <button class="auth-pill logged-in" data-action="open-account-modal" title="アカウント設定">
            ${avatarHtml}
            <span class="auth-pill-name">${esc(displayName)}</span>
          </button>
        `;
      } else {
        area.innerHTML = `
          <button class="auth-pill" data-action="header-login">
            ${state.authBusy ? 'ログイン中…' : 'Googleログイン'}
          </button>
        `;
      }
    }

    if (syncPill) {
      if (state.user) {
        syncPill.textContent = '☁ クラウド同期中';
        syncPill.classList.add('synced');
      } else {
        syncPill.textContent = 'ゲスト（ローカル保存）';
        syncPill.classList.remove('synced');
      }
    }
  }

  function openCloudPromptModal() {
    const modal = document.getElementById('cloudPromptModal');
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  function closeCloudPromptModal() {
    const modal = document.getElementById('cloudPromptModal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  function openAccountModal() {
    if (!state.user) return;
    const modal = document.getElementById('accountModal');
    const body = document.getElementById('accountModalBody');
    if (!modal || !body) return;

    const artistName = (state.userProfile && state.userProfile.artistName) || '';
    const displayName = state.user.displayName || 'Googleユーザー';
    const avatarHtml = state.user.photoURL
      ? `<img class="account-avatar-lg" src="${esc(state.user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
      : `<span class="auth-avatar-fallback" style="width:44px;height:44px;font-size:1rem;">${esc(displayName.slice(0, 1))}</span>`;

    body.innerHTML = `
      <div class="overlay-badge">☁ Googleアカウント連携中</div>
      <div class="account-profile">
        ${avatarHtml}
        <div style="min-width:0;">
          <div class="account-name">${esc(artistName || displayName)}</div>
          <div class="account-email">${esc(state.user.email || '')}</div>
        </div>
      </div>
      <div class="form-field-group" style="margin-bottom:14px;">
        <label class="form-label" for="modalArtistNameInput">
          <span>アーティスト名（活動名）</span>
          <span class="form-label-accent">${artistName ? '設定済み' : '未設定'}</span>
        </label>
        <div class="profile-edit-row">
          <input id="modalArtistNameInput" class="input-field" placeholder="例：RiKMoT" value="${esc(artistName || displayName)}" />
          <button class="btn-gold-sm" data-action="save-modal-artist-name">保存</button>
        </div>
      </div>
      <div class="overlay-actions">
        <button class="btn-ghost-full" data-action="logout" style="color:#E87C7C;">ログアウト</button>
        <button class="btn-ghost-full" data-action="close-account-modal">閉じる</button>
      </div>
    `;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeAccountModal() {
    const modal = document.getElementById('accountModal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  /* ---- Auth Flows & Firestore Loaders ---- */
  async function handleGoogleLogin(options) {
    const opts = options || {};
    if (!DB || !DB.isAvailable()) {
      showToast('Firebaseを読み込めませんでした。通信環境を確認してください');
      return null;
    }
    if (state.authBusy) return null;
    state.authBusy = true;
    renderHeaderAuth();
    if (state.tab === 'creator') renderCreator();

    try {
      const user = await DB.signInWithGoogle();
      if (!opts.silentToast) {
        showToast(`${user.displayName || 'Googleアカウント'} でログインしました`);
      }
      return user;
    } catch (err) {
      console.error('[Auth] Google sign-in error:', err);
      showToast(DB.formatAuthError(err));
      return null;
    } finally {
      state.authBusy = false;
      renderHeaderAuth();
      if (state.tab === 'creator') renderCreator();
    }
  }

  async function handleLogout() {
    if (!DB || !DB.isAvailable()) return;
    try {
      await DB.signOut();
      closeAccountModal();
      showToast('ログアウトしました');
    } catch (err) {
      console.error('[Auth] Sign-out error:', err);
      showToast('ログアウトに失敗しました');
    }
  }

  async function loadSavedCards() {
    if (!DB) return;
    state.cardsLoading = true;
    renderSavedCards();

    try {
      if (state.user) {
        state.savedCards = await DB.getKanseiCards(state.user.uid);
      } else {
        state.savedCards = DB.getLocalCards();
      }
    } catch (err) {
      console.error('[Cards] Failed to load cards:', err);
      state.savedCards = DB.getLocalCards();
      showToast('クラウド感性カードの読み込みに失敗したためローカル表示に切替えました');
    } finally {
      state.cardsLoading = false;
      renderSavedCards();
    }
  }

  async function loadDailyTracksFromFirestore() {
    if (!DB || !DB.isAvailable()) return;
    try {
      const publicTracks = await DB.getPublicTracks(20);
      if (!publicTracks || publicTracks.length === 0) return;

      const base = JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks));
      const existingPlays = {};
      state.dailyTracks.forEach((t) => { existingPlays[t.id] = t.playsLeft; });

      // Prioritize boosted tracks for Main/Sub, newest track for Spice slot guarantee
      const boosted = publicTracks.filter((t) => t.boosted);
      const newest = publicTracks[0];
      const usedIds = new Set();

      const pickTrack = (preferredList) => {
        for (const item of preferredList) {
          if (item && item.youtubeId && !usedIds.has(item.id)) {
            usedIds.add(item.id);
            return item;
          }
        }
        return null;
      };

      // Slot 2 (index 2): スパイス枠 -> newest registered track
      const spicePick = pickTrack([newest].concat(publicTracks));
      // Slot 0 (index 0): メイン枠 -> boosted if available
      const mainPick = boosted.length > 0 ? pickTrack(boosted) : null;
      // Slot 1 (index 1): サブ枠 -> next boosted or public track
      const subPick = publicTracks.length >= 2 ? pickTrack(boosted.concat(publicTracks)) : null;

      const mapping = [mainPick, subPick, spicePick];
      state.dailyTracks = base.map((slotDefault, idx) => {
        const picked = mapping[idx];
        if (!picked) {
          if (typeof existingPlays[slotDefault.id] === 'number') {
            slotDefault.playsLeft = existingPlays[slotDefault.id];
          }
          return slotDefault;
        }
        return {
          id: picked.id,
          slot: slotDefault.slot,
          slotSub: slotDefault.slotSub,
          icon: slotDefault.icon,
          title: picked.title,
          artist: picked.artistName,
          genre: picked.genre,
          duration: picked.duration || 180,
          playsLeft: typeof existingPlays[picked.id] === 'number' ? existingPlays[picked.id] : 3,
          youtubeId: picked.youtubeId,
          note: picked.note || `${picked.artistName} が登録した注目トラック（${picked.genre}）`
        };
      });

      renderEnvelopes();
    } catch (err) {
      // Fallback silently to default YUGEN_DATA.dailyTracks if tracks read is restricted or offline
      console.warn('[DailyTracks] Using fallback daily tracks:', err && err.message ? err.message : err);
    }
  }

  async function loadCreatorData() {
    if (!state.user || !DB || !DB.isAvailable()) {
      state.creatorTracks = [];
      return;
    }

    state.creatorLoading = true;
    if (state.tab === 'creator') renderCreator();

    try {
      const tracks = await DB.getCreatorTracks(state.user.uid);
      if (tracks.length > 0) {
        try {
          const aggMap = await DB.getKizamuAggregationsForTracks(tracks);
          tracks.forEach((t) => {
            const agg = aggMap[t.id];
            if (agg) {
              t.bins = agg.bins;
              t.taps = agg.totalTaps;
              t.logCount = agg.logCount;
              t.peakSec = agg.peakSec;
              if (agg.logCount > 0 && agg.duration) {
                t.duration = agg.duration;
              }
            }
          });
        } catch (aggErr) {
          console.warn('[Creator] Failed to aggregate kizamu_logs:', aggErr);
        }
      }
      state.creatorTracks = tracks;
    } catch (err) {
      console.error('[Creator] Failed to load creator tracks:', err);
      showToast('楽曲データの読み込みに失敗しました');
    } finally {
      state.creatorLoading = false;
      if (state.tab === 'creator') renderCreator();
    }
  }

  async function refreshTrackHeatmap(trackId) {
    if (!DB || !DB.isAvailable() || !trackId) return;
    const track = state.creatorTracks.find((t) => t.id === trackId);
    if (!track) return;

    try {
      const agg = await DB.getKizamuAggregationForTrack(trackId, track.duration || 180);
      track.bins = agg.bins;
      track.taps = agg.totalTaps;
      track.logCount = agg.logCount;
      track.peakSec = agg.peakSec;
      if (agg.logCount > 0 && agg.duration) {
        track.duration = agg.duration;
      }
      if (state.tab === 'creator') renderCreator();
    } catch (err) {
      console.warn('[Heatmap] Refresh failed:', err);
    }
  }

  async function handleAuthUserChange(user) {
    state.authReady = true;
    state.user = user || null;

    if (!user) {
      state.userProfile = null;
      state.needsArtistNameSetup = false;
      state.editingArtistName = false;
      state.creatorTracks = [];
      state.creatorForm.artistName = '';
      state.creatorForm.artistOverridden = false;
      renderHeaderAuth();
      await loadSavedCards();
      if (state.tab === 'creator') renderCreator();
      return;
    }

    renderHeaderAuth();

    try {
      const { profile, needsArtistNameSetup } = await DB.ensureUserProfile(user);
      state.userProfile = profile;
      state.needsArtistNameSetup = needsArtistNameSetup;

      if (profile && profile.influence) {
        state.influence = profile.influence;
        try { localStorage.setItem('yugen_influence', state.influence); } catch (_) {}
        syncInfluenceUI();
      }

      if (!state.creatorForm.artistOverridden) {
        state.creatorForm.artistName = getDefaultArtistName();
      }
    } catch (err) {
      console.error('[Profile] ensureUserProfile failed:', err);
      if (!state.creatorForm.artistOverridden) {
        state.creatorForm.artistName = user.displayName || '';
      }
    }

    renderHeaderAuth();

    // If user just signed in from the guest cloud-save prompt, save the pending card to Firestore
    if (state.pendingCloudCard) {
      const cardToUpload = state.pendingCloudCard;
      state.pendingCloudCard = null;
      closeCloudPromptModal();
      try {
        await DB.saveKanseiCard(user.uid, cardToUpload);
        showToast('感性カードをクラウドに保存しました！');
      } catch (err) {
        console.error('[Cards] Pending card upload failed:', err);
        showToast('クラウド保存に失敗しました');
      }
    }

    await Promise.all([
      loadSavedCards(),
      loadCreatorData()
    ]);

    if (state.tab === 'creator') renderCreator();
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
        <div class="envelope-wrapper ${isOpen ? 'is-open is-spinning' : ''}" id="env-${esc(t.id)}" data-track-id="${esc(t.id)}">
          <div class="envelope-stage" data-action="toggle-envelope" data-id="${esc(t.id)}">
            <div class="env-back"></div>
            <span class="cyber-status">${isOpen ? 'UNLOCKED' : 'ENCRYPTED // 21:00'}</span>

            <div class="env-vinyl">
              <div class="env-vinyl-label">
                <span>${esc(t.icon)}</span>
                <span>${esc(t.slot.replace('枠', ''))}</span>
              </div>
            </div>

            <div class="env-card" data-action="noop">
              <div class="env-card-top">
                <span class="slot-badge">${esc(t.icon)} ${esc(t.slot)}｜${esc(t.slotSub)}</span>
                <span class="genre-badge">${esc(t.genre)}</span>
              </div>
              <h3 class="env-card-title">${esc(t.title)}</h3>
              <p class="env-card-artist">${esc(t.artist)}</p>
              <p class="env-card-note">${esc(t.note)}</p>
              <div class="env-card-foot">
                <span class="plays-left">残り再生: ${t.playsLeft}回</span>
                <button class="listen-btn" data-action="open-player" data-id="${esc(t.id)}">
                  ▶ この曲を聴く
                </button>
              </div>
            </div>

            <div class="env-front">
              <div class="env-front-meta">
                <div>
                  <div class="env-slot-title">${esc(t.icon)} ${esc(t.slot)}｜${esc(t.slotSub)}</div>
                  <div class="env-slot-sub">${esc(t.genre)} ・ 残り${t.playsLeft}回</div>
                </div>
                <span class="env-tap-hint">${isOpen ? 'タップでしまう' : 'タップで開封'}</span>
              </div>
            </div>

            <div class="env-flap"></div>
            <div class="env-seal">${esc(t.icon)}</div>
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
            data-yt="${esc(meta.youtubeId)}"
            data-title="${esc(meta.title)}"
            data-artist="${esc(meta.artist)}"
            data-genre="${esc(meta.genre)}"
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
    const banner = document.getElementById('cardsAuthBanner');
    if (banner) {
      if (!state.user) {
        banner.innerHTML = `
          <div class="cloud-banner">
            <div class="cloud-banner-text">
              <strong>☁ クラウド保存に切り替えられます</strong>
              未ログイン時はこの端末（localStorage）に保存されます。Googleログインでクラウド同期が可能です。
            </div>
            <button class="cloud-banner-btn" data-action="cards-login">ログイン</button>
          </div>
        `;
      } else {
        banner.innerHTML = '';
      }
    }

    const el = document.getElementById('savedCardsList');
    if (!el) return;

    if (state.cardsLoading) {
      el.innerHTML = `<div class="empty-state-box">感性カードを読み込み中…</div>`;
      return;
    }

    if (!state.savedCards || state.savedCards.length === 0) {
      el.innerHTML = `
        <div class="empty-state-box">
          まだ保存された感性カードがありません。<br />
          「今日の3曲」から楽曲を聴いて、心が動いた瞬間を刻んでみましょう。
        </div>
      `;
      return;
    }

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
      const sourceLabel = c.source === 'cloud' ? ' ・ ☁ クラウド' : (c.source === 'local' ? ' ・ 端末保存' : '');
      return `
        <article class="kansei-card">
          <div class="kansei-head">
            <div>
              <h3 class="kansei-title">${esc(c.title)}</h3>
              <div class="kansei-meta">${esc(c.artist)} ・ ${esc(c.genre)} ・ ${esc(c.date)}${sourceLabel}</div>
            </div>
            <span class="kansei-count">✦ ${c.totalTaps}刻み</span>
          </div>
          <div class="kansei-svg-wrap" data-scrub-graph="1" data-bins="${c.bins.join(',')}" data-duration="${dur}">
            ${svgHtml}
            ${buildTimeTicksHtml(dur)}
          </div>
          <div class="kansei-meta">盛り上がりTOP3（タップで2秒前から再生）：</div>
          ${chipsHtml || '<div class="kansei-meta" style="margin-top:4px;">ピークデータなし</div>'}
          <div class="kansei-actions">
            <a class="btn-outline" href="${esc(ytUrl)}" target="_blank" rel="noopener">YouTubeで開く・保存</a>
            <button class="btn-outline" data-action="copy-url" data-url="${esc(ytUrl)}">URLコピー</button>
          </div>
        </article>
      `;
    }).join('');
  }

  /* ---- Render Creator Studio ---- */
  function renderCreator() {
    const root = document.getElementById('creatorRoot');
    if (!root) return;

    if (!state.user) {
      root.innerHTML = `
        <div class="creator-box">
          <h3>クリエイタースタジオへログイン</h3>
          <p style="font-size:0.8rem; color:var(--text-sub); line-height:1.55; margin:0 0 14px;">
            Googleアカウントでログインすると、アーティストプロフィールの設定、YouTube楽曲の登録、およびFirestore上の秒単位感情ヒートマップ分析が利用できます。
          </p>
          <button class="google-btn" data-action="creator-login" ${state.authBusy ? 'disabled' : ''}>
            ${state.authBusy ? 'Googleログイン処理中…' : 'Googleアカウントでログイン'}
          </button>
        </div>
      `;
      return;
    }

    const profileArtistName = (state.userProfile && state.userProfile.artistName) || '';
    const displayName = state.user.displayName || 'Creator';
    const avatarHtml = state.user.photoURL
      ? `<img class="profile-avatar" src="${esc(state.user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
      : `<span class="auth-avatar-fallback" style="width:40px;height:40px;font-size:0.95rem;">${esc((profileArtistName || displayName).slice(0, 1))}</span>`;

    const showProfileEditor = state.needsArtistNameSetup || state.editingArtistName;
    const profileHtml = `
      <div class="creator-box profile-card">
        <h3>アーティストプロフィール</h3>
        ${state.needsArtistNameSetup ? `
          <div class="profile-setup-alert">
            初回ログインありがとうございます！楽曲登録に使われる<strong>アーティスト名（活動名）</strong>を設定してください。
          </div>
        ` : ''}
        <div class="profile-row">
          <div class="profile-user">
            ${avatarHtml}
            <div style="min-width:0;">
              <div class="profile-name">${esc(profileArtistName || '活動名未設定（' + displayName + '）')}</div>
              <div class="profile-sub">${esc(state.user.email || '')}</div>
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-shrink:0;">
            ${!showProfileEditor ? `<button class="btn-subtle-sm" data-action="edit-artist-name">編集</button>` : ''}
            <button class="btn-subtle-sm" data-action="logout">ログアウト</button>
          </div>
        </div>
        ${showProfileEditor ? `
          <div class="profile-edit-row">
            <input id="artistProfileInput" class="input-field" placeholder="アーティスト名（例：RiKMoT）" value="${esc(profileArtistName || displayName)}" />
            <button class="btn-gold-sm" data-action="save-artist-name">保存</button>
            ${!state.needsArtistNameSetup ? `<button class="btn-subtle-sm" data-action="cancel-edit-artist-name">取消</button>` : ''}
          </div>
        ` : ''}
      </div>
    `;

    // Tag Picker state
    const totalSelectedTags = state.creatorForm.selectedGenres.length + state.creatorForm.selectedMoods.length;
    const atTagLimit = totalSelectedTags >= MAX_TAGS;

    const genreChipsHtml = GENRE_TAGS.map((tag) => {
      const sel = state.creatorForm.selectedGenres.includes(tag);
      const dim = !sel && atTagLimit ? 'dimmed' : '';
      return `
        <button type="button" class="tag-chip ${sel ? 'selected' : ''} ${dim}"
          data-action="toggle-tag" data-group="genre" data-tag="${esc(tag)}">
          ${sel ? '✓ ' : ''}${esc(tag)}
        </button>
      `;
    }).join('');

    const moodChipsHtml = MOOD_TAGS.map((tag) => {
      const sel = state.creatorForm.selectedMoods.includes(tag);
      const dim = !sel && atTagLimit ? 'dimmed' : '';
      return `
        <button type="button" class="tag-chip mood ${sel ? 'selected' : ''} ${dim}"
          data-action="toggle-tag" data-group="mood" data-tag="${esc(tag)}">
          ${sel ? '✓ ' : ''}${esc(tag)}
        </button>
      `;
    }).join('');

    // YouTube URL validation preview
    const urlVal = state.creatorForm.youtubeUrl.trim();
    const detectedYtId = extractYouTubeId(urlVal);
    let ytHintClass = '';
    let ytHintText = 'YouTube URLから11文字の動画IDを自動抽出します';
    if (urlVal) {
      if (detectedYtId) {
        ytHintClass = 'ok';
        ytHintText = `✓ 動画IDを抽出しました: ${detectedYtId}`;
      } else {
        ytHintClass = 'err';
        ytHintText = '有効なYouTube URL（watch?v= / youtu.be/ 等）を入力してください';
      }
    }

    const boostCount = state.creatorTracks.filter((t) => t.boosted).length;
    const filtered = state.creatorTracks.filter((t) => {
      const q = state.creatorSearch.trim().toLowerCase();
      const matchQ = !q
        || t.title.toLowerCase().includes(q)
        || t.genre.toLowerCase().includes(q)
        || (t.artistName || '').toLowerCase().includes(q);
      const matchF = state.creatorFilter === 'all'
        || (state.creatorFilter === 'boosted' && t.boosted)
        || (state.creatorFilter === 'normal' && !t.boosted);
      return matchQ && matchF;
    });

    const listHtml = state.creatorLoading
      ? `<div class="empty-state-box">Firestoreから楽曲と刻み集計を読み込み中…</div>`
      : filtered.map((t) => {
          const expanded = state.expandedTrackId === t.id;
          const dur = t.duration || 180;
          const ytId = t.youtubeId || extractYouTubeId(t.youtubeUrl) || '';
          const hasKizamu = t.taps > 0;
          const svgHtml = buildDensitySvg(t.bins, {
            id: 'cr-' + t.id,
            stroke: '#F3D179',
            fillTop: 'rgba(212, 175, 55, 0.72)',
            fillBot: 'rgba(212, 175, 55, 0.04)',
            showPeak: hasKizamu,
            peakLabel: hasKizamu ? `★ ${fmtTime(t.peakSec)} 最多反応` : ''
          });
          const chipsHtml = buildPeakChipsHtml(t.bins, dur, {
            youtubeId: ytId,
            title: t.title,
            artist: t.artistName || profileArtistName || displayName,
            genre: t.genre
          });
          const tagsHtml = (t.tags && t.tags.length > 0)
            ? `<div class="creator-tags-row">${t.tags.map((tg) => `<span class="creator-tag-pill">${esc(tg)}</span>`).join('')}</div>`
            : '';

          return `
            <div class="creator-track ${expanded ? 'expanded' : ''}">
              <div class="creator-track-head">
                <div style="cursor:pointer; flex:1; min-width:0;" data-action="toggle-heatmap" data-id="${esc(t.id)}">
                  <div class="creator-track-title">${esc(t.title)}</div>
                  <div class="creator-track-sub">
                    ${esc(t.artistName || profileArtistName || displayName)} ・ ログ ${t.logCount || 0}件 ・ ✦ ${t.taps || 0}刻み
                  </div>
                  ${tagsHtml}
                </div>
                <button class="boost-toggle ${t.boosted ? 'on' : ''}" data-action="toggle-boost" data-id="${esc(t.id)}">
                  ${t.boosted ? '★ ブーストON' : '☆ 通常枠'}
                </button>
              </div>
              <div class="heatmap-drawer">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                  <span style="font-size:0.74rem; color:var(--text-sub);">秒単位 感情ヒートマップ（kizamu_logs集計）</span>
                  <button class="btn-subtle-sm" style="padding:3px 8px; font-size:0.66rem;" data-action="refresh-heatmap" data-id="${esc(t.id)}">↻ 更新</button>
                </div>
                <div class="kansei-svg-wrap" data-scrub-graph="1" data-bins="${t.bins.join(',')}" data-duration="${dur}">
                  ${svgHtml}
                  ${buildTimeTicksHtml(dur)}
                </div>
                ${hasKizamu ? `
                  <div style="font-size:0.72rem; color:var(--text-sub); margin-top:6px;">反応TOP3（タップで2秒前から頭出し確認）：</div>
                  ${chipsHtml}
                ` : `
                  <div class="heatmap-empty-note">
                    まだ刻みログが集計されていません。リスナーが再生中に「刻む」と、ここに秒単位の感情ヒートマップが表示されます。
                  </div>
                `}
                <div style="display:flex; gap:8px; margin-top:8px;">
                  <button class="btn-outline" data-action="play-creator-track" data-id="${esc(t.id)}">▶ 試聴して刻みをテスト</button>
                  <a class="btn-outline" href="https://www.youtube.com/watch?v=${esc(ytId)}" target="_blank" rel="noopener">YouTube確認</a>
                </div>
              </div>
            </div>
          `;
        }).join('');

    const emptyTracksHtml = state.creatorTracks.length === 0
      ? `<div class="empty-state-box">まだ登録された楽曲がありません。上のフォームから最初の1曲を登録してみましょう。</div>`
      : `<div class="empty-state-box">検索・フィルター条件に一致する楽曲がありません。</div>`;

    root.innerHTML = `
      ${profileHtml}

      <div class="creator-box">
        <h3>新規楽曲の登録（YouTube埋め込み）</h3>
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="form-field-group">
            <label class="form-label" for="newTitle"><span>曲タイトル *</span></label>
            <input id="newTitle" class="input-field" placeholder="例：Aurora Signal" value="${esc(state.creatorForm.title)}" />
          </div>

          <div class="form-field-group">
            <label class="form-label" for="newArtist">
              <span>アーティスト名</span>
              <span style="font-size:0.66rem;">プロフィールから自動セット（曲単位で変更可）</span>
            </label>
            <input id="newArtist" class="input-field" placeholder="アーティスト名" value="${esc(state.creatorForm.artistOverridden ? state.creatorForm.artistName : getDefaultArtistName())}" />
          </div>

          <div class="form-field-group">
            <div class="form-label">
              <span>ジャンル ＆ ムード タグ *</span>
              <span class="form-label-accent">選択中: ${totalSelectedTags} / ${MAX_TAGS}</span>
            </div>
            <div class="tag-section">
              <div>
                <div class="tag-group-title">ジャンル</div>
                <div class="tag-grid">${genreChipsHtml}</div>
              </div>
              <div>
                <div class="tag-group-title">ムード</div>
                <div class="tag-grid">${moodChipsHtml}</div>
              </div>
            </div>
          </div>

          <div class="form-field-group">
            <label class="form-label" for="newUrl"><span>YouTube URL *</span></label>
            <input id="newUrl" class="input-field" placeholder="https://www.youtube.com/watch?v=... または youtu.be/..." value="${esc(state.creatorForm.youtubeUrl)}" />
            <div id="ytUrlHint" class="yt-preview-hint ${ytHintClass}">${esc(ytHintText)}</div>
          </div>

          <div class="form-field-group">
            <label class="form-label" for="newNote"><span>ひとことライナーノーツ（任意）</span></label>
            <input id="newNote" class="input-field" placeholder="例：深夜のドライブに合う浮遊感ビート。45秒目の転調に注目。" value="${esc(state.creatorForm.note)}" />
          </div>

          <button class="google-btn" data-action="add-creator-track" ${state.creatorSaving ? 'disabled' : ''}>
            ${state.creatorSaving ? 'Firestoreへ登録中…' : '楽曲を登録する（スパイス枠保証）'}
          </button>
        </div>
      </div>

      <div class="creator-box">
        <h3>登録楽曲の管理 ＆ 公平性ブースト上限</h3>
        <div class="boost-meter">
          <div class="boost-meter-top">
            <span>ブースト適用中（1アーティスト上限${MAX_BOOST}曲）</span>
            <span style="color:var(--accent);">${boostCount} / ${MAX_BOOST} 曲</span>
          </div>
          <div class="boost-bar-bg">
            <div class="boost-bar-fill" style="width:${Math.min(100, (boostCount / MAX_BOOST) * 100)}%"></div>
          </div>
        </div>

        <div class="filter-row">
          <input id="creatorSearchInput" class="input-field" placeholder="曲名・タグ・アーティストで検索..." value="${esc(state.creatorSearch)}" />
          <select id="creatorFilterSelect" class="input-field" style="max-width:130px;">
            <option value="all" ${state.creatorFilter === 'all' ? 'selected' : ''}>すべて (${state.creatorTracks.length})</option>
            <option value="boosted" ${state.creatorFilter === 'boosted' ? 'selected' : ''}>ブーストON</option>
            <option value="normal" ${state.creatorFilter === 'normal' ? 'selected' : ''}>通常枠</option>
          </select>
        </div>

        <div>${listHtml || emptyTracksHtml}</div>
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
    state.player.saved = false;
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
      if (typeof t.playsLeft === 'number') {
        t.playsLeft = Math.max(0, t.playsLeft - 1);
        renderEnvelopes();
        showToast(`再生回数を1回消費しました（残り${t.playsLeft}回）`);
      }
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

  async function finishAndSaveCard() {
    const t = state.player.track;
    const tapsCopy = state.player.taps.slice();
    const densityCopy = state.player.density.slice();
    const dur = Math.max(1, Math.floor(state.player.duration || 60));

    if (!t || state.player.saved || tapsCopy.length === 0 || t.isPreview) {
      closePlayer();
      return;
    }

    state.player.saved = true;
    const maxVal = Math.max(...densityCopy);
    const peakIdx = densityCopy.indexOf(maxVal);
    const peakSec = Math.round((peakIdx / Math.max(1, DENSITY_BINS - 1)) * dur);

    const cardPayload = {
      trackId: t.id,
      title: t.title,
      artist: t.artist,
      genre: t.genre,
      youtubeId: t.youtubeId,
      duration: dur,
      totalTaps: tapsCopy.length,
      taps: tapsCopy,
      bins: densityCopy,
      peakSec
    };

    closePlayer();

    // 1. Save kizamu log to Firestore kizamu_logs (for creator heatmap aggregation)
    if (DB && DB.isAvailable()) {
      DB.saveKizamuLog({
        trackId: t.id,
        youtubeId: t.youtubeId,
        trackTitle: t.title,
        artistName: t.artist,
        userUid: state.user ? state.user.uid : null,
        taps: tapsCopy,
        bins: densityCopy,
        peakSec,
        duration: dur
      }).then(() => {
        // Refresh creator heatmap if this track belongs to the signed-in creator
        if (state.user && state.creatorTracks.some((ct) => ct.id === t.id)) {
          refreshTrackHeatmap(t.id);
        }
      }).catch((err) => {
        console.error('[KizamuLogs] Save failed:', err);
      });
    }

    // 2. Save Kansei card to Firestore (logged in) or localStorage + optional cloud prompt (guest)
    if (state.user && DB && DB.isAvailable()) {
      try {
        const savedCard = await DB.saveKanseiCard(state.user.uid, cardPayload);
        state.savedCards.unshift(savedCard);
        renderSavedCards();
        showToast('感性カードと刻みデータをクラウドに保存しました！');
      } catch (err) {
        console.error('[Cards] Cloud save failed, falling back to localStorage:', err);
        const localCard = await DB.saveKanseiCard(null, cardPayload);
        state.savedCards.unshift(localCard);
        renderSavedCards();
        showToast('クラウド保存に失敗したため端末に保存しました');
      }
    } else {
      const localCard = DB
        ? await DB.saveKanseiCard(null, cardPayload)
        : Object.assign({ id: 'card-' + Date.now(), date: 'たった今', source: 'local' }, cardPayload);
      state.savedCards.unshift(localCard);
      renderSavedCards();
      state.pendingCloudCard = cardPayload;
      showToast('感性カードをローカルに保存しました');
      if (DB && DB.isAvailable()) {
        openCloudPromptModal();
      }
    }
  }

  /* ---- Artist Name Save Helper ---- */
  async function handleSaveArtistName(inputId) {
    if (!state.user || !DB) return;
    const input = document.getElementById(inputId);
    const name = (input ? input.value : '').trim();
    if (!name) {
      showToast('アーティスト名を入力してください');
      return;
    }

    try {
      const savedName = await DB.saveArtistName(state.user.uid, name);
      if (!state.userProfile) state.userProfile = { uid: state.user.uid };
      state.userProfile.artistName = savedName;
      state.needsArtistNameSetup = false;
      state.editingArtistName = false;
      if (!state.creatorForm.artistOverridden) {
        state.creatorForm.artistName = savedName;
      }
      renderHeaderAuth();
      if (state.tab === 'creator') renderCreator();
      if (inputId === 'modalArtistNameInput') closeAccountModal();
      showToast(`アーティスト名を「${savedName}」に保存しました`);
    } catch (err) {
      console.error('[Profile] Save artist name failed:', err);
      showToast('アーティスト名の保存に失敗しました');
    }
  }

  /* ---- Creator Track Creation ---- */
  async function handleAddCreatorTrack() {
    if (!state.user || !DB || !DB.isAvailable()) {
      showToast('ログインが必要です');
      return;
    }
    if (state.creatorSaving) return;

    const title = state.creatorForm.title.trim();
    const artistName = (state.creatorForm.artistName || getDefaultArtistName()).trim();
    const url = state.creatorForm.youtubeUrl.trim();
    const note = state.creatorForm.note.trim();
    const genres = state.creatorForm.selectedGenres.slice();
    const moods = state.creatorForm.selectedMoods.slice();
    const tags = genres.concat(moods);

    if (!title) {
      showToast('曲タイトルを入力してください');
      return;
    }
    if (!artistName) {
      showToast('アーティスト名を入力してください');
      return;
    }
    if (tags.length === 0) {
      showToast('ジャンルまたはムードのタグを1〜3つ選択してください');
      return;
    }
    const youtubeId = extractYouTubeId(url);
    if (!youtubeId) {
      showToast('有効なYouTube URL（11文字の動画ID）を入力してください');
      return;
    }

    state.creatorSaving = true;
    renderCreator();

    try {
      const created = await DB.createTrack({
        ownerUid: state.user.uid,
        artistName,
        title,
        genres,
        moods,
        tags,
        youtubeUrl: url,
        youtubeId,
        duration: 180,
        note,
        boosted: false
      });

      state.creatorTracks.unshift(created);
      state.creatorForm.title = '';
      state.creatorForm.youtubeUrl = '';
      state.creatorForm.note = '';
      state.creatorForm.selectedGenres = [];
      state.creatorForm.selectedMoods = [];
      state.creatorForm.artistOverridden = false;
      state.creatorForm.artistName = getDefaultArtistName();

      showToast(`「${title}」をFirestoreに登録しました（動画ID: ${youtubeId}）`);
      loadDailyTracksFromFirestore();
    } catch (err) {
      console.error('[Creator] Create track failed:', err);
      showToast(err && err.message ? err.message : '楽曲の登録に失敗しました');
    } finally {
      state.creatorSaving = false;
      renderCreator();
    }
  }

  /* ---- Boost Toggle with Firestore Persistence ---- */
  async function handleToggleBoost(trackId) {
    const track = state.creatorTracks.find((t) => t.id === trackId);
    if (!track || !DB || !DB.isAvailable()) return;

    const nextBoosted = !track.boosted;
    if (nextBoosted) {
      const count = state.creatorTracks.filter((t) => t.boosted).length;
      if (count >= MAX_BOOST) {
        showToast(`公平性ルールにより、ブースト上限は1アーティスト${MAX_BOOST}曲までです`);
        return;
      }
    }

    track.boosted = nextBoosted;
    renderCreator();

    try {
      await DB.updateTrackBoost(track.id, nextBoosted);
      showToast(nextBoosted ? `「${track.title}」をブーストONにしました` : `「${track.title}」を通常枠に戻しました`);
    } catch (err) {
      console.error('[Boost] Update failed:', err);
      track.boosted = !nextBoosted;
      renderCreator();
      showToast('ブースト状態の保存に失敗しました');
    }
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
    // Backdrop click closes overlay modals
    if (e.target && e.target.id === 'cloudPromptModal') {
      state.pendingCloudCard = null;
      closeCloudPromptModal();
      return;
    }
    if (e.target && e.target.id === 'accountModal') {
      closeAccountModal();
      return;
    }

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
      if (state.tab === 'creator') {
        renderCreator();
        if (state.user && state.creatorTracks.length === 0 && !state.creatorLoading) {
          loadCreatorData();
        }
      }
      if (state.tab === 'cards') renderSavedCards();
      return;
    }
    if (action === 'set-influence') {
      state.influence = target.dataset.level;
      try { localStorage.setItem('yugen_influence', state.influence); } catch (_) {}
      syncInfluenceUI();
      if (state.user && DB && DB.isAvailable()) {
        DB.saveUserInfluence(state.user.uid, state.influence).catch(() => {});
      }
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
    if (action === 'play-creator-track') {
      const tr = state.creatorTracks.find((x) => x.id === target.dataset.id);
      if (!tr) return;
      openPlayerWithTrack({
        id: tr.id,
        title: tr.title,
        artist: tr.artistName || getDefaultArtistName(),
        genre: tr.genre,
        youtubeId: tr.youtubeId,
        duration: tr.duration || 180,
        isPreview: false
      }, 0);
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

    /* ---- Auth & Profile Actions ---- */
    if (action === 'header-login' || action === 'cards-login' || action === 'creator-login') {
      handleGoogleLogin();
      return;
    }
    if (action === 'cloud-prompt-login') {
      handleGoogleLogin({ silentToast: true });
      return;
    }
    if (action === 'cloud-prompt-dismiss') {
      state.pendingCloudCard = null;
      closeCloudPromptModal();
      return;
    }
    if (action === 'open-account-modal') {
      openAccountModal();
      return;
    }
    if (action === 'close-account-modal') {
      closeAccountModal();
      return;
    }
    if (action === 'logout') {
      handleLogout();
      return;
    }
    if (action === 'edit-artist-name') {
      state.editingArtistName = true;
      renderCreator();
      const input = document.getElementById('artistProfileInput');
      if (input) input.focus();
      return;
    }
    if (action === 'cancel-edit-artist-name') {
      state.editingArtistName = false;
      renderCreator();
      return;
    }
    if (action === 'save-artist-name') {
      handleSaveArtistName('artistProfileInput');
      return;
    }
    if (action === 'save-modal-artist-name') {
      handleSaveArtistName('modalArtistNameInput');
      return;
    }

    /* ---- Creator Tag Picker & Tracks ---- */
    if (action === 'toggle-tag') {
      const group = target.dataset.group;
      const tag = target.dataset.tag;
      const list = group === 'genre' ? state.creatorForm.selectedGenres : state.creatorForm.selectedMoods;
      const idx = list.indexOf(tag);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        const total = state.creatorForm.selectedGenres.length + state.creatorForm.selectedMoods.length;
        if (total >= MAX_TAGS) {
          showToast(`タグはジャンル・ムード合わせて最大${MAX_TAGS}つまで選択できます`);
          return;
        }
        list.push(tag);
      }
      renderCreator();
      return;
    }
    if (action === 'add-creator-track') {
      handleAddCreatorTrack();
      return;
    }
    if (action === 'toggle-heatmap') {
      const id = target.dataset.id;
      const opening = state.expandedTrackId !== id;
      state.expandedTrackId = opening ? id : null;
      renderCreator();
      if (opening) {
        refreshTrackHeatmap(id);
      }
      return;
    }
    if (action === 'refresh-heatmap') {
      e.stopPropagation();
      refreshTrackHeatmap(target.dataset.id);
      showToast('刻みログの集計を再読み込みしました');
      return;
    }
    if (action === 'toggle-boost') {
      handleToggleBoost(target.dataset.id);
      return;
    }
  });

  document.addEventListener('input', (e) => {
    if (!e.target) return;
    const id = e.target.id;

    if (id === 'newTitle') {
      state.creatorForm.title = e.target.value;
      return;
    }
    if (id === 'newArtist') {
      state.creatorForm.artistName = e.target.value;
      state.creatorForm.artistOverridden = true;
      return;
    }
    if (id === 'newNote') {
      state.creatorForm.note = e.target.value;
      return;
    }
    if (id === 'newUrl') {
      state.creatorForm.youtubeUrl = e.target.value;
      const hint = document.getElementById('ytUrlHint');
      if (hint) {
        const v = e.target.value.trim();
        const ytId = extractYouTubeId(v);
        if (!v) {
          hint.className = 'yt-preview-hint';
          hint.textContent = 'YouTube URLから11文字の動画IDを自動抽出します';
        } else if (ytId) {
          hint.className = 'yt-preview-hint ok';
          hint.textContent = `✓ 動画IDを抽出しました: ${ytId}`;
        } else {
          hint.className = 'yt-preview-hint err';
          hint.textContent = '有効なYouTube URL（watch?v= / youtu.be/ 等）を入力してください';
        }
      }
      return;
    }
    if (id === 'creatorSearchInput') {
      state.creatorSearch = e.target.value;
      renderCreator();
      const input = document.getElementById('creatorSearchInput');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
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
  renderHeaderAuth();
  renderEnvelopes();
  renderSavedCards();
  loadDailyTracksFromFirestore();

  if (DB && typeof DB.onAuthStateChanged === 'function') {
    DB.onAuthStateChanged((user) => {
      handleAuthUserChange(user);
    });
  }
})();
