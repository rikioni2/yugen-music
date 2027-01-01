(function () {
  const DB = window.YugenDB;
  const REC = window.YugenRecommender;
  const SHARE = window.YugenShare;
  const APP_VERSION = 'v36';
  const MAX_BOOST = (DB && DB.MAX_BOOST) || 20;
  const MAX_TAGS = (DB && DB.MAX_TAGS) || 3;
  // v36: 感性カード再会UI定数（1行調整可・Firestore / revealMeta非書込）
  const HALL_OF_FAME_LIMIT = 5;
  const STORAGE_KEY_HALL_OF_FAME = 'yugen_hall_of_fame_v1';
  const STORAGE_KEY_CARD_LAST_VIEWED = 'yugen_card_last_viewed_v1';
  // v36: クリエイター無料枠目安・B案消化型ブースト定数（試験運用中は非ブロック）
  const FREE_PUBLIC_TRACK_LIMIT = 3;
  const FREE_TOTAL_TRACK_LIMIT = 10;
  const BOOST_REACH_TARGET_PER_SLOT = 20;
  const ENFORCE_FREE_TRACK_LIMIT = false;
  const MAX_TAPS = 1000; // firestore.rules の taps.size() <= 1000 制約と完全一致
  const HOLD_THRESHOLD_MS = 250;
  const HOLD_TICK_MS = 250;
  const RECORD_SPIN_MS = 1500; // 1.5秒（CSS・JSタイマー・回転音・unMuteを一元管理）
  const PWA_BANNER_DISMISSED_KEY = 'yugen_pwa_banner_dismissed';
  const MAILBOX_COLLECTED_KEY = 'yugen_mailbox_collected_date_v1';
  const ONBOARDING_DONE_KEY = 'yugen_onboarding_done_v1';
  const DISCOVER_CACHE_KEY = 'yugen_discover_cache_v1';
  const REVEAL_META_STORAGE_KEY = 'yugen_track_reveal_meta_v1';
  const MINOR_GEM_DROP_SEC = 120; // 再生開始2:00到達で原石落下演出（minorのみ・1曲1回）
  const SEED_TAGS_STORAGE_KEY = 'yugen_seed_tags';
  const FAILED_TRACKS_STORAGE_KEY = 'yugen_failed_tracks_by_day';
  const TRACK_FEEDBACK_STORAGE_KEY = 'yugen_track_feedback_v1';
  const BONUS_ENVELOPE_STORAGE_KEY = 'yugen_bonus_envelope_v1';
  const BONUS_TRACK_HISTORY_KEY = 'yugen_bonus_track_ids_v1';
  const PLAYER_VISUAL_MODE_KEY = 'yugen_player_visual_mode';
  const REGULAR_SLOTS = ['メイン枠', 'サブ枠', 'スパイス枠'];
  const MAX_ERROR_AUTO_RETRIES = 3;
  const isDebugMode = (() => {
    try {
      return new URLSearchParams(window.location.search).get('debug') === '1';
    } catch (_) {
      return false;
    }
  })();
  const GENRE_TAGS = (DB && DB.GENRE_TAGS) || [
    'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
  ];
  const MOOD_TAGS = (DB && DB.MOOD_TAGS) || [
    '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
  ];
  const PLAY_CONSUME_SEC = 15;
  const DENSITY_BINS = (DB && DB.DENSITY_BINS) || 60;

  function loadSeedTagsFromStorage() {
    try {
      const raw = localStorage.getItem(SEED_TAGS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const allowed = new Set(GENRE_TAGS.concat(MOOD_TAGS));
      return parsed.filter((t) => allowed.has(t)).slice(0, 3);
    } catch (_) {
      return [];
    }
  }

  function saveSeedTagsToStorage(tags) {
    try {
      localStorage.setItem(SEED_TAGS_STORAGE_KEY, JSON.stringify((tags || []).slice(0, 3)));
    } catch (_) {}
  }

  function loadMailboxCollectedDate() {
    try {
      return localStorage.getItem(MAILBOX_COLLECTED_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function saveMailboxCollectedDate(dateKey) {
    try {
      if (dateKey) localStorage.setItem(MAILBOX_COLLECTED_KEY, String(dateKey));
      else localStorage.removeItem(MAILBOX_COLLECTED_KEY);
    } catch (_) {}
  }

  function isOnboardingDone() {
    try {
      return localStorage.getItem(ONBOARDING_DONE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function markOnboardingDone() {
    try {
      localStorage.setItem(ONBOARDING_DONE_KEY, '1');
    } catch (_) {}
  }

  /* ---- /api/discover 日次キャッシュ ＆ 刻印後種明かしメタ（localStorage分離・Firestore非送信） ---- */
  function loadDiscoverCacheForDate(dateKey) {
    try {
      const raw = localStorage.getItem(DISCOVER_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.dateKey !== dateKey || !Array.isArray(parsed.tracks)) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function saveDiscoverCacheForDate(dateKey, source, reason, tracks) {
    try {
      localStorage.setItem(DISCOVER_CACHE_KEY, JSON.stringify({
        dateKey,
        source: source || 'fallback',
        reason: reason || '',
        fetchedAt: Date.now(),
        tracks: Array.isArray(tracks) ? tracks.slice(0, 60) : []
      }));
    } catch (_) {}
  }

  function loadRevealMetaMap() {
    try {
      const raw = localStorage.getItem(REVEAL_META_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveTrackRevealMeta(track) {
    if (!track) return;
    const ytKey = track.youtubeId ? String(track.youtubeId) : '';
    const idKey = (track.id || track.trackId) ? String(track.id || track.trackId) : '';
    if (!ytKey && !idKey) return;

    const origin = (track.origin === 'famous' || track.origin === 'creator') ? track.origin : 'global';
    const tier = (track.tier === 'famous' || track.tier === 'hidden_gem' || track.tier === 'minor')
      ? track.tier
      : (origin === 'creator' ? 'minor' : (origin === 'famous' ? 'famous' : 'hidden_gem'));

    const entry = {
      tier,
      origin,
      viewCount: (track.viewCount != null && Number.isFinite(Number(track.viewCount)))
        ? Math.max(0, Math.floor(Number(track.viewCount)))
        : null,
      subscriberCount: (track.subscriberCount != null && Number.isFinite(Number(track.subscriberCount)))
        ? Math.max(0, Math.floor(Number(track.subscriberCount)))
        : null,
      updatedAt: Date.now()
    };

    const map = state.revealMetaMap || loadRevealMetaMap();
    if (ytKey) map['yt:' + ytKey] = entry;
    if (idKey) map['id:' + idKey] = entry;

    // 肥大化防止（最大300キー）
    const keys = Object.keys(map);
    if (keys.length > 300) {
      keys
        .sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0))
        .slice(0, keys.length - 260)
        .forEach((k) => { delete map[k]; });
    }
    state.revealMetaMap = map;
    try {
      localStorage.setItem(REVEAL_META_STORAGE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function getTrackRevealMeta(item) {
    if (!item) return null;
    const ytKey = item.youtubeId ? String(item.youtubeId) : '';
    const idKey = (item.trackId || item.id) ? String(item.trackId || item.id) : '';
    const map = state.revealMetaMap || {};

    const stored = (ytKey && map['yt:' + ytKey]) || (idKey && map['id:' + idKey]) || null;
    if (stored) return stored;

    // ライブプール（discover / creator / catalog）からフォールバック照合
    const pools = [
      state.discoverTracks || [],
      state.firestorePublicTracks || [],
      state.catalogTracks || []
    ];
    for (let p = 0; p < pools.length; p++) {
      const found = pools[p].find((t) => t && ((ytKey && t.youtubeId === ytKey) || (idKey && t.id === idKey)));
      if (found) {
        const origin = (found.origin === 'famous' || found.origin === 'creator') ? found.origin : 'global';
        const tier = (found.tier === 'famous' || found.tier === 'hidden_gem' || found.tier === 'minor')
          ? found.tier
          : (origin === 'creator' ? 'minor' : (origin === 'famous' ? 'famous' : 'hidden_gem'));
        return {
          tier,
          origin,
          viewCount: found.viewCount != null ? Number(found.viewCount) : null,
          subscriberCount: found.subscriberCount != null ? Number(found.subscriberCount) : null
        };
      }
    }

    if (item.tier) {
      return {
        tier: item.tier,
        origin: item.origin || 'global',
        viewCount: item.viewCount != null ? Number(item.viewCount) : null,
        subscriberCount: item.subscriberCount != null ? Number(item.subscriberCount) : null
      };
    }
    return null;
  }

  function formatApproxCount(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '';
    if (v >= 100000000) return `約${(v / 100000000).toFixed(1).replace(/\.0$/, '')}億`;
    if (v >= 10000) {
      const man = v / 10000;
      return `約${man >= 100 ? Math.round(man) : man.toFixed(1).replace(/\.0$/, '')}万`;
    }
    const rounded = v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v / 10) * 10;
    return `約${rounded.toLocaleString('ja-JP')}`;
  }

  function buildFacetedCrystalSvg(size, gradPrefix) {
    const sz = size || 44;
    const gid = String(gradPrefix || 'gem') + '-' + Math.floor(Math.random() * 100000);
    return `
      <svg viewBox="0 0 48 48" width="${sz}" height="${sz}" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}-body" x1="12%" y1="4%" x2="88%" y2="96%">
            <stop offset="0%" stop-color="#FFFFFF" />
            <stop offset="28%" stop-color="#6EE7B7" />
            <stop offset="66%" stop-color="#38BDF8" />
            <stop offset="100%" stop-color="#FDE047" />
          </linearGradient>
          <linearGradient id="${gid}-core" x1="25%" y1="0%" x2="75%" y2="100%">
            <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.92" />
            <stop offset="55%" stop-color="#A7F3D0" stop-opacity="0.58" />
            <stop offset="100%" stop-color="#FEF08A" stop-opacity="0.82" />
          </linearGradient>
        </defs>
        <!-- 外郭多面体 -->
        <polygon points="24,2 42,16 36,34 24,46 12,34 6,16" fill="url(#${gid}-body)" stroke="#ECFDF5" stroke-width="1.5" stroke-linejoin="round" />
        <!-- 左上ハイライトファセット -->
        <polygon points="24,2 16,16 6,16" fill="rgba(255,255,255,0.68)" />
        <!-- 中央ダイヤファセット -->
        <polygon points="24,2 32,16 24,46 16,16" fill="url(#${gid}-core)" />
        <!-- 下部立体シャドウファセット -->
        <polygon points="32,16 42,16 36,34 24,46" fill="rgba(6,78,59,0.28)" />
        <polygon points="6,16 16,16 24,46 12,34" fill="rgba(14,116,144,0.22)" />
        <!-- 中心水平稜線＆キラッ点 -->
        <polyline points="6,16 16,16 32,16 42,16" fill="none" stroke="rgba(255,255,255,0.72)" stroke-width="1" />
        <circle cx="20" cy="11" r="2.2" fill="#FFFFFF" />
      </svg>
    `;
  }

  function buildRevealBadgeHtml(item, variant) {
    const meta = (item && item._overrideRevealMeta) || getTrackRevealMeta(item);
    if (!meta || !meta.tier) return '';
    const isStampHero = variant === 'stamp';
    const isCardRow = variant === true || variant === 'card';
    const rowCls = isCardRow ? ' card-reveal-row' : '';
    const viewsTxt = meta.viewCount != null ? formatApproxCount(meta.viewCount) : '';
    const subsTxt = meta.subscriberCount != null ? formatApproxCount(meta.subscriberCount) : '';

    // #stampModal 内の minor 曲：2ビート演出つきの主役級「RARE FIND｜原石発掘」特別プレート
    if (meta.tier === 'minor' && isStampHero) {
      const statChips = [];
      if (viewsTxt) statChips.push(`<span class="rare-find-stat"><small>再生</small>${esc(viewsTxt)}回</span>`);
      if (subsTxt) statChips.push(`<span class="rare-find-stat"><small>登録者</small>${esc(subsTxt)}人</span>`);
      if (statChips.length === 0) {
        statChips.push(`<span class="rare-find-stat"><small>発見</small>${meta.origin === 'creator' ? 'インディーズ投稿の原石' : 'まだ広く知られていない原石'}</span>`);
      }
      return `
        <div id="stampRarePlate" class="rare-find-plate is-awaiting-reveal" role="region" aria-label="原石発掘の種明かし">
          <div class="rare-find-shimmer" aria-hidden="true"></div>
          <div class="rare-find-head">
            <div class="rare-find-ico" aria-hidden="true">${buildFacetedCrystalSvg(28, 'plate')}</div>
            <div class="rare-find-head-text">
              <span class="rare-find-label">◆ RARE FIND｜原石発掘</span>
              <p class="rare-find-title">世間に見つかる前に、あなたの耳が見つけました。</p>
            </div>
          </div>
          <div class="rare-find-metrics">${statChips.join('')}</div>
        </div>
      `;
    }

    if (meta.tier === 'minor') {
      let detail = 'まだ広く知られていない原石トラックでした';
      if (viewsTxt && subsTxt) {
        detail = `再生 ${viewsTxt}回・登録者 ${subsTxt}人の原石でした`;
      } else if (viewsTxt) {
        detail = `再生 ${viewsTxt}回の原石でした`;
      } else if (meta.origin === 'creator') {
        detail = 'クリエイター投稿の原石トラックでした';
      }
      return `
        <div class="reveal-tier-box reveal-tier-minor${rowCls}">
          <span class="reveal-gem-pill">◆ 原石発掘</span>
          <span class="reveal-tier-text">${esc(detail)}</span>
        </div>
      `;
    }

    if (meta.tier === 'hidden_gem') {
      const detail = viewsTxt ? `隠れた良曲（再生 ${viewsTxt}回）` : '隠れた良曲';
      return `
        <div class="reveal-tier-box reveal-tier-hidden${rowCls}">
          <span class="reveal-gem-pill">✦ 隠れた良曲</span>
          <span class="reveal-tier-text">${esc(detail)}</span>
        </div>
      `;
    }

    const famousDetail = viewsTxt ? `再生 ${viewsTxt}回の名曲` : '名曲';
    return `
      <div class="reveal-tier-box reveal-tier-famous${rowCls}">
        <span class="reveal-gem-pill">♪ 名曲</span>
        <span class="reveal-tier-text">${esc(famousDetail)}</span>
      </div>
    `;
  }

  function countDiscoveredMinorCards(realCards) {
    if (!Array.isArray(realCards)) return 0;
    const seen = new Set();
    let count = 0;
    realCards.forEach((c) => {
      if (!c) return;
      const meta = getTrackRevealMeta(c);
      if (meta && meta.tier === 'minor') {
        const k = c.youtubeId || c.trackId || c.id;
        if (!seen.has(k)) {
          seen.add(k);
          count += 1;
        }
      }
    });
    return count;
  }

  function loadTrackFeedbackFromStorage() {
    try {
      const raw = localStorage.getItem(TRACK_FEEDBACK_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && (item.sentiment === 'liked_quiet' || item.sentiment === 'dislike'));
    } catch (_) {
      return [];
    }
  }

  function saveTrackFeedbackToStorage(list) {
    try {
      localStorage.setItem(TRACK_FEEDBACK_STORAGE_KEY, JSON.stringify((list || []).slice(0, 200)));
    } catch (_) {}
  }

  function getTrackFeedbackKey(item) {
    if (!item) return '';
    return String(item.youtubeId || item.trackId || item.id || '');
  }

  function upsertTrackFeedback(track, sentiment) {
    if (!track || (sentiment !== 'liked_quiet' && sentiment !== 'dislike')) return;
    const key = getTrackFeedbackKey(track);
    if (!key) return;

    const tags = Array.isArray(track.tags) && track.tags.length > 0
      ? track.tags.slice(0, 3)
      : String(track.genre || '').split('/').map((s) => s.trim()).filter(Boolean).slice(0, 3);
    const genres = Array.isArray(track.genres)
      ? track.genres.slice(0, 3)
      : tags.filter((t) => GENRE_TAGS.includes(t)).slice(0, 3);
    const moods = Array.isArray(track.moods)
      ? track.moods.slice(0, 3)
      : tags.filter((t) => MOOD_TAGS.includes(t)).slice(0, 3);

    const entry = {
      trackId: String(track.id || track.trackId || ''),
      youtubeId: String(track.youtubeId || ''),
      title: String(track.title || 'Untitled'),
      artistName: String(track.artistName || track.artist || 'Unknown Artist'),
      artist: String(track.artistName || track.artist || 'Unknown Artist'),
      tags,
      genres,
      moods,
      sentiment,
      updatedAt: Date.now()
    };

    const next = (state.trackFeedback || []).filter((item) => getTrackFeedbackKey(item) !== key);
    next.unshift(entry);
    state.trackFeedback = next;
    saveTrackFeedbackToStorage(next);
  }

  function removeTrackFeedbackByKey(key) {
    if (!key) return;
    state.trackFeedback = (state.trackFeedback || []).filter((item) => getTrackFeedbackKey(item) !== key);
    saveTrackFeedbackToStorage(state.trackFeedback);
  }

  function createEmptyBonusState(dateKey) {
    return {
      dateKey,
      completedRegularSlots: [],
      unlocked: false,
      unlockReason: null,
      unlockedAt: null,
      finished: false,
      trackId: null,
      youtubeId: null
    };
  }

  function loadBonusStateForDate(dateKey) {
    try {
      const raw = localStorage.getItem(BONUS_ENVELOPE_STORAGE_KEY);
      if (!raw) return createEmptyBonusState(dateKey);
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.dateKey !== dateKey) {
        return createEmptyBonusState(dateKey);
      }
      const completed = Array.isArray(parsed.completedRegularSlots)
        ? parsed.completedRegularSlots.filter((s) => REGULAR_SLOTS.includes(s))
        : [];
      return {
        dateKey,
        completedRegularSlots: Array.from(new Set(completed)),
        unlocked: !!parsed.unlocked,
        unlockReason: (parsed.unlockReason === 'complete3' || parsed.unlockReason === 'share') ? parsed.unlockReason : null,
        unlockedAt: typeof parsed.unlockedAt === 'number' ? parsed.unlockedAt : null,
        finished: !!parsed.finished,
        trackId: parsed.trackId ? String(parsed.trackId) : null,
        youtubeId: parsed.youtubeId ? String(parsed.youtubeId) : null
      };
    } catch (_) {
      return createEmptyBonusState(dateKey);
    }
  }

  function saveBonusStateToStorage(bs) {
    try {
      localStorage.setItem(BONUS_ENVELOPE_STORAGE_KEY, JSON.stringify(bs));
    } catch (_) {}
  }

  function loadBonusTrackHistorySet() {
    try {
      const raw = localStorage.getItem(BONUS_TRACK_HISTORY_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch (_) {
      return new Set();
    }
  }

  function recordBonusTrackId(trackId) {
    if (!trackId) return;
    try {
      const set = loadBonusTrackHistorySet();
      set.add(String(trackId));
      const arr = Array.from(set).slice(-60);
      localStorage.setItem(BONUS_TRACK_HISTORY_KEY, JSON.stringify(arr));
    } catch (_) {}
  }

  function loadPlayerVisualMode() {
    try {
      const v = localStorage.getItem(PLAYER_VISUAL_MODE_KEY);
      if (v === 'compact' || v === 'expanded' || v === 'pixel') return v;
    } catch (_) {}
    return 'compact';
  }

  function savePlayerVisualMode(mode) {
    try {
      localStorage.setItem(PLAYER_VISUAL_MODE_KEY, mode);
    } catch (_) {}
  }

  /* ---- v36: 感性カード「殿堂入り」＆「最終閲覧日時」localStorage専用管理 ---- */
  function loadHallOfFameFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_HALL_OF_FAME);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const unique = [];
      parsed.forEach((k) => {
        const s = String(k || '').trim();
        if (s && !unique.includes(s)) unique.push(s);
      });
      return unique.slice(0, HALL_OF_FAME_LIMIT);
    } catch (_) {
      return [];
    }
  }

  function saveHallOfFameToStorage(ids) {
    try {
      localStorage.setItem(STORAGE_KEY_HALL_OF_FAME, JSON.stringify((ids || []).slice(0, HALL_OF_FAME_LIMIT)));
    } catch (_) {}
  }

  function loadCardLastViewedFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CARD_LAST_VIEWED);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out = {};
      Object.keys(parsed).forEach((k) => {
        const v = Number(parsed[k]);
        if (Number.isFinite(v) && v > 0) out[k] = v;
      });
      return out;
    } catch (_) {
      return {};
    }
  }

  function saveCardLastViewedToStorage(map) {
    try {
      const clean = map && typeof map === 'object' ? map : {};
      const keys = Object.keys(clean);
      if (keys.length > 500) {
        keys
          .sort((a, b) => (clean[a] || 0) - (clean[b] || 0))
          .slice(0, keys.length - 450)
          .forEach((k) => { delete clean[k]; });
      }
      localStorage.setItem(STORAGE_KEY_CARD_LAST_VIEWED, JSON.stringify(clean));
    } catch (_) {}
  }

  function getCardStableKey(card) {
    if (!card) return '';
    if (card.id) return String(card.id);
    if (card.youtubeId) return 'yt:' + String(card.youtubeId);
    if (card.trackId) return 'tr:' + String(card.trackId);
    return '';
  }

  function isCardInHallOfFame(cardOrKey) {
    const key = typeof cardOrKey === 'string' ? cardOrKey : getCardStableKey(cardOrKey);
    if (!key) return false;
    return (state.hallOfFameIds || []).includes(key);
  }

  function recordCardLastViewed(cardOrKey) {
    const key = typeof cardOrKey === 'string' ? cardOrKey : getCardStableKey(cardOrKey);
    if (!key) return;
    if (!state.cardLastViewedMap || typeof state.cardLastViewedMap !== 'object') {
      state.cardLastViewedMap = loadCardLastViewedFromStorage();
    }
    state.cardLastViewedMap[key] = Date.now();
    saveCardLastViewedToStorage(state.cardLastViewedMap);
  }

  function getCardLastViewedMs(card) {
    const key = getCardStableKey(card);
    if (!key || !state.cardLastViewedMap) return 0;
    const v = Number(state.cardLastViewedMap[key]);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  function toggleCardHallOfFame(cardKey) {
    if (!cardKey) return;
    const list = Array.isArray(state.hallOfFameIds) ? state.hallOfFameIds.slice() : [];
    const idx = list.indexOf(cardKey);
    if (idx >= 0) {
      list.splice(idx, 1);
      state.hallOfFameIds = list;
      saveHallOfFameToStorage(list);
      showToast(`殿堂入りから外しました（${list.length} / ${HALL_OF_FAME_LIMIT}枚）`);
    } else {
      if (list.length >= HALL_OF_FAME_LIMIT) {
        showToast(`殿堂入りは最大${HALL_OF_FAME_LIMIT}枚です。どれかを外してから追加してください。`);
        return;
      }
      list.unshift(cardKey);
      state.hallOfFameIds = list;
      saveHallOfFameToStorage(list);
      showToast(`★ 殿堂入りに登録しました（${list.length} / ${HALL_OF_FAME_LIMIT}枚）`);
    }
    renderSavedCards();
    if (state.activeCardDetailKey) {
      renderCardDetailModalBody(state.activeCardDetailKey);
    }
  }

  function getDeliveryDateKeyNow() {
    if (REC && typeof REC.getDeliveryDateKey === 'function') {
      return REC.getDeliveryDateKey();
    }
    const shifted = new Date(Date.now() - 12 * 3600 * 1000);
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
  }

  function loadDailyFailedMap(dateKey) {
    try {
      const raw = localStorage.getItem(FAILED_TRACKS_STORAGE_KEY);
      if (!raw) return { ids: [], ytIds: [] };
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.dateKey !== dateKey) return { ids: [], ytIds: [] };
      return {
        ids: Array.isArray(parsed.ids) ? parsed.ids : [],
        ytIds: Array.isArray(parsed.ytIds) ? parsed.ytIds : []
      };
    } catch (_) {
      return { ids: [], ytIds: [] };
    }
  }

  function recordFailedTrackForDay(dateKey, trackId, youtubeId) {
    const cur = loadDailyFailedMap(dateKey);
    if (trackId && !cur.ids.includes(trackId)) cur.ids.push(trackId);
    if (youtubeId && !cur.ytIds.includes(youtubeId)) cur.ytIds.push(youtubeId);
    try {
      localStorage.setItem(FAILED_TRACKS_STORAGE_KEY, JSON.stringify({
        dateKey,
        ids: cur.ids.slice(-60),
        ytIds: cur.ytIds.slice(-60)
      }));
    } catch (_) {}
  }

  const state = {
    tab: 'home',
    theme: 'calm',
    influence: 'balanced',
    dailyTracks: JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks)),
    catalogTracks: [],
    discoverTracks: [],
    discoverStatus: 'idle',
    discoverReason: '',
    firestorePublicTracks: [],
    mergedPoolCount: 0,
    phaseMeta: null,
    dislikeStats: null,
    revealMetaMap: loadRevealMetaMap(),
    fallbackCandidates: {},
    deliveryDateKey: getDeliveryDateKeyNow(),
    rerollNonce: 0,
    bonusState: loadBonusStateForDate(getDeliveryDateKeyNow()),
    bonusTrack: null,
    bonusFallbackCandidates: [],
    bonusJustUnlocked: false,
    seedTags: loadSeedTagsFromStorage(),
    seedTagsOpen: false,
    trackFeedback: loadTrackFeedbackFromStorage(),
    feedbackListOpen: false,
    zeroTapTrack: null,
    activeStampCard: null,
    activeStampShareOpts: null,
    cachedShareBlob: null,
    shareBusy: false,
    failedTrackIdsSession: new Set(),
    failedYtIdsSession: new Set(),
    revealedTracks: {},
    isOpeningEnvelope: false,
    isSpinningRecord: false,
    envelopeOpeningId: null,
    envelopeOpenTimer: null,
    recordSpinTimer: null,
    letterTrack: null,
    stampCueTimer: null,
    stampImpactTimer: null,
    stampRevealTimer: null,
    stampPendingTrackId: null,
    ignoreNextPopState: false,
    ignorePopStateTimer: null,
    deferredInstallPrompt: null,
    pwaInstalled: false,
    mailboxCollectedDate: loadMailboxCollectedDate(),
    isCollectingMailbox: false,
    mailboxCollectTimer: null,
    mailboxCollectTimers: [],
    mailboxFlyRafs: [],
    mailboxNeedsRerender: false,
    mailboxJustCollected: false,
    debugForceMailbox: false,
    onboardingSlide: 0,
    onboardingAutoChecked: false,
    insightsTab: 'ear',
    insightsCollapsed: false,
    codexOpen: false,
    codexHint: '',
    calendarYear: new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear(),
    calendarMonth: new Date(Date.now() + 9 * 3600 * 1000).getUTCMonth() + 1,
    selectedCalendarDateKey: null,
    hallOfFameIds: loadHallOfFameFromStorage(),
    cardLastViewedMap: loadCardLastViewedFromStorage(),
    cardsFilter: 'all',
    cardsSort: 'newest',
    activeCardDetailKey: null,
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
    creatorDeleting: false,
    creatorPolicyOpen: false,
    creatorDeleteTargetId: null,
    creatorSearch: '',
    creatorFilter: 'all',
    expandedTrackId: null,
    creatorForm: {
      editingTrackId: null,
      originalYoutubeId: '',
      originalIsPublic: true,
      title: '',
      artistName: '',
      artistOverridden: false,
      youtubeUrl: '',
      durationInput: '3:00',
      note: '',
      isPublic: true,
      rightsConfirmed: false,
      selectedGenres: [],
      selectedMoods: []
    },
    ytApiReady: false,
    ytPlayer: null,
    ytPlayerReady: false,
    player: {
      track: null,
      mode: 'youtube',
      visualMode: loadPlayerVisualMode(),
      lastMvMode: loadPlayerVisualMode() === 'expanded' ? 'expanded' : 'compact',
      mvExpanded: loadPlayerVisualMode() === 'expanded',
      blindMode: false,
      revealed: false,
      playing: false,
      hasStartedPlaying: false,
      pendingAutoplay: false,
      pendingVideo: null,
      prewarmMuted: false,
      pendingMutedStart: false,
      muteCheckTimer: null,
      errorRetryCount: 0,
      playbackFailed: false,
      sec: 0,
      duration: 60,
      listenedSec: 0,
      consumed: false,
      saved: false,
      isFinishingCard: false,
      gemDropped: false,
      gemDropCleanupTimer: null,
      gemDropRemoveTimer: null,
      timer: null,
      taps: [],
      undoStack: [],
      density: new Array(DENSITY_BINS).fill(0),
      startAtSec: 0,
      hold: {
        pointerDown: false,
        pointerId: null,
        active: false,
        detectTimer: null,
        tickTimer: null,
        x: 0,
        y: 0,
        tickCount: 0,
        opRef: null,
        auraEl: null
      }
    }
  };

  window.onYouTubeIframeAPIReady = function () {
    state.ytApiReady = true;
    if (state.player.pendingVideo && state.player.mode === 'youtube') {
      const pv = state.player.pendingVideo;
      state.player.pendingVideo = null;
      mountYouTubePlayer(pv.videoId, pv.startSec, { startMuted: state.player.pendingMutedStart });
    }
  };
  if (window.YT && window.YT.Player) {
    state.ytApiReady = true;
  }

  try {
    document.documentElement.style.setProperty('--record-spin-ms', RECORD_SPIN_MS + 'ms');
  } catch (_) {}

  try {
    const savedTheme = localStorage.getItem('yugen_theme');
    if (savedTheme) state.theme = savedTheme;
    const savedInf = localStorage.getItem('yugen_influence');
    if (savedInf) state.influence = savedInf;
  } catch (_) {}

  /* ---- History API (Mobile Back Button / Gesture Guard) ---- */
  function getOverlayHistoryState() {
    return (window.history && window.history.state && window.history.state.yugenOverlay) || null;
  }

  function pushOverlayHistory(kind) {
    if (!window.history || typeof window.history.pushState !== 'function') return;
    try {
      if (!getOverlayHistoryState()) {
        window.history.pushState({ yugenOverlay: kind }, '');
      } else {
        window.history.replaceState({ yugenOverlay: kind }, '');
      }
    } catch (_) {}
  }

  function replaceOverlayHistory(kind) {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    try {
      if (getOverlayHistoryState()) {
        window.history.replaceState({ yugenOverlay: kind }, '');
      } else {
        window.history.pushState({ yugenOverlay: kind }, '');
      }
    } catch (_) {}
  }

  function popOverlayHistoryIfNeeded() {
    if (!window.history || typeof window.history.back !== 'function') return;
    if (!getOverlayHistoryState()) return;
    state.ignoreNextPopState = true;
    clearTimeout(state.ignorePopStateTimer);
    state.ignorePopStateTimer = setTimeout(() => {
      state.ignoreNextPopState = false;
      state.ignorePopStateTimer = null;
    }, 360);
    try {
      window.history.back();
    } catch (_) {
      state.ignoreNextPopState = false;
    }
  }

  /* ---- PWA Installability & Guide Modal ---- */
  function isStandalonePwa() {
    try {
      return (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
        || window.navigator.standalone === true;
    } catch (_) {
      return false;
    }
  }

  function isPwaBannerDismissed() {
    try {
      return sessionStorage.getItem(PWA_BANNER_DISMISSED_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function dismissPwaBannerForSession() {
    try {
      sessionStorage.setItem(PWA_BANNER_DISMISSED_KEY, '1');
    } catch (_) {}
    updateInstallButtonVisibility();
  }

  function updateInstallButtonVisibility() {
    const installed = state.pwaInstalled || isStandalonePwa();
    const btn = document.getElementById('pwaInstallBtn');
    if (btn) btn.classList.toggle('is-hidden', installed);

    const banner = document.getElementById('pwaInstallBanner');
    if (banner) {
      banner.classList.toggle('is-hidden', installed || isPwaBannerDismissed());
    }
  }

  function openInstallGuideModal() {
    const modal = document.getElementById('installGuideModal');
    if (!modal) return;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeInstallGuideModal() {
    const modal = document.getElementById('installGuideModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  /* ---- Version Badge Sync & Quiet SW Update Check (v25) ---- */
  function syncVersionDisplay() {
    const headerVer = document.getElementById('headerVersionBtn');
    if (headerVer) {
      headerVer.textContent = APP_VERSION;
      headerVer.setAttribute('title', `現在のバージョン ${APP_VERSION}（タップで更新を確認）`);
    }
    const footerVer = document.getElementById('appVersionBadge');
    if (footerVer) {
      footerVer.textContent = `YUGEN MUSIC ${APP_VERSION}`;
    }
  }

  async function handleCheckAppUpdate() {
    try {
      if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistration === 'function') {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update().catch(() => {});
          if (reg.waiting) {
            showToast(`現在 ${APP_VERSION} です（新しい版が待機中・再読み込みで反映されます）`);
            return;
          }
          if (reg.installing) {
            showToast(`現在 ${APP_VERSION} です（新しい版を取得中・完了後に再読み込みしてください）`);
            return;
          }
        }
      }
    } catch (_) {}
    showToast(`現在 ${APP_VERSION} です（更新チェック完了）`);
  }

  /* ---- 3-Slide Onboarding Guide Modal (v25) ---- */
  const ONBOARDING_SLIDES = [
    {
      icon: '✉️',
      title: '毎晩3通、世界と出会う有限の音楽',
      body: '無限に流れて疲れる時代だから、名曲・世界の隠れた良曲・インディーズ投稿曲から今夜だけの3通を届けます。',
      chips: ['🌙 毎晩 21:00 JST 更新', '✉️ 1日3通のブラインド封筒']
    },
    {
      icon: '✦',
      title: '心が動いた瞬間を「刻む」',
      body: '聴きながら短タップや長押しで反応を残すだけ。終わるとあなただけの波形入り「感性カード」が刻まれます。',
      chips: ['👆 短タップ：心が動いた一瞬', '🔥 長押し：熱を帯びた連続刻み']
    },
    {
      icon: '👑',
      title: '聴くほど「自分の耳」が見えてくる',
      body: '耳の傾向診断・刻印の暦・画像シェアで記録が育ちます。3通完了やシェアで今夜限りの「秘密の1通」も届きます。',
      chips: ['🧭 耳の傾向診断', '🗓️ 刻印の暦', '✧ 秘密の1通']
    }
  ];

  function renderOnboardingModal() {
    const body = document.getElementById('onboardingModalBody');
    if (!body) return;
    const total = ONBOARDING_SLIDES.length;
    const idx = Math.max(0, Math.min(total - 1, state.onboardingSlide || 0));
    const slide = ONBOARDING_SLIDES[idx];
    const isLast = idx === total - 1;

    const chipsHtml = (slide.chips || [])
      .map((c) => `<span class="ob-chip">${esc(c)}</span>`)
      .join('');
    const dotsHtml = ONBOARDING_SLIDES
      .map((_, i) => `<button type="button" class="ob-dot ${i === idx ? 'active' : ''}" data-action="onboarding-goto" data-slide="${i}" aria-label="スライド ${i + 1}"></button>`)
      .join('');

    body.innerHTML = `
      <div class="ob-top">
        <span class="ob-eyebrow">GUIDE ${idx + 1} / ${total}</span>
        <button type="button" class="ob-skip-btn" data-action="close-onboarding">スキップ</button>
      </div>
      <div class="ob-icon-stage" aria-hidden="true">${slide.icon}</div>
      <h3 class="ob-title">${esc(slide.title)}</h3>
      <p class="ob-body">${esc(slide.body)}</p>
      <div class="ob-chips">${chipsHtml}</div>
      <div class="ob-dots">${dotsHtml}</div>
      <div class="ob-nav">
        ${idx > 0 ? '<button type="button" class="ob-prev-btn" data-action="onboarding-prev">戻る</button>' : ''}
        <button type="button" class="ob-next-btn" data-action="${isLast ? 'close-onboarding' : 'onboarding-next'}">${isLast ? 'はじめる（今夜のポストへ）' : '次へ'}</button>
      </div>
    `;
  }

  function openOnboardingModal(startSlide) {
    const modal = document.getElementById('onboardingModal');
    if (!modal) return;
    const alreadyOpen = modal.classList.contains('open');
    state.onboardingSlide = Math.max(0, Math.min(ONBOARDING_SLIDES.length - 1, Number(startSlide) || 0));
    renderOnboardingModal();
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    if (!alreadyOpen) {
      pushOverlayHistory('onboarding');
    }
  }

  function closeOnboardingModal(options) {
    const opts = options || {};
    const modal = document.getElementById('onboardingModal');
    markOnboardingDone();
    if (!modal) return;
    const wasOpen = modal.classList.contains('open');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (wasOpen && !opts.fromPopState && getOverlayHistoryState() === 'onboarding') {
      popOverlayHistoryIfNeeded();
    }
  }

  function maybeAutoOpenOnboarding() {
    if (state.onboardingAutoChecked) return;
    state.onboardingAutoChecked = true;
    if (isOnboardingDone()) return;
    if (getRealSavedCards().length > 0) {
      markOnboardingDone();
      return;
    }
    const busyIds = ['playerModal', 'stampModal', 'letterModal', 'accountModal', 'cloudPromptModal', 'installGuideModal'];
    if (busyIds.some((id) => document.getElementById(id)?.classList.contains('open'))) {
      return;
    }
    openOnboardingModal(0);
  }

  async function handlePwaInstallClick() {
    if (state.deferredInstallPrompt) {
      const promptEvent = state.deferredInstallPrompt;
      state.deferredInstallPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          state.pwaInstalled = true;
          updateInstallButtonVisibility();
        }
      } catch (_) {
        openInstallGuideModal();
      }
      return;
    }
    openInstallGuideModal();
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    updateInstallButtonVisibility();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    state.pwaInstalled = true;
    updateInstallButtonVisibility();
    closeInstallGuideModal();
    showToast('ホーム画面にアプリをインストールしました');
  });

  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
  const fmtTimePadded = (s) => {
    const n = Math.max(0, Math.floor(Number(s) || 0));
    return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  };

  function buildLyricsSearchUrl(track) {
    if (!track) return '';
    const title = String(track.title || '').trim();
    const artist = String(track.artistName || track.artist || '').trim();
    if (!title) return '';
    const q = [title, artist, '歌詞'].filter(Boolean).join(' ');
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function vibrateSafe(pattern) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(pattern); } catch (_) {}
    }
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

  function getPrimaryTag(track) {
    if (!track) return 'Music';
    if (Array.isArray(track.tags) && track.tags.length > 0 && track.tags[0]) {
      return track.tags[0];
    }
    const raw = String(track.genre || 'Music').split('/')[0].trim();
    return raw || 'Music';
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

  /* ---- Client-side Card Texture Classifier (no Firestore schema changes) ---- */
  function getJstHourFromCard(card) {
    if (card && typeof card.createdAtMs === 'number' && card.createdAtMs > 0) {
      const d = new Date(card.createdAtMs + 9 * 3600 * 1000);
      return d.getUTCHours();
    }
    if (card && typeof card.date === 'string') {
      const m = card.date.match(/(\d{1,2}):(\d{2})/);
      if (m) return Number(m[1]);
    }
    const nowJst = new Date(Date.now() + 9 * 3600 * 1000);
    return nowJst.getUTCHours();
  }

  function getCardTextureMeta(card, explicitSlot) {
    const classes = [];
    const chips = [];

    let slot = explicitSlot || '';
    if (slot === '秘密の1通') slot = 'bonus';
    if (!slot && card && card.trackId) {
      if (state.bonusTrack && state.bonusTrack.id === card.trackId) {
        slot = 'bonus';
      } else {
        const matched = state.dailyTracks.find((dt) => dt.id === card.trackId);
        if (matched) slot = matched.slot;
      }
    }
    if (!slot && card && card.trackId && loadBonusTrackHistorySet().has(String(card.trackId))) {
      slot = 'bonus';
    }
    if (!slot && card && card.trackId) {
      if (card.trackId.includes('spice')) slot = 'スパイス枠';
      else if (card.trackId.includes('sub')) slot = 'サブ枠';
      else if (card.trackId.includes('main')) slot = 'メイン枠';
    }

    if (slot === 'bonus') {
      classes.push('card-tex-bonus');
      chips.push('✧ 秘密の1通');
    } else if (slot === 'スパイス枠') {
      classes.push('card-tex-spice');
      chips.push('✦ スパイス枠');
    } else if (slot === 'サブ枠') {
      classes.push('card-tex-sub');
      chips.push('★ サブ枠');
    } else if (slot === 'メイン枠') {
      classes.push('card-tex-main');
      chips.push('♪ メイン枠');
    }

    const jstHour = getJstHourFromCard(card);
    const isMidnight = jstHour >= 21 || jstHour < 4;
    if (isMidnight) {
      classes.push('card-tex-midnight');
      chips.push('🌙 深夜帯');
    }

    return {
      slot,
      isMidnight,
      className: classes.join(' '),
      chipsHtml: chips.map((c) => `<span class="card-tex-chip">${esc(c)}</span>`).join('')
    };
  }

  // フィルタ不使用の軽量SVG二重枠スタンプ（iOS Safari / モバイルで確実に opacity:1 定着）
  function buildStampSealSvg(slot) {
    const slotLabel = (slot === 'bonus' || slot === '秘密の1通')
      ? 'BONUS'
      : (slot === 'スパイス枠' ? 'SPICE' : (slot === 'サブ枠' ? 'SUB' : 'MAIN'));
    return `
      <svg class="stamp-seal-svg" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="45" fill="currentColor" fill-opacity="0.09" stroke="currentColor" stroke-width="3.4" stroke-dasharray="110 3 92 2.5 76 3" />
        <circle cx="50" cy="50" r="39" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4.2 2.6" />
        <circle cx="50" cy="50" r="34.5" fill="none" stroke="currentColor" stroke-width="1.1" opacity="0.85" />
        <polygon points="50,7 52.5,12 47.5,12" fill="currentColor" />
        <polygon points="50,93 52.5,88 47.5,88" fill="currentColor" />
        <polygon points="7,50 12,47.5 12,52.5" fill="currentColor" />
        <polygon points="93,50 88,47.5 88,52.5" fill="currentColor" />
        <text x="50" y="30" text-anchor="middle" font-size="7.2" font-weight="900" letter-spacing="1.6" fill="currentColor">ENGRAVED</text>
        <text x="50" y="59" text-anchor="middle" font-size="25" font-weight="900" font-family="serif" fill="currentColor">刻印</text>
        <line x1="25" y1="65" x2="75" y2="65" stroke="currentColor" stroke-width="1" opacity="0.7" />
        <text x="50" y="76" text-anchor="middle" font-size="7.2" font-weight="800" letter-spacing="1.4" fill="currentColor">${slotLabel}</text>
      </svg>
    `;
  }

  function buildStampSparksHtml() {
    const vectors = [
      { dx: '-46px', dy: '-30px', sz: '5px' },
      { dx: '-22px', dy: '-48px', sz: '4px' },
      { dx: '14px',  dy: '-50px', sz: '5px' },
      { dx: '42px',  dy: '-34px', sz: '4px' },
      { dx: '52px',  dy: '-6px',  sz: '6px' },
      { dx: '44px',  dy: '28px',  sz: '4px' },
      { dx: '16px',  dy: '46px',  sz: '5px' },
      { dx: '-20px', dy: '44px',  sz: '4px' },
      { dx: '-48px', dy: '22px',  sz: '5px' },
      { dx: '-52px', dy: '-4px',  sz: '4px' }
    ];
    return `
      <div class="stamp-sparks" aria-hidden="true">
        ${vectors.map((v) =>
          `<span class="stamp-spark" style="--dx:${v.dx};--dy:${v.dy};--sz:${v.sz};"></span>`
        ).join('')}
      </div>
    `;
  }

  /* ---- Calm Waveform Silhouette for Blind Envelopes ---- */
  function getEnvelopeSilhouetteBins(track) {
    if (Array.isArray(track.bins) && track.bins.length >= 4 && track.bins.some((v) => v > 0)) {
      return track.bins;
    }
    if (track.silhouetteHint === 'intro') {
      return [1.6, 2.7, 3.0, 2.4, 1.9, 1.7, 2.1, 2.3, 1.8, 1.5, 1.9, 2.4, 2.2, 1.7, 1.4, 1.6, 1.3, 1.0, 0.8, 0.5];
    }
    if (track.silhouetteHint === 'build') {
      return [0.4, 0.5, 0.6, 0.8, 0.9, 1.1, 1.3, 1.6, 1.8, 2.1, 2.3, 2.5, 2.8, 3.1, 2.9, 2.4, 1.8, 1.3, 0.9, 0.6];
    }
    if (track.silhouetteHint === 'climax') {
      return [0.5, 0.8, 1.0, 1.4, 1.1, 1.6, 2.2, 2.7, 1.9, 1.5, 2.4, 3.1, 3.2, 2.6, 2.0, 2.8, 2.3, 1.5, 1.0, 0.6];
    }
    if (track.silhouetteHint === 'wave') {
      return [0.6, 1.0, 1.5, 1.9, 1.7, 1.3, 1.6, 2.2, 2.5, 2.1, 1.7, 2.0, 2.4, 2.2, 1.8, 1.5, 1.3, 1.0, 0.8, 0.6];
    }
    if (track.slot === 'スパイス枠') {
      return [0.4, 0.7, 0.5, 1.3, 0.9, 1.9, 1.2, 2.6, 1.6, 2.9, 2.2, 1.1, 1.7, 3.1, 2.4, 1.4, 0.9, 1.5, 1.1, 0.6];
    }
    if (track.slot === 'サブ枠') {
      return [0.5, 0.8, 1.2, 1.5, 1.3, 1.8, 2.3, 2.6, 2.1, 1.9, 2.4, 2.8, 2.5, 2.0, 1.6, 1.3, 1.0, 0.8, 0.6, 0.5];
    }
    return [0.4, 0.6, 0.9, 1.1, 1.5, 1.9, 2.2, 2.7, 3.0, 2.8, 2.4, 2.1, 2.5, 2.9, 2.3, 1.7, 1.3, 0.9, 0.7, 0.5];
  }

  function buildSilhouetteSvg(bins, id) {
    const safeBins = Array.isArray(bins) && bins.length >= 2 ? bins : [0.5, 1, 0.5];
    const W = 280;
    const H = 36;
    const padTop = 5;
    const baseLine = H - 2;
    const usableH = baseLine - padTop;
    const n = safeBins.length;
    const maxVal = Math.max(1, ...safeBins);

    const pts = safeBins.map((v, i) => ({
      x: (i / Math.max(1, n - 1)) * W,
      y: baseLine - (v / maxVal) * usableH
    }));

    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      lineD += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${W} ${baseLine} L 0 ${baseLine} Z`;
    const gradId = 'sil-' + String(id || 'env').replace(/[^A-Za-z0-9_-]/g, '');

    return `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="currentColor" stop-opacity="0.42" />
            <stop offset="100%" stop-color="currentColor" stop-opacity="0.04" />
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${gradId})" />
        <path d="${lineD}" fill="none" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.6" stroke-linecap="round" />
      </svg>
    `;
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

  function closeCloudPromptModal() {
    const modal = document.getElementById('cloudPromptModal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  function updateStampSaveStatus(text, statusClass) {
    const el = document.getElementById('stampSaveStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'stamp-save-status' + (statusClass ? ' ' + statusClass : '');
  }

  function clearStampTimers() {
    if (state.stampCueTimer) {
      clearTimeout(state.stampCueTimer);
      state.stampCueTimer = null;
    }
    if (state.stampImpactTimer) {
      clearTimeout(state.stampImpactTimer);
      state.stampImpactTimer = null;
    }
    if (state.stampRevealTimer) {
      clearTimeout(state.stampRevealTimer);
      state.stampRevealTimer = null;
    }
    if (window.YugenSound && typeof window.YugenSound.stopCustomSfx === 'function') {
      window.YugenSound.stopCustomSfx();
    }
  }

  function openStampModal(card, options) {
    const opts = options || {};
    const modal = document.getElementById('stampModal');
    const body = document.getElementById('stampModalBody');
    if (!modal || !body || !card) return;

    clearStampTimers();
    if (window.YugenSound && typeof window.YugenSound.resumeCtx === 'function') {
      window.YugenSound.resumeCtx();
    }
    state.stampPendingTrackId = opts.previewOnly ? null : (card.trackId || null);
    state.zeroTapTrack = null;
    state.activeStampCard = card;
    state.cachedShareBlob = null;

    const dur = Math.max(1, card.duration || 60);
    const tex = getCardTextureMeta(card, opts.slot);
    const inkClass = tex.slot === 'bonus'
      ? 'stamp-ink-bonus'
      : (tex.slot === 'スパイス枠'
        ? 'stamp-ink-spice'
        : (tex.slot === 'サブ枠' ? 'stamp-ink-sub' : 'stamp-ink-main'));

    const svgHtml = buildDensitySvg(card.bins, {
      id: 'stamp-' + (card.id || Date.now()),
      stroke: 'var(--accent)',
      fillTop: 'var(--primary)',
      fillBot: 'rgba(200, 138, 59, 0.04)',
      showPeak: true,
      peakLabel: `★ ${fmtTime(card.peakSec)} 最高潮`
    });

    const isPreviewOnly = !!opts.previewOnly;
    const isGuest = !isPreviewOnly && !state.user && DB && DB.isAvailable();
    const initialStatusText = opts.initialStatusText || '保存中…';

    const projectedCount = typeof opts.projectedCount === 'number'
      ? opts.projectedCount
      : (getRealSavedCards().length + 1);
    const masteryRank = getMasteryRank(projectedCount);
    const revealSource = opts.revealMetaOverride
      ? Object.assign({}, opts.track || card, { _overrideRevealMeta: opts.revealMetaOverride })
      : (opts.track || card);
    const revealMeta = opts.revealMetaOverride || getTrackRevealMeta(opts.track || card);
    const revealBadgeHtml = buildRevealBadgeHtml(revealSource, 'stamp');
    state.activeStampShareOpts = {
      slot: tex.slot || 'メイン枠',
      isMidnight: !!tex.isMidnight,
      rank: masteryRank,
      note: opts.note || card.note || '',
      revealMeta
    };
    let diagHookText = '';
    if (projectedCount <= 4) {
      diagHookText = `🎧 あと ${5 - projectedCount} 曲で「基本診断」＆「ブロンズ刻印」解放`;
    } else if (projectedCount <= 9) {
      diagHookText = `🎧 あと ${10 - projectedCount} 曲で「精密分析」＆「反応ピークの安定度」解放`;
    } else if (projectedCount <= 14) {
      diagHookText = `◈ あと ${15 - projectedCount} 曲で「シルバー刻印」ランクへ昇格`;
    } else if (projectedCount <= 29) {
      diagHookText = `✦ あと ${30 - projectedCount} 曲で最上位「ゴールド刻印」ランクへ昇格`;
    } else {
      diagHookText = `✦ ゴールド刻印・通算 ${projectedCount} 曲目の刻印を記録しました`;
    }
    const diagHookHtml = diagHookText
      ? `<div class="stamp-diag-hook">${esc(diagHookText)}</div>`
      : '';

    const endowmentHtml = isGuest
      ? `
        <div class="stamp-endowment-box">
          <span>このカードはこの端末のみ保存中です。Googleログインで消えずに残せます</span>
          <button type="button" class="stamp-endowment-btn" data-action="cloud-prompt-login">Googleで引き継ぐ</button>
        </div>
      `
      : '';

    const actionHtml = `
      <button type="button" id="stampShareBtn" class="btn-share-gold" data-action="share-stamp-card">🖼 この刻印をシェア</button>
      <button class="btn-primary-full" data-action="stamp-go-cards">感性カード一覧を見る</button>
      <button class="btn-ghost-full" data-action="close-stamp-modal">閉じる</button>
    `;

    body.innerHTML = `
      <div class="stamp-card ${tex.className} ${inkClass}">
        <div class="stamp-seal-row">
          <span class="stamp-header-tag">✦ KANSEI CARD</span>
          <span class="rank-emblem ${masteryRank.className}">${masteryRank.icon} ${esc(masteryRank.label)}</span>
          <span class="kansei-count">✦ ${card.totalTaps}刻み</span>
        </div>
        <div class="stamp-reveal-meta">
          <h3 class="stamp-reveal-title">${esc(card.title)}</h3>
          <div class="stamp-reveal-artist">
            ${esc(card.artist)} ・ ${esc(card.genre)}${tex.chipsHtml}
          </div>
        </div>
        <div class="stamp-wave-wrap">
          ${svgHtml}
          ${buildTimeTicksHtml(dur)}
        </div>
        <div class="stamp-stats-row">
          <span>最高潮：${fmtTime(card.peakSec)}</span>
          <span>✦ ${card.totalTaps}回の心の動きを刻印</span>
        </div>
        <div class="stamp-impact-layer">
          <div class="stamp-omen-ring"></div>
          <div class="stamp-omen-dot"></div>
          <div class="stamp-shockwave"></div>
          ${buildStampSparksHtml()}
          <div class="stamp-mark-wrap" data-action="replay-stamp-sound" title="タップで押印音を再生">
            ${buildStampSealSvg(tex.slot)}
          </div>
        </div>
      </div>
      <div id="stampSaveStatus" class="stamp-save-status">${esc(initialStatusText)}</div>
      ${revealBadgeHtml}
      ${diagHookHtml}
      ${endowmentHtml}
      <div class="overlay-actions">
        ${actionHtml}
      </div>
    `;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    // プレイヤー→刻印遷移時は history.back() を呼ばず replaceState で上書き（チラ見え防止維持）
    replaceOverlayHistory('stamp');

    // 380ms：0.5秒の「溜め（タメ）」開始に同期した控えめな上昇気配音
    state.stampCueTimer = setTimeout(() => {
      state.stampCueTimer = null;
      window.YugenSound.playStampTensionCue();
    }, 380);

    // 1040ms：高速急降下からの着弾フレームに完全同期して着弾音＋振動を発火
    state.stampImpactTimer = setTimeout(() => {
      state.stampImpactTimer = null;
      window.YugenSound.playStampSound();
      vibrateSafe([45, 22, 20]);
      // 着弾直後にバックグラウンドでシェアPNGを事前生成（押下時の即時Web Share用）
      if (SHARE && typeof SHARE.generateCardPngBlob === 'function' && state.activeStampCard === card) {
        SHARE.generateCardPngBlob(card, state.activeStampShareOpts).then((blob) => {
          if (state.activeStampCard === card) {
            state.cachedShareBlob = blob;
          }
        }).catch(() => {});
      }
    }, 1040);

    // 2ビート演出：スタンプ着弾（1040ms）の約360ms後（1400ms）に「RARE FIND｜原石発掘」プレートが浮上＋光沢スイープ＋つるはし音
    state.stampRevealTimer = setTimeout(() => {
      state.stampRevealTimer = null;
      const plate = document.getElementById('stampRarePlate');
      if (plate) {
        plate.classList.remove('is-awaiting-reveal');
        plate.classList.add('is-revealed');
        if (window.YugenSound && typeof window.YugenSound.playGemPickaxeSound === 'function') {
          window.YugenSound.playGemPickaxeSound({ mode: 'plate' });
        }
      }
    }, 1400);
  }

  function openDebugRarePlatePreview() {
    if (!isDebugMode) return;
    const sampleBins = new Array(DENSITY_BINS).fill(0).map((_, i) => {
      const p1 = Math.exp(-Math.pow((i - 18) / 5, 2)) * 3.2;
      const p2 = Math.exp(-Math.pow((i - 41) / 4.2, 2)) * 6.4;
      const p3 = Math.exp(-Math.pow((i - 52) / 5.5, 2)) * 4.1;
      return Number((0.4 + p1 + p2 + p3).toFixed(2));
    });
    const sampleCard = {
      id: 'debug-rare-preview',
      trackId: 'debug-rare-preview',
      youtubeId: 'debugSample1',
      title: 'Midnight Glass Static (Preview)',
      artist: 'Sample Indie Artist',
      genre: 'Electronic / 深夜',
      duration: 214,
      totalTaps: 42,
      peakSec: 146,
      bins: sampleBins,
      date: '検証プレビュー',
      source: 'sample'
    };
    openStampModal(sampleCard, {
      slot: 'スパイス枠',
      note: '検証用の原石発掘サンプル表示です（保存データは変更されません）。',
      initialStatusText: '🧪 検証プレビュー（保存・履歴への書き込みなし）',
      previewOnly: true,
      revealMetaOverride: {
        tier: 'minor',
        origin: 'global',
        viewCount: 8400,
        subscriberCount: 2100
      }
    });
  }

  function openZeroTapFeedbackModal(track) {
    const modal = document.getElementById('stampModal');
    const body = document.getElementById('stampModalBody');
    if (!modal || !body || !track) return;

    clearStampTimers();
    state.stampPendingTrackId = track.id || null;
    state.zeroTapTrack = track;
    state.activeStampCard = null;
    state.activeStampShareOpts = null;
    state.cachedShareBlob = null;

    const artistName = track.artistName || track.artist || 'Unknown Artist';
    const rawTags = (Array.isArray(track.tags) && track.tags.length > 0)
      ? track.tags
      : String(track.genre || 'Music').split('/').map((s) => s.trim()).filter(Boolean);
    const tagsHtml = rawTags.map((tg) => `<span class="zero-tap-tag"># ${esc(tg)}</span>`).join('');
    const originKey = (track.origin === 'famous' || track.origin === 'creator') ? track.origin : 'global';
    const originLabel = track.originLabel || (originKey === 'famous' ? '名曲' : (originKey === 'creator' ? 'インディーズ投稿' : '世界の良曲'));
    const noteText = String(track.note || '').trim();
    const revealBadgeHtml = buildRevealBadgeHtml(track, false);

    body.innerHTML = `
      <div class="zero-tap-card">
        <div class="zero-tap-head">
          <span class="zero-tap-slot">${esc(track.icon || '♪')} ${esc(track.slotLabel || track.slot || '本日の1曲')}</span>
          <span class="origin-badge origin-${originKey}">${esc(originLabel)}</span>
        </div>
        <h3 class="zero-tap-title">${esc(track.title)}</h3>
        <div class="zero-tap-artist">${esc(artistName)}</div>
        <div class="zero-tap-tags">${tagsHtml}</div>
        ${noteText ? `<p class="zero-tap-note">${esc(noteText)}</p>` : ''}
        ${revealBadgeHtml}
        <p class="zero-tap-guide">今回は刻みなしでした。次回の選曲への反映方法を選べます</p>
      </div>
      <div class="overlay-actions">
        <button type="button" class="btn-zero-like" data-action="zero-tap-like">♡ 実は好きだった（静かに聴いた）</button>
        <button type="button" class="btn-zero-dislike" data-action="zero-tap-dislike">✕ 次からは出さない（好みに合わない）</button>
        <button type="button" class="btn-zero-skip" data-action="close-stamp-modal">判断をスキップして閉じる</button>
      </div>
    `;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    replaceOverlayHistory('stamp');
  }

  async function handleShareCardFlow(card, shareOpts, cachedBlob, btnEl) {
    if (!SHARE || typeof SHARE.shareCardImage !== 'function' || !card || state.shareBusy) return;
    state.shareBusy = true;
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '画像を準備中…';
    }
    try {
      const res = await SHARE.shareCardImage(card, Object.assign({}, shareOpts, { cachedBlob }));
      if (res && !res.aborted && (res.method === 'webshare' || res.method === 'download')) {
        const unlockedNow = tryUnlockBonusEnvelope('share');
        if (!unlockedNow && res.method === 'download') {
          showToast(res.copied ? '画像を保存して紹介文をコピーしました' : '感性カード画像を保存しました');
        }
      }
    } catch (err) {
      console.error('[Share] Card image share failed:', err);
      showToast('シェア画像の生成に失敗しました');
    } finally {
      state.shareBusy = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  function closeStampModal(options) {
    const opts = options || {};
    clearStampTimers();
    state.zeroTapTrack = null;
    state.activeStampCard = null;
    state.activeStampShareOpts = null;
    state.cachedShareBlob = null;

    // 念のため背面プレイヤーが残っていれば確実に閉じる
    hidePlayerBehindStamp();

    if (state.stampPendingTrackId) {
      state.revealedTracks[state.stampPendingTrackId] = true;
      state.stampPendingTrackId = null;
    }
    state.player.isFinishingCard = false;

    const modal = document.getElementById('stampModal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }

    // モーダルを閉じたタイミングで初めてホーム封筒一覧・感性カード一覧を最新化
    renderEnvelopes();
    renderSavedCards();

    if (!opts.fromPopState) {
      popOverlayHistoryIfNeeded();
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

  function getExcludedTrackSets() {
    const daily = loadDailyFailedMap(state.deliveryDateKey);
    const excludeIds = new Set(daily.ids);
    const excludeYtIds = new Set(daily.ytIds);
    state.failedTrackIdsSession.forEach((id) => excludeIds.add(id));
    state.failedYtIdsSession.forEach((yt) => excludeYtIds.add(yt));
    return { excludeIds, excludeYtIds };
  }

  function renderDebugRecBar() {
    const bar = document.getElementById('debugRecBar');
    if (!bar) return;
    if (!isDebugMode) {
      bar.classList.add('is-hidden');
      bar.innerHTML = '';
      return;
    }
    const creatorCount = state.firestorePublicTracks.length;
    const catCount = state.catalogTracks.length;
    const discCount = state.discoverTracks.length;
    const apiLabel = state.discoverStatus === 'youtube-api'
      ? `API:youtube-api(${discCount})`
      : `API:fallback${state.discoverReason ? '(' + state.discoverReason + ')' : ''}`;
    const pm = state.phaseMeta;
    const phaseInfo = pm
      ? ` ｜ ${pm.label} [有名${pm.tierCounts.famous}/中堅${pm.tierCounts.hidden_gem}/原石${pm.tierCounts.minor}/投稿${pm.tierCounts.creator}]`
      : '';
    const ds = state.dislikeStats;
    const dislikeInfo = (ds && ds.skippedTotal > 0)
      ? ` ｜ dislike除外 ${ds.skippedTotal}曲（本人${ds.exactExcluded}/同歌手${ds.sameArtistExcluded}/高類似${ds.highSimExcluded}）`
      : '';
    bar.classList.remove('is-hidden');
    bar.innerHTML = `
      <span class="debug-rec-meta">配信日: ${esc(state.deliveryDateKey)} ｜ ${esc(apiLabel)}${esc(phaseInfo)} ｜ 候補 ${state.mergedPoolCount}曲（カタログ${catCount}/投稿${creatorCount}）${esc(dislikeInfo)} ｜ #${state.rerollNonce}</span>
      <div class="debug-rec-actions">
        <button type="button" class="debug-rec-btn" data-action="debug-reset-mailbox">📮 ポストに戻す</button>
        <button type="button" class="debug-rec-btn" data-action="debug-test-rare-plate">✨ 原石プレート確認</button>
        <button type="button" class="debug-rec-btn" data-action="replay-stamp-sound">🔊 押印音</button>
        <button type="button" class="debug-rec-btn" data-action="debug-reroll">🎲 [検証] 3通を引き直す</button>
      </div>
    `;
  }

  function refreshDailyRecommendations(options) {
    const opts = options || {};
    if (!REC) return;

    const fallbackBase = JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks));
    const catalogPool = state.catalogTracks.length > 0 ? state.catalogTracks : fallbackBase;
    const pool = REC.mergeCandidatePool(catalogPool, state.firestorePublicTracks, state.discoverTracks);
    state.mergedPoolCount = pool.length;
    if (pool.length === 0) return;

    const existingPlays = {};
    if (!opts.resetPlays) {
      state.dailyTracks.forEach((t) => {
        if (t && t.id && typeof t.playsLeft === 'number') {
          existingPlays[t.id] = t.playsLeft;
        }
      });
    }

    const profile = REC.buildPreferenceProfile(state.savedCards, state.seedTags, pool, state.trackFeedback);
    const { excludeIds, excludeYtIds } = getExcludedTrackSets();
    const res = REC.pickDailyThree({
      pool,
      profile,
      dateKey: state.deliveryDateKey,
      excludeIds,
      excludeYtIds,
      rerollNonce: state.rerollNonce,
      influence: state.influence
    });

    if (res && Array.isArray(res.tracks) && res.tracks.length > 0) {
      state.dailyTracks = res.tracks.map((picked) => Object.assign({}, picked, {
        playsLeft: typeof existingPlays[picked.id] === 'number' ? existingPlays[picked.id] : 3
      }));
      state.fallbackCandidates = res.fallbackCandidates || {};
      state.dislikeStats = res.dislikeStats || null;
      state.phaseMeta = res.phaseMeta || null;
      refreshBonusCandidate({ forceRepick: !!opts.forceBonusRepick });
      renderEnvelopes();
      renderBonusEnvelopeSection();
      renderDebugRecBar();
    }
  }

  function refreshBonusCandidate(options) {
    const opts = options || {};
    if (!REC || typeof REC.pickBonusTrack !== 'function') return;

    // 21:00 JST 切替確認
    if (!state.bonusState || state.bonusState.dateKey !== state.deliveryDateKey) {
      state.bonusState = loadBonusStateForDate(state.deliveryDateKey);
    }

    const fallbackBase = JSON.parse(JSON.stringify(window.YUGEN_DATA.dailyTracks));
    const catalogPool = state.catalogTracks.length > 0 ? state.catalogTracks : fallbackBase;
    const pool = REC.mergeCandidatePool(catalogPool, state.firestorePublicTracks, state.discoverTracks);
    if (pool.length === 0) return;

    const profile = REC.buildPreferenceProfile(state.savedCards, state.seedTags, pool, state.trackFeedback);
    const { excludeIds, excludeYtIds } = getExcludedTrackSets();
    const res = REC.pickBonusTrack({
      pool,
      profile,
      dateKey: state.deliveryDateKey,
      regularThree: state.dailyTracks,
      excludeIds,
      excludeYtIds,
      rerollNonce: state.rerollNonce,
      unlockReason: state.bonusState.unlockReason || 'complete3',
      influence: state.influence
    });

    state.bonusFallbackCandidates = (res && Array.isArray(res.bonusFallbackCandidates))
      ? res.bonusFallbackCandidates
      : [];

    // 既に今夜のボーナス曲が確定しており、強制再抽選や除外対象でなければ同じ1曲を維持
    if (!opts.forceRepick && state.bonusState.unlocked && state.bonusState.trackId) {
      const locked = pool.find((t) => t && t.id === state.bonusState.trackId && !excludeIds.has(t.id) && !excludeYtIds.has(t.youtubeId));
      if (locked) {
        const reasonText = state.bonusState.unlockReason === 'share'
          ? 'シェアへの感謝を込めた、今夜限りのアンコール'
          : '今夜の3通を聴き切ったあなたへ贈る、秘密の1通';
        state.bonusTrack = Object.assign({}, locked, {
          slot: 'bonus',
          slotLabel: '秘密の1通',
          slotSub: '今夜限りのアンコール',
          icon: '✧',
          originLabel: (REC.ORIGIN_LABELS && REC.ORIGIN_LABELS[locked.origin]) || '世界の良曲',
          recommendReason: reasonText,
          playsLeft: state.bonusState.finished ? 0 : 1
        });
        return;
      }
    }

    if (res && res.track) {
      state.bonusTrack = Object.assign({}, res.track, {
        playsLeft: state.bonusState.finished ? 0 : 1
      });
      if (state.bonusState.unlocked) {
        state.bonusState.trackId = state.bonusTrack.id;
        state.bonusState.youtubeId = state.bonusTrack.youtubeId;
        saveBonusStateToStorage(state.bonusState);
      }
    } else {
      state.bonusTrack = null;
    }
  }

  function tryUnlockBonusEnvelope(reason, options) {
    const opts = options || {};
    if (!state.bonusState || state.bonusState.dateKey !== state.deliveryDateKey) {
      state.bonusState = loadBonusStateForDate(state.deliveryDateKey);
    }
    // 1配信日につき最大1通まで（別条件を満たしても2通目は解放しない）
    if (state.bonusState.unlocked) return false;

    state.bonusState.unlocked = true;
    state.bonusState.unlockReason = reason === 'share' ? 'share' : 'complete3';
    state.bonusState.unlockedAt = Date.now();
    state.bonusState.finished = false;

    refreshBonusCandidate({ forceRepick: true });
    if (state.bonusTrack) {
      state.bonusState.trackId = state.bonusTrack.id;
      state.bonusState.youtubeId = state.bonusTrack.youtubeId;
    }
    saveBonusStateToStorage(state.bonusState);

    state.bonusJustUnlocked = true;
    renderBonusEnvelopeSection();

    // スタンプ着弾演出中は高いチャイム音が重ならないよう無音にする
    if (!opts.silentSound && window.YugenSound && typeof window.YugenSound.playKizamuHoldRelease === 'function') {
      window.YugenSound.playKizamuHoldRelease();
    }
    vibrateSafe([15, 30, 20]);
    showToast('条件達成！今夜だけの「秘密の1通」が届きました');
    return true;
  }

  function markTrackCompletedForBonus(track, options) {
    const opts = options || {};
    if (!track || track.isPreview) return;
    if (!state.bonusState || state.bonusState.dateKey !== state.deliveryDateKey) {
      state.bonusState = loadBonusStateForDate(state.deliveryDateKey);
    }

    if (track.slot === 'bonus') {
      state.bonusState.finished = true;
      if (state.bonusTrack) state.bonusTrack.playsLeft = 0;
      recordBonusTrackId(track.id);
      saveBonusStateToStorage(state.bonusState);
      renderBonusEnvelopeSection();
      return;
    }

    if (REGULAR_SLOTS.includes(track.slot)) {
      if (!state.bonusState.completedRegularSlots.includes(track.slot)) {
        state.bonusState.completedRegularSlots.push(track.slot);
        saveBonusStateToStorage(state.bonusState);
      }
      renderBonusEnvelopeSection();
      if (state.bonusState.completedRegularSlots.length >= 3) {
        tryUnlockBonusEnvelope('complete3', { silentSound: !!opts.silentSound });
      }
    }
  }

  function renderBonusEnvelopeSection() {
    const slotEl = document.getElementById('bonusEnvelopeSlot');
    if (!slotEl) return;

    if (!hasCollectedMailboxToday()) {
      slotEl.innerHTML = '';
      return;
    }

    if (!state.bonusState || state.bonusState.dateKey !== state.deliveryDateKey) {
      state.bonusState = loadBonusStateForDate(state.deliveryDateKey);
    }

    const bs = state.bonusState;
    const done = Math.min(3, (bs.completedRegularSlots || []).length);

    if (!bs.unlocked) {
      const pct = Math.round((done / 3) * 100);
      slotEl.innerHTML = `
        <div class="bonus-teaser-card" role="region" aria-label="秘密の1通の解放条件">
          <div class="bonus-teaser-top">
            <span class="bonus-teaser-lock">🔒 秘密の1通</span>
            <span class="bonus-teaser-count">${done} / 3 完了</span>
          </div>
          <p class="bonus-teaser-text">今夜の3通完了（${done}/3）またはスタンプのシェアで「秘密の1通」が解放</p>
          <div class="bonus-teaser-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
            <div class="bonus-teaser-fill" style="width:${pct}%"></div>
          </div>
        </div>
      `;
      return;
    }

    if (bs.finished) {
      slotEl.innerHTML = `
        <div class="bonus-finished-card" role="region" aria-label="秘密の1通 完了済み">
          <span class="bonus-finished-badge">✧ 秘密の1通 開封済み</span>
          <p class="bonus-finished-text">今夜限りのアンコールを聴き終えました。次の 21:00 JST 配信をお楽しみに。</p>
        </div>
      `;
      return;
    }

    const t = state.bonusTrack;
    if (!t) {
      slotEl.innerHTML = '';
      return;
    }

    const isRevealed = !!state.revealedTracks[t.id];
    const primaryTag = getPrimaryTag(t);
    const silhouetteSvg = buildSilhouetteSvg(getEnvelopeSilhouetteBins(t), 'bonus-' + t.id);
    const unlockClass = state.bonusJustUnlocked ? ' is-just-unlocked' : '';
    state.bonusJustUnlocked = false;
    const reasonBadge = bs.unlockReason === 'share' ? 'シェア特典' : '3通達成特典';

    slotEl.innerHTML = `
      <div class="envelope-wrapper is-bonus-envelope${unlockClass}" id="env-${esc(t.id)}" data-track-id="${esc(t.id)}">
        <div class="envelope-stage" data-action="open-blind-envelope" data-id="${esc(t.id)}">
          <div class="env-back"></div>
          <div class="env-inner-glow"></div>
          <div class="env-rising-card" aria-hidden="true">
            <div class="env-rising-head">
              <span>✧ 秘密の1通</span>
              <span># ${esc(primaryTag)}</span>
            </div>
            <div class="env-rising-sil">${silhouetteSvg}</div>
          </div>
          <span class="cyber-status">BONUS // ${esc(reasonBadge)}</span>

          <div class="env-front">
            <div class="env-blind-body">
              <div class="env-silhouette">${silhouetteSvg}</div>
              <div class="env-front-meta">
                <div style="min-width:0; flex:1;">
                  <div class="env-slot-title">✧ 秘密の1通｜今夜限りのアンコール</div>
                  ${isRevealed
                    ? `<div class="env-revealed-line">${esc(t.title)} / ${esc(t.artist)}</div>`
                    : ''}
                  <span class="env-tag-pill"># ${esc(primaryTag)}</span>
                  <span class="bonus-reason-pill">${esc(reasonBadge)}</span>
                </div>
                <span class="env-tap-hint">${isRevealed ? '手紙を開く' : '金蝋をタップして開く'}</span>
              </div>
            </div>
          </div>

          <div class="env-flap"></div>
          <div class="env-seal env-seal-bonus">✧</div>
        </div>
      </div>
    `;
  }

  async function loadCatalogTracks() {
    try {
      const res = await fetch('/data/catalog.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        state.catalogTracks = data;
      }
    } catch (err) {
      console.warn('[Catalog] Failed to load data/catalog.json, using fallback:', err && err.message ? err.message : err);
    }
  }

  async function loadDiscoverTracks(dateKey) {
    const dk = dateKey || state.deliveryDateKey || getDeliveryDateKeyNow();
    const cached = loadDiscoverCacheForDate(dk);
    if (cached && cached.source === 'youtube-api' && cached.tracks.length > 0) {
      state.discoverTracks = cached.tracks;
      state.discoverStatus = 'youtube-api';
      state.discoverReason = 'cache';
      return;
    }

    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const tid = controller ? setTimeout(() => controller.abort(), 7000) : null;
      const res = await fetch(`/api/discover?bucket=${encodeURIComponent(dk + '-0')}`, controller ? { signal: controller.signal } : undefined);
      if (tid) clearTimeout(tid);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.source === 'youtube-api' && Array.isArray(data.tracks) && data.tracks.length > 0) {
        state.discoverTracks = data.tracks;
        state.discoverStatus = 'youtube-api';
        state.discoverReason = '';
        saveDiscoverCacheForDate(dk, 'youtube-api', '', data.tracks);
      } else {
        state.discoverTracks = [];
        state.discoverStatus = 'fallback';
        state.discoverReason = (data && data.reason) ? String(data.reason) : 'empty';
      }
    } catch (err) {
      state.discoverTracks = [];
      state.discoverStatus = 'fallback';
      state.discoverReason = 'offline_or_error';
    }
  }

  async function loadDailyTracksFromFirestore() {
    const tasks = [loadCatalogTracks()];
    if (DB && DB.isAvailable()) {
      tasks.push(
        DB.getPublicTracks(40)
          .then((list) => {
            if (Array.isArray(list)) state.firestorePublicTracks = list;
          })
          .catch((err) => {
            console.warn('[DailyTracks] Firestore tracks unavailable:', err && err.message ? err.message : err);
          })
      );
    }
    await Promise.all(tasks);
    // まずローカルカタログ＋Firestoreで即座に初期描画（API待ちで画面を止めない）
    const cached = loadDiscoverCacheForDate(state.deliveryDateKey);
    if (cached && cached.source === 'youtube-api' && cached.tracks.length > 0) {
      state.discoverTracks = cached.tracks;
      state.discoverStatus = 'youtube-api';
      state.discoverReason = 'cache';
    }
    refreshDailyRecommendations();

    // 未キャッシュ時はバックグラウンドで /api/discover を取得し、安全に統合
    if (!(cached && cached.source === 'youtube-api' && cached.tracks.length > 0)) {
      loadDiscoverTracks(state.deliveryDateKey).then(() => {
        const playerOpen = document.getElementById('playerModal')?.classList.contains('open');
        const letterOpen = document.getElementById('letterModal')?.classList.contains('open');
        if (!playerOpen && !letterOpen && !state.isOpeningEnvelope && !state.isSpinningRecord) {
          refreshDailyRecommendations();
        } else {
          renderDebugRecBar();
        }
      });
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

  /* ---- Guest Local Card Safe Migration (uses existing DB.saveKanseiCard without modifying js/db.js) ---- */
  function getCardDedupKey(c) {
    if (!c) return '';
    return [
      String(c.trackId || ''),
      String(c.youtubeId || ''),
      String(c.title || ''),
      Number(c.totalTaps) || 0,
      Number(c.peakSec) || 0,
      Number(c.duration) || 0
    ].join('|');
  }

  function getUnsyncedLocalCards() {
    if (!DB || typeof DB.getLocalCards !== 'function' || !DB.hasCustomLocalCards()) return [];
    const list = DB.getLocalCards();
    return list.filter((c) => c && c.source === 'local' && !c.syncedToCloud);
  }

  async function migrateLocalCardsToCloud(uid) {
    if (!uid || !DB || !DB.isAvailable()) return { migrated: 0, failed: 0 };

    const rawLocal = DB.hasCustomLocalCards() ? DB.getLocalCards() : [];
    const unsynced = rawLocal.filter((c) => c && c.source === 'local' && !c.syncedToCloud);

    const pending = state.pendingCloudCard;
    state.pendingCloudCard = null;

    // 送信候補を組み立て（pendingCloudCard が既に rawLocal に含まれていれば重複させない）
    const candidates = unsynced.map((card) => ({ card, localRef: card }));
    if (pending) {
      const pendingKey = getCardDedupKey(pending);
      const alreadyInLocal = candidates.some((item) => getCardDedupKey(item.card) === pendingKey);
      if (!alreadyInLocal) {
        candidates.unshift({ card: pending, localRef: null });
      }
    }

    if (candidates.length === 0) return { migrated: 0, failed: 0 };

    let existingCloud = [];
    try {
      existingCloud = await DB.getKanseiCards(uid);
    } catch (err) {
      console.warn('[Migration] Failed to fetch existing cloud cards:', err);
      // 既存クラウド一覧が取れない場合は重複防止のため引き継ぎを見送り、端末データを保全
      return { migrated: 0, failed: candidates.length };
    }

    const cloudKeys = new Set(existingCloud.map(getCardDedupKey));
    let migrated = 0;
    let failed = 0;
    let localMutated = false;

    for (const item of candidates) {
      const key = getCardDedupKey(item.card);
      if (cloudKeys.has(key)) {
        // すでにクラウドに同一カードが存在する場合はスキップし同期済みマークのみ付与
        if (item.localRef) {
          item.localRef.syncedToCloud = true;
          item.localRef.syncedUid = uid;
          localMutated = true;
        }
        continue;
      }

      try {
        const created = await DB.saveKanseiCard(uid, item.card);
        cloudKeys.add(key);
        migrated += 1;
        // 保存成功後のみ同期済み扱いに更新（失敗時は元データを一切失わない）
        if (item.localRef) {
          item.localRef.syncedToCloud = true;
          item.localRef.syncedUid = uid;
          item.localRef.cloudId = created.id;
          localMutated = true;
        }
      } catch (err) {
        console.error('[Migration] Failed to migrate card:', err);
        failed += 1;
      }
    }

    if (localMutated && typeof DB.saveLocalCards === 'function') {
      DB.saveLocalCards(rawLocal);
    }

    return { migrated, failed };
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
      state.selectedCalendarDateKey = null;
      renderHeaderAuth();
      await loadSavedCards();
      maybeAutoOpenOnboarding();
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

    closeCloudPromptModal();
    const stampOpen = document.getElementById('stampModal')?.classList.contains('open');
    if (stampOpen) closeStampModal();

    const migration = await migrateLocalCardsToCloud(user.uid);
    if (migration.migrated > 0 && migration.failed === 0) {
      showToast(`端末の感性カード ${migration.migrated} 枚をクラウドへ引き継ぎました！`);
    } else if (migration.failed > 0) {
      showToast('一部のカード引き継ぎに失敗しました（端末データは保持されています）');
    }

    await Promise.all([
      loadSavedCards(),
      loadCreatorData()
    ]);

    maybeAutoOpenOnboarding();
    refreshDailyRecommendations();
    if (state.tab === 'creator') renderCreator();
  }

  /* ---- Theme & Non-Blocking JST 21:00 Countdown ---- */
  function applyTheme() {
    document.body.classList.remove('theme-calm', 'theme-cute', 'theme-futuristic', 'mode-creator');
    document.body.classList.add('theme-' + state.theme);
    if (state.tab === 'creator') document.body.classList.add('mode-creator');

    document.querySelectorAll('.theme-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.theme === state.theme);
    });
    if (window.YugenPixelScene && typeof window.YugenPixelScene.setTheme === 'function') {
      window.YugenPixelScene.setTheme(state.theme);
    }
  }

  function getNext21JstDiffSeconds() {
    const jstOffsetMs = 9 * 60 * 60 * 1000;
    const jstNow = new Date(Date.now() + jstOffsetMs);
    const targetJst = new Date(jstNow.getTime());
    targetJst.setUTCHours(21, 0, 0, 0);
    if (jstNow.getTime() >= targetJst.getTime()) {
      targetJst.setUTCDate(targetJst.getUTCDate() + 1);
    }
    return Math.max(0, Math.floor((targetJst.getTime() - jstNow.getTime()) / 1000));
  }

  function updateCountdown() {
    const el = document.getElementById('countdownPill');
    if (el) {
      const diff = getNext21JstDiffSeconds();
      const h = String(Math.floor(diff / 3600)).padStart(2, '0');
      const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
      const s = String(diff % 60).padStart(2, '0');
      el.textContent = `次の封筒まで あと ${h}:${m}:${s}`;
    }

    // 21:00 JST 切替を検知したら自動で次の配信日へ更新（ポスト受取・ボーナス封筒状態もリセット）
    const nextDateKey = getDeliveryDateKeyNow();
    if (nextDateKey && state.deliveryDateKey && nextDateKey !== state.deliveryDateKey) {
      cancelMailboxCollect();
      state.deliveryDateKey = nextDateKey;
      state.rerollNonce = 0;
      state.revealedTracks = {};
      state.mailboxJustCollected = false;
      state.debugForceMailbox = false;
      state.bonusState = loadBonusStateForDate(nextDateKey);
      state.bonusTrack = null;
      state.bonusFallbackCandidates = [];
      state.discoverTracks = [];
      state.discoverStatus = 'idle';
      refreshDailyRecommendations({ resetPlays: true, forceBonusRepick: true });
      loadDiscoverTracks(nextDateKey).then(() => {
        const playerOpen = document.getElementById('playerModal')?.classList.contains('open');
        if (!playerOpen) refreshDailyRecommendations({ resetPlays: true, forceBonusRepick: true });
      });
      showToast('21:00 JST — ポストに新しい3通の封筒が届きました！');
    }
  }
  setInterval(updateCountdown, 1000);
  updateCountdown();

  function syncInfluenceUI() {
    document.querySelectorAll('.influence-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.level === state.influence);
    });
  }

  /* ---- Once-Per-Delivery-Day Mailbox Collect Ritual (v25) ---- */
  function hasCollectedMailboxToday() {
    if (state.debugForceMailbox) return false;
    const dk = state.deliveryDateKey || getDeliveryDateKeyNow();
    if (state.mailboxCollectedDate && state.mailboxCollectedDate === dk) return true;
    const hasRevealed = state.dailyTracks.some((t) => t && state.revealedTracks[t.id]);
    if (hasRevealed) return true;
    const bs = state.bonusState;
    if (bs && bs.dateKey === dk) {
      if ((bs.completedRegularSlots && bs.completedRegularSlots.length > 0) || bs.unlocked || bs.finished) {
        return true;
      }
    }
    return false;
  }

  function cancelMailboxCollect() {
    if (state.mailboxCollectTimer) {
      clearTimeout(state.mailboxCollectTimer);
      state.mailboxCollectTimer = null;
    }
    if (Array.isArray(state.mailboxCollectTimers) && state.mailboxCollectTimers.length > 0) {
      state.mailboxCollectTimers.forEach((tid) => clearTimeout(tid));
      state.mailboxCollectTimers = [];
    }
    if (Array.isArray(state.mailboxFlyRafs) && state.mailboxFlyRafs.length > 0) {
      state.mailboxFlyRafs.forEach((rid) => cancelAnimationFrame(rid));
      state.mailboxFlyRafs = [];
    }
    if (window.YugenSound && typeof window.YugenSound.stopMailboxSound === 'function') {
      window.YugenSound.stopMailboxSound();
    }
    const flyLayer = document.getElementById('mailboxFlyLayer');
    if (flyLayer && flyLayer.parentNode) {
      flyLayer.parentNode.removeChild(flyLayer);
    }
    state.isCollectingMailbox = false;
    state.mailboxNeedsRerender = false;

    const stage = document.getElementById('mailboxStage');
    if (stage) {
      stage.classList.remove('is-collapsing');
      stage.style.height = '';
      stage.style.marginTop = '';
      stage.style.marginBottom = '';
    }
    const card = document.getElementById('mailboxCard');
    if (card) card.classList.remove('is-opening', 'is-retiring');

    const envList = document.getElementById('envelopesList');
    if (envList) {
      envList.classList.remove('is-mailbox-landing');
      envList.querySelectorAll('.envelope-wrapper').forEach((el) => {
        el.classList.remove('is-awaiting-land', 'is-just-landed');
      });
    }
  }

  function buildMailboxSvg() {
    return `
      <svg class="mailbox-svg" viewBox="0 0 132 112" aria-hidden="true">
        <defs>
          <linearGradient id="mbBodyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.92" />
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.96" />
          </linearGradient>
          <radialGradient id="mbSlotGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#FFE9A8" stop-opacity="0.98" />
            <stop offset="55%" stop-color="#F4C76E" stop-opacity="0.48" />
            <stop offset="100%" stop-color="#FFE7A0" stop-opacity="0" />
          </radialGradient>
        </defs>
        <!-- 支柱 -->
        <rect x="60" y="76" width="12" height="32" rx="3" fill="var(--border)" />
        <ellipse cx="66" cy="108" rx="28" ry="4" fill="rgba(0,0,0,0.16)" />
        <!-- 覗いている封筒 -->
        <g class="mailbox-peek-letter">
          <rect x="36" y="21" width="36" height="24" rx="4" fill="#FFFDF7" stroke="var(--border)" stroke-width="1.4" />
          <path d="M37 23 L54 34 L71 23" fill="none" stroke="var(--primary)" stroke-width="1.5" stroke-linecap="round" />
          <circle cx="54" cy="33" r="3.4" fill="var(--accent)" />
        </g>
        <!-- ポスト本体 -->
        <path d="M24 44 C24 31, 34 24, 56 24 L82 24 C95 24, 102 32, 102 44 L102 78 C102 81, 99 84, 95 84 L31 84 C27 84, 24 81, 24 78 Z" fill="url(#mbBodyGrad)" />
        <!-- 正面アーチ面 -->
        <path d="M28 45 C28 35, 36 28, 52 28 C68 28, 76 35, 76 45 L76 80 L28 80 Z" fill="var(--surface)" fill-opacity="0.22" />
        <!-- 投函口内部の光（開放時に明るく漏れる） -->
        <ellipse class="mailbox-slot-glow" cx="52" cy="45" rx="26" ry="12" fill="url(#mbSlotGlow)" />
        <!-- 投函口スリット（飛び出し起点の基準Rect） -->
        <rect id="mailboxSlotOrigin" x="35" y="42" width="34" height="8" rx="4" fill="rgba(12,14,22,0.82)" />
        <!-- 投函口フタ（フラップ：開放時に上へパカッと開く） -->
        <rect class="mailbox-lid" x="33" y="40" width="38" height="7" rx="3.2" fill="var(--surface)" fill-opacity="0.92" stroke="var(--border)" stroke-width="1" />
        <!-- 小さな星装飾 -->
        <text x="52" y="69" text-anchor="middle" font-size="11" fill="#FFF6DC" opacity="0.9">✦ 3</text>
        <!-- 横の旗（立っている状態 → 受け取りで倒れる） -->
        <g class="mailbox-flag">
          <rect x="93" y="26" width="4" height="32" rx="2" fill="#FFF6DC" />
          <path d="M97 26 L114 31 L97 38 Z" fill="#F26B5B" />
          <circle cx="95" cy="56" r="4" fill="#FFF6DC" />
        </g>
      </svg>
    `;
  }

  function buildEnvelopeCardHtml(t, options) {
    const opts = options || {};
    const isRevealed = !!state.revealedTracks[t.id];
    const primaryTag = getPrimaryTag(t);
    const silhouetteSvg = buildSilhouetteSvg(getEnvelopeSilhouetteBins(t), t.id);
    const extraCls = opts.awaitingLand
      ? ' is-awaiting-land'
      : (opts.staggerIn ? ' is-stagger-in' : '');
    const extraStyle = opts.staggerIn
      ? ` style="--stagger-delay:${(opts.idx || 0) * 90}ms"`
      : '';

    return `
      <div class="envelope-wrapper${extraCls}"${extraStyle} id="env-${esc(t.id)}" data-track-id="${esc(t.id)}">
        <div class="envelope-stage" data-action="open-blind-envelope" data-id="${esc(t.id)}">
          <div class="env-back"></div>
          <div class="env-inner-glow"></div>
          <div class="env-rising-card" aria-hidden="true">
            <div class="env-rising-head">
              <span>${esc(t.icon)} ${esc(t.slot)}</span>
              <span># ${esc(primaryTag)}</span>
            </div>
            <div class="env-rising-sil">${silhouetteSvg}</div>
          </div>
          <span class="cyber-status">${isRevealed ? 'REVEALED' : 'BLIND // 21:00 JST'}</span>

          <div class="env-front">
            <div class="env-blind-body">
              <div class="env-silhouette">${silhouetteSvg}</div>
              <div class="env-front-meta">
                <div style="min-width:0; flex:1;">
                  <div class="env-slot-title">${esc(t.icon)} ${esc(t.slot)}｜${esc(t.slotSub)}</div>
                  ${isRevealed
                    ? `<div class="env-revealed-line">${esc(t.title)} / ${esc(t.artist)}</div>`
                    : ''}
                  <span class="env-tag-pill"># ${esc(primaryTag)}</span>
                </div>
                <span class="env-tap-hint">${isRevealed ? '手紙を開く' : '封印をタップして開く'}</span>
              </div>
            </div>
          </div>

          <div class="env-flap"></div>
          <div class="env-seal">${esc(t.icon)}</div>
        </div>
      </div>
    `;
  }

  function scheduleMailboxTimer(fn, ms) {
    const tid = setTimeout(() => {
      state.mailboxCollectTimers = state.mailboxCollectTimers.filter((x) => x !== tid);
      fn();
    }, ms);
    state.mailboxCollectTimers.push(tid);
    return tid;
  }

  function launchFlyingEnvelope(flyLayer, track, idx, fallbackOrigin) {
    const realWrapper = document.getElementById('env-' + track.id);
    const realStage = realWrapper ? realWrapper.querySelector('.envelope-stage') : null;
    if (!realWrapper || !realStage) return;

    // 出現瞬間に紙スライド音（シュッ／サッ／サッ）を同期再生
    if (window.YugenSound && typeof window.YugenSound.playMailFlySound === 'function') {
      window.YugenSound.playMailFlySound(idx);
    }
    vibrateSafe(8);

    const slotEl = document.getElementById('mailboxSlotOrigin');
    const sRect = slotEl ? slotEl.getBoundingClientRect() : fallbackOrigin;
    const startCx = sRect.left + sRect.width / 2;
    const startCy = sRect.top + sRect.height / 2;

    const initTarget = realStage.getBoundingClientRect();
    const targetW = Math.max(160, initTarget.width);
    const targetH = Math.max(120, initTarget.height);

    const flyEl = document.createElement('div');
    flyEl.className = 'mailbox-fly-envelope';
    flyEl.style.width = targetW + 'px';
    flyEl.style.height = targetH + 'px';
    const primaryTag = getPrimaryTag(track);
    flyEl.innerHTML = `
      <div class="mailbox-fly-flap"></div>
      <div class="mailbox-fly-seal">${esc(track.icon)}</div>
      <div class="mailbox-fly-foot">
        <span class="mailbox-fly-slot">${esc(track.icon)} ${esc(track.slot)}</span>
        <span class="mailbox-fly-tag"># ${esc(primaryTag)}</span>
      </div>
    `;
    flyLayer.appendChild(flyEl);

    const startRot = [-13, 8, -9][idx] || -8;
    const curveShiftX = [-34, 28, -22][idx] || 0;
    const arcLiftY = [78, 68, 58][idx] || 66;
    const flightMs = 420;
    const t0 = performance.now();

    const step = (now) => {
      if (!state.isCollectingMailbox) {
        if (flyEl.parentNode) flyEl.parentNode.removeChild(flyEl);
        return;
      }

      const rawP = Math.min(1, (now - t0) / flightMs);
      // 滑らかな加速→減速イージング（着地直前にピタッと収まる）
      const e = 1 - Math.pow(1 - rawP, 3);

      // 実カードの最新Rectを毎フレーム参照（縦1列でも横3列でも1pxのズレなし）
      const liveRect = realStage.getBoundingClientRect();
      const endCx = liveRect.left + liveRect.width / 2;
      const endCy = liveRect.top + liveRect.height / 2;

      const ctrlX = (startCx + endCx) / 2 + curveShiftX;
      const ctrlY = Math.min(startCy, endCy) - arcLiftY;

      const inv = 1 - e;
      const cx = inv * inv * startCx + 2 * inv * e * ctrlX + e * e * endCx;
      const cy = inv * inv * startCy + 2 * inv * e * ctrlY + e * e * endCy;

      const scale = 0.22 + 0.78 * e;
      const rot = startRot * (1 - e);
      const opacity = rawP < 0.14 ? (rawP / 0.14) : 1;

      const tx = cx - targetW / 2;
      const ty = cy - targetH / 2;

      flyEl.style.opacity = opacity.toFixed(3);
      flyEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;

      if (rawP < 1) {
        const rid = requestAnimationFrame(step);
        state.mailboxFlyRafs.push(rid);
      } else {
        // 着地フレームで本物カードへ同期切替（空白・チラつきゼロ＋軽いバウンド）
        realWrapper.classList.remove('is-awaiting-land');
        realWrapper.classList.add('is-just-landed');
        if (flyEl.parentNode) flyEl.parentNode.removeChild(flyEl);
      }
    };

    const rid = requestAnimationFrame(step);
    state.mailboxFlyRafs.push(rid);
  }

  function handleCollectMailbox() {
    if (state.isCollectingMailbox) return;
    state.isCollectingMailbox = true;
    state.mailboxNeedsRerender = false;

    if (window.YugenSound && typeof window.YugenSound.playMailboxOpenSound === 'function') {
      window.YugenSound.playMailboxOpenSound();
    }
    vibrateSafe([18, 28, 12]);

    const stage = document.getElementById('mailboxStage');
    const card = document.getElementById('mailboxCard');
    const envList = document.getElementById('envelopesList');

    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || !stage || !card || !envList || state.dailyTracks.length === 0) {
      if (card) card.classList.add('is-retiring');
      scheduleMailboxTimer(() => {
        const dk = state.deliveryDateKey || getDeliveryDateKeyNow();
        state.mailboxCollectedDate = dk;
        saveMailboxCollectedDate(dk);
        state.debugForceMailbox = false;
        state.isCollectingMailbox = false;
        renderEnvelopes();
        renderBonusEnvelopeSection();
      }, reducedMotion ? 220 : 120);
      return;
    }

    // 0〜200ms：ポスト「ガタン」振動＋フタ開放＋投函口発光＋赤い旗
    card.classList.add('is-opening');

    // 裏側で実カード3通をレイアウト確定させた状態で待機配置（座標を正確に取得するため）
    envList.classList.remove('is-hidden');
    envList.classList.add('is-mailbox-landing');
    envList.innerHTML = state.dailyTracks.map((t, idx) =>
      buildEnvelopeCardHtml(t, { awaitingLand: true, idx })
    ).join('');

    const prevLayer = document.getElementById('mailboxFlyLayer');
    if (prevLayer && prevLayer.parentNode) prevLayer.parentNode.removeChild(prevLayer);
    const flyLayer = document.createElement('div');
    flyLayer.id = 'mailboxFlyLayer';
    flyLayer.className = 'mailbox-fly-layer';
    flyLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(flyLayer);

    const slotEl = document.getElementById('mailboxSlotOrigin');
    const fallbackOrigin = slotEl
      ? slotEl.getBoundingClientRect()
      : card.getBoundingClientRect();

    // 200ms / 410ms / 620ms（約210ms間隔）でメイン→サブ→スパイスの3通が順に飛び出す
    const launchTimes = [200, 410, 620];
    state.dailyTracks.forEach((track, idx) => {
      const delay = launchTimes[idx] != null ? launchTimes[idx] : (200 + idx * 210);
      scheduleMailboxTimer(() => {
        if (!state.isCollectingMailbox) return;
        launchFlyingEnvelope(flyLayer, track, idx, fallbackOrigin);
      }, delay);
    });

    // 950ms：3通が出終わった後、ポスト本体を静かに縮小＆フェードアウト
    scheduleMailboxTimer(() => {
      if (!state.isCollectingMailbox) return;
      stage.style.height = stage.offsetHeight + 'px';
      card.classList.add('is-retiring');
    }, 950);

    // 1060ms：3通目の着地完了直後にポスト領域を滑らかに閉じて3通へスペースを譲る
    scheduleMailboxTimer(() => {
      if (!state.isCollectingMailbox) return;
      stage.classList.add('is-collapsing');
      stage.style.height = '0px';
      stage.style.marginTop = '0px';
      stage.style.marginBottom = '0px';
    }, 1060);

    // 1440ms：完了・永続化・一時DOMとスタイルの完全クリーンアップ
    scheduleMailboxTimer(() => {
      const dk = state.deliveryDateKey || getDeliveryDateKeyNow();
      state.mailboxCollectedDate = dk;
      saveMailboxCollectedDate(dk);
      state.debugForceMailbox = false;
      state.isCollectingMailbox = false;
      state.mailboxFlyRafs = [];

      if (flyLayer.parentNode) flyLayer.parentNode.removeChild(flyLayer);

      stage.classList.add('is-hidden');
      stage.classList.remove('is-collapsing');
      stage.style.height = '';
      stage.style.marginTop = '';
      stage.style.marginBottom = '';
      stage.innerHTML = '';

      envList.classList.remove('is-mailbox-landing');
      envList.querySelectorAll('.envelope-wrapper').forEach((el) => {
        el.classList.remove('is-awaiting-land', 'is-just-landed');
      });

      if (state.mailboxNeedsRerender) {
        state.mailboxNeedsRerender = false;
        renderEnvelopes();
      }
      renderBonusEnvelopeSection();
    }, 1440);
  }

  /* ---- Render Blind Home Envelopes (1-Tap Direct Open & Play) ---- */
  function renderEnvelopes() {
    const container = document.getElementById('envelopesList');
    const mailboxEl = document.getElementById('mailboxStage');
    if (!container) return;

    // 飛び出しアニメーション中はDOMを壊さず完了後に必要なら再描画する
    if (state.isCollectingMailbox) {
      state.mailboxNeedsRerender = true;
      return;
    }

    const collected = hasCollectedMailboxToday();
    if (!collected) {
      if (mailboxEl) {
        mailboxEl.classList.remove('is-hidden', 'is-collapsing');
        mailboxEl.style.height = '';
        mailboxEl.style.marginTop = '';
        mailboxEl.style.marginBottom = '';
        mailboxEl.innerHTML = `
          <div class="mailbox-card" id="mailboxCard" data-action="collect-mailbox" role="button" tabindex="0" aria-label="ポストから今夜の3通を受け取る">
            <div class="mailbox-visual">${buildMailboxSvg()}</div>
            <span class="mailbox-kicker">🌙 21:00 JST 配信到着</span>
            <h2 class="mailbox-title">今夜の3通が届いています</h2>
            <p class="mailbox-sub">名曲・世界の隠れた良曲・インディーズ投稿曲から、<br />あなたの耳へ宛てた3通がポストに入っています。</p>
            <span class="mailbox-collect-btn">ポストから受け取る</span>
          </div>
        `;
      }
      container.classList.add('is-hidden');
      container.innerHTML = '';
      return;
    }

    if (mailboxEl) {
      mailboxEl.classList.add('is-hidden');
      mailboxEl.innerHTML = '';
    }
    container.classList.remove('is-hidden');

    const staggerIn = !!state.mailboxJustCollected;
    state.mailboxJustCollected = false;

    container.innerHTML = state.dailyTracks.map((t, idx) =>
      buildEnvelopeCardHtml(t, { staggerIn, idx })
    ).join('');
  }

  function cancelEnvelopeOpening() {
    if (state.envelopeOpenTimer) {
      clearTimeout(state.envelopeOpenTimer);
      state.envelopeOpenTimer = null;
    }
    if (state.recordSpinTimer) {
      clearTimeout(state.recordSpinTimer);
      state.recordSpinTimer = null;
    }
    if (window.YugenSound && typeof window.YugenSound.stopRecordSpinSound === 'function') {
      window.YugenSound.stopRecordSpinSound();
    }
    if (state.player.muteCheckTimer) {
      clearTimeout(state.player.muteCheckTimer);
      state.player.muteCheckTimer = null;
    }
    state.isOpeningEnvelope = false;
    state.isSpinningRecord = false;
    state.envelopeOpeningId = null;
    state.letterTrack = null;
    state.player.prewarmMuted = false;
    state.player.pendingMutedStart = false;

    document.querySelectorAll('.envelope-wrapper').forEach((el) => {
      el.classList.remove('is-opening-seq', 'is-opening-other');
    });

    const letterModal = document.getElementById('letterModal');
    const letterSheet = document.getElementById('letterModalBody');
    if (letterModal) {
      letterModal.classList.remove('open');
      letterModal.setAttribute('aria-hidden', 'true');
    }
    if (letterSheet) {
      letterSheet.classList.remove('is-spinning-launch');
    }

    const modal = document.getElementById('playerModal');
    if (modal) modal.classList.remove('is-prewarming');
  }

  function updateUnmuteFallbackBtn() {
    const btn = document.getElementById('unmuteFallbackBtn');
    if (!btn) return;
    const isStillMuted = state.player.mode === 'youtube'
      && !state.player.prewarmMuted
      && state.ytPlayer
      && state.ytPlayerReady
      && typeof state.ytPlayer.isMuted === 'function'
      && state.ytPlayer.isMuted();
    btn.classList.toggle('is-hidden', !isStillMuted);
  }

  function findEnvelopeTrackById(id) {
    if (!id) return null;
    const regular = state.dailyTracks.find((t) => t && t.id === id);
    if (regular) return regular;
    if (state.bonusTrack && state.bonusTrack.id === id && state.bonusState && state.bonusState.unlocked) {
      return state.bonusTrack;
    }
    return null;
  }

  /* ---- 1タップ目：封筒開封（約750ms）→ 手紙オーバーレイ表示（再生はまだ開始しない） ---- */
  function handleEnvelopeDirectOpen(id, evt) {
    if (state.isOpeningEnvelope || state.isSpinningRecord) return;
    const track = findEnvelopeTrackById(id);
    if (!track) return;
    if (track.slot === 'bonus' && state.bonusState && state.bonusState.finished) {
      showToast('今夜の「秘密の1通」はすでに完了しています');
      return;
    }
    if (track.playsLeft <= 0) {
      showToast('この曲の本日の再生回数上限に達しました');
      return;
    }

    state.isOpeningEnvelope = true;
    state.envelopeOpeningId = id;
    pushOverlayHistory('letter');

    const wrapper = document.getElementById('env-' + id);
    let cx = evt && evt.clientX ? evt.clientX : window.innerWidth / 2;
    let cy = evt && evt.clientY ? evt.clientY : window.innerHeight * 0.35;
    if (wrapper) {
      const rect = wrapper.getBoundingClientRect();
      cx = rect.left + rect.width / 2;
      cy = rect.top + 80;
    }

    document.querySelectorAll('.envelope-wrapper').forEach((el) => {
      if (el.id === 'env-' + id) el.classList.add('is-opening-seq');
      else el.classList.add('is-opening-other');
    });

    window.YugenSound.playEnvelopeOpen(state.theme);
    if (window.YugenSound && typeof window.YugenSound.preloadCustomSfx === 'function') {
      window.YugenSound.preloadCustomSfx();
    }
    window.YugenVisuals.triggerEnvelopeBurst(cx, cy, state.theme);
    vibrateSafe(15);

    // 750msの開封演出後、手紙（曲情報＋レコード待機）オーバーレイを表示（まだplayVideoは呼ばない）
    state.envelopeOpenTimer = setTimeout(() => {
      state.envelopeOpenTimer = null;
      state.isOpeningEnvelope = false;
      state.envelopeOpeningId = null;

      document.querySelectorAll('.envelope-wrapper').forEach((el) => {
        el.classList.remove('is-opening-seq', 'is-opening-other');
      });

      openLetterModal(track);
    }, 750);
  }

  /* ---- 手紙オーバーレイ（ライナーノーツ／曲情報＋レコード盤） ---- */
  function openLetterModal(track) {
    const modal = document.getElementById('letterModal');
    const body = document.getElementById('letterModalBody');
    if (!modal || !body || !track) return;

    state.letterTrack = track;
    body.classList.remove('is-spinning-launch');

    const artistName = track.artistName || track.artist || 'Unknown Artist';
    const rawTags = (Array.isArray(track.tags) && track.tags.length > 0)
      ? track.tags
      : String(track.genre || 'Music').split('/').map((s) => s.trim()).filter(Boolean);
    const tagsHtml = rawTags.map((tg) => `<span class="letter-tag-pill"># ${esc(tg)}</span>`).join('');

    const rawNote = String(track.note || '').trim();
    const isDefaultNote = !rawNote;
    const noteText = rawNote || 'クリエイターからのライナーノーツは未登録です。まずは音の手触りに耳を澄ませ、心が動いた瞬間を刻んでみてください。';
    const silSvg = buildSilhouetteSvg(getEnvelopeSilhouetteBins(track), 'letter-' + track.id);

    // ※聞く前のネタバレ防止：手紙画面では tier / viewCount / subscriberCount / 名曲・原石ラベルを一切表示しない
    const durBadgeText = track.duration ? `⏱ 約 ${fmtTimePadded(track.duration)}` : '';
    const originMetaHtml = (durBadgeText || track.region) ? `
      <div class="letter-origin-row">
        ${durBadgeText ? `<span class="letter-duration-pill">${esc(durBadgeText)}</span>` : ''}
        ${track.region ? `<span class="letter-tag-pill">${esc(track.region)}${track.era ? ' / ' + esc(track.era) : ''}</span>` : ''}
      </div>
    ` : '';
    const reasonHtml = track.recommendReason
      ? `<div class="letter-reason-line">✦ ${esc(track.recommendReason)}</div>`
      : '';
    const lyricsUrl = buildLyricsSearchUrl(track);
    // 将来クリエイター許諾済み歌詞（track.lyrics）がある場合のみアプリ内表示へ拡張可。通常曲は安全な外部検索リンクのみ表示
    const lyricsAuxHtml = lyricsUrl
      ? `<div class="letter-aux-row"><a class="letter-lyrics-link" href="${esc(lyricsUrl)}" target="_blank" rel="noopener noreferrer">🔎 歌詞を探す ↗</a></div>`
      : '';

    const slotDisplay = track.slotLabel || track.slot || '本日の1曲';
    const discLabel = track.slot === 'bonus' ? 'BONUS' : ((track.slot || '').replace('枠', '') || 'PLAY');

    body.innerHTML = `
      <div class="letter-vinyl-stage" data-action="spin-record-play" title="レコードを回して聴く">
        <div class="letter-vinyl-disc">
          <div class="letter-vinyl-label">
            <span>${esc(track.icon || '♪')}</span>
            <span>${esc(discLabel)}</span>
          </div>
        </div>
        <span class="letter-vinyl-hint">盤面タップでも再生</span>
      </div>

      <div class="letter-card-inner">
        <div class="letter-top-row">
          <span class="slot-badge">${esc(track.icon || '♪')} ${esc(slotDisplay)}｜${esc(track.slotSub || '')}</span>
          <span class="plays-left">残り ${track.playsLeft}回</span>
        </div>
        ${originMetaHtml}
        <h3 class="letter-title">${esc(track.title)}</h3>
        <p class="letter-artist">${esc(artistName)}</p>
        ${reasonHtml}
        <div class="letter-tags-row">${tagsHtml}</div>
        <div class="letter-note-box ${isDefaultNote ? 'is-default-note' : ''}">${esc(noteText)}</div>
        <div class="letter-sil-wrap">${silSvg}</div>
        ${lyricsAuxHtml}
      </div>

      <div class="letter-actions">
        <button type="button" class="btn-primary-full" data-action="spin-record-play">▶ レコードを回して聴く</button>
        <button type="button" class="letter-back-btn" data-action="close-letter-modal">← 封筒に戻す</button>
      </div>
    `;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeLetterModal(options) {
    const opts = options || {};
    if (state.isSpinningRecord) {
      // レコード回転中に閉じた場合は裏側プレイヤーごと安全にキャンセル
      closePlayer(opts);
      return;
    }
    state.letterTrack = null;
    const modal = document.getElementById('letterModal');
    const body = document.getElementById('letterModalBody');
    if (body) body.classList.remove('is-spinning-launch');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    if (!opts.fromPopState) {
      popOverlayHistoryIfNeeded();
    }
  }

  /* ---- 2タップ目：レコード回転演出（RECORD_SPIN_MS = 1500ms）＋裏側 mute→playVideo → クロスフェード再生 ---- */
  function handleRecordSpinAndPlay() {
    if (state.isSpinningRecord || !state.letterTrack) return;
    const track = state.letterTrack;
    if (track.playsLeft <= 0) {
      showToast('この曲の本日の再生回数上限に達しました');
      return;
    }

    state.isSpinningRecord = true;

    const letterSheet = document.getElementById('letterModalBody');
    if (letterSheet) letterSheet.classList.add('is-spinning-launch');

    window.YugenSound.playRecordSpinSound(RECORD_SPIN_MS);
    vibrateSafe([12, 18, 22]);

    // 2タップ目のユーザー操作イベント内で同期的に裏側プレイヤーを準備し mute() → playVideo()
    openPlayerWithTrack(track, 0, {
      blindMode: false,
      fromUserGesture: true,
      prewarmMuted: true
    });

    // RECORD_SPIN_MS（1500ms）のレコード加速回転後に 0.25秒以上進んでいれば seekTo(0, true) ＋ unMute() → 前面クロスフェード
    state.recordSpinTimer = setTimeout(() => {
      state.recordSpinTimer = null;
      state.isSpinningRecord = false;
      state.letterTrack = null;

      const letterModal = document.getElementById('letterModal');
      if (letterModal) {
        letterModal.classList.remove('open');
        letterModal.setAttribute('aria-hidden', 'true');
      }
      if (letterSheet) letterSheet.classList.remove('is-spinning-launch');

      const modal = document.getElementById('playerModal');
      if (!modal || !modal.classList.contains('open')) return;

      state.player.prewarmMuted = false;
      state.player.pendingMutedStart = false;

      if (state.player.mode === 'youtube' && state.ytPlayer && state.ytPlayerReady) {
        try {
          const cur = typeof state.ytPlayer.getCurrentTime === 'function'
            ? (state.ytPlayer.getCurrentTime() || 0)
            : 0;
          if (cur >= 0.25 && typeof state.ytPlayer.seekTo === 'function') {
            state.ytPlayer.seekTo(0, true);
            state.player.sec = 0;
            renderLiveDensity();
          }
          if (typeof state.ytPlayer.unMute === 'function') state.ytPlayer.unMute();
          if (typeof state.ytPlayer.setVolume === 'function') state.ytPlayer.setVolume(100);
          if (!state.player.playing && typeof state.ytPlayer.playVideo === 'function') {
            state.ytPlayer.playVideo();
          }
        } catch (_) {}
      }

      modal.classList.remove('is-prewarming');
      window.YugenVisuals.startFluid(state.theme);
      applyMvSizeUI();

      clearTimeout(state.player.muteCheckTimer);
      state.player.muteCheckTimer = setTimeout(() => {
        state.player.muteCheckTimer = null;
        updateUnmuteFallbackBtn();
      }, 240);
    }, RECORD_SPIN_MS);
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

  /* ---- Phase 2 Retention Loop: Ear Diagnosis & Monthly JST 刻印の暦 ---- */
  function getJstNowParts() {
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const pad = (n) => String(n).padStart(2, '0');
    return {
      year,
      month,
      day,
      hour: d.getUTCHours(),
      key: `${year}-${pad(month)}-${pad(day)}`
    };
  }

  function formatDateKey(y, m, d) {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function getCardJstDateKey(card) {
    if (!card) return null;
    if (typeof card.createdAtMs === 'number' && card.createdAtMs > 0) {
      const d = new Date(card.createdAtMs + 9 * 3600 * 1000);
      return formatDateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    if (typeof card.date === 'string') {
      const nowJst = new Date(Date.now() + 9 * 3600 * 1000);
      const s = card.date.trim();
      if (s === 'たった今' || s.startsWith('今日')) {
        return formatDateKey(nowJst.getUTCFullYear(), nowJst.getUTCMonth() + 1, nowJst.getUTCDate());
      }
      if (s.startsWith('昨日')) {
        const yd = new Date(nowJst.getTime() - 86400000);
        return formatDateKey(yd.getUTCFullYear(), yd.getUTCMonth() + 1, yd.getUTCDate());
      }
      const daysAgo = s.match(/^(\d+)日前/);
      if (daysAgo) {
        const past = new Date(nowJst.getTime() - Number(daysAgo[1]) * 86400000);
        return formatDateKey(past.getUTCFullYear(), past.getUTCMonth() + 1, past.getUTCDate());
      }
      const md = s.match(/^(\d{1,2})\/(\d{1,2})/);
      if (md) {
        const m = Number(md[1]);
        const day = Number(md[2]);
        let y = nowJst.getUTCFullYear();
        const curM = nowJst.getUTCMonth() + 1;
        const curD = nowJst.getUTCDate();
        if (m > curM || (m === curM && day > curD)) y -= 1;
        return formatDateKey(y, m, day);
      }
    }
    return null;
  }

  function getRealSavedCards() {
    return (state.savedCards || []).filter((c) => c && c.source !== 'sample');
  }

  /* ---- v16: Mastery Rank, Peak Stability, Discovery Codex, 3-Slot Complete ---- */
  function getMasteryRank(count) {
    const n = Math.max(0, Number(count) || 0);
    if (n >= 30) {
      return { tier: 'gold', label: 'ゴールド刻印', icon: '✦', className: 'rank-gold', cardClass: 'card-rank-gold' };
    }
    if (n >= 15) {
      return { tier: 'silver', label: 'シルバー刻印', icon: '◈', className: 'rank-silver', cardClass: 'card-rank-silver' };
    }
    if (n >= 5) {
      return { tier: 'bronze', label: 'ブロンズ刻印', icon: '◆', className: 'rank-bronze', cardClass: 'card-rank-bronze' };
    }
    return { tier: 'novice', label: '見習いリスナー', icon: '○', className: 'rank-novice', cardClass: '' };
  }

  function isDateComplete3Slots(dayCards) {
    if (!Array.isArray(dayCards) || dayCards.length < 3) return false;
    const slots = new Set();
    dayCards.forEach((c) => {
      const slot = getCardTextureMeta(c).slot;
      if (slot === 'メイン枠' || slot === 'サブ枠' || slot === 'スパイス枠') {
        slots.add(slot);
      }
    });
    return slots.has('メイン枠') && slots.has('サブ枠') && slots.has('スパイス枠');
  }

  function getCardTimeBand(card) {
    if (!card) return null;
    let h = null;
    if (typeof card.createdAtMs === 'number' && card.createdAtMs > 0) {
      const d = new Date(card.createdAtMs + 9 * 3600 * 1000);
      h = d.getUTCHours();
    } else if (typeof card.date === 'string') {
      const s = card.date.trim();
      const m = s.match(/(\d{1,2}):(\d{2})/);
      if (m) {
        h = Number(m[1]);
      } else if (s === 'たった今') {
        h = getJstNowParts().hour;
      }
    }
    if (h === null || Number.isNaN(h)) return null;
    if (h >= 5 && h <= 10) return '朝';
    if (h >= 11 && h <= 16) return '昼';
    if (h >= 17 && h <= 20) return '夕';
    return '夜';
  }

  function computePeakStability(realCards) {
    const count = Array.isArray(realCards) ? realCards.length : 0;
    if (count < 10) {
      return { unlocked: false, remaining: 10 - count };
    }
    const ratios = realCards.map((c) => {
      const dur = Math.max(1, Number(c.duration) || 60);
      const peakSec = Math.max(0, Math.min(dur, Number(c.peakSec) || 0));
      return peakSec / dur;
    });
    const mean = ratios.reduce((acc, r) => acc + r, 0) / ratios.length;
    const variance = ratios.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / ratios.length;
    const std = Math.sqrt(variance);
    const score = Math.round(Math.max(0, Math.min(100, (1 - Math.min(0.4, std) / 0.4) * 100)));

    let typeLabel = 'バランス反応型';
    let desc = '曲ごとの聴きどころに素直に反応しつつ、自分の軸も安定しています。';
    if (score >= 75) {
      typeLabel = '一点集中型';
      desc = '毎回ほぼ同じ展開タイミングで心が動く、芯の通った聴き方です。';
    } else if (score < 45) {
      typeLabel = '気分自在型';
      desc = '曲やその日の気分に応じて、イントロから終盤まで自在に惹かれるタイプです。';
    }

    return { unlocked: true, score, typeLabel, desc };
  }

  function renderPeakStabilityHtml(realCards) {
    const st = computePeakStability(realCards);
    if (!st.unlocked) {
      return `
        <div class="stability-box">
          <div class="stability-locked">🔒 あと ${st.remaining} 曲で『反応ピークの安定度』が解放</div>
        </div>
      `;
    }
    return `
      <div class="stability-box">
        <div class="stability-head">
          <span class="stability-label">🎯 反応ピークの安定度：${esc(st.typeLabel)}</span>
          <span class="stability-score">${st.score} / 100</span>
        </div>
        <div class="stability-bar" role="progressbar" aria-valuenow="${st.score}" aria-valuemin="0" aria-valuemax="100" aria-label="反応ピークの安定度">
          <div class="stability-fill" style="width:${st.score}%"></div>
        </div>
        <p class="stability-desc">${esc(st.desc)}</p>
      </div>
    `;
  }

  function computeDiscoveryCodex(realCards) {
    const genreCounts = {};
    const moodCounts = {};
    const slotCounts = { 'メイン枠': 0, 'サブ枠': 0, 'スパイス枠': 0 };
    const bandCounts = { '朝': 0, '昼': 0, '夕': 0, '夜': 0 };

    const genreLookup = {};
    GENRE_TAGS.forEach((g) => {
      genreCounts[g] = 0;
      genreLookup[g.toLowerCase()] = g;
    });
    const moodLookup = {};
    MOOD_TAGS.forEach((m) => {
      moodCounts[m] = 0;
      moodLookup[m.toLowerCase()] = m;
    });

    (realCards || []).forEach((c) => {
      const cardTagSet = new Set();
      if (Array.isArray(c.tags)) c.tags.forEach((t) => { if (t) cardTagSet.add(String(t).trim()); });
      if (Array.isArray(c.genres)) c.genres.forEach((t) => { if (t) cardTagSet.add(String(t).trim()); });
      if (Array.isArray(c.moods)) c.moods.forEach((t) => { if (t) cardTagSet.add(String(t).trim()); });
      if (typeof c.genre === 'string') {
        c.genre.split('/').forEach((t) => {
          const trimmed = t.trim();
          if (trimmed) cardTagSet.add(trimmed);
        });
      }

      cardTagSet.forEach((rawTag) => {
        const key = rawTag.toLowerCase();
        if (genreLookup[key]) genreCounts[genreLookup[key]] += 1;
        if (moodLookup[key]) moodCounts[moodLookup[key]] += 1;
      });

      const slot = getCardTextureMeta(c).slot;
      if (slot && Object.prototype.hasOwnProperty.call(slotCounts, slot)) {
        slotCounts[slot] += 1;
      }

      const band = getCardTimeBand(c);
      if (band && Object.prototype.hasOwnProperty.call(bandCounts, band)) {
        bandCounts[band] += 1;
      }
    });

    const groups = [
      {
        name: 'ジャンル',
        items: GENRE_TAGS.map((g) => ({ shortLabel: g, label: g, count: genreCounts[g] || 0 }))
      },
      {
        name: 'ムード',
        items: MOOD_TAGS.map((m) => ({ shortLabel: m, label: m, count: moodCounts[m] || 0 }))
      },
      {
        name: '3つの枠',
        items: ['メイン枠', 'サブ枠', 'スパイス枠'].map((s) => ({ shortLabel: s, label: s, count: slotCounts[s] || 0 }))
      },
      {
        name: '時間帯（JST）',
        items: [
          { shortLabel: '朝', label: '朝（5〜10時）', count: bandCounts['朝'] || 0 },
          { shortLabel: '昼', label: '昼（11〜16時）', count: bandCounts['昼'] || 0 },
          { shortLabel: '夕', label: '夕（17〜20時）', count: bandCounts['夕'] || 0 },
          { shortLabel: '夜 21時〜', label: '夜（21時〜翌4時）', count: bandCounts['夜'] || 0 }
        ]
      }
    ];

    let total = 0;
    let done = 0;
    groups.forEach((grp) => {
      grp.items.forEach((it) => {
        total += 1;
        if (it.count > 0) done += 1;
      });
    });

    return { groups, done, total };
  }

  function renderDiscoveryCodexHtml(realCards) {
    const codex = computeDiscoveryCodex(realCards);
    const pct = codex.total > 0 ? Math.round((codex.done / codex.total) * 100) : 0;

    const groupsHtml = codex.groups.map((grp) => {
      const chips = grp.items.map((it) => {
        const found = it.count > 0;
        const text = found ? `${it.shortLabel} ×${it.count}` : `🔒 ${it.shortLabel}`;
        return `
          <button
            type="button"
            class="codex-chip ${found ? 'is-found' : 'is-locked'}"
            data-action="codex-inspect"
            data-group="${esc(grp.name)}"
            data-label="${esc(it.label)}"
            data-count="${it.count}"
            title="${esc(it.label)}（${found ? it.count + '回刻印' : '未開拓'}）"
          >${esc(text)}</button>
        `;
      }).join('');
      return `
        <div>
          <div class="codex-group-label">${esc(grp.name)}</div>
          <div class="codex-grid">${chips}</div>
        </div>
      `;
    }).join('');

    return `
      <div class="codex-box">
        <div class="codex-head">
          <div class="codex-title-wrap">
            <span class="codex-title">📖 開拓ミニ図鑑</span>
            <span class="codex-ratio">開拓度 ${codex.done} / ${codex.total}</span>
          </div>
          <button type="button" class="codex-toggle-btn" data-action="toggle-codex" aria-expanded="${state.codexOpen ? 'true' : 'false'}">
            ${state.codexOpen ? '閉じる ▴' : '図鑑を見る ▾'}
          </button>
        </div>
        <div class="codex-progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="ミニ図鑑の開拓度">
          <div class="codex-progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="codex-body ${state.codexOpen ? '' : 'is-collapsed'}">
          ${groupsHtml}
          <div id="codexHintLine" class="codex-hint-line">${esc(state.codexHint || '')}</div>
        </div>
      </div>
    `;
  }

  function computeEarDiagnosis(realCards) {
    const count = realCards.length;
    if (count === 0) return { count: 0 };

    const avgBins = new Array(DENSITY_BINS).fill(0);
    let peakRatioSum = 0;
    let midnightCount = 0;
    let spiceCount = 0;
    const tagWeights = {};

    realCards.forEach((c) => {
      const dur = Math.max(1, Number(c.duration) || 60);
      const peakSec = Math.max(0, Math.min(dur, Number(c.peakSec) || 0));
      peakRatioSum += peakSec / dur;

      const rawBins = Array.isArray(c.bins) && c.bins.length > 0
        ? c.bins
        : (Array.isArray(c.density) ? c.density : []);
      const resampled = DB && typeof DB.resampleBins === 'function'
        ? DB.resampleBins(rawBins, DENSITY_BINS)
        : new Array(DENSITY_BINS).fill(0);
      const maxBin = Math.max(0.0001, ...resampled);
      for (let i = 0; i < DENSITY_BINS; i++) {
        avgBins[i] += resampled[i] / maxBin;
      }

      // 深夜帯（21:00〜25:00 JST = 21, 22, 23, 0時）判定
      const h = getJstHourFromCard(c);
      if (h >= 21 || h === 0) midnightCount += 1;

      // スパイス枠判定
      const tex = getCardTextureMeta(c);
      if (tex.slot === 'スパイス枠') spiceCount += 1;

      // ジャンル・ムードタグ集計（欠損安全）
      const tags = (Array.isArray(c.tags) && c.tags.length > 0)
        ? c.tags
        : String(c.genre || '').split('/').map((x) => x.trim()).filter(Boolean);
      const weight = Math.max(1, Math.min(30, Number(c.totalTaps) || 1));
      tags.forEach((tg) => {
        if (!tg) return;
        tagWeights[tg] = (tagWeights[tg] || 0) + weight;
      });
    });

    for (let i = 0; i < DENSITY_BINS; i++) {
      avgBins[i] = Number((avgBins[i] / count).toFixed(3));
    }

    const avgPeakRatio = peakRatioSum / count;
    const totalMass = avgBins.reduce((acc, v) => acc + v, 0);
    const sortedBins = avgBins.slice().sort((a, b) => b - a);
    const top6Sum = sortedBins.slice(0, 6).reduce((acc, v) => acc + v, 0);
    const topShare = totalMass > 0 ? top6Sum / totalMass : 0;

    let typeTitle = '全編エモ浸り型';
    let typeDesc = '特定の1点だけでなく、曲全体の空気感やうねりに広く共鳴して浸るタイプです。';
    if (avgPeakRatio < 0.28) {
      typeTitle = 'イントロ偏愛型';
      typeDesc = '曲の冒頭や立ち上がりの音色に一瞬で心を掴まれる、鋭い第一印象センサーの持ち主です。';
    } else if (avgPeakRatio >= 0.68) {
      typeTitle = '落ちサビ・終盤直撃型';
      typeDesc = '後半の転調や落ちサビ、余韻へ向かう展開で一気に感情が揺さぶられるタイプです。';
    } else if (topShare >= 0.34) {
      typeTitle = 'サビ頂点ハンター型';
      typeDesc = '楽曲の中でもっともエネルギーが集まる瞬間をピンポイントで射抜く反応傾向です。';
    }

    const subTitles = [];
    if (midnightCount / count >= 0.5) subTitles.push('🌙 深夜共鳴リスナー');
    if (spiceCount / count >= 0.35) subTitles.push('✦ スパイス開拓者');

    const topTags = Object.keys(tagWeights)
      .sort((a, b) => tagWeights[b] - tagWeights[a])
      .slice(0, 3);

    return {
      count,
      typeTitle,
      typeDesc,
      subTitles,
      topTags,
      avgBins
    };
  }

  function buildEarAccuracyHtml(count) {
    const pct = Math.min(100, Math.round((count / 10) * 100));
    let text = '';
    if (count === 0) {
      text = '耳の傾向を正確に分析するには、最低5曲（高精度は10曲以上）の刻印が必要です。まずは今夜の1曲を刻んでみましょう。';
    } else if (count <= 4) {
      text = `仮診断中｜正確な分析には最低5曲が必要です（あと ${5 - count} 曲で基本診断へ）`;
    } else if (count <= 9) {
      text = `基本診断｜傾向が見えてきました（あと ${10 - count} 曲で精密分析に到達）`;
    } else {
      text = `精密分析 稼働中（${count}曲のデータから算出）`;
    }

    return `
      <div class="ear-accuracy-box">
        <div class="ear-accuracy-text">${esc(text)}</div>
        <div class="ear-accuracy-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="耳の傾向診断の分析精度">
          <div class="ear-accuracy-fill" style="width:${pct}%"></div>
        </div>
        <div class="ear-accuracy-ticks">
          <span>0曲</span>
          <span>5曲（基本診断）</span>
          <span>10曲（精密分析）</span>
        </div>
      </div>
    `;
  }

  function renderSeedTagsHtml() {
    const allTags = GENRE_TAGS.concat(MOOD_TAGS);
    const chipsHtml = allTags.map((tg) => {
      const selected = state.seedTags.includes(tg);
      return `<button type="button" class="seed-tag-chip ${selected ? 'is-selected' : ''}" data-action="toggle-seed-tag" data-tag="${esc(tg)}">${selected ? '✓ ' : ''}${esc(tg)}</button>`;
    }).join('');

    const summary = state.seedTags.length > 0
      ? state.seedTags.join(' / ')
      : '未設定';

    return `
      <div class="seed-tags-box">
        <div class="seed-tags-head">
          <div>
            <span class="seed-tags-title">🌱 好みの種（最大3タグ・任意）</span>
            <span class="seed-tags-sub">${esc(summary)}</span>
          </div>
          <button type="button" class="codex-toggle-btn" data-action="toggle-seed-tags" aria-expanded="${state.seedTagsOpen ? 'true' : 'false'}">
            ${state.seedTagsOpen ? '閉じる ▴' : '設定 ▾'}
          </button>
        </div>
        <div class="seed-tags-body ${state.seedTagsOpen ? '' : 'is-collapsed'}">
          <div class="seed-tags-grid">${chipsHtml}</div>
          <p class="seed-tags-note">この端末に保存され、次の21:00配信（または検証用の引き直し）から推薦へ反映されます。</p>
        </div>
      </div>
    `;
  }

  function renderFeedbackManageHtml() {
    const list = state.trackFeedback || [];
    const likedCount = list.filter((f) => f.sentiment === 'liked_quiet').length;
    const dislikedCount = list.filter((f) => f.sentiment === 'dislike').length;

    const itemsHtml = list.length === 0
      ? '<p class="seed-tags-note" style="margin-top:0;">まだ0タップ振り返りの記録はありません。</p>'
      : list.map((f) => {
        const key = getTrackFeedbackKey(f);
        const isLike = f.sentiment === 'liked_quiet';
        return `
          <div class="fb-manage-row">
            <div class="fb-manage-meta">
              <span class="fb-pill ${isLike ? 'is-like' : 'is-dislike'}">${isLike ? '♡ 静かな好き' : '✕ 選曲除外'}</span>
              <span class="fb-manage-title">${esc(f.title)} / ${esc(f.artistName || f.artist)}</span>
            </div>
            <button type="button" class="fb-remove-btn" data-action="remove-track-feedback" data-key="${esc(key)}">解除</button>
          </div>
        `;
      }).join('');

    return `
      <div class="seed-tags-box feedback-manage-box">
        <div class="seed-tags-head">
          <div>
            <span class="seed-tags-title">🎛 選曲フィードバック</span>
            <span class="seed-tags-sub">静かな好き：${likedCount}曲 ／ 選曲除外：${dislikedCount}曲</span>
          </div>
          <button type="button" class="codex-toggle-btn" data-action="toggle-feedback-list" aria-expanded="${state.feedbackListOpen ? 'true' : 'false'}">
            ${state.feedbackListOpen ? '閉じる ▴' : '一覧 ▾'}
          </button>
        </div>
        <div class="seed-tags-body ${state.feedbackListOpen ? '' : 'is-collapsed'}">
          <div class="fb-manage-list">${itemsHtml}</div>
        </div>
      </div>
    `;
  }

  function renderEarDiagnosisHtml(realCards) {
    const diag = computeEarDiagnosis(realCards);
    const rank = getMasteryRank(diag.count);
    const rankBadgeHtml = `<span class="rank-emblem ${rank.className}">${rank.icon} ${esc(rank.label)}</span>`;
    const accuracyHtml = buildEarAccuracyHtml(diag.count);
    const stabilityHtml = renderPeakStabilityHtml(realCards);
    const seedTagsHtml = renderSeedTagsHtml();
    const feedbackHtml = renderFeedbackManageHtml();
    const codexHtml = renderDiscoveryCodexHtml(realCards);

    if (diag.count === 0) {
      return `
        <div class="ear-diag-head">
          <div class="ear-empty" style="text-align:left;padding:0;">
            <strong>耳の傾向診断</strong>
          </div>
          ${rankBadgeHtml}
        </div>
        ${accuracyHtml}
        ${stabilityHtml}
        ${seedTagsHtml}
        ${feedbackHtml}
        ${codexHtml}
      `;
    }

    const svgHtml = buildDensitySvg(diag.avgBins, {
      id: 'ear-avg',
      stroke: '#F4D57A',
      fillTop: 'rgba(212, 175, 55, 0.82)',
      fillBot: 'rgba(212, 175, 55, 0.05)',
      showPeak: true,
      peakLabel: '★ 反応の山'
    });

    const subBadgesHtml = diag.subTitles.length > 0
      ? `<div class="ear-sub-badges">${diag.subTitles.map((s) => `<span class="ear-sub-badge">${esc(s)}</span>`).join('')}</div>`
      : '';

    const tagsHtml = diag.topTags.length > 0
      ? `<div class="ear-tags-row"><span>よく反応するタグ：</span>${diag.topTags.map((t) => `<span class="ear-tag"># ${esc(t)}</span>`).join('')}</div>`
      : '';
    const gemFoundCount = countDiscoveredMinorCards(realCards);
    const gemStatHtml = gemFoundCount > 0
      ? `<div class="ear-gem-stat">◆ 原石発掘：${gemFoundCount}曲</div>`
      : '';

    let stageBadge = '';
    if (diag.count <= 4) {
      stageBadge = `<span class="ear-badge-provisional">仮診断（${diag.count}/5曲）</span>`;
    } else if (diag.count <= 9) {
      stageBadge = `<span class="ear-badge-provisional">基本診断（${diag.count}/10曲）</span>`;
    } else {
      stageBadge = `<span class="ear-sub-badge">✦ 精密分析</span>`;
    }

    return `
      <div class="ear-diag-head">
        <div>
          <div class="ear-type-label">あなたの聴感プロファイル（${diag.count}曲分析）</div>
          <h4 class="ear-type-title">${esc(diag.typeTitle)}</h4>
        </div>
        <div class="kansei-head-right">
          ${rankBadgeHtml}
          ${stageBadge}
        </div>
      </div>
      ${subBadgesHtml}
      ${accuracyHtml}
      <div class="ear-mini-graph">${svgHtml}</div>
      <p class="ear-desc">${esc(diag.typeDesc)}</p>
      ${tagsHtml}
      ${gemStatHtml}
      ${stabilityHtml}
      ${seedTagsHtml}
      ${feedbackHtml}
      ${codexHtml}
    `;
  }

  function renderSealCalendarHtml(realCards) {
    const now = getJstNowParts();
    const y = state.calendarYear || now.year;
    const m = state.calendarMonth || now.month;
    const isCurrentMonth = (y === now.year && m === now.month);

    const byDate = {};
    let monthCardsCount = 0;
    const monthPrefix = `${y}-${String(m).padStart(2, '0')}-`;

    realCards.forEach((c) => {
      const key = getCardJstDateKey(c);
      if (!key || !key.startsWith(monthPrefix)) return;
      if (!byDate[key]) byDate[key] = [];
      byDate[key].push(c);
      monthCardsCount += 1;
    });

    const dateKeys = Object.keys(byDate);
    const activeDays = dateKeys.length;
    const completeDays = dateKeys.filter((k) => isDateComplete3Slots(byDate[k])).length;
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const cells = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push('<div class="cal-cell is-empty"></div>');
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const key = formatDateKey(y, m, day);
      const dayCards = byDate[key] || [];
      const hasSeal = dayCards.length > 0;
      const isComplete = isDateComplete3Slots(dayCards);
      const isToday = key === now.key;
      const isSelected = state.selectedCalendarDateKey === key;

      let sealHtml = '';
      if (isComplete) {
        sealHtml = `<span class="cal-seal seal-complete" aria-label="3通コンプリート">★</span>`;
      } else if (hasSeal) {
        const tex = getCardTextureMeta(dayCards[0]);
        const sealClass = tex.slot === 'スパイス枠'
          ? 'seal-spice'
          : (tex.slot === 'サブ枠' ? 'seal-sub' : 'seal-main');
        const multiClass = dayCards.length >= 2 ? ' seal-multi' : '';
        const label = dayCards.length >= 2 ? String(dayCards.length) : '刻';
        sealHtml = `<span class="cal-seal ${sealClass}${multiClass}">${esc(label)}</span>`;
      }

      const cls = [
        'cal-cell',
        isToday ? 'is-today' : '',
        hasSeal ? 'has-seal' : '',
        isComplete ? 'is-complete' : '',
        isSelected ? 'is-selected' : ''
      ].filter(Boolean).join(' ');

      if (hasSeal) {
        const dayTitle = isComplete
          ? `${y}/${m}/${day}（3通コンプリート・${dayCards.length}枚）`
          : `${y}/${m}/${day}（${dayCards.length}枚）`;
        cells.push(`
          <button type="button" class="${cls}" data-action="cal-select-date" data-date="${key}" title="${dayTitle}">
            <span class="cal-day-num">${day}</span>
            ${sealHtml}
          </button>
        `);
      } else {
        cells.push(`<div class="${cls}"><span class="cal-day-num">${day}</span></div>`);
      }
    }

    return `
      <div class="koyomi-title-row">
        <div class="koyomi-title-group">
          <h4 class="koyomi-title">刻印の暦</h4>
          <span class="koyomi-reading">きざみのこよみ</span>
        </div>
        <span class="cal-summary">今月 ${activeDays}日 開封 ／ コンプリート ${completeDays}日 ／ 合計 ${monthCardsCount}枚</span>
      </div>
      <div class="cal-head">
        <div class="cal-nav-group">
          <button type="button" class="cal-nav-btn" data-action="cal-prev-month" aria-label="刻印の暦の前月へ">&lt;</button>
          <span class="cal-month-label">${y}年${m}月</span>
          <button type="button" class="cal-nav-btn" data-action="cal-next-month" aria-label="刻印の暦の翌月へ" ${isCurrentMonth ? 'disabled' : ''}>&gt;</button>
        </div>
      </div>
      <div class="cal-weekdays">
        <span>日</span><span>月</span><span>火</span><span>水</span><span>木</span><span>金</span><span>土</span>
      </div>
      <div class="cal-grid">${cells.join('')}</div>
    `;
  }

  function renderCardsInsights() {
    const root = document.getElementById('cardsInsightsRoot');
    if (!root) return;

    const realCards = getRealSavedCards();
    const bodyHtml = state.insightsTab === 'calendar'
      ? renderSealCalendarHtml(realCards)
      : renderEarDiagnosisHtml(realCards);

    root.innerHTML = `
      <div class="insights-card luxury-gold-panel" role="region" aria-label="耳の傾向と刻印の暦">
        <span class="gold-corner tl" aria-hidden="true"></span>
        <span class="gold-corner tr" aria-hidden="true"></span>
        <span class="gold-corner bl" aria-hidden="true"></span>
        <span class="gold-corner br" aria-hidden="true"></span>
        <div class="insights-bar">
          <div class="insights-tabs">
            <button type="button" class="insights-tab ${state.insightsTab === 'ear' ? 'active' : ''}" data-action="set-insights-tab" data-it="ear">🎧 耳の傾向</button>
            <button type="button" class="insights-tab ${state.insightsTab === 'calendar' ? 'active' : ''}" data-action="set-insights-tab" data-it="calendar" title="刻印の暦（きざみのこよみ）">🗓 刻印の暦</button>
          </div>
          <button type="button" class="insights-fold-btn" data-action="toggle-insights-fold" aria-label="表示切替">
            ${state.insightsCollapsed ? '▾' : '▴'}
          </button>
        </div>
        <div class="insights-body ${state.insightsCollapsed ? 'is-collapsed' : ''}">
          ${bodyHtml}
        </div>
      </div>
    `;
  }

  /* ---- v36: Kansei Cards Reunion Helpers (Pickup / Filter / Sort / Detail Modal) ---- */
  function hashSeedUnit(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 100000) / 100000;
  }

  function getDeliveryDayStartMs(dateKey) {
    const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return Date.now() - 12 * 3600 * 1000;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  }

  function getCardTimestampMs(card) {
    if (!card) return 0;
    if (typeof card.createdAtMs === 'number' && card.createdAtMs > 0) return card.createdAtMs;
    const dk = getCardJstDateKey(card);
    if (dk) {
      const p = dk.split('-');
      if (p.length === 3) {
        return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 3, 0, 0);
      }
    }
    return 0;
  }

  function getCardDaysAgo(card, refMs) {
    const ts = getCardTimestampMs(card);
    if (!ts) return 0;
    const base = typeof refMs === 'number' && refMs > 0 ? refMs : Date.now();
    return Math.max(0, Math.floor((base - ts) / 86400000));
  }

  function getCardTagsList(card) {
    if (!card) return [];
    const out = [];
    const pushClean = (val) => {
      const s = String(val || '').trim();
      if (s && s !== 'Music' && !out.includes(s)) out.push(s);
    };
    if (Array.isArray(card.tags) && card.tags.length > 0) {
      card.tags.forEach(pushClean);
    }
    if (Array.isArray(card.genres)) card.genres.forEach(pushClean);
    if (Array.isArray(card.moods)) card.moods.forEach(pushClean);
    if (out.length === 0 && card.genre) {
      String(card.genre).split(/[\/・,、]/).forEach(pushClean);
    }
    return out;
  }

  function getCardIntensityScore(card) {
    const taps = Math.max(0, Number(card && card.totalTaps) || 0);
    const dur = Math.max(30, Number(card && card.duration) || 60);
    const perMin = taps / (dur / 60);
    return taps * 100 + perMin;
  }

  function isCardMinorGem(card) {
    const meta = getTrackRevealMeta(card);
    return !!(meta && meta.tier === 'minor');
  }

  function getQuietLikedFeedbackEntries() {
    return (state.trackFeedback || []).filter((f) => f && f.sentiment === 'liked_quiet');
  }

  function isCardQuietLiked(card) {
    if (!card) return false;
    const yt = card.youtubeId ? String(card.youtubeId) : '';
    const tid = (card.trackId || card.id) ? String(card.trackId || card.id) : '';
    return getQuietLikedFeedbackEntries().some((f) => (
      (yt && f.youtubeId && String(f.youtubeId) === yt)
      || (tid && f.trackId && String(f.trackId) === tid)
    ));
  }

  function getTopCardTags(realCards, limit) {
    const counts = {};
    (realCards || []).forEach((c) => {
      getCardTagsList(c).forEach((tg) => {
        counts[tg] = (counts[tg] || 0) + 1;
      });
    });
    return Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a] || a.localeCompare(b, 'ja'))
      .slice(0, limit || 4);
  }

  function pickTodayReunionCard(realCards) {
    if (!Array.isArray(realCards) || realCards.length < 3) return null;
    const dateKey = getDeliveryDateKeyNow();
    const deliveryStartMs = getDeliveryDayStartMs(dateKey);

    let latestKey = '';
    let latestTs = -1;
    realCards.forEach((c, idx) => {
      const ts = getCardTimestampMs(c) || (realCards.length - idx);
      if (ts > latestTs) {
        latestTs = ts;
        latestKey = getCardStableKey(c);
      }
    });

    const pool = realCards.filter((c) => getCardStableKey(c) !== latestKey);
    const candidates = pool.length > 0 ? pool : realCards;

    const tapCounts = realCards.map((c) => Number(c.totalTaps) || 0).sort((a, b) => b - a);
    const highTapThreshold = Math.max(10, tapCounts[Math.min(tapCounts.length - 1, Math.floor(tapCounts.length / 3))] || 10);

    let best = null;
    let bestScore = -Infinity;

    candidates.forEach((c) => {
      const key = getCardStableKey(c);
      const daysAgo = getCardDaysAgo(c, deliveryStartMs + 12 * 3600 * 1000);
      const lastViewed = getCardLastViewedMs(c);
      const isMinor = isCardMinorGem(c);
      const taps = Number(c.totalTaps) || 0;
      const isHighIntensity = taps >= highTapThreshold;

      let score = 0;
      if (daysAgo >= 14) score += 32;
      else if (daysAgo >= 7) score += 16;
      else if (daysAgo >= 3) score += 7;

      // 当日（deliveryStartMs以降）の閲覧では同日の再会ピックアップがブレないよう未閲覧と同帯に扱い、翌日以降に自然に更新
      if (!lastViewed || lastViewed >= deliveryStartMs) {
        score += 20;
      } else {
        const sinceViewDays = (deliveryStartMs - lastViewed) / 86400000;
        if (sinceViewDays >= 7) score += 22;
        else if (sinceViewDays >= 3) score += 15;
        else score += 4;
      }

      if (isMinor) score += 16;
      if (isHighIntensity) score += 12;

      score += hashSeedUnit(`${dateKey}|reunion|${key}`) * 18;

      if (score > bestScore) {
        bestScore = score;
        best = { card: c, daysAgo, lastViewed, isMinor, isHighIntensity };
      }
    });

    if (!best) return null;

    let reasonLabel = '✨ 今日の再会';
    if (best.daysAgo >= 14) {
      reasonLabel = `⏳ ${best.daysAgo}日前の記憶`;
    } else if (best.isMinor) {
      reasonLabel = '◆ 原石発掘の記憶';
    } else if (best.daysAgo >= 2 && (!best.lastViewed || (deliveryStartMs - best.lastViewed) >= 3 * 86400000)) {
      reasonLabel = '✨ 久々の再会';
    } else if (best.isHighIntensity) {
      reasonLabel = '🔥 熱量高めの1枚';
    } else if (best.daysAgo >= 1) {
      reasonLabel = `⏳ ${best.daysAgo}日前の記憶`;
    }

    return {
      card: best.card,
      reasonLabel
    };
  }

  function findSavedCardByKey(cardKey) {
    if (!cardKey) return null;
    return (state.savedCards || []).find((c) => c && getCardStableKey(c) === String(cardKey)) || null;
  }

  function buildPeakYouTubeUrl(card) {
    if (!card || !card.youtubeId) return null;
    const ytId = String(card.youtubeId).trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(ytId)) return null;
    const peak = Number(card.peakSec);
    if (!Number.isFinite(peak) || peak < 0) return null;
    const startSec = Math.max(0, Math.floor(peak - 5));
    return {
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(ytId)}&t=${startSec}s`,
      peakSec: Math.floor(peak),
      startSec
    };
  }

  function renderCardDetailModalBody(cardKey) {
    const body = document.getElementById('cardDetailModalBody');
    if (!body) return;
    const c = findSavedCardByKey(cardKey);
    if (!c) return;

    const dur = Math.max(1, Number(c.duration) || 60);
    const ytUrl = `https://www.youtube.com/watch?v=${c.youtubeId}`;
    const peakLink = buildPeakYouTubeUrl(c);
    const tex = getCardTextureMeta(c);
    const isReal = c.source !== 'sample';
    const key = getCardStableKey(c);
    const isHof = isCardInHallOfFame(key);
    const hofCount = (state.hallOfFameIds || []).length;
    const sourceLabel = c.source === 'cloud' ? '☁ クラウド保存' : (c.source === 'local' ? '端末保存' : 'サンプル');
    const revealRowHtml = isReal ? buildRevealBadgeHtml(c, true) : '';
    const tags = getCardTagsList(c);
    const tagsHtml = tags.length > 0
      ? `<div class="card-detail-tags">${tags.map((tg) => `<span class="card-detail-tag"># ${esc(tg)}</span>`).join('')}</div>`
      : '';
    const svgHtml = buildDensitySvg(c.bins, {
      id: 'detail-' + c.id,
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

    body.innerHTML = `
      <div class="card-detail-top">
        <span class="overlay-badge" style="margin-bottom:0;">✦ ${esc(tex.slot || '感性カード')}</span>
        ${isReal ? `
          <button type="button" class="hof-btn ${isHof ? 'is-active' : ''}" data-action="toggle-hall-of-fame" data-card-key="${esc(key)}" aria-pressed="${isHof ? 'true' : 'false'}">
            ${isHof ? '★ 殿堂入り' : '☆ 殿堂入り'} <span class="hof-btn-count">${hofCount}/${HALL_OF_FAME_LIMIT}</span>
          </button>
        ` : ''}
      </div>

      <h3 class="card-detail-title">${esc(c.title)}</h3>
      <div class="card-detail-meta">
        ${esc(c.artist)} ・ ${esc(c.date)} ・ ${esc(sourceLabel)} ・ ✦ ${c.totalTaps}刻み
      </div>
      ${tagsHtml}
      ${revealRowHtml}

      <div class="kansei-svg-wrap" style="margin-top:10px;" data-scrub-graph="1" data-bins="${c.bins.join(',')}" data-duration="${dur}">
        ${svgHtml}
        ${buildTimeTicksHtml(dur)}
      </div>

      <div class="kansei-meta" style="margin-top:8px;">盛り上がりTOP3（アプリ内で2秒前から頭出し再生）：</div>
      ${chipsHtml || '<div class="kansei-meta" style="margin-top:4px;">ピークデータなし</div>'}

      ${peakLink ? `
        <a class="btn-peak-relisten" href="${esc(peakLink.url)}" target="_blank" rel="noopener">
          ▶ ピーク（${esc(fmtTime(peakLink.peakSec))}）付近をYouTubeで聴く ↗
        </a>
      ` : ''}

      <div class="card-detail-actions">
        <a class="btn-outline" href="${esc(ytUrl)}" target="_blank" rel="noopener">YouTubeで開く・保存</a>
        <button type="button" class="btn-outline" data-action="copy-url" data-url="${esc(ytUrl)}">URLコピー</button>
        <button type="button" class="btn-outline btn-share-mini" data-action="share-saved-card" data-card-id="${esc(c.id)}">🖼 シェア</button>
      </div>
      <div class="overlay-actions" style="margin-top:10px;">
        <button type="button" class="btn-ghost-full" data-action="close-card-detail">閉じる</button>
      </div>
    `;
  }

  function openCardDetailModal(cardKey) {
    const c = findSavedCardByKey(cardKey);
    const modal = document.getElementById('cardDetailModal');
    if (!c || !modal) return;

    const key = getCardStableKey(c);
    state.activeCardDetailKey = key;
    if (c.source !== 'sample') {
      recordCardLastViewed(key);
    }

    renderCardDetailModalBody(key);
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    pushOverlayHistory('card-detail');
  }

  function closeCardDetailModal(options) {
    const opts = options || {};
    state.activeCardDetailKey = null;
    const modal = document.getElementById('cardDetailModal');
    if (!modal) return;
    const wasOpen = modal.classList.contains('open');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (wasOpen && !opts.fromPopState && !opts.skipHistoryPop && getOverlayHistoryState() === 'card-detail') {
      popOverlayHistoryIfNeeded();
    }
    if (state.tab === 'cards' && state.cardsSort === 'stale') {
      renderSavedCards();
    }
  }

  function renderQuietLikedCardsHtml() {
    const quietList = getQuietLikedFeedbackEntries();
    if (quietList.length === 0) {
      return `
        <div class="empty-state-box">
          「静かな好き」に記録された曲はまだありません。<br />
          0タップで聴き終えた曲の振り返りから登録できます。
          <div style="margin-top:10px;">
            <button type="button" class="btn-outline" data-action="reset-cards-filter">絞り込みを解除</button>
          </div>
        </div>
      `;
    }

    return quietList.map((f) => {
      const fbKey = getTrackFeedbackKey(f);
      const ytId = f.youtubeId || '';
      const ytUrl = ytId ? `https://www.youtube.com/watch?v=${ytId}` : '';
      const tags = Array.isArray(f.tags) && f.tags.length > 0 ? f.tags : [];
      const tagsHtml = tags.length > 0
        ? `<div class="quiet-like-tags">${tags.map((tg) => `<span class="quiet-like-tag"># ${esc(tg)}</span>`).join('')}</div>`
        : '';
      const revealHtml = buildRevealBadgeHtml(f, true);
      const dateStr = f.updatedAt
        ? (() => {
            const d = new Date(Number(f.updatedAt) + 9 * 3600 * 1000);
            return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
          })()
        : '';

      return `
        <article class="kansei-card quiet-like-card">
          <div class="kansei-head">
            <div>
              <span class="quiet-like-pill">♡ 静かな好き（0タップ振り返り）</span>
              <h3 class="kansei-title" style="margin-top:4px;">${esc(f.title)}</h3>
              <div class="kansei-meta">${esc(f.artistName || f.artist || 'Unknown Artist')}${dateStr ? ` ・ ${esc(dateStr)} 記録` : ''}</div>
            </div>
          </div>
          ${tagsHtml}
          ${revealHtml}
          <div class="kansei-actions" style="margin-top:10px;">
            ${ytUrl ? `<a class="btn-outline" href="${esc(ytUrl)}" target="_blank" rel="noopener">YouTubeで聴く</a>` : ''}
            ${ytUrl ? `<button type="button" class="btn-outline" data-action="copy-url" data-url="${esc(ytUrl)}">URLコピー</button>` : ''}
            <button type="button" class="btn-outline" data-action="remove-track-feedback" data-key="${esc(fbKey)}">記録を解除</button>
          </div>
        </article>
      `;
    }).join('');
  }

  /* ---- Render Saved Kansei Cards ---- */
  function renderSavedCards() {
    const banner = document.getElementById('cardsAuthBanner');
    if (banner) {
      if (!state.user) {
        const unsyncedCount = getUnsyncedLocalCards().length;
        if (unsyncedCount >= 1) {
          banner.innerHTML = `
            <div class="cloud-banner">
              <div class="cloud-banner-text">
                <strong>☁ この端末の ${unsyncedCount} 枚をクラウドに引き継ぐ</strong>
                Googleログインすると、端末内の感性カードを消えずにクラウドへ残せます。
              </div>
              <button class="cloud-banner-btn" data-action="cards-login">引き継ぐ</button>
            </div>
          `;
        } else {
          banner.innerHTML = `
            <div class="cloud-banner">
              <div class="cloud-banner-text">
                <strong>☁ クラウド保存に対応しています</strong>
                未ログイン時はこの端末に保存されます。Googleログインで同期できます。
              </div>
              <button class="cloud-banner-btn" data-action="cards-login">ログイン</button>
            </div>
          `;
        }
      } else {
        banner.innerHTML = '';
      }
    }

    renderCardsInsights();

    const filterBar = document.getElementById('cardsDateFilterBar');
    const toolbarRoot = document.getElementById('cardsToolbarRoot');
    const reunionRoot = document.getElementById('cardsReunionRoot');
    const selectedDate = state.selectedCalendarDateKey;
    const allCards = state.savedCards || [];
    const realCards = getRealSavedCards();
    const hofCount = (state.hallOfFameIds || []).length;
    const topTags = getTopCardTags(realCards, 4);

    if (state.cardsFilter.startsWith('tag:')) {
      const targetTag = state.cardsFilter.slice(4);
      const hasAny = realCards.some((c) => getCardTagsList(c).includes(targetTag));
      if (!hasAny) state.cardsFilter = 'all';
    }

    // 1. 絞り込みチップ（横スクロール1行）＆ ソート軸
    if (toolbarRoot) {
      const quietCount = getQuietLikedFeedbackEntries().length;
      const chips = [
        { key: 'all', label: 'すべて' },
        { key: 'hof', label: `★ 殿堂入り (${hofCount}/${HALL_OF_FAME_LIMIT})` },
        { key: 'minor', label: '◆ 原石発掘' },
        { key: 'quiet', label: quietCount > 0 ? `♡ 静かな好き (${quietCount})` : '♡ 静かな好き' }
      ].concat(topTags.map((tg) => ({ key: 'tag:' + tg, label: `# ${tg}` })));

      const chipsHtml = chips.map((ch) => `
        <button type="button" class="cards-filter-chip ${state.cardsFilter === ch.key ? 'active' : ''}"
          data-action="set-cards-filter" data-filter="${esc(ch.key)}">
          ${esc(ch.label)}
        </button>
      `).join('');

      const sortDisabled = state.cardsFilter === 'quiet' ? 'disabled' : '';
      toolbarRoot.innerHTML = `
        <div class="cards-toolbar">
          <div class="cards-filter-scroll" role="tablist" aria-label="感性カードの絞り込み">
            ${chipsHtml}
          </div>
          <div class="cards-sort-row">
            <span class="cards-hof-summary">★ 殿堂入り：<strong>${hofCount} / ${HALL_OF_FAME_LIMIT}枚</strong></span>
            <label class="cards-sort-label">
              <span>並び替え</span>
              <select id="cardsSortSelect" class="cards-sort-select" ${sortDisabled}>
                <option value="newest" ${state.cardsSort === 'newest' ? 'selected' : ''}>新着順</option>
                <option value="intensity" ${state.cardsSort === 'intensity' ? 'selected' : ''}>熱量順</option>
                <option value="stale" ${state.cardsSort === 'stale' ? 'selected' : ''}>久々順</option>
                <option value="peak" ${state.cardsSort === 'peak' ? 'selected' : ''}>ピーク位置順</option>
              </select>
            </label>
          </div>
        </div>
      `;
    }

    // 2. 今日の再会（保存済み実カード3枚以上 ＆ 絞り込み「すべて」＆ 暦日未選択時のみ1枚表示）
    if (reunionRoot) {
      if (!state.cardsLoading && realCards.length >= 3 && state.cardsFilter === 'all' && !selectedDate) {
        const pickup = pickTodayReunionCard(realCards);
        if (pickup && pickup.card) {
          const pc = pickup.card;
          const pKey = getCardStableKey(pc);
          const pIsHof = isCardInHallOfFame(pKey);
          reunionRoot.innerHTML = `
            <div class="reunion-card" role="button" tabindex="0" data-action="open-card-detail" data-card-key="${esc(pKey)}" aria-label="今日の再会：${esc(pc.title)}の詳細を開く">
              <div class="reunion-head">
                <span class="reunion-kicker">✦ 今日の再会</span>
                <span class="reunion-reason">${esc(pickup.reasonLabel)}</span>
              </div>
              <div class="reunion-body">
                <div class="reunion-main">
                  <div class="reunion-title">${esc(pc.title)}</div>
                  <div class="reunion-sub">${esc(pc.artist)} ・ 最高潮 ${esc(fmtTime(pc.peakSec))} ・ ✦ ${pc.totalTaps}刻み</div>
                </div>
                <span class="reunion-cta">${pIsHof ? '★ ' : ''}開く ▸</span>
              </div>
            </div>
          `;
        } else {
          reunionRoot.innerHTML = '';
        }
      } else {
        reunionRoot.innerHTML = '';
      }
    }

    const baseCards = selectedDate
      ? allCards.filter((c) => c && c.source !== 'sample' && getCardJstDateKey(c) === selectedDate)
      : allCards;

    if (filterBar) {
      if (selectedDate) {
        const parts = selectedDate.split('-');
        const label = `${parts[0]}/${Number(parts[1])}/${Number(parts[2])}`;
        const completeBadgeHtml = isDateComplete3Slots(baseCards)
          ? '<span class="cal-complete-badge">✦ 3通コンプリート</span>'
          : '';
        filterBar.innerHTML = `
          <div class="cal-filter-bar">
            <span>🗓 ${esc(label)} の感性カード（${baseCards.length}枚）${completeBadgeHtml}</span>
            <button type="button" class="cal-filter-clear" data-action="cal-clear-date">すべて表示</button>
          </div>
        `;
      } else {
        filterBar.innerHTML = '';
      }
    }

    const el = document.getElementById('savedCardsList');
    if (!el) return;

    if (state.cardsLoading) {
      el.innerHTML = `<div class="empty-state-box">感性カードを読み込み中…</div>`;
      return;
    }

    // 「♡ 静かな好き」専用ビュー（0タップ振り返りデータは yugen_track_feedback_v1 に保存されるため専用描画）
    if (state.cardsFilter === 'quiet') {
      el.innerHTML = renderQuietLikedCardsHtml();
      return;
    }

    // フィルタ適用
    let visibleCards = baseCards.slice();
    if (state.cardsFilter === 'hof') {
      visibleCards = visibleCards.filter((c) => c && c.source !== 'sample' && isCardInHallOfFame(c));
    } else if (state.cardsFilter === 'minor') {
      visibleCards = visibleCards.filter((c) => c && c.source !== 'sample' && isCardMinorGem(c));
    } else if (state.cardsFilter.startsWith('tag:')) {
      const targetTag = state.cardsFilter.slice(4);
      visibleCards = visibleCards.filter((c) => c && getCardTagsList(c).includes(targetTag));
    }

    // ソート適用
    const originalIndex = new Map();
    visibleCards.forEach((c, idx) => originalIndex.set(c, idx));

    if (state.cardsSort === 'intensity') {
      visibleCards.sort((a, b) => (
        getCardIntensityScore(b) - getCardIntensityScore(a)
        || (originalIndex.get(a) - originalIndex.get(b))
      ));
    } else if (state.cardsSort === 'stale') {
      visibleCards.sort((a, b) => {
        const va = getCardLastViewedMs(a);
        const vb = getCardLastViewedMs(b);
        if (va === 0 && vb > 0) return -1;
        if (vb === 0 && va > 0) return 1;
        if (va !== vb) return va - vb;
        const ta = getCardTimestampMs(a);
        const tb = getCardTimestampMs(b);
        if (ta !== tb) return ta - tb;
        return originalIndex.get(a) - originalIndex.get(b);
      });
    } else if (state.cardsSort === 'peak') {
      visibleCards.sort((a, b) => {
        const ra = (Number(a.peakSec) || 0) / Math.max(1, Number(a.duration) || 60);
        const rb = (Number(b.peakSec) || 0) / Math.max(1, Number(b.duration) || 60);
        if (Math.abs(ra - rb) > 0.0005) return ra - rb;
        return (Number(a.peakSec) || 0) - (Number(b.peakSec) || 0);
      });
    }

    if (visibleCards.length === 0) {
      if (state.cardsFilter !== 'all' || selectedDate) {
        const msg = state.cardsFilter === 'hof'
          ? '殿堂入りに登録された感性カードはまだありません。各カードの「☆」から最大5枚まで登録できます。'
          : (state.cardsFilter === 'minor'
            ? '「◆ 原石発掘」の感性カードはまだありません。'
            : 'この条件に一致する感性カードはありません。');
        el.innerHTML = `
          <div class="empty-state-box">
            ${esc(msg)}
            <div style="margin-top:10px;">
              <button type="button" class="btn-outline" data-action="reset-cards-filter">絞り込みを解除</button>
            </div>
          </div>
        `;
      } else {
        el.innerHTML = `
          <div class="empty-state-box">
            まだ保存された感性カードがありません。<br />
            「今日の3曲」から楽曲を聴いて、心が動いた瞬間を刻んでみましょう。
          </div>
        `;
      }
      return;
    }

    const masteryRank = getMasteryRank(realCards.length);

    el.innerHTML = visibleCards.map((c) => {
      const dur = c.duration || 60;
      const ytUrl = `https://www.youtube.com/watch?v=${c.youtubeId}`;
      const tex = getCardTextureMeta(c);
      const isReal = c.source !== 'sample';
      const cardKey = getCardStableKey(c);
      const isHof = isReal && isCardInHallOfFame(cardKey);
      const rankCardClass = isReal ? masteryRank.cardClass : '';
      const rankBadgeHtml = isReal
        ? `<span class="rank-emblem ${masteryRank.className}">${masteryRank.icon} ${esc(masteryRank.label)}</span>`
        : '';
      const hofBtnHtml = isReal
        ? `<button type="button" class="hof-btn hof-btn-sm ${isHof ? 'is-active' : ''}" data-action="toggle-hall-of-fame" data-card-key="${esc(cardKey)}" aria-pressed="${isHof ? 'true' : 'false'}" title="${isHof ? '殿堂入りを解除' : '殿堂入りに登録（最大5枚）'}">${isHof ? '★ 殿堂入り' : '☆'}</button>`
        : '';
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
      const revealRowHtml = isReal ? buildRevealBadgeHtml(c, true) : '';
      return `
        <article class="kansei-card ${tex.className} ${rankCardClass} ${isHof ? 'is-hall-of-fame' : ''}" data-card-key="${esc(cardKey)}">
          <div class="kansei-head">
            <div class="kansei-head-tap" data-action="open-card-detail" data-card-key="${esc(cardKey)}" role="button" tabindex="0">
              <h3 class="kansei-title">${esc(c.title)}</h3>
              <div class="kansei-meta">${esc(c.artist)} ・ ${esc(c.genre)} ・ ${esc(c.date)}${sourceLabel}${tex.chipsHtml}</div>
            </div>
            <div class="kansei-head-right">
              <div class="kansei-head-top-badges">
                ${hofBtnHtml}
                <span class="kansei-count">✦ ${c.totalTaps}刻み</span>
              </div>
              ${rankBadgeHtml}
            </div>
          </div>
          ${revealRowHtml}
          <div class="kansei-svg-wrap" data-scrub-graph="1" data-bins="${c.bins.join(',')}" data-duration="${dur}">
            ${svgHtml}
            ${buildTimeTicksHtml(dur)}
          </div>
          <div class="kansei-meta">盛り上がりTOP3（タップで2秒前から再生）：</div>
          ${chipsHtml || '<div class="kansei-meta" style="margin-top:4px;">ピークデータなし</div>'}
          <div class="kansei-actions">
            <button type="button" class="btn-outline" data-action="open-card-detail" data-card-key="${esc(cardKey)}">詳細・ピーク再聴</button>
            <a class="btn-outline" href="${esc(ytUrl)}" target="_blank" rel="noopener">YouTubeで開く・保存</a>
            <button class="btn-outline" data-action="copy-url" data-url="${esc(ytUrl)}">URLコピー</button>
            <button type="button" class="btn-outline btn-share-mini" data-action="share-saved-card" data-card-id="${esc(c.id)}">🖼 シェア</button>
          </div>
        </article>
      `;
    }).join('');
  }

  /* ---- Creator Helpers: Duration Parser, Policy Panel, Preview & Delete Modals (v35) ---- */
  function parseCreatorDurationInput(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return 180;
    const mmss = s.match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})$/);
    if (mmss) {
      const m = Number(mmss[1]);
      const sec = Number(mmss[2]);
      if (Number.isFinite(m) && Number.isFinite(sec) && sec < 60) {
        return Math.max(1, Math.min(7200, m * 60 + sec));
      }
    }
    const num = Number(s);
    if (Number.isFinite(num) && num >= 1) {
      return Math.max(1, Math.min(7200, Math.round(num)));
    }
    return null;
  }

  function formatDurationHintMeta(durSec) {
    if (durSec == null) {
      return { cls: 'err', text: '分:秒（例: 3:25）または秒数（例: 205）で入力してください' };
    }
    const mmss = fmtTime(durSec);
    if (durSec > 360) {
      return { cls: 'err', text: `⚠ ${mmss}（${durSec}秒）：6分超のため通常選出の対象外になります（90〜360秒推奨）` };
    }
    if (durSec < 90) {
      return { cls: 'err', text: `⚠ ${mmss}（${durSec}秒）：90秒未満のため優先選出されにくくなります（90〜360秒推奨）` };
    }
    return { cls: 'ok', text: `✓ ${mmss}（${durSec}秒）：90〜360秒の通常選出対象です` };
  }

  function resetCreatorForm(options) {
    const opts = options || {};
    state.creatorForm = {
      editingTrackId: null,
      originalYoutubeId: '',
      originalIsPublic: true,
      title: '',
      artistName: getDefaultArtistName(),
      artistOverridden: false,
      youtubeUrl: '',
      durationInput: '3:00',
      note: '',
      isPublic: true,
      rightsConfirmed: false,
      selectedGenres: Array.isArray(opts.genres) ? opts.genres.slice(0, MAX_TAGS) : [],
      selectedMoods: Array.isArray(opts.moods) ? opts.moods.slice(0, MAX_TAGS) : []
    };
  }

  function renderCreatorPolicyPanelHtml() {
    const open = !!state.creatorPolicyOpen;
    return `
      <div class="creator-box creator-policy-box">
        <button type="button" class="creator-policy-toggle" data-action="toggle-creator-policy" aria-expanded="${open ? 'true' : 'false'}">
          <span class="creator-policy-head-left">
            <span class="creator-policy-title">配信の仕組み・今後の有料オプションについて</span>
            <span class="creator-policy-pill">現在は全機能無料</span>
          </span>
          <span class="creator-policy-chevron">${open ? '閉じる ▴' : '詳しく見る ▾'}</span>
        </button>

        <div class="creator-policy-body ${open ? '' : 'is-collapsed'}">
          <div class="creator-policy-section">
            <h4>基本利用（現在・無料）</h4>
            <ul class="creator-policy-list">
              <li><strong>無料枠の目安</strong>：同時公開 <strong>${FREE_PUBLIC_TRACK_LIMIT}曲</strong>（非公開の保管枠込み <strong>${FREE_TOTAL_TRACK_LIMIT}曲</strong> 目安）。過去の曲を非公開のまま保管できるため、反応履歴を失わずに済みます。</li>
              <li><strong>管理・プレビュー</strong>：楽曲の登録・編集・非公開切替・削除・手紙での見え方プレビューをいつでも利用できます。</li>
              <li><strong>先入観ゼロの通常選出（6分以下）</strong>：聴く前〜再生中は再生数・登録者数・知名度を隠して届けるため、無名でも音そのもので評価されます。</li>
            </ul>
          </div>

          <div class="creator-policy-section">
            <h4>詳細アナリティクス <span class="creator-policy-status-tag">準備中</span></h4>
            <ul class="creator-policy-list">
              <li><strong>実測時間帯ベースのフィードバック</strong>：数字だけでなく、実測時間帯（例：<code>0:45〜1:05付近</code>）をもとにした <strong>波形タイプ診断・次作への小さな実験ヒント・モチベーションが上がる成長コメント</strong> を提供する構想です。</li>
              <li><strong>0タップ「静かな好き」の翻訳</strong>：連打されなくても「静かに浸られた好き」として前向きに可視化する設計を準備中です。</li>
            </ul>
          </div>

          <div class="creator-policy-section">
            <h4>配信ブースト（消化型チケット方式） <span class="creator-policy-status-tag">準備中</span></h4>
            <ul class="creator-policy-list">
              <li><strong>1枠の定義</strong>：ポストに並んだだけの未開封は数えず、<strong>「開封して一定時間（目安30〜60秒以上）再生されたユニークなリスナー ${BOOST_REACH_TARGET_PER_SLOT}人」に届き切るまで期限なしで消化される1口</strong>として設計しています（追加枠の保有上限は最大${MAX_BOOST}枠を想定）。</li>
              <li><strong>リスナー体験を守る安全弁</strong>：同時ブーストは最大 <strong>3〜5曲</strong> 目安。リスナー1日3曲のうちサポート配信枠は最大 <strong>1枠まで</strong>・同一クリエイターは連続させない方針です。聴く前は完全非表示とし、刻印後にのみ誠実に開示する想定です。</li>
            </ul>
          </div>

          <div class="creator-policy-section creator-policy-promise">
            <h4>公平性の約束</h4>
            <p>今後有料オプションを導入する場合でも、<strong>反応数・刻印数の保証や、リスナーが刻んだ心の密度スコア・通常選出の公平性を課金で操作することは一切行いません。</strong></p>
          </div>

          <div class="creator-policy-section">
            <h4>枠拡張・試験運用メモ ＆ 配信対象条件</h4>
            <ul class="creator-policy-list">
              <li><strong>枠拡張・仕様について</strong>：有料プランでの公開枠・保管枠の拡張や料金・仕様は現在 <strong>準備中／検討中</strong> です。試験運用を踏まえて調整します。</li>
              <li><strong>配信条件</strong>：YouTubeで「公開」設定・埋め込み許可ON・90〜360秒、かつご自身のオリジナル曲または配信許可を得た楽曲。</li>
              <li><strong>公開後の管理</strong>：登録後もいつでも編集・非公開（選出の一時停止）・削除が可能です。非公開／削除した曲は以後の選出候補から即座に外れます（すでにリスナーが獲得した感性カードや記録は残る場合があります）。</li>
            </ul>
          </div>
        </div>
      </div>
    `;
  }

  function openCreatorPreviewModal(trackDraft) {
    const modal = document.getElementById('creatorPreviewModal');
    const body = document.getElementById('creatorPreviewModalBody');
    if (!modal || !body || !trackDraft) return;

    const title = String(trackDraft.title || '').trim() || '（曲タイトル未入力）';
    const artist = String(trackDraft.artistName || trackDraft.artist || '').trim() || getDefaultArtistName() || 'Unknown Artist';
    const tags = Array.isArray(trackDraft.tags) && trackDraft.tags.length > 0
      ? trackDraft.tags
      : ['Electronic'];
    const dur = Math.max(1, Number(trackDraft.duration) || 180);
    const rawNote = String(trackDraft.note || '').trim();
    const noteText = rawNote || 'クリエイターからのライナーノーツは未登録です。まずは音の手触りに耳を澄ませ、心が動いた瞬間を刻んでみてください。';
    const primaryTag = tags[0];
    const tagsHtml = tags.map((tg) => `<span class="letter-tag-pill"># ${esc(tg)}</span>`).join('');
    const silSvg = buildSilhouetteSvg(getEnvelopeSilhouetteBins({ id: trackDraft.id || 'preview', duration: dur }), 'cr-prev');

    body.innerHTML = `
      <div class="overlay-badge">✉️ リスナー視点プレビュー</div>
      <h3 class="overlay-title">封筒・手紙での見え方</h3>
      <p class="creator-preview-note">
        再生数・登録者数・投稿者ステータスは聴く前には一切表示されません（このプレビューは保存データに影響しません）。
      </p>

      <div class="creator-preview-env">
        <div class="creator-preview-env-label">1. 開封前のブラインド封筒（曲名・歌手は伏せられます）</div>
        <div class="env-blind-body" style="padding:0;">
          <div class="env-silhouette" style="height:34px;">${silSvg}</div>
          <div class="env-front-meta" style="margin-top:6px;">
            <div style="min-width:0; flex:1;">
              <div class="env-slot-title">✦ スパイス枠｜未知の出会い</div>
              <span class="env-tag-pill"># ${esc(primaryTag)}</span>
            </div>
            <span class="env-tap-hint">封印をタップして開く</span>
          </div>
        </div>
      </div>

      <div class="creator-preview-letter">
        <div class="creator-preview-env-label">2. 開封後の手紙（レコード回転前）</div>
        <div class="letter-origin-row" style="margin-bottom:6px;">
          <span class="letter-duration-pill">⏱ 約 ${esc(fmtTimePadded(dur))}</span>
        </div>
        <h3 class="letter-title" style="margin:0 0 2px;">${esc(title)}</h3>
        <p class="letter-artist" style="margin:0 0 8px;">${esc(artist)}</p>
        <div class="letter-tags-row">${tagsHtml}</div>
        <div class="letter-note-box ${rawNote ? '' : 'is-default-note'}" style="margin-top:8px;">${esc(noteText)}</div>
      </div>

      <div class="overlay-actions">
        <button type="button" class="btn-ghost-full" data-action="close-creator-preview">プレビューを閉じる</button>
      </div>
    `;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    pushOverlayHistory('creator-preview');
  }

  function closeCreatorPreviewModal(options) {
    const opts = options || {};
    const modal = document.getElementById('creatorPreviewModal');
    if (!modal) return;
    const wasOpen = modal.classList.contains('open');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (wasOpen && !opts.fromPopState && getOverlayHistoryState() === 'creator-preview') {
      popOverlayHistoryIfNeeded();
    }
  }

  function openCreatorDeleteModal(trackId) {
    const track = state.creatorTracks.find((t) => t && t.id === trackId && state.user && t.ownerUid === state.user.uid);
    const modal = document.getElementById('creatorDeleteModal');
    const body = document.getElementById('creatorDeleteModalBody');
    if (!track || !modal || !body) return;

    state.creatorDeleteTargetId = track.id;
    body.innerHTML = `
      <div class="overlay-badge" style="color:#FCA5A5;">🗑 楽曲の削除確認</div>
      <h3 class="overlay-title">この楽曲を削除しますか？</h3>
      <div class="creator-delete-track-box">
        <strong>${esc(track.title)}</strong>
        <span>${esc(track.artistName || getDefaultArtistName())} ・ ⏱ ${fmtTime(track.duration || 180)}</span>
      </div>
      <p class="overlay-desc">
        削除すると選出対象から外れ、クリエイター一覧からも消去されます。<br />
        すでにリスナーが獲得した感性カードや記録は残る場合があります。一時的に配信を止めたい場合は「非公開にする」も利用できます。
      </p>
      <div class="overlay-actions">
        <button type="button" class="btn-danger-full" data-action="confirm-delete-track" ${state.creatorDeleting ? 'disabled' : ''}>
          ${state.creatorDeleting ? '削除中…' : 'この楽曲を削除する'}
        </button>
        <button type="button" class="btn-ghost-full" data-action="close-creator-delete">キャンセル</button>
      </div>
    `;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    pushOverlayHistory('creator-delete');
  }

  function closeCreatorDeleteModal(options) {
    const opts = options || {};
    state.creatorDeleteTargetId = null;
    const modal = document.getElementById('creatorDeleteModal');
    if (!modal) return;
    const wasOpen = modal.classList.contains('open');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (wasOpen && !opts.fromPopState && getOverlayHistoryState() === 'creator-delete') {
      popOverlayHistoryIfNeeded();
    }
  }

  /* ---- Render Creator Studio ---- */
  function renderCreator() {
    const root = document.getElementById('creatorRoot');
    if (!root) return;

    const policyHtml = renderCreatorPolicyPanelHtml();

    if (!state.user) {
      root.innerHTML = `
        ${policyHtml}
        <div class="creator-box">
          <h3>クリエイタースタジオへログイン</h3>
          <p style="font-size:0.8rem; color:var(--text-sub); line-height:1.55; margin:0 0 14px;">
            Googleアカウントでログインすると、アーティストプロフィールの設定、YouTube楽曲の登録・編集・公開切替、およびFirestore上の秒単位感情ヒートマップ分析が利用できます。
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

    const isEditing = !!state.creatorForm.editingTrackId;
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

    const urlVal = state.creatorForm.youtubeUrl.trim();
    const detectedYtId = extractYouTubeId(urlVal);
    let ytHintClass = '';
    let ytHintText = 'YouTube URLから11文字の動画IDを自動抽出します';
    if (urlVal) {
      if (detectedYtId) {
        const replacedWarn = isEditing && state.creatorForm.originalYoutubeId && detectedYtId !== state.creatorForm.originalYoutubeId
          ? '（⚠ 動画変更：過去の反応記録と別動画が混ざる可能性があります）'
          : '';
        ytHintClass = replacedWarn ? 'err' : 'ok';
        ytHintText = `✓ 動画IDを抽出しました: ${detectedYtId}${replacedWarn}`;
      } else {
        ytHintClass = 'err';
        ytHintText = '有効なYouTube URL（watch?v= / youtu.be/ 等）を入力してください';
      }
    }

    const parsedDur = parseCreatorDurationInput(state.creatorForm.durationInput);
    const durHint = formatDurationHintMeta(parsedDur);

    // 本人所有曲（ownerUid === currentUser.uid）のみ管理一覧に表示
    const ownedTracks = state.creatorTracks.filter((t) => t && t.ownerUid === state.user.uid);
    const publicOwnedCount = ownedTracks.filter((t) => t.isPublic !== false).length;
    const totalOwnedCount = ownedTracks.length;
    const isOverFreeGuide = publicOwnedCount > FREE_PUBLIC_TRACK_LIMIT || totalOwnedCount > FREE_TOTAL_TRACK_LIMIT;
    const boostCount = ownedTracks.filter((t) => t.boosted).length;
    const filtered = ownedTracks.filter((t) => {
      const q = state.creatorSearch.trim().toLowerCase();
      const matchQ = !q
        || t.title.toLowerCase().includes(q)
        || t.genre.toLowerCase().includes(q)
        || (t.artistName || '').toLowerCase().includes(q);
      const isPub = t.isPublic !== false;
      const isOver6 = (Number(t.duration) || 180) > 360;
      const matchF = state.creatorFilter === 'all'
        || (state.creatorFilter === 'public' && isPub)
        || (state.creatorFilter === 'private' && !isPub)
        || (state.creatorFilter === 'boosted' && t.boosted)
        || (state.creatorFilter === 'ineligible' && (!isPub || isOver6));
      return matchQ && matchF;
    });

    const listHtml = state.creatorLoading
      ? `<div class="empty-state-box">Firestoreから楽曲と刻み集計を読み込み中…</div>`
      : filtered.map((t) => {
          const expanded = state.expandedTrackId === t.id;
          const dur = Number(t.duration) || 180;
          const ytId = t.youtubeId || extractYouTubeId(t.youtubeUrl) || '';
          const thumbUrl = ytId ? `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg` : '';
          const isPub = t.isPublic !== false;
          const isOwner = !!(state.user && t.ownerUid === state.user.uid);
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

          const statusBadges = [
            isPub
              ? '<span class="cr-badge cr-badge-public">公開中</span>'
              : '<span class="cr-badge cr-badge-private">非公開</span>',
            `<span class="cr-badge cr-badge-dur">⏱ ${fmtTime(dur)}</span>`
          ];
          if (dur > 360) {
            statusBadges.push('<span class="cr-badge cr-badge-warn">選出対象外（6分超）</span>');
          } else if (dur < 90) {
            statusBadges.push('<span class="cr-badge cr-badge-warn">推奨尺未満（90秒未満）</span>');
          }

          return `
            <div class="creator-track ${expanded ? 'expanded' : ''} ${isPub ? '' : 'is-private'}">
              <div class="creator-track-head">
                <div class="creator-track-main" data-action="toggle-heatmap" data-id="${esc(t.id)}">
                  ${thumbUrl ? `<img class="creator-track-thumb" src="${esc(thumbUrl)}" alt="" loading="lazy" />` : ''}
                  <div style="flex:1; min-width:0;">
                    <div class="creator-status-badges">${statusBadges.join('')}</div>
                    <div class="creator-track-title">${esc(t.title)}</div>
                    <div class="creator-track-sub">
                      ${esc(t.artistName || profileArtistName || displayName)} ・ ログ ${t.logCount || 0}件 ・ ✦ ${t.taps || 0}刻み
                    </div>
                    ${tagsHtml}
                  </div>
                </div>
                <button class="boost-toggle ${t.boosted ? 'on' : ''}" data-action="toggle-boost" data-id="${esc(t.id)}" title="試験運用中（枠消費なし）／本番ではチケット消化型ブーストへ移行予定">
                  ${t.boosted ? '★ ブーストON（試験）' : '☆ 通常枠'}
                </button>
              </div>
              ${isOwner ? `
                <div class="creator-action-row">
                  <button type="button" class="cr-act-btn" data-action="edit-creator-track" data-id="${esc(t.id)}">✏️ 編集</button>
                  <button type="button" class="cr-act-btn" data-action="toggle-track-visibility" data-id="${esc(t.id)}">${isPub ? '🙈 非公開にする' : '👁 公開に戻す'}</button>
                  <button type="button" class="cr-act-btn" data-action="preview-creator-letter" data-id="${esc(t.id)}">✉️ 手紙プレビュー</button>
                  <button type="button" class="cr-act-btn" data-action="clone-tags-new-track" data-id="${esc(t.id)}">🏷 タグ引継で新規</button>
                  <button type="button" class="cr-act-btn cr-act-danger" data-action="request-delete-track" data-id="${esc(t.id)}">🗑 削除</button>
                </div>
              ` : ''}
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

    const emptyTracksHtml = ownedTracks.length === 0
      ? `<div class="empty-state-box">まだ登録された楽曲がありません。上のフォームから最初の1曲を登録してみましょう。</div>`
      : `<div class="empty-state-box">検索・フィルター条件に一致する楽曲がありません。</div>`;

    const submitDisabled = state.creatorSaving || !state.creatorForm.rightsConfirmed;

    root.innerHTML = `
      ${policyHtml}
      ${profileHtml}

      <div id="creatorFormBox" class="creator-box">
        <h3>${isEditing ? '登録楽曲の編集' : '新規楽曲の登録（YouTube埋め込み）'}</h3>
        ${isEditing ? `
          <div class="creator-edit-banner">
            <div>
              <strong>編集中：${esc(state.creatorForm.title || '楽曲')}</strong>
              <span>既存ドキュメントを維持して更新します</span>
            </div>
            <button type="button" class="btn-subtle-sm" data-action="cancel-edit-creator-track">編集を中止</button>
          </div>
        ` : ''}
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="form-field-group">
            <label class="form-label" for="newTitle"><span>曲タイトル *</span></label>
            <input id="newTitle" class="input-field" maxlength="120" placeholder="例：Aurora Signal" value="${esc(state.creatorForm.title)}" />
          </div>

          <div class="form-field-group">
            <label class="form-label" for="newArtist">
              <span>アーティスト名</span>
              <span style="font-size:0.66rem;">プロフィールから自動セット（曲単位で変更可）</span>
            </label>
            <input id="newArtist" class="input-field" maxlength="80" placeholder="アーティスト名" value="${esc(state.creatorForm.artistOverridden ? state.creatorForm.artistName : getDefaultArtistName())}" />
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
            <label class="form-label" for="newDuration">
              <span>曲の長さ（目安：90〜360秒）</span>
              <span style="font-size:0.66rem;">分:秒 または 秒数</span>
            </label>
            <div class="creator-dur-row">
              <input id="newDuration" class="input-field" placeholder="例：3:25" value="${esc(state.creatorForm.durationInput)}" />
            </div>
            <div id="durationHint" class="yt-preview-hint ${durHint.cls}">${esc(durHint.text)}</div>
          </div>

          <div class="form-field-group">
            <div class="form-label"><span>公開状態</span></div>
            <div class="creator-vis-group">
              <button type="button" class="creator-vis-btn ${state.creatorForm.isPublic ? 'active' : ''}" data-action="set-form-visibility" data-public="1">👁 公開中（選出対象）</button>
              <button type="button" class="creator-vis-btn ${!state.creatorForm.isPublic ? 'active' : ''}" data-action="set-form-visibility" data-public="0">🙈 非公開（一時停止）</button>
            </div>
          </div>

          <div class="form-field-group">
            <label class="form-label" for="newNote"><span>短い雰囲気メモ（任意・300文字以内）</span></label>
            <input id="newNote" class="input-field" maxlength="300" placeholder="例：雨上がりの夜道に合う静かなギターと余韻。" value="${esc(state.creatorForm.note)}" />
            <div class="creator-note-guide">※再生数や「聴いてください」等の宣伝文言は含めず、曲の空気感を短く添えてください</div>
          </div>

          <label class="creator-rights-box">
            <input type="checkbox" id="creatorRightsCheck" ${state.creatorForm.rightsConfirmed ? 'checked' : ''} />
            <span>自身のオリジナル曲、または配信・埋め込み許可を得た楽曲であることを確認しました（必須）</span>
          </label>

          <div class="creator-form-actions">
            <button type="button" class="creator-preview-btn" data-action="preview-form-letter">✉️ 手紙での見え方をプレビュー</button>
            <button class="google-btn" data-action="add-creator-track" ${submitDisabled ? 'disabled' : ''}>
              ${state.creatorSaving
                ? (isEditing ? '変更を保存中…' : 'Firestoreへ登録中…')
                : (isEditing ? '変更を保存する' : '楽曲を登録する')}
            </button>
          </div>
        </div>
      </div>

      <div class="creator-box">
        <h3>自分の登録楽曲の管理（${totalOwnedCount}曲）</h3>

        <div class="creator-quota-meter ${isOverFreeGuide ? 'is-over' : ''}">
          <div class="creator-quota-row">
            <span class="creator-quota-text">
              公開中 <strong>${publicOwnedCount} / ${FREE_PUBLIC_TRACK_LIMIT}曲</strong>（非公開込み <strong>${totalOwnedCount} / ${FREE_TOTAL_TRACK_LIMIT}曲</strong>・無料枠目安）
            </span>
          </div>
          <div class="creator-quota-bars">
            <div class="creator-quota-bar-item">
              <span>公開枠</span>
              <div class="boost-bar-bg"><div class="boost-bar-fill" style="width:${Math.min(100, (publicOwnedCount / FREE_PUBLIC_TRACK_LIMIT) * 100)}%"></div></div>
            </div>
            <div class="creator-quota-bar-item">
              <span>保管枠</span>
              <div class="boost-bar-bg"><div class="boost-bar-fill" style="width:${Math.min(100, (totalOwnedCount / FREE_TOTAL_TRACK_LIMIT) * 100)}%"></div></div>
            </div>
          </div>
          ${isOverFreeGuide && !ENFORCE_FREE_TRACK_LIMIT ? `
            <div class="creator-quota-note">※現在は試験運用中のためそのまま管理できます</div>
          ` : ''}
        </div>

        <div class="boost-meter">
          <div class="boost-meter-top">
            <span>試験運用中（枠消費なし）｜チケット消化型ブースト（準備中）</span>
            <span style="color:var(--accent);">ON: ${boostCount}曲（保有上限${MAX_BOOST}枠想定）</span>
          </div>
          <div class="boost-bar-bg">
            <div class="boost-bar-fill" style="width:${Math.min(100, (boostCount / MAX_BOOST) * 100)}%"></div>
          </div>
          <div class="boost-meter-sub">本番では1枠＝開封＆再生${BOOST_REACH_TARGET_PER_SLOT}人目安の消化型チケット（同時3〜5曲目安・準備中）へ移行予定</div>
        </div>

        <div class="filter-row">
          <input id="creatorSearchInput" class="input-field" placeholder="曲名・タグ・アーティストで検索..." value="${esc(state.creatorSearch)}" />
          <select id="creatorFilterSelect" class="input-field" style="max-width:142px;">
            <option value="all" ${state.creatorFilter === 'all' ? 'selected' : ''}>すべて (${ownedTracks.length})</option>
            <option value="public" ${state.creatorFilter === 'public' ? 'selected' : ''}>公開中</option>
            <option value="private" ${state.creatorFilter === 'private' ? 'selected' : ''}>非公開</option>
            <option value="boosted" ${state.creatorFilter === 'boosted' ? 'selected' : ''}>ブーストON</option>
            <option value="ineligible" ${state.creatorFilter === 'ineligible' ? 'selected' : ''}>対象外(6分超等)</option>
          </select>
        </div>

        <div>${listHtml || emptyTracksHtml}</div>
      </div>
    `;
  }

  /* ---- YouTube IFrame Player API Helpers (Direct 1-Tap Play + onReady Fallback) ---- */
  function destroyYouTubePlayer() {
    state.ytPlayerReady = false;
    state.player.pendingVideo = null;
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

  function applyMvSizeUI() {
    const mode = state.player.visualMode || 'compact';
    const isPixel = mode === 'pixel';
    const isExpanded = mode === 'expanded';
    state.player.mvExpanded = isExpanded;

    const stageWrap = document.getElementById('mediaStageWrap');
    const pixelWrap = document.getElementById('pixelSceneWrap');
    const host = document.getElementById('ytPlayerHost');
    const mvBtn = document.getElementById('mvSizeToggleBtn');
    const pixelBtn = document.getElementById('pixelModeToggleBtn');
    const playerModal = document.getElementById('playerModal');
    const isPlayerVisible = !!(playerModal && playerModal.classList.contains('open') && !playerModal.classList.contains('is-prewarming'));

    if (playerModal) {
      playerModal.classList.toggle('is-pixel-mode', isPixel);
    }
    if (stageWrap) {
      stageWrap.classList.toggle('is-pixel-mode', isPixel);
    }
    if (pixelWrap) {
      pixelWrap.classList.toggle('is-hidden', !isPixel);
    }
    if (host) {
      host.classList.toggle('is-compact', !isExpanded && !isPixel);
      host.classList.toggle('is-expanded', isExpanded);
      host.classList.toggle('is-pixel-mini', isPixel);
    }
    if (mvBtn) {
      mvBtn.style.display = state.player.mode === 'youtube' ? '' : 'none';
      mvBtn.textContent = isExpanded ? 'コンパクト表示' : 'MVを拡大';
    }
    if (pixelBtn) {
      pixelBtn.classList.toggle('is-pixel-active', isPixel);
      pixelBtn.textContent = isPixel ? '🎨 ピクセル中' : '🎨 ピクセル風景';
    }

    if (window.YugenPixelScene) {
      if (isPixel && isPlayerVisible) {
        window.YugenPixelScene.start(state.theme);
      } else {
        window.YugenPixelScene.stop();
      }
    }
  }

  function mountYouTubePlayer(videoId, startSec, options) {
    const opts = options || {};
    const startMuted = !!opts.startMuted;
    const host = document.getElementById('ytPlayerHost');
    if (!host) return;
    host.classList.add('active');
    applyMvSizeUI();

    const seekStart = Math.max(0, Math.floor(startSec || 0));
    state.player.pendingAutoplay = true;
    state.player.pendingMutedStart = startMuted;

    // 既存プレイヤーが生きていればユーザー操作イベント内で直接 mute/unMute → loadVideoById → playVideo
    if (state.ytPlayer && state.ytPlayerReady && typeof state.ytPlayer.loadVideoById === 'function') {
      try {
        if (startMuted && typeof state.ytPlayer.mute === 'function') {
          state.ytPlayer.mute();
        } else if (!startMuted && typeof state.ytPlayer.unMute === 'function') {
          state.ytPlayer.unMute();
          if (typeof state.ytPlayer.setVolume === 'function') state.ytPlayer.setVolume(100);
        }
        state.ytPlayer.loadVideoById({ videoId, startSeconds: seekStart });
        state.ytPlayer.playVideo();
        return;
      } catch (_) {
        destroyYouTubePlayer();
      }
    } else if (state.ytPlayer) {
      destroyYouTubePlayer();
    }

    host.classList.add('active');
    const inner = document.createElement('div');
    inner.id = 'ytPlayerInner';
    host.innerHTML = '';
    host.appendChild(inner);

    if (!state.ytApiReady || !window.YT || !window.YT.Player) {
      state.player.pendingVideo = { videoId, startSec: seekStart, startMuted };
      showToast('YouTubeプレイヤーの準備ができ次第再生を開始します…');
      return;
    }

    state.ytPlayerReady = false;
    state.ytPlayer = new window.YT.Player('ytPlayerInner', {
      width: '100%',
      height: '100%',
      videoId: videoId,
      playerVars: {
        autoplay: 1,
        playsinline: 1,
        mute: startMuted ? 1 : 0,
        rel: 0,
        modestbranding: 1,
        start: seekStart
      },
      events: {
        onReady: (ev) => {
          state.ytPlayerReady = true;
          const dur = ev.target.getDuration();
          if (dur && dur > 0) state.player.duration = Math.floor(dur);
          if (seekStart > 0) {
            try { ev.target.seekTo(seekStart, true); } catch (_) {}
          }
          renderLiveDensity();

          if (state.player.pendingMutedStart) {
            try { ev.target.mute(); } catch (_) {}
          } else {
            try {
              if (typeof ev.target.unMute === 'function') ev.target.unMute();
              if (typeof ev.target.setVolume === 'function') ev.target.setVolume(100);
            } catch (_) {}
          }

          if (state.player.pendingAutoplay) {
            state.player.pendingAutoplay = false;
            try { ev.target.playVideo(); } catch (_) {}
          }

          if (!state.player.prewarmMuted) {
            clearTimeout(state.player.muteCheckTimer);
            state.player.muteCheckTimer = setTimeout(() => {
              state.player.muteCheckTimer = null;
              updateUnmuteFallbackBtn();
            }, 240);
          }
        },
        onStateChange: (ev) => {
          if (ev.data === window.YT.PlayerState.PLAYING) {
            state.player.playing = true;
            if (!state.player.prewarmMuted) {
              state.player.hasStartedPlaying = true;
              updateUnmuteFallbackBtn();
            }
            const dur = ev.target.getDuration();
            if (dur && dur > 0) state.player.duration = Math.floor(dur);
          } else if (ev.data === window.YT.PlayerState.PAUSED) {
            state.player.playing = false;
            endHold({ triggerBurst: false });
          } else if (ev.data === window.YT.PlayerState.ENDED) {
            state.player.playing = false;
            endHold({ triggerBurst: false });
            finishAndSaveCard();
          }
        },
        onError: (ev) => {
          handleYouTubePlaybackError(ev && ev.data);
        }
      }
    });

    // 準備済み直後ならユーザー操作内で直接 mute() → playVideo() も試行
    if (state.ytPlayer) {
      try {
        if (startMuted && typeof state.ytPlayer.mute === 'function') state.ytPlayer.mute();
        if (typeof state.ytPlayer.playVideo === 'function') state.ytPlayer.playVideo();
      } catch (_) {}
    }
  }

  function clearPlayerErrorBox() {
    const box = document.getElementById('playerErrorBox');
    if (box) {
      box.classList.add('is-hidden');
      box.innerHTML = '';
    }
  }

  function pickReplacementForSlot(failedTrack) {
    if (!failedTrack) return null;
    const slot = failedTrack.slot || 'メイン枠';
    const { excludeIds, excludeYtIds } = getExcludedTrackSets();
    const activeYtSet = new Set(state.dailyTracks.map((d) => d && d.youtubeId).filter(Boolean));
    if (state.bonusTrack && state.bonusTrack.youtubeId) activeYtSet.add(state.bonusTrack.youtubeId);
    activeYtSet.add(failedTrack.youtubeId);

    const slotList = slot === 'bonus'
      ? (Array.isArray(state.bonusFallbackCandidates) ? state.bonusFallbackCandidates : [])
      : (Array.isArray(state.fallbackCandidates[slot]) ? state.fallbackCandidates[slot] : []);
    for (const cand of slotList) {
      if (cand && cand.youtubeId && !excludeIds.has(cand.id) && !excludeYtIds.has(cand.youtubeId) && !activeYtSet.has(cand.youtubeId)) {
        return cand;
      }
    }

    // スロット予備が尽きた場合は全統合プールから未試行曲を探す（dislike本人＆類似曲も段階回避）
    if (REC) {
      const pool = REC.mergeCandidatePool(
        state.catalogTracks.length > 0 ? state.catalogTracks : window.YUGEN_DATA.dailyTracks,
        state.firestorePublicTracks
      );
      const profile = REC.buildPreferenceProfile(state.savedCards, state.seedTags, pool, state.trackFeedback);
      const eligible = pool.filter((cand) => {
        if (!cand || !cand.youtubeId) return false;
        if (excludeIds.has(cand.id) || excludeYtIds.has(cand.youtubeId) || activeYtSet.has(cand.youtubeId)) return false;
        if (typeof REC.isWithinDurationLimit === 'function' && !REC.isWithinDurationLimit(cand)) return false;
        const rel = typeof REC.evaluateDislikeRelation === 'function' ? REC.evaluateDislikeRelation(cand, profile) : { level: 'none' };
        return rel.level !== 'exact';
      });
      const ranked = eligible.slice().sort((a, b) => {
        const order = { none: 0, mid_sim: 1, high_sim: 2, same_artist: 3, exact: 4 };
        const ra = typeof REC.evaluateDislikeRelation === 'function' ? REC.evaluateDislikeRelation(a, profile).level : 'none';
        const rb = typeof REC.evaluateDislikeRelation === 'function' ? REC.evaluateDislikeRelation(b, profile).level : 'none';
        return (order[ra] || 0) - (order[rb] || 0);
      });
      if (ranked.length > 0) {
        const cand = ranked[0];
        return Object.assign({}, cand, {
          slot: failedTrack.slot || 'メイン枠',
          slotLabel: failedTrack.slotLabel || '',
          slotSub: failedTrack.slotSub || '代替セレクト',
          icon: failedTrack.icon || '♪',
          recommendReason: '再生エラーに伴い自動で選んだ代替トラック'
        });
      }
    }
    return null;
  }

  function applyTrackReplacementInPlayer(failedTrack, replacement) {
    const nextTrack = Object.assign({}, replacement, {
      playsLeft: typeof failedTrack.playsLeft === 'number' ? failedTrack.playsLeft : 3
    });
    if (failedTrack.slot === 'bonus') {
      state.bonusTrack = nextTrack;
      if (state.bonusState && state.bonusState.unlocked) {
        state.bonusState.trackId = nextTrack.id;
        state.bonusState.youtubeId = nextTrack.youtubeId;
        saveBonusStateToStorage(state.bonusState);
      }
      renderBonusEnvelopeSection();
    } else {
      const idx = state.dailyTracks.findIndex((d) => d && d.id === failedTrack.id);
      if (idx >= 0) {
        state.dailyTracks[idx] = nextTrack;
        renderEnvelopes();
      }
    }

    state.player.track = nextTrack;
    state.player.duration = nextTrack.duration || 180;
    state.player.sec = 0;
    state.player.playbackFailed = false;
    clearPlayerErrorBox();
    renderPlayerMeta(false);
    renderLiveDensity();

    mountYouTubePlayer(nextTrack.youtubeId, 0, { startMuted: state.player.prewarmMuted });
  }

  function handleYouTubePlaybackError(errorCode) {
    if (state.player.mode !== 'youtube' || state.player.isFinishingCard) return;
    const failedTrack = state.player.track;
    if (!failedTrack) return;

    state.player.playing = false;
    endHold({ triggerBurst: false });

    // セッション中および当日中は再選出しないよう除外記録
    if (failedTrack.id) state.failedTrackIdsSession.add(failedTrack.id);
    if (failedTrack.youtubeId) state.failedYtIdsSession.add(failedTrack.youtubeId);
    recordFailedTrackForDay(state.deliveryDateKey, failedTrack.id, failedTrack.youtubeId);

    const replacement = (!failedTrack.isPreview && state.player.errorRetryCount < MAX_ERROR_AUTO_RETRIES)
      ? pickReplacementForSlot(failedTrack)
      : null;

    if (replacement) {
      state.player.errorRetryCount += 1;
      applyTrackReplacementInPlayer(failedTrack, replacement);
      showToast('別の曲に切り替えました');
      return;
    }

    // 最大3回失敗または予備切れ時は丁寧な案内と交換ボタンを表示
    state.player.playbackFailed = true;
    const box = document.getElementById('playerErrorBox');
    if (box) {
      const codeStr = errorCode != null ? `（Error ${errorCode}）` : '';
      box.innerHTML = `
        <span>動画の埋め込み再生に失敗しました${esc(codeStr)}。別の曲へ交換してお試しください。</span>
        <button type="button" class="player-error-btn" data-action="swap-failed-track">別の曲に交換</button>
      `;
      box.classList.remove('is-hidden');
    }
  }

  function handleManualSwapFailedTrack() {
    const cur = state.player.track;
    if (!cur) return;
    const replacement = pickReplacementForSlot(cur);
    if (!replacement) {
      showToast('交換できる別の候補曲が見つかりませんでした');
      return;
    }
    state.player.errorRetryCount = 0;
    applyTrackReplacementInPlayer(cur, replacement);
    showToast('別の曲に交換しました');
  }

  /* ---- Player Blind Metadata Rendering ---- */
  function renderPlayerMeta(animateReveal) {
    const t = state.player.track;
    if (!t) return;
    const titleEl = document.getElementById('playerTitle');
    const subEl = document.getElementById('playerSub');
    const revBtn = document.getElementById('revealToggleBtn');
    const lyricsLink = document.getElementById('playerLyricsLink');

    const isBlindHidden = state.player.blindMode && !state.player.revealed;

    if (lyricsLink) {
      const url = buildLyricsSearchUrl(t);
      if (isBlindHidden || !url) {
        lyricsLink.classList.add('is-hidden');
      } else {
        lyricsLink.href = url;
        lyricsLink.classList.remove('is-hidden');
      }
    }

    if (titleEl) {
      titleEl.classList.toggle('is-blind', isBlindHidden);
      titleEl.textContent = isBlindHidden
        ? `「${t.slot || 'ブラインド'}」の1曲`
        : t.title;
      if (animateReveal && !isBlindHidden) {
        titleEl.classList.remove('reveal-fade-in');
        void titleEl.offsetWidth;
        titleEl.classList.add('reveal-fade-in');
      }
    }
    if (subEl) {
      subEl.textContent = isBlindHidden
        ? `# ${getPrimaryTag(t)} ・ 曲名を伏せて試聴中`
        : `${t.artist} ・ ${t.genre}`;
      if (animateReveal && !isBlindHidden) {
        subEl.classList.remove('reveal-fade-in');
        void subEl.offsetWidth;
        subEl.classList.add('reveal-fade-in');
      }
    }
    if (revBtn) {
      if (!state.player.blindMode) {
        revBtn.classList.add('is-hidden');
      } else {
        revBtn.classList.remove('is-hidden');
        revBtn.textContent = state.player.revealed ? '曲名を伏せる' : '曲名を表示する';
      }
    }
  }

  /* ---- Player Modal ---- */
  function openPlayerWithTrack(track, startAtSec, options) {
    const opts = options || {};
    endHold({ triggerBurst: false });

    state.player.track = track;
    state.player.sec = startAtSec || 0;
    state.player.duration = track.duration || 60;
    state.player.listenedSec = 0;
    state.player.consumed = !!track.isPreview;
    state.player.saved = false;
    state.player.isFinishingCard = false;
    clearMinorGemDrop();
    state.player.gemDropped = false;
    state.player.taps = [];
    state.player.undoStack = [];
    state.player.density = new Array(DENSITY_BINS).fill(0);
    state.player.playing = false;
    state.player.hasStartedPlaying = false;
    state.player.mode = 'youtube';
    state.player.visualMode = loadPlayerVisualMode();
    state.player.mvExpanded = state.player.visualMode === 'expanded';
    state.player.blindMode = !!opts.blindMode;
    state.player.revealed = !opts.blindMode;
    state.player.prewarmMuted = !!opts.prewarmMuted;
    state.player.pendingMutedStart = !!opts.prewarmMuted;
    state.player.errorRetryCount = 0;
    state.player.playbackFailed = false;
    clearPlayerErrorBox();

    const unmuteBtn = document.getElementById('unmuteFallbackBtn');
    if (unmuteBtn) unmuteBtn.classList.add('is-hidden');

    document.getElementById('modeToggleBtn').textContent = 'デモ音源へ切替';
    renderPlayerMeta(false);
    applyMvSizeUI();
    ensurePlayerDebugControls();
    updateKizamuHud();

    const hint = document.getElementById('kizamuHint');
    if (hint) hint.classList.remove('hidden');

    renderLiveDensity();
    const modal = document.getElementById('playerModal');
    if (modal) {
      modal.classList.toggle('is-prewarming', !!opts.prewarmMuted);
      modal.classList.add('open');
    }
    // 手紙経由なら replaceState('player')、直接プレイヤー起動なら pushState('player')
    replaceOverlayHistory('player');
    if (!opts.prewarmMuted) {
      window.YugenVisuals.startFluid(state.theme);
    }
    window.YugenSound.stopDemoLoop();
    if (window.YugenSound && typeof window.YugenSound.resumeCtx === 'function') {
      window.YugenSound.resumeCtx();
    }
    mountYouTubePlayer(track.youtubeId, startAtSec || 0, { startMuted: !!opts.prewarmMuted });

    clearInterval(state.player.timer);
    state.player.timer = setInterval(() => {
      if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
        if (state.player.playing && !state.player.prewarmMuted) {
          state.player.sec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
          state.player.listenedSec += 0.5;
          checkPlayConsume();
          checkMinorGemDrop();
          renderLiveDensity();
          updateUnmuteFallbackBtn();
        }
      } else if (state.player.mode === 'demo' && state.player.playing) {
        state.player.sec += 0.5;
        state.player.listenedSec += 0.5;
        checkPlayConsume();
        checkMinorGemDrop();
        renderLiveDensity();
        if (state.player.sec >= state.player.duration) {
          finishAndSaveCard();
        }
      }
    }, 500);
  }

  /* ---- 2:00（120秒）到達時の静かな「原石落下」演出（minorのみ・1曲1回・文字ネタバレ無し） ---- */
  function clearMinorGemDrop() {
    if (state.player.gemDropCleanupTimer) {
      clearTimeout(state.player.gemDropCleanupTimer);
      state.player.gemDropCleanupTimer = null;
    }
    if (state.player.gemDropRemoveTimer) {
      clearTimeout(state.player.gemDropRemoveTimer);
      state.player.gemDropRemoveTimer = null;
    }
    const existing = document.getElementById('minorGemDropLayer');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    if (window.YugenSound && typeof window.YugenSound.stopCustomSfx === 'function') {
      window.YugenSound.stopCustomSfx('gemPickaxe');
    }
  }

  function triggerMinorGemDrop(options) {
    const opts = options || {};
    // YouTube iframe・Undoボタン（右下）に一切干渉せず、#kizamuZone 中央落下→波紋＆星屑→左上隅へ静かに収める
    const hostEl = document.getElementById('kizamuZone');
    if (!hostEl) return;
    clearMinorGemDrop();

    // 落下開始と同時に「つるはしで掘る」MP3効果音を再生（画面を見ていなくても気づける）
    if (window.YugenSound && typeof window.YugenSound.playGemPickaxeSound === 'function') {
      window.YugenSound.playGemPickaxeSound({
        mode: 'drop',
        fromUserAction: !!opts.fromUserAction
      });
    }

    const zoneW = Math.max(220, hostEl.clientWidth || 320);
    const zoneH = Math.max(112, hostEl.clientHeight || 160);
    const landY = Math.max(52, Math.min(130, Math.round(zoneH * 0.48)));
    // 左上隅（left: ~14px）への相対X移動量（中央50%基準）
    const dockDx = -Math.max(76, Math.round(zoneW / 2 - 28));

    const sparkles = [
      { sx: '-44px', sy: '-24px', sd: '1.14s' },
      { sx: '44px',  sy: '-26px', sd: '1.15s' },
      { sx: '-52px', sy: '14px',  sd: '1.17s' },
      { sx: '52px',  sy: '16px',  sd: '1.18s' },
      { sx: '-20px', sy: '-42px', sd: '1.16s' },
      { sx: '22px',  sy: '34px',  sd: '1.20s' }
    ];
    const sparklesHtml = sparkles
      .map((s) => `<span class="minor-gem-sparkle" style="--sx:${s.sx};--sy:${s.sy};--sd:${s.sd};"></span>`)
      .join('');

    const layer = document.createElement('div');
    layer.id = 'minorGemDropLayer';
    layer.className = 'minor-gem-drop-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.setProperty('--gem-land-y', landY + 'px');
    layer.style.setProperty('--gem-dock-dx', dockDx + 'px');
    layer.innerHTML = `
      <div class="minor-gem-burst-anchor">
        <div class="minor-gem-glow"></div>
        <div class="minor-gem-ring"></div>
        ${sparklesHtml}
      </div>
      <div class="minor-gem-actor">
        <div class="minor-gem-trail"></div>
        <div class="minor-gem-crystal">${buildFacetedCrystalSvg(44, 'drop')}</div>
      </div>
    `;
    hostEl.appendChild(layer);

    // 4.6秒後に左上隅で静かに待機させ、さらに数秒後（再生終了前でも邪魔にならないタイミング）に静かに解放
    state.player.gemDropCleanupTimer = setTimeout(() => {
      state.player.gemDropCleanupTimer = null;
      if (layer.parentNode) {
        layer.style.transition = 'opacity 0.6s ease';
        layer.style.opacity = '0';
        state.player.gemDropRemoveTimer = setTimeout(() => {
          state.player.gemDropRemoveTimer = null;
          if (layer.parentNode) layer.parentNode.removeChild(layer);
        }, 620);
      }
    }, 9500);
  }

  function ensurePlayerDebugControls() {
    const existing = document.getElementById('playerDebugRow');
    if (!isDebugMode) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    if (existing) return;
    const peaksRow = document.getElementById('livePeaksRow');
    if (!peaksRow || !peaksRow.parentNode) return;
    const row = document.createElement('div');
    row.id = 'playerDebugRow';
    row.className = 'player-debug-row';
    row.innerHTML = `
      <button type="button" class="player-debug-btn" data-action="debug-test-gem-drop">💎 [検証] 原石演出をテスト再生</button>
      <button type="button" class="player-debug-btn" data-action="debug-test-rare-plate">✨ [検証] 原石プレート確認</button>
    `;
    peaksRow.parentNode.insertBefore(row, peaksRow.nextSibling);
  }

  function checkMinorGemDrop() {
    const t = state.player.track;
    if (!t || t.isPreview || t.tier !== 'minor' || state.player.gemDropped) return;
    if (state.player.sec >= MINOR_GEM_DROP_SEC) {
      state.player.gemDropped = true;
      triggerMinorGemDrop();
    }
  }

  function checkPlayConsume() {
    const t = state.player.track;
    if (!t || state.player.consumed) return;
    if (state.player.listenedSec >= PLAY_CONSUME_SEC) {
      state.player.consumed = true;
      if (typeof t.playsLeft === 'number') {
        t.playsLeft = Math.max(0, t.playsLeft - 1);
        renderEnvelopes();
      }
    }
  }

  /* ---- Density Recomputation, Live TOP3 & Undo ---- */
  function recomputeDensityFromTaps() {
    const dur = Math.max(1, state.player.duration);
    const next = new Array(DENSITY_BINS).fill(0);
    const kernel = [0.22, 1.0, 0.22];
    state.player.taps.forEach((sec) => {
      const centerIdx = Math.min(DENSITY_BINS - 1, Math.floor((sec / dur) * DENSITY_BINS));
      for (let k = -1; k <= 1; k++) {
        const idx = centerIdx + k;
        if (idx >= 0 && idx < DENSITY_BINS) {
          next[idx] += kernel[k + 1];
        }
      }
    });
    state.player.density = next;
  }

  function addSingleKizamuPoint(rawSec) {
    if (state.player.taps.length >= MAX_TAPS) return false;
    const dur = Math.max(1, Math.floor(state.player.duration || 60));
    const clampedSec = Math.max(0, Math.min(dur, Math.floor(rawSec || 0)));
    state.player.taps.push(clampedSec);

    const centerIdx = Math.min(DENSITY_BINS - 1, Math.floor((clampedSec / dur) * DENSITY_BINS));
    const kernel = [0.22, 1.0, 0.22];
    for (let k = -1; k <= 1; k++) {
      const idx = centerIdx + k;
      if (idx >= 0 && idx < DENSITY_BINS) {
        state.player.density[idx] += kernel[k + 1];
      }
    }
    return true;
  }

  function updateKizamuHud() {
    const count = state.player.taps.length;
    const counterEl = document.getElementById('kizamuCounter');
    if (counterEl) {
      counterEl.textContent = count >= MAX_TAPS
        ? `${count} 回刻みました（上限）`
        : `${count} 回刻みました`;
    }

    const undoBtn = document.getElementById('kizamuUndoBtn');
    if (undoBtn) {
      const disabled = count === 0 || state.player.undoStack.length === 0;
      undoBtn.disabled = disabled;
      undoBtn.classList.toggle('is-empty', disabled);
    }

    const peaksRow = document.getElementById('livePeaksRow');
    if (peaksRow) {
      if (count === 0) {
        peaksRow.innerHTML = '';
      } else {
        const peaks = extractTopPeaks(state.player.density, state.player.duration, 3);
        const medals = ['🥇', '🥈', '🥉'];
        peaksRow.innerHTML = peaks.map((p, i) =>
          `<span class="live-peak-pill">${medals[i]} ${fmtTime(p.sec)} (${p.taps})</span>`
        ).join('');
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

  function getCurrentPlaybackSec() {
    let currentSec = Math.floor(state.player.sec);
    if (state.player.mode === 'youtube' && state.ytPlayer && typeof state.ytPlayer.getCurrentTime === 'function') {
      currentSec = Math.floor(state.ytPlayer.getCurrentTime() || 0);
      state.player.sec = currentSec;
    }
    return currentSec;
  }

  function pulseDensityBox() {
    const wrap = document.getElementById('densityWrap');
    if (!wrap) return;
    wrap.classList.remove('pulse-hit');
    void wrap.offsetWidth;
    wrap.classList.add('pulse-hit');
    setTimeout(() => wrap.classList.remove('pulse-hit'), 200);
  }

  function spawnRipple(zone, clientX, clientY, className) {
    if (!zone) return;
    const rect = zone.getBoundingClientRect();
    const rip = document.createElement('span');
    rip.className = className || 'tap-ripple';
    rip.style.left = (clientX - rect.left) + 'px';
    rip.style.top = (clientY - rect.top) + 'px';
    zone.appendChild(rip);
    setTimeout(() => rip.remove(), 660);
  }

  function flashKizamuZone(className, ms) {
    const zone = document.getElementById('kizamuZone');
    if (!zone) return;
    zone.classList.remove('tap-flash', 'hold-release-flash');
    void zone.offsetWidth;
    zone.classList.add(className);
    setTimeout(() => zone.classList.remove(className), ms || 160);
  }

  /* ---- Two-Stage Tactile Kizamu: Short Tap & Long-Press Hold ---- */
  function performShortTap(clientX, clientY) {
    const t = state.player.track;
    if (!t) return;

    if (state.player.taps.length >= MAX_TAPS) {
      showToast(`1曲あたり最大${MAX_TAPS}回まで刻めます`);
      return;
    }

    const hint = document.getElementById('kizamuHint');
    if (hint) hint.classList.add('hidden');

    const currentSec = getCurrentPlaybackSec();
    if (!addSingleKizamuPoint(currentSec)) return;
    state.player.undoStack.push({ type: 'tap', count: 1 });

    renderLiveDensity();
    updateKizamuHud();
    pulseDensityBox();
    flashKizamuZone('tap-flash', 150);

    window.YugenSound.playKizamu();
    if (window.YugenPixelScene && typeof window.YugenPixelScene.pulse === 'function') {
      window.YugenPixelScene.pulse('tap');
    }
    vibrateSafe(15);

    const x = clientX || window.innerWidth / 2;
    const y = clientY || window.innerHeight * 0.72;
    window.YugenVisuals.splashFluid(x, y, true);
    spawnRipple(document.getElementById('kizamuZone'), x, y, 'tap-ripple');
  }

  function positionHoldAura(auraEl, clientX, clientY) {
    const zone = document.getElementById('kizamuZone');
    if (!zone || !auraEl) return;
    const rect = zone.getBoundingClientRect();
    auraEl.style.left = (clientX - rect.left) + 'px';
    auraEl.style.top = (clientY - rect.top) + 'px';
  }

  function performHoldTick() {
    const hold = state.player.hold;
    if (!hold.active || !state.player.track) {
      endHold({ triggerBurst: false });
      return;
    }

    // 再生が一時停止されたら自動停止
    if (state.player.hasStartedPlaying && !state.player.playing) {
      endHold({ triggerBurst: false });
      return;
    }

    // 1000件上限チェック（firestore.rules 準拠）
    if (state.player.taps.length >= MAX_TAPS) {
      endHold({ triggerBurst: true });
      showToast(`上限（${MAX_TAPS}回）に達したため長押し刻みを停止しました`);
      return;
    }

    const currentSec = getCurrentPlaybackSec();
    if (!addSingleKizamuPoint(currentSec)) {
      endHold({ triggerBurst: true });
      return;
    }

    if (hold.opRef) hold.opRef.count += 1;
    hold.tickCount += 1;

    renderLiveDensity();
    updateKizamuHud();
    pulseDensityBox();

    if (hold.auraEl) {
      hold.auraEl.classList.remove('tick-pulse');
      void hold.auraEl.offsetWidth;
      hold.auraEl.classList.add('tick-pulse');
    }

    window.YugenVisuals.setHoldPoint(hold.x, hold.y, true);
    window.YugenSound.playKizamuHoldTick(hold.tickCount);
    if (window.YugenPixelScene && typeof window.YugenPixelScene.pulse === 'function') {
      window.YugenPixelScene.pulse('hold');
    }
    vibrateSafe(8);

    if (state.player.taps.length >= MAX_TAPS) {
      endHold({ triggerBurst: true });
      showToast(`上限（${MAX_TAPS}回）に達したため長押し刻みを停止しました`);
    }
  }

  function startHold() {
    const hold = state.player.hold;
    hold.detectTimer = null;
    if (!hold.pointerDown || !state.player.track) return;

    if (state.player.taps.length >= MAX_TAPS) {
      hold.pointerDown = false;
      hold.pointerId = null;
      showToast(`1曲あたり最大${MAX_TAPS}回まで刻めます`);
      return;
    }

    if (state.player.hasStartedPlaying && !state.player.playing) {
      hold.pointerDown = false;
      hold.pointerId = null;
      showToast('再生中のみ長押し刻みができます');
      return;
    }

    const zone = document.getElementById('kizamuZone');
    const hint = document.getElementById('kizamuHint');
    if (hint) hint.classList.add('hidden');

    hold.active = true;
    hold.tickCount = 0;
    hold.opRef = { type: 'hold', count: 0 };
    state.player.undoStack.push(hold.opRef);

    if (zone) {
      zone.classList.add('is-holding');
      const aura = document.createElement('span');
      aura.className = 'hold-aura';
      zone.appendChild(aura);
      positionHoldAura(aura, hold.x, hold.y);
      hold.auraEl = aura;
    }

    window.YugenVisuals.setHoldPoint(hold.x, hold.y, true);
    performHoldTick();

    if (hold.active) {
      clearInterval(hold.tickTimer);
      hold.tickTimer = setInterval(performHoldTick, HOLD_TICK_MS);
    }
  }

  function endHold(options) {
    const opts = options || {};
    const hold = state.player.hold;

    if (hold.detectTimer) {
      clearTimeout(hold.detectTimer);
      hold.detectTimer = null;
    }
    if (hold.tickTimer) {
      clearInterval(hold.tickTimer);
      hold.tickTimer = null;
    }

    const wasActive = hold.active;
    const hx = hold.x;
    const hy = hold.y;

    // 0件の空ホールド操作は undoStack から除去
    if (hold.opRef && hold.opRef.count === 0) {
      const idx = state.player.undoStack.lastIndexOf(hold.opRef);
      if (idx >= 0) state.player.undoStack.splice(idx, 1);
    }

    hold.pointerDown = false;
    hold.pointerId = null;
    hold.active = false;
    hold.opRef = null;

    const zone = document.getElementById('kizamuZone');
    if (zone) zone.classList.remove('is-holding');
    if (hold.auraEl) {
      hold.auraEl.remove();
      hold.auraEl = null;
    }

    window.YugenVisuals.setHoldPoint(0, 0, false);

    if (wasActive && opts.triggerBurst) {
      spawnRipple(zone, hx, hy, 'hold-burst-ring');
      flashKizamuZone('hold-release-flash', 260);
      window.YugenVisuals.burstHoldRelease(hx, hy);
      window.YugenSound.playKizamuHoldRelease();
      if (window.YugenPixelScene && typeof window.YugenPixelScene.pulse === 'function') {
        window.YugenPixelScene.pulse('burst');
      }
      vibrateSafe([18, 25, 35]);
    }
  }

  function handleUndoKizamu() {
    endHold({ triggerBurst: false });
    if (state.player.undoStack.length === 0 || state.player.taps.length === 0) return;

    const lastOp = state.player.undoStack.pop();
    const removeCount = Math.min(state.player.taps.length, Math.max(1, lastOp.count || 1));
    state.player.taps.splice(state.player.taps.length - removeCount, removeCount);

    recomputeDensityFromTaps();
    renderLiveDensity();
    updateKizamuHud();
    vibrateSafe(10);

    showToast(lastOp.type === 'hold'
      ? `直前の長押し刻み（${removeCount}回分）を取り消しました`
      : '直前の1刻みを取り消しました');
  }

  // #stampModal が最前面で描画された後に背面プレイヤーだけを静かに閉じる
  function hidePlayerBehindStamp() {
    clearInterval(state.player.timer);
    clearMinorGemDrop();
    state.player.playing = false;
    state.player.pendingAutoplay = false;
    state.player.pendingVideo = null;
    const unmuteBtn = document.getElementById('unmuteFallbackBtn');
    if (unmuteBtn) unmuteBtn.classList.add('is-hidden');
    window.YugenSound.stopDemoLoop();
    window.YugenVisuals.stopFluid();
    if (window.YugenPixelScene && typeof window.YugenPixelScene.stop === 'function') {
      window.YugenPixelScene.stop();
    }
    destroyYouTubePlayer();
    const modal = document.getElementById('playerModal');
    if (modal) {
      modal.classList.remove('open', 'is-prewarming');
    }
  }

  function closePlayer(options) {
    const opts = options || {};
    cancelEnvelopeOpening();
    endHold({ triggerBurst: false });
    state.player.isFinishingCard = false;
    hidePlayerBehindStamp();
    if (!opts.fromPopState) {
      popOverlayHistoryIfNeeded();
    }
  }

  function finishAndSaveCard() {
    // 多重発火防止（ENDED と保存ボタン押下の競合を遮断）
    if (state.player.isFinishingCard || state.player.saved) return;

    endHold({ triggerBurst: false });
    clearInterval(state.player.timer);
    state.player.playing = false;
    window.YugenSound.stopDemoLoop();

    // まだ #playerModal は閉じずに動画のみ停止／一時停止
    if (state.ytPlayer) {
      try {
        if (typeof state.ytPlayer.pauseVideo === 'function') state.ytPlayer.pauseVideo();
      } catch (_) {}
    }

    const t = state.player.track;
    const tapsCopy = state.player.taps.slice(0, MAX_TAPS);
    const dur = Math.max(1, Math.min(7200, Math.round(state.player.duration || 60)));

    // プレビュー再生または対象なし時は DB.saveKizamuLog() を呼ばずそのまま閉じる
    if (!t || t.isPreview) {
      closePlayer();
      return;
    }

    // taps が0件のとき：kizamu_logs へは一切送らず、封筒チラ見えなしで 0タップ2択モーダルを最前面表示
    if (tapsCopy.length === 0) {
      state.player.isFinishingCard = true;
      state.player.saved = true;
      saveTrackRevealMeta(t);
      openZeroTapFeedbackModal(t);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          hidePlayerBehindStamp();
        });
      });
      return;
    }

    state.player.isFinishingCard = true;
    state.player.saved = true;
    saveTrackRevealMeta(t);

    // メモリ上で 60ビン密度と peakSec を即整合計算
    recomputeDensityFromTaps();
    const densityCopy = state.player.density.slice(0, DENSITY_BINS);
    const maxVal = Math.max(...densityCopy);
    const peakIdx = densityCopy.indexOf(maxVal);
    const peakSec = Math.max(0, Math.min(dur, Math.round((peakIdx / Math.max(1, DENSITY_BINS - 1)) * dur)));

    const cardPayload = {
      trackId: t.id,
      title: t.title,
      artist: t.artistName || t.artist,
      genre: t.genre,
      youtubeId: t.youtubeId,
      duration: dur,
      totalTaps: tapsCopy.length,
      taps: tapsCopy,
      bins: densityCopy,
      peakSec
    };

    // 1. Firestore の await を待たず同期的に #stampModal を最前面（不透明濃い背景）で即表示
    const optimisticCard = Object.assign({}, cardPayload, {
      id: 'pending-' + Date.now(),
      date: 'たった今',
      source: state.user ? 'cloud' : 'local'
    });

    openStampModal(optimisticCard, {
      slot: t.slot || '',
      note: t.note || '',
      track: t,
      initialStatusText: '保存中…',
      projectedCount: getRealSavedCards().length + 1
    });

    // 通常3通の進捗更新＆ボーナス封筒完了判定（スタンプ演出中はボーナスチャイムを重ねない）
    markTrackCompletedForBonus(t, { silentSound: true });

    // 2. #stampModal が確実に描画された次フレーム以降に背面の #playerModal を非表示化（封筒チラ見え完全防止）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        hidePlayerBehindStamp();
      });
    });

    // 3. バックグラウンドで並列保存（スタンプ演出をブロックしない）
    if (DB && DB.isAvailable()) {
      DB.saveKizamuLog({
        trackId: t.id,
        youtubeId: t.youtubeId,
        trackTitle: t.title,
        artistName: t.artistName || t.artist,
        userUid: state.user ? state.user.uid : null,
        taps: tapsCopy,
        bins: densityCopy,
        peakSec,
        duration: dur
      }).then(() => {
        if (state.user && state.creatorTracks.some((ct) => ct.id === t.id)) {
          refreshTrackHeatmap(t.id);
        }
      }).catch((err) => {
        console.error('[KizamuLogs] Save failed:', err);
        showToast('刻みログの保存に失敗しました');
      });
    }

    (async () => {
      try {
        let savedCard = null;
        if (state.user && DB && DB.isAvailable()) {
          try {
            savedCard = await DB.saveKanseiCard(state.user.uid, cardPayload);
            updateStampSaveStatus('☁ クラウドに保存完了', 'is-done');
          } catch (err) {
            console.error('[Cards] Cloud save failed, falling back to localStorage:', err);
            savedCard = await DB.saveKanseiCard(null, cardPayload);
            updateStampSaveStatus('⚠ クラウド保存失敗（端末に保存済み）', 'is-error');
            showToast('クラウド保存に失敗したため端末に保存しました');
          }
        } else {
          savedCard = DB
            ? await DB.saveKanseiCard(null, cardPayload)
            : Object.assign({ id: 'card-' + Date.now(), date: 'たった今', source: 'local' }, cardPayload);
          state.pendingCloudCard = cardPayload;
          updateStampSaveStatus('📱 端末に保存完了', 'is-done');
        }
        state.savedCards.unshift(savedCard);
        if (state.tab === 'cards') renderSavedCards();
      } catch (err) {
        console.error('[Cards] Unexpected save failure:', err);
        updateStampSaveStatus('⚠ 保存に失敗しました', 'is-error');
        showToast('感性カードの保存に失敗しました');
      }
    })();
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

  /* ---- Creator Track Creation & Edit / Visibility / Delete (v35) ---- */
  function syncPublicTracksWithCreatorChanges() {
    if (!state.user) return;
    const ownedIds = new Set(state.creatorTracks.map((t) => t.id));
    const others = (state.firestorePublicTracks || []).filter((t) => t && t.ownerUid !== state.user.uid && !ownedIds.has(t.id));
    const myPublic = state.creatorTracks.filter((t) => t && t.ownerUid === state.user.uid && t.isPublic !== false);
    state.firestorePublicTracks = myPublic.concat(others);
    refreshDailyRecommendations();
  }

  async function handleAddCreatorTrack() {
    if (!state.user || !DB || !DB.isAvailable()) {
      showToast('ログインが必要です');
      return;
    }
    if (state.creatorSaving) return;

    if (!state.creatorForm.rightsConfirmed) {
      showToast('権利確認チェックボックスにチェックを入れてください');
      return;
    }

    const editingId = state.creatorForm.editingTrackId;
    const title = state.creatorForm.title.trim();
    const artistName = (state.creatorForm.artistOverridden
      ? state.creatorForm.artistName
      : getDefaultArtistName()
    ).trim();
    const url = state.creatorForm.youtubeUrl.trim();
    const note = state.creatorForm.note.trim();
    const genres = state.creatorForm.selectedGenres.slice();
    const moods = state.creatorForm.selectedMoods.slice();
    const tags = genres.concat(moods);
    const duration = parseCreatorDurationInput(state.creatorForm.durationInput);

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
    if (duration == null) {
      showToast('曲の長さは「3:25」または秒数（例：205）で入力してください');
      return;
    }

    // 編集時に別動画へ差し替える場合は混在リスクの確認アラートを表示
    const youtubeIdChanged = !!(editingId && state.creatorForm.originalYoutubeId && youtubeId !== state.creatorForm.originalYoutubeId);
    if (youtubeIdChanged) {
      const ok = window.confirm(
        'YouTube動画を別の動画へ差し替えると、過去の反応記録・感性カードと別動画のデータが混ざる可能性があります。このまま更新しますか？'
      );
      if (!ok) return;
    }

    if (duration > 360 || duration < 90) {
      const msg = duration > 360
        ? `曲の長さが ${fmtTime(duration)}（6分超）のため、通常選出の対象外になります。このまま保存しますか？`
        : `曲の長さが ${fmtTime(duration)}（90秒未満）のため、通常選出されにくくなります。このまま保存しますか？`;
      if (!window.confirm(msg)) return;
    }

    state.creatorSaving = true;
    renderCreator();

    try {
      if (editingId) {
        const target = state.creatorTracks.find((t) => t && t.id === editingId && t.ownerUid === state.user.uid);
        if (!target) throw new Error('編集対象の楽曲が見つかりません');

        const isPublicChanged = (state.creatorForm.isPublic !== state.creatorForm.originalIsPublic);
        await DB.updateTrack(editingId, {
          title,
          artistName,
          genres,
          moods,
          tags,
          duration,
          note,
          youtubeUrl: url,
          youtubeId,
          youtubeIdChanged,
          isPublic: state.creatorForm.isPublic,
          isPublicChanged
        });

        target.title = title;
        target.artistName = artistName;
        target.artist = artistName;
        target.genres = genres;
        target.moods = moods;
        target.tags = tags;
        target.genre = tags.join(' / ');
        target.duration = duration;
        target.note = note;
        target.isPublic = state.creatorForm.isPublic;
        if (youtubeIdChanged) {
          target.youtubeId = youtubeId;
          target.youtubeUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
        }

        resetCreatorForm();
        showToast(`「${title}」を更新しました`);
        syncPublicTracksWithCreatorChanges();
      } else {
        const created = await DB.createTrack({
          ownerUid: state.user.uid,
          artistName,
          title,
          genres,
          moods,
          tags,
          youtubeUrl: url,
          youtubeId,
          duration,
          note,
          isPublic: state.creatorForm.isPublic,
          boosted: false
        });

        state.creatorTracks.unshift(created);
        resetCreatorForm();

        showToast(`「${title}」をFirestoreに登録しました（動画ID: ${youtubeId}）`);
        syncPublicTracksWithCreatorChanges();
      }
    } catch (err) {
      console.error('[Creator] Save track failed:', err);
      const code = err && err.code ? String(err.code) : '';
      if (code === 'permission-denied') {
        showToast('権限エラー：最新の firestore.rules をFirebaseへ反映後に再試行してください');
      } else {
        showToast(err && err.message ? err.message : '楽曲の保存に失敗しました');
      }
    } finally {
      state.creatorSaving = false;
      renderCreator();
    }
  }

  function handleStartEditCreatorTrack(trackId) {
    if (!state.user) return;
    const t = state.creatorTracks.find((x) => x && x.id === trackId && x.ownerUid === state.user.uid);
    if (!t) return;

    const genres = Array.isArray(t.genres) && t.genres.length > 0
      ? t.genres.filter((g) => GENRE_TAGS.includes(g))
      : (t.tags || []).filter((g) => GENRE_TAGS.includes(g));
    const moods = Array.isArray(t.moods) && t.moods.length > 0
      ? t.moods.filter((m) => MOOD_TAGS.includes(m))
      : (t.tags || []).filter((m) => MOOD_TAGS.includes(m));
    const isPub = t.isPublic !== false;

    state.creatorForm = {
      editingTrackId: t.id,
      originalYoutubeId: t.youtubeId || '',
      originalIsPublic: isPub,
      title: t.title || '',
      artistName: t.artistName || getDefaultArtistName(),
      artistOverridden: true,
      youtubeUrl: t.youtubeUrl || (t.youtubeId ? `https://www.youtube.com/watch?v=${t.youtubeId}` : ''),
      durationInput: fmtTime(t.duration || 180),
      note: t.note || '',
      isPublic: isPub,
      rightsConfirmed: true,
      selectedGenres: genres.slice(0, MAX_TAGS),
      selectedMoods: moods.slice(0, Math.max(0, MAX_TAGS - genres.length))
    };

    renderCreator();
    const box = document.getElementById('creatorFormBox');
    if (box && typeof box.scrollIntoView === 'function') {
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleCloneTagsForNewTrack(trackId) {
    if (!state.user) return;
    const t = state.creatorTracks.find((x) => x && x.id === trackId && x.ownerUid === state.user.uid);
    if (!t) return;

    const genres = (Array.isArray(t.genres) && t.genres.length > 0 ? t.genres : (t.tags || []))
      .filter((g) => GENRE_TAGS.includes(g))
      .slice(0, MAX_TAGS);
    const moods = (Array.isArray(t.moods) && t.moods.length > 0 ? t.moods : (t.tags || []))
      .filter((m) => MOOD_TAGS.includes(m))
      .slice(0, Math.max(0, MAX_TAGS - genres.length));

    resetCreatorForm({ genres, moods });
    renderCreator();
    showToast(`「${t.title}」のタグを引き継ぎました`);
    const box = document.getElementById('creatorFormBox');
    if (box && typeof box.scrollIntoView === 'function') {
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function handleToggleTrackVisibility(trackId) {
    if (!state.user || !DB || !DB.isAvailable()) return;
    const track = state.creatorTracks.find((t) => t && t.id === trackId && t.ownerUid === state.user.uid);
    if (!track) return;

    const prevPublic = track.isPublic !== false;
    const nextPublic = !prevPublic;
    track.isPublic = nextPublic;
    renderCreator();

    try {
      await DB.updateTrackVisibility(track.id, nextPublic);
      showToast(nextPublic ? `「${track.title}」を公開に戻しました` : `「${track.title}」を非公開（一時停止）にしました`);
      syncPublicTracksWithCreatorChanges();
    } catch (err) {
      console.error('[Creator] Visibility toggle failed:', err);
      track.isPublic = prevPublic;
      renderCreator();
      const code = err && err.code ? String(err.code) : '';
      showToast(code === 'permission-denied'
        ? '権限エラー：最新の firestore.rules をFirebaseへ反映後に再試行してください'
        : '公開状態の切替に失敗しました');
    }
  }

  async function handleConfirmDeleteTrack() {
    if (!state.user || !DB || !DB.isAvailable() || state.creatorDeleting) return;
    const trackId = state.creatorDeleteTargetId;
    const track = state.creatorTracks.find((t) => t && t.id === trackId && t.ownerUid === state.user.uid);
    if (!track) {
      closeCreatorDeleteModal();
      return;
    }

    state.creatorDeleting = true;
    openCreatorDeleteModal(trackId);

    try {
      await DB.deleteTrack(track.id);
      state.creatorTracks = state.creatorTracks.filter((t) => t && t.id !== track.id);
      if (state.creatorForm.editingTrackId === track.id) {
        resetCreatorForm();
      }
      if (state.expandedTrackId === track.id) {
        state.expandedTrackId = null;
      }
      closeCreatorDeleteModal();
      renderCreator();
      syncPublicTracksWithCreatorChanges();
      showToast(`「${track.title}」を削除しました`);
    } catch (err) {
      console.error('[Creator] Delete track failed:', err);
      showToast('楽曲の削除に失敗しました');
    } finally {
      state.creatorDeleting = false;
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
        showToast(`試験運用中のブースト設定は最大${MAX_BOOST}曲までです（本番では消化型チケット保有上限${MAX_BOOST}枠を想定）`);
        return;
      }
    }

    track.boosted = nextBoosted;
    renderCreator();

    try {
      await DB.updateTrackBoost(track.id, nextBoosted);
      showToast(nextBoosted ? `「${track.title}」をブーストONにしました（試験運用中・枠消費なし）` : `「${track.title}」を通常枠に戻しました`);
    } catch (err) {
      console.error('[Boost] Update failed:', err);
      track.boosted = !nextBoosted;
      renderCreator();
      showToast('ブースト状態の保存に失敗しました');
    }
  }

  /* ---- Kizamu Zone Pointer Event Wiring (Touch Guard + 2-Stage Tap/Hold) ---- */
  const kizamuUndoBtn = document.getElementById('kizamuUndoBtn');
  if (kizamuUndoBtn) {
    kizamuUndoBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    kizamuUndoBtn.addEventListener('pointerup', (e) => { e.stopPropagation(); });
    kizamuUndoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleUndoKizamu();
    });
  }

  const kizamuZone = document.getElementById('kizamuZone');
  if (kizamuZone) {
    kizamuZone.addEventListener('contextmenu', (e) => e.preventDefault());
    kizamuZone.addEventListener('selectstart', (e) => e.preventDefault());
    kizamuZone.addEventListener('dragstart', (e) => e.preventDefault());

    kizamuZone.addEventListener('pointerdown', (e) => {
      if (!state.player.track) return;
      if (e.target.closest('[data-action="undo-kizamu"]')) return;
      if (e.button && e.button !== 0) return;

      const hold = state.player.hold;
      if (hold.pointerDown) return;

      hold.pointerDown = true;
      hold.pointerId = e.pointerId;
      hold.active = false;
      hold.x = e.clientX;
      hold.y = e.clientY;

      clearTimeout(hold.detectTimer);
      hold.detectTimer = setTimeout(startHold, HOLD_THRESHOLD_MS);
    });

    kizamuZone.addEventListener('pointermove', (e) => {
      const hold = state.player.hold;
      if (!hold.pointerDown || e.pointerId !== hold.pointerId) return;
      hold.x = e.clientX;
      hold.y = e.clientY;

      if (hold.active) {
        positionHoldAura(hold.auraEl, e.clientX, e.clientY);
        window.YugenVisuals.setHoldPoint(e.clientX, e.clientY, true);
      } else {
        window.YugenVisuals.splashFluid(e.clientX, e.clientY, false);
      }
    });

    const handlePointerRelease = (e) => {
      const hold = state.player.hold;
      if (!hold.pointerDown || e.pointerId !== hold.pointerId) return;

      if (hold.active) {
        // 長押し成立後：完了バースト実行（短タップは二重発火させない）
        endHold({ triggerBurst: true });
      } else {
        // 250ms未満で解放：短タップとして1回刻む
        clearTimeout(hold.detectTimer);
        hold.detectTimer = null;
        hold.pointerDown = false;
        hold.pointerId = null;
        performShortTap(e.clientX, e.clientY);
      }
    };

    kizamuZone.addEventListener('pointerup', handlePointerRelease);
    kizamuZone.addEventListener('pointercancel', () => endHold({ triggerBurst: false }));
    kizamuZone.addEventListener('pointerleave', (e) => {
      const hold = state.player.hold;
      if (!hold.pointerDown || e.pointerId !== hold.pointerId) return;
      endHold({ triggerBurst: hold.active });
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endHold({ triggerBurst: false });
      if (window.YugenSound && typeof window.YugenSound.stopRecordSpinSound === 'function') {
        window.YugenSound.stopRecordSpinSound();
      }
      if (window.YugenSound && typeof window.YugenSound.stopMailboxSound === 'function') {
        window.YugenSound.stopMailboxSound();
      }
      if (window.YugenSound && typeof window.YugenSound.stopCustomSfx === 'function') {
        window.YugenSound.stopCustomSfx();
      }
    }
  });
  window.addEventListener('blur', () => endHold({ triggerBurst: false }));

  // 端末の「戻る」ボタン／戻るジェスチャーでアプリを閉じず安全に封筒一覧へ戻す
  window.addEventListener('popstate', () => {
    if (state.ignoreNextPopState) {
      state.ignoreNextPopState = false;
      clearTimeout(state.ignorePopStateTimer);
      state.ignorePopStateTimer = null;
      return;
    }

    const cardDetailModal = document.getElementById('cardDetailModal');
    if (cardDetailModal && cardDetailModal.classList.contains('open')) {
      closeCardDetailModal({ fromPopState: true });
      return;
    }

    const creatorDeleteModal = document.getElementById('creatorDeleteModal');
    if (creatorDeleteModal && creatorDeleteModal.classList.contains('open')) {
      closeCreatorDeleteModal({ fromPopState: true });
      return;
    }

    const creatorPreviewModal = document.getElementById('creatorPreviewModal');
    if (creatorPreviewModal && creatorPreviewModal.classList.contains('open')) {
      closeCreatorPreviewModal({ fromPopState: true });
      return;
    }

    const onboardingModal = document.getElementById('onboardingModal');
    if (onboardingModal && onboardingModal.classList.contains('open')) {
      closeOnboardingModal({ fromPopState: true });
      return;
    }

    const installModal = document.getElementById('installGuideModal');
    if (installModal && installModal.classList.contains('open')) {
      closeInstallGuideModal();
      return;
    }

    const stampModal = document.getElementById('stampModal');
    if (stampModal && stampModal.classList.contains('open')) {
      state.pendingCloudCard = null;
      closeStampModal({ fromPopState: true });
      return;
    }

    const playerModal = document.getElementById('playerModal');
    const isPlayerOpen = !!(playerModal && playerModal.classList.contains('open'));
    if (state.isOpeningEnvelope || state.isSpinningRecord || state.letterTrack || isPlayerOpen) {
      closePlayer({ fromPopState: true });
      return;
    }

    const accountModal = document.getElementById('accountModal');
    if (accountModal && accountModal.classList.contains('open')) {
      closeAccountModal();
      return;
    }

    const cloudModal = document.getElementById('cloudPromptModal');
    if (cloudModal && cloudModal.classList.contains('open')) {
      state.pendingCloudCard = null;
      closeCloudPromptModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches('[role="button"][data-action="open-card-detail"]')) {
      e.preventDefault();
      const cardKey = e.target.dataset.cardKey || '';
      if (cardKey) openCardDetailModal(cardKey);
      return;
    }
    if (e.key !== 'Escape') return;
    const cardDetailModal = document.getElementById('cardDetailModal');
    if (cardDetailModal && cardDetailModal.classList.contains('open')) {
      closeCardDetailModal();
      return;
    }
    const creatorDeleteModal = document.getElementById('creatorDeleteModal');
    if (creatorDeleteModal && creatorDeleteModal.classList.contains('open')) {
      closeCreatorDeleteModal();
      return;
    }
    const creatorPreviewModal = document.getElementById('creatorPreviewModal');
    if (creatorPreviewModal && creatorPreviewModal.classList.contains('open')) {
      closeCreatorPreviewModal();
      return;
    }
    const onboardingModal = document.getElementById('onboardingModal');
    if (onboardingModal && onboardingModal.classList.contains('open')) {
      closeOnboardingModal();
      return;
    }
    const installModal = document.getElementById('installGuideModal');
    if (installModal && installModal.classList.contains('open')) {
      closeInstallGuideModal();
      return;
    }
    const accountModal = document.getElementById('accountModal');
    if (accountModal && accountModal.classList.contains('open')) {
      closeAccountModal();
      return;
    }
    const cloudModal = document.getElementById('cloudPromptModal');
    if (cloudModal && cloudModal.classList.contains('open')) {
      state.pendingCloudCard = null;
      closeCloudPromptModal();
    }
  });

  function switchTab(tabName) {
    cancelMailboxCollect();
    if (state.isOpeningEnvelope || state.isSpinningRecord) {
      closePlayer();
    } else if (state.letterTrack) {
      closeLetterModal();
    }
    state.tab = tabName;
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
  }

  /* ---- Global Event Delegation ---- */
  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'letterModal') {
      closeLetterModal();
      return;
    }
    if (e.target && e.target.id === 'cloudPromptModal') {
      state.pendingCloudCard = null;
      closeCloudPromptModal();
      return;
    }
    if (e.target && e.target.id === 'stampModal') {
      state.pendingCloudCard = null;
      closeStampModal();
      return;
    }
    if (e.target && e.target.id === 'accountModal') {
      closeAccountModal();
      return;
    }
    if (e.target && e.target.id === 'creatorPreviewModal') {
      closeCreatorPreviewModal();
      return;
    }
    if (e.target && e.target.id === 'creatorDeleteModal') {
      closeCreatorDeleteModal();
      return;
    }
    if (e.target && e.target.id === 'cardDetailModal') {
      closeCardDetailModal();
      return;
    }
    if (e.target && e.target.id === 'onboardingModal') {
      closeOnboardingModal();
      return;
    }
    if (e.target && e.target.id === 'installGuideModal') {
      closeInstallGuideModal();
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
      switchTab(target.dataset.tab);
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
    if (action === 'open-blind-envelope') {
      handleEnvelopeDirectOpen(target.dataset.id, e);
      return;
    }
    if (action === 'spin-record-play') {
      handleRecordSpinAndPlay();
      return;
    }
    if (action === 'close-letter-modal') {
      closeLetterModal();
      return;
    }
    if (action === 'seek-preview') {
      const cardDetailModal = document.getElementById('cardDetailModal');
      if (cardDetailModal && cardDetailModal.classList.contains('open')) {
        closeCardDetailModal({ skipHistoryPop: true });
      }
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
      }, startFrom, { blindMode: false, fromUserGesture: true });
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
      }, 0, { blindMode: false, fromUserGesture: true });
      return;
    }
    if (action === 'close-player') { closePlayer(); return; }
    if (action === 'finish-card') { finishAndSaveCard(); return; }
    if (action === 'unmute-player') {
      if (state.ytPlayer) {
        try {
          if (typeof state.ytPlayer.unMute === 'function') state.ytPlayer.unMute();
          if (typeof state.ytPlayer.setVolume === 'function') state.ytPlayer.setVolume(100);
          if (typeof state.ytPlayer.playVideo === 'function') state.ytPlayer.playVideo();
        } catch (_) {}
      }
      const btn = document.getElementById('unmuteFallbackBtn');
      if (btn) btn.classList.add('is-hidden');
      return;
    }
    if (action === 'toggle-mv-size') {
      const next = state.player.visualMode === 'expanded' ? 'compact' : 'expanded';
      state.player.visualMode = next;
      state.player.lastMvMode = next;
      savePlayerVisualMode(next);
      applyMvSizeUI();
      return;
    }
    if (action === 'toggle-pixel-mode') {
      if (state.player.visualMode === 'pixel') {
        state.player.visualMode = state.player.lastMvMode || 'compact';
      } else {
        state.player.lastMvMode = state.player.visualMode === 'expanded' ? 'expanded' : 'compact';
        state.player.visualMode = 'pixel';
      }
      savePlayerVisualMode(state.player.visualMode);
      applyMvSizeUI();
      return;
    }
    if (action === 'toggle-reveal-meta') {
      state.player.revealed = !state.player.revealed;
      renderPlayerMeta(state.player.revealed);
      return;
    }
    if (action === 'toggle-kizamu-sound') {
      const next = !window.YugenSound.isKizamuSacred();
      window.YugenSound.setKizamuSacred(next);
      target.textContent = next ? '刻み音：神聖モード' : '刻み音：OFF';
      return;
    }
    if (action === 'toggle-player-mode') {
      cancelEnvelopeOpening();
      endHold({ triggerBurst: false });
      const unmuteBtn = document.getElementById('unmuteFallbackBtn');
      if (unmuteBtn) unmuteBtn.classList.add('is-hidden');
      if (state.player.mode === 'youtube') {
        state.player.mode = 'demo';
        destroyYouTubePlayer();
        state.player.duration = state.player.track.duration || 60;
        state.player.sec = 0;
        state.player.playing = true;
        state.player.hasStartedPlaying = true;
        window.YugenSound.startDemoLoop();
        target.textContent = 'YouTube再生へ戻す';
      } else {
        state.player.mode = 'youtube';
        window.YugenSound.stopDemoLoop();
        state.player.sec = 0;
        state.player.playing = false;
        state.player.hasStartedPlaying = false;
        mountYouTubePlayer(state.player.track.youtubeId, 0, { startMuted: false });
        target.textContent = 'デモ音源へ切替';
      }
      applyMvSizeUI();
      renderLiveDensity();
      return;
    }
    if (action === 'close-stamp-modal') {
      state.pendingCloudCard = null;
      closeStampModal();
      return;
    }
    if (action === 'stamp-go-cards') {
      state.pendingCloudCard = null;
      closeStampModal();
      switchTab('cards');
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
    if (action === 'pwa-install') {
      handlePwaInstallClick();
      return;
    }
    if (action === 'dismiss-pwa-banner') {
      dismissPwaBannerForSession();
      return;
    }
    if (action === 'close-install-guide') {
      closeInstallGuideModal();
      return;
    }
    if (action === 'set-insights-tab') {
      state.insightsTab = target.dataset.it === 'calendar' ? 'calendar' : 'ear';
      state.insightsCollapsed = false;
      renderCardsInsights();
      return;
    }
    if (action === 'toggle-insights-fold') {
      state.insightsCollapsed = !state.insightsCollapsed;
      renderCardsInsights();
      return;
    }
    if (action === 'cal-prev-month') {
      if (state.calendarMonth <= 1) {
        state.calendarYear -= 1;
        state.calendarMonth = 12;
      } else {
        state.calendarMonth -= 1;
      }
      renderCardsInsights();
      return;
    }
    if (action === 'cal-next-month') {
      const now = getJstNowParts();
      if (state.calendarYear < now.year || (state.calendarYear === now.year && state.calendarMonth < now.month)) {
        if (state.calendarMonth >= 12) {
          state.calendarYear += 1;
          state.calendarMonth = 1;
        } else {
          state.calendarMonth += 1;
        }
        renderCardsInsights();
      }
      return;
    }
    if (action === 'cal-select-date') {
      const key = target.dataset.date || null;
      state.selectedCalendarDateKey = (state.selectedCalendarDateKey === key) ? null : key;
      renderSavedCards();
      return;
    }
    if (action === 'cal-clear-date') {
      state.selectedCalendarDateKey = null;
      renderSavedCards();
      return;
    }
    if (action === 'set-cards-filter') {
      state.cardsFilter = target.dataset.filter || 'all';
      renderSavedCards();
      return;
    }
    if (action === 'reset-cards-filter') {
      state.cardsFilter = 'all';
      state.selectedCalendarDateKey = null;
      renderSavedCards();
      return;
    }
    if (action === 'toggle-hall-of-fame') {
      e.stopPropagation();
      toggleCardHallOfFame(target.dataset.cardKey || '');
      return;
    }
    if (action === 'open-card-detail') {
      const cardKey = target.dataset.cardKey || '';
      if (cardKey) openCardDetailModal(cardKey);
      return;
    }
    if (action === 'close-card-detail') {
      closeCardDetailModal();
      return;
    }
    if (action === 'toggle-codex') {
      state.codexOpen = !state.codexOpen;
      renderCardsInsights();
      return;
    }
    if (action === 'codex-inspect') {
      const label = target.dataset.label || '';
      const group = target.dataset.group || '';
      const count = Number(target.dataset.count) || 0;
      state.codexHint = count > 0
        ? `✦ [${group}]「${label}」は ${count}回 刻印済みです`
        : `🔒 [${group}]「${label}」は未開拓です。新しい出会いを刻んで解放しましょう`;
      const hintEl = document.getElementById('codexHintLine');
      if (hintEl) {
        hintEl.textContent = state.codexHint;
      } else {
        renderCardsInsights();
      }
      return;
    }
    if (action === 'toggle-seed-tags') {
      state.seedTagsOpen = !state.seedTagsOpen;
      renderCardsInsights();
      return;
    }
    if (action === 'toggle-seed-tag') {
      const tg = target.dataset.tag;
      if (!tg) return;
      const idx = state.seedTags.indexOf(tg);
      if (idx >= 0) {
        state.seedTags.splice(idx, 1);
      } else {
        if (state.seedTags.length >= 3) {
          showToast('好みの種は最大3タグまで選択できます');
          return;
        }
        state.seedTags.push(tg);
      }
      saveSeedTagsToStorage(state.seedTags);
      renderCardsInsights();
      showToast('好みの種を保存しました（次回配信から反映）');
      return;
    }
    if (action === 'check-app-update') {
      handleCheckAppUpdate();
      return;
    }
    if (action === 'open-onboarding') {
      openOnboardingModal(0);
      return;
    }
    if (action === 'close-onboarding') {
      closeOnboardingModal();
      return;
    }
    if (action === 'onboarding-next') {
      state.onboardingSlide = Math.min(ONBOARDING_SLIDES.length - 1, (state.onboardingSlide || 0) + 1);
      renderOnboardingModal();
      return;
    }
    if (action === 'onboarding-prev') {
      state.onboardingSlide = Math.max(0, (state.onboardingSlide || 0) - 1);
      renderOnboardingModal();
      return;
    }
    if (action === 'onboarding-goto') {
      const idx = Number(target.dataset.slide);
      if (!Number.isNaN(idx)) {
        state.onboardingSlide = Math.max(0, Math.min(ONBOARDING_SLIDES.length - 1, idx));
        renderOnboardingModal();
      }
      return;
    }
    if (action === 'collect-mailbox') {
      handleCollectMailbox();
      return;
    }
    if (action === 'debug-test-gem-drop') {
      if (!isDebugMode) return;
      // 本番の 2:00 原石落下演出をそのままテスト再生（state.player.gemDropped / localStorage / Firestore は一切汚さない）
      triggerMinorGemDrop({ fromUserAction: true });
      return;
    }
    if (action === 'debug-test-rare-plate') {
      if (!isDebugMode) return;
      openDebugRarePlatePreview();
      return;
    }
    if (action === 'debug-reset-mailbox') {
      if (!isDebugMode) return;
      cancelMailboxCollect();
      state.mailboxCollectedDate = '';
      state.debugForceMailbox = true;
      state.mailboxJustCollected = false;
      state.revealedTracks = {};
      saveMailboxCollectedDate('');
      renderEnvelopes();
      renderBonusEnvelopeSection();
      showToast('[検証] ポスト受取前の状態に戻しました');
      return;
    }
    if (action === 'debug-reroll') {
      if (!isDebugMode) return;
      cancelMailboxCollect();
      state.rerollNonce += 1;
      state.revealedTracks = {};
      refreshDailyRecommendations({ resetPlays: true, forceBonusRepick: true });
      showToast(`[検証] 3通を引き直しました（#${state.rerollNonce}）`);
      return;
    }
    if (action === 'swap-failed-track') {
      handleManualSwapFailedTrack();
      return;
    }
    if (action === 'replay-stamp-sound') {
      window.YugenSound.playStampSound();
      vibrateSafe([45, 22, 20]);
      return;
    }
    if (action === 'share-stamp-card') {
      if (state.activeStampCard) {
        handleShareCardFlow(state.activeStampCard, state.activeStampShareOpts, state.cachedShareBlob, target);
      }
      return;
    }
    if (action === 'share-saved-card') {
      const cardId = target.dataset.cardId;
      const card = (state.savedCards || []).find((c) => c && String(c.id) === String(cardId));
      if (card) {
        const tex = getCardTextureMeta(card);
        const rank = getMasteryRank(getRealSavedCards().length);
        const matchedCat = (state.catalogTracks || []).find((t) => t && t.youtubeId === card.youtubeId);
        handleShareCardFlow(card, {
          slot: tex.slot || 'メイン枠',
          isMidnight: !!tex.isMidnight,
          rank,
          note: (matchedCat && matchedCat.note) || '',
          revealMeta: getTrackRevealMeta(card)
        }, null, target);
      }
      return;
    }
    if (action === 'zero-tap-like') {
      const doneTrack = state.zeroTapTrack;
      if (doneTrack) {
        upsertTrackFeedback(doneTrack, 'liked_quiet');
        renderCardsInsights();
      }
      closeStampModal();
      showToast('静かな「好き」として好みに反映しました');
      if (doneTrack) markTrackCompletedForBonus(doneTrack);
      return;
    }
    if (action === 'zero-tap-dislike') {
      const doneTrack = state.zeroTapTrack;
      if (doneTrack) {
        upsertTrackFeedback(doneTrack, 'dislike');
        renderCardsInsights();
      }
      closeStampModal();
      showToast('この曲は今後の選曲から外し、好みを少し調整しました');
      if (doneTrack) markTrackCompletedForBonus(doneTrack);
      return;
    }
    if (action === 'toggle-feedback-list') {
      state.feedbackListOpen = !state.feedbackListOpen;
      renderCardsInsights();
      return;
    }
    if (action === 'remove-track-feedback') {
      const key = target.dataset.key;
      if (key) {
        removeTrackFeedbackByKey(key);
        renderCardsInsights();
        if (state.tab === 'cards' && state.cardsFilter === 'quiet') {
          renderSavedCards();
        }
        showToast('フィードバックを解除しました');
      }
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

    /* ---- Creator Tag Picker, Policy & Track Management (v35) ---- */
    if (action === 'toggle-creator-policy') {
      state.creatorPolicyOpen = !state.creatorPolicyOpen;
      renderCreator();
      return;
    }
    if (action === 'set-form-visibility') {
      state.creatorForm.isPublic = target.dataset.public === '1';
      renderCreator();
      return;
    }
    if (action === 'cancel-edit-creator-track') {
      resetCreatorForm();
      renderCreator();
      return;
    }
    if (action === 'edit-creator-track') {
      handleStartEditCreatorTrack(target.dataset.id);
      return;
    }
    if (action === 'clone-tags-new-track') {
      handleCloneTagsForNewTrack(target.dataset.id);
      return;
    }
    if (action === 'toggle-track-visibility') {
      handleToggleTrackVisibility(target.dataset.id);
      return;
    }
    if (action === 'request-delete-track') {
      openCreatorDeleteModal(target.dataset.id);
      return;
    }
    if (action === 'confirm-delete-track') {
      handleConfirmDeleteTrack();
      return;
    }
    if (action === 'close-creator-delete') {
      closeCreatorDeleteModal();
      return;
    }
    if (action === 'preview-creator-letter') {
      const t = state.creatorTracks.find((x) => x && x.id === target.dataset.id);
      if (t) openCreatorPreviewModal(t);
      return;
    }
    if (action === 'preview-form-letter') {
      const tags = state.creatorForm.selectedGenres.concat(state.creatorForm.selectedMoods);
      openCreatorPreviewModal({
        id: state.creatorForm.editingTrackId || 'form-preview',
        title: state.creatorForm.title,
        artistName: state.creatorForm.artistOverridden ? state.creatorForm.artistName : getDefaultArtistName(),
        tags,
        duration: parseCreatorDurationInput(state.creatorForm.durationInput) || 180,
        note: state.creatorForm.note
      });
      return;
    }
    if (action === 'close-creator-preview') {
      closeCreatorPreviewModal();
      return;
    }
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
    if (id === 'newDuration') {
      state.creatorForm.durationInput = e.target.value;
      const hintEl = document.getElementById('durationHint');
      if (hintEl) {
        const meta = formatDurationHintMeta(parseCreatorDurationInput(e.target.value));
        hintEl.className = 'yt-preview-hint ' + meta.cls;
        hintEl.textContent = meta.text;
      }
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
    if (!e.target) return;
    if (e.target.id === 'cardsSortSelect') {
      state.cardsSort = e.target.value || 'newest';
      renderSavedCards();
      return;
    }
    if (e.target.id === 'creatorFilterSelect') {
      state.creatorFilter = e.target.value;
      renderCreator();
      return;
    }
    if (e.target.id === 'creatorRightsCheck') {
      state.creatorForm.rightsConfirmed = !!e.target.checked;
      const submitBtn = document.querySelector('#creatorFormBox [data-action="add-creator-track"]');
      if (submitBtn) {
        submitBtn.disabled = state.creatorSaving || !state.creatorForm.rightsConfirmed;
      }
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  state.pwaInstalled = isStandalonePwa();
  syncVersionDisplay();
  applyTheme();
  syncInfluenceUI();
  updateInstallButtonVisibility();
  renderHeaderAuth();
  renderEnvelopes();
  renderBonusEnvelopeSection();
  renderDebugRecBar();
  renderSavedCards();
  loadDailyTracksFromFirestore();

  if (DB && typeof DB.onAuthStateChanged === 'function') {
    DB.onAuthStateChanged((user) => {
      handleAuthUserChange(user);
    });
  } else {
    maybeAutoOpenOnboarding();
  }
})();
