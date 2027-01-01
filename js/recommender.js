/* =========================================================
   有限ミュージック — 好み連動ハイブリッド推薦エンジン (v18)
   実在ワールドカタログ (data/catalog.json) × Firestore tracks
   ========================================================= */
(function () {
  const GENRE_TAGS = [
    'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
  ];
  const MOOD_TAGS = [
    '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
  ];
  const ALL_TAGS = GENRE_TAGS.concat(MOOD_TAGS);
  const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
  const MAX_DURATION_SEC = 360; // 全枠の通常選出上限：6分（360秒）以下
  const MIN_RECOMMENDED_DURATION_SEC = 90; // 推奨下限：90秒以上（不足時のみ緩和）

  const ORIGIN_LABELS = {
    famous: '名曲',
    global: '世界の良曲',
    creator: 'インディーズ投稿'
  };

  const TIER_VALUES = ['famous', 'hidden_gem', 'minor'];

  const PHASE_DEFS = {
    intro: { key: 'intro', label: '導入期', desc: '王道・中堅・原石を1通ずつ' },
    transition: { key: 'transition', label: '移行期', desc: '有名35%：中堅35%：原石・投稿30%' },
    discovery: { key: 'discovery', label: '発掘期', desc: '有名25%：中堅35%：原石・投稿40%' }
  };

  // 移行期（3〜5枚）：期待比率 正確に 有名 35% : 中堅 35% : 原石・投稿 30%
  const TRANSITION_TRIPLES = [
    { w: 40, targets: ['famous', 'hidden_gem', 'minor_or_creator'] },
    { w: 20, targets: ['famous', 'famous', 'hidden_gem'] },
    { w: 10, targets: ['famous', 'hidden_gem', 'hidden_gem'] },
    { w: 15, targets: ['famous', 'minor_or_creator', 'minor_or_creator'] },
    { w: 10, targets: ['hidden_gem', 'hidden_gem', 'minor_or_creator'] },
    { w: 5, targets: ['hidden_gem', 'minor_or_creator', 'minor_or_creator'] }
  ];

  // 発掘期（6枚以上）：期待比率 正確に 有名 25% : 中堅 35% : 原石・投稿 40%
  const DISCOVERY_TRIPLES = [
    { w: 45, targets: ['famous', 'hidden_gem', 'minor_or_creator'] },
    { w: 15, targets: ['famous', 'hidden_gem', 'hidden_gem'] },
    { w: 15, targets: ['famous', 'minor_or_creator', 'minor_or_creator'] },
    { w: 20, targets: ['hidden_gem', 'minor_or_creator', 'minor_or_creator'] },
    { w: 5, targets: ['hidden_gem', 'hidden_gem', 'minor_or_creator'] }
  ];

  function getDiscoveryPhase(cardCount) {
    const n = Math.max(0, Number(cardCount) || 0);
    if (n <= 2) return PHASE_DEFS.intro;
    if (n <= 5) return PHASE_DEFS.transition;
    return PHASE_DEFS.discovery;
  }

  function resolveTrackTier(raw, origin) {
    if (raw && TIER_VALUES.includes(raw.tier)) return raw.tier;
    if (origin === 'creator') return 'minor';
    return origin === 'famous' ? 'famous' : 'hidden_gem';
  }

  function pickPhaseSlotTargets(phase, dateKey, rerollNonce) {
    if (!phase || phase.key === 'intro') {
      return ['famous', 'hidden_gem', 'minor_or_creator'];
    }
    const table = phase.key === 'transition' ? TRANSITION_TRIPLES : DISCOVERY_TRIPLES;
    const rng = createRng(`yugen|${dateKey}|nonce:${rerollNonce}|phase:${phase.key}`);
    const totalW = table.reduce((acc, item) => acc + item.w, 0);
    let r = rng() * totalW;
    for (let i = 0; i < table.length; i++) {
      r -= table[i].w;
      if (r <= 0) return table[i].targets.slice();
    }
    return table[0].targets.slice();
  }

  function matchesTargetTier(track, target) {
    if (!track || !target) return false;
    if (target === 'minor_or_creator') {
      return track.tier === 'minor' || track.origin === 'creator';
    }
    return track.tier === target;
  }

  function isAdjacentTier(track, target) {
    if (!track || !target) return false;
    if (target === 'famous') return track.tier === 'hidden_gem';
    if (target === 'minor_or_creator') return track.tier === 'hidden_gem';
    // hidden_gem の隣接は famous / minor の両方
    return track.tier === 'famous' || track.tier === 'minor' || track.origin === 'creator';
  }

  const REGION_LABELS = {
    JP: '日本',
    US: 'アメリカ',
    UK: 'イギリス',
    FR: 'フランス',
    DE: 'ドイツ',
    IS: 'アイスランド',
    CA: 'カナダ',
    AU: 'オーストラリア',
    CH: 'スイス／南米',
    ML: '西アフリカ（マリ）',
    NL: 'オランダ／トルコ',
    KR: '韓国',
    BR: 'ブラジル'
  };

  const SLOT_DEFS = [
    { slot: 'メイン枠', slotSub: 'あなたの王道', icon: '♪' },
    { slot: 'サブ枠', slotSub: '好みの拡張', icon: '★' },
    { slot: 'スパイス枠', slotSub: '未知の出会い', icon: '✦' }
  ];

  const TAG_CANON_MAP = {};
  ALL_TAGS.forEach((t) => {
    TAG_CANON_MAP[t.toLowerCase()] = t;
  });

  function canonicalizeTag(raw) {
    if (!raw) return null;
    const key = String(raw).trim().toLowerCase();
    return TAG_CANON_MAP[key] || null;
  }

  /* ---- 21:00 JST 境界の配信日キー (YYYY-MM-DD) ---- */
  function getDeliveryDateKey(nowMs) {
    const ms = typeof nowMs === 'number' ? nowMs : Date.now();
    // JST (UTC+9) から 21時間を引く = UTC から 12時間を引いた日付がそのまま 21:00 JST 切替の配信日
    const shifted = new Date(ms - 12 * 3600 * 1000);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /* ---- 決定的シード付き疑似乱数 ---- */
  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createRng(seedStr) {
    let a = hashSeed(seedStr) || 1;
    return function nextRand() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---- カードから14日以内のタイムスタンプ推定 ---- */
  function isCardWithinRecentDays(card, days, nowMs) {
    if (!card) return false;
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const limitMs = days * 24 * 60 * 60 * 1000;

    if (typeof card.createdAtMs === 'number' && card.createdAtMs > 0) {
      return (now - card.createdAtMs) <= limitMs;
    }

    if (typeof card.date === 'string') {
      const s = card.date.trim();
      if (s === 'たった今' || s.startsWith('今日') || s.startsWith('昨日')) return true;
      const daysAgo = s.match(/^(\d+)日前/);
      if (daysAgo) return Number(daysAgo[1]) <= days;
      const md = s.match(/^(\d{1,2})\/(\d{1,2})/);
      if (md) {
        const jstNow = new Date(now + 9 * 3600 * 1000);
        let y = jstNow.getUTCFullYear();
        const m = Number(md[1]);
        const d = Number(md[2]);
        const curM = jstNow.getUTCMonth() + 1;
        const curD = jstNow.getUTCDate();
        if (m > curM || (m === curM && d > curD)) y -= 1;
        const targetMs = Date.UTC(y, m - 1, d) - 9 * 3600 * 1000;
        return (now - targetMs) <= limitMs && (now - targetMs) >= -86400000;
      }
    }
    return false;
  }

  function extractTagsFromItem(item) {
    const out = new Set();
    if (!item) return [];
    const pushRaw = (val) => {
      if (!val) return;
      const canon = canonicalizeTag(val);
      if (canon) out.add(canon);
    };
    if (Array.isArray(item.tags)) item.tags.forEach(pushRaw);
    if (Array.isArray(item.genres)) item.genres.forEach(pushRaw);
    if (Array.isArray(item.moods)) item.moods.forEach(pushRaw);
    if (typeof item.genre === 'string') {
      item.genre.split('/').forEach((part) => pushRaw(part));
    }
    return Array.from(out);
  }

  /* ---- 1. 好みプロファイル構築（保存済みカード＋好みの種＋0タップ2択フィードバック） ---- */
  function buildPreferenceProfile(cards, seedTags, catalogLookup, feedbackList) {
    const realCards = Array.isArray(cards)
      ? cards.filter((c) => c && c.source !== 'sample')
      : [];
    const cleanSeeds = Array.isArray(seedTags)
      ? seedTags.map(canonicalizeTag).filter(Boolean).slice(0, 3)
      : [];
    const feedbacks = Array.isArray(feedbackList) ? feedbackList : [];

    const tagWeights = {};
    const dislikedTagPenalties = {};
    const recent14Ids = new Set();
    const recent14YtIds = new Set();
    const dislikedIds = new Set();
    const dislikedYtIds = new Set();
    const dislikedArtists = new Set();
    const dislikedItems = [];
    const positiveTagWeights = {};
    const stampedArtists = {};
    const exploredRegions = new Set();
    const exploredEras = new Set();
    const nowMs = Date.now();
    let likedQuietCount = 0;

    const ytMetaMap = {};
    if (Array.isArray(catalogLookup)) {
      catalogLookup.forEach((t) => {
        if (t && t.youtubeId) ytMetaMap[t.youtubeId] = t;
      });
    }

    realCards.forEach((c) => {
      const taps = Math.max(0, Number(c.totalTaps) || 0);
      const tapFactor = 1 + Math.min(2.6, Math.log1p(taps) * 0.65);
      const tags = extractTagsFromItem(c);
      tags.forEach((tg) => {
        tagWeights[tg] = (tagWeights[tg] || 0) + tapFactor;
        positiveTagWeights[tg] = (positiveTagWeights[tg] || 0) + tapFactor;
      });

      if (isCardWithinRecentDays(c, 14, nowMs)) {
        if (c.trackId) recent14Ids.add(String(c.trackId));
        if (c.youtubeId) recent14YtIds.add(String(c.youtubeId));
      }

      const artistKey = String(c.artist || c.artistName || '').trim().toLowerCase();
      if (artistKey) {
        stampedArtists[artistKey] = (stampedArtists[artistKey] || 0) + 1;
      }

      const matchedMeta = c.youtubeId ? ytMetaMap[c.youtubeId] : null;
      if (matchedMeta) {
        if (matchedMeta.region) exploredRegions.add(matchedMeta.region);
        if (matchedMeta.era) exploredEras.add(matchedMeta.era);
      }
    });

    // 0タップ2択フィードバックの反映
    feedbacks.forEach((fb) => {
      if (!fb || typeof fb !== 'object') return;
      const tags = extractTagsFromItem(fb);
      const artistKey = String(fb.artist || fb.artistName || '').trim().toLowerCase();
      const updatedMs = Number(fb.updatedAt) || 0;

      if (fb.sentiment === 'liked_quiet') {
        likedQuietCount += 1;
        tags.forEach((tg) => {
          tagWeights[tg] = (tagWeights[tg] || 0) + 2.2;
          positiveTagWeights[tg] = (positiveTagWeights[tg] || 0) + 2.2;
        });
        if (!updatedMs || (nowMs - updatedMs) <= FOURTEEN_DAYS_MS) {
          if (fb.trackId) recent14Ids.add(String(fb.trackId));
          if (fb.youtubeId) recent14YtIds.add(String(fb.youtubeId));
        }
        const matchedMeta = fb.youtubeId ? ytMetaMap[fb.youtubeId] : null;
        if (matchedMeta) {
          if (matchedMeta.region) exploredRegions.add(matchedMeta.region);
          if (matchedMeta.era) exploredEras.add(matchedMeta.era);
        }
      } else if (fb.sentiment === 'dislike') {
        if (fb.trackId) dislikedIds.add(String(fb.trackId));
        if (fb.youtubeId) dislikedYtIds.add(String(fb.youtubeId));
        tags.forEach((tg) => {
          dislikedTagPenalties[tg] = Math.min(4.0, (dislikedTagPenalties[tg] || 0) + 1.5);
        });
        if (artistKey) {
          dislikedArtists.add(artistKey);
        }
        dislikedItems.push({
          trackId: fb.trackId ? String(fb.trackId) : '',
          youtubeId: fb.youtubeId ? String(fb.youtubeId) : '',
          artistKey,
          tagSet: new Set(tags)
        });
      }
    });

    // 好みの種タグ（任意・最大3つ）に分かりやすい重みを付与
    cleanSeeds.forEach((tg) => {
      tagWeights[tg] = (tagWeights[tg] || 0) + 3.2;
    });

    const unexploredTags = new Set(ALL_TAGS.filter((t) => !(tagWeights[t] > 0)));
    const topTags = Object.keys(tagWeights)
      .sort((a, b) => tagWeights[b] - tagWeights[a])
      .slice(0, 4);

    return {
      cardCount: realCards.length,
      likedQuietCount,
      seedTags: cleanSeeds,
      hasPreferences: realCards.length > 0 || cleanSeeds.length > 0 || likedQuietCount > 0,
      tagWeights,
      positiveTagWeights,
      dislikedTagPenalties,
      topTags,
      unexploredTags,
      recent14Ids,
      recent14YtIds,
      dislikedIds,
      dislikedYtIds,
      dislikedArtists,
      dislikedItems,
      stampedArtists,
      exploredRegions,
      exploredEras
    };
  }

  /* ---- 2. カタログ + Firestore tracks 候補統合＆正規化 ---- */
  function normalizeTrack(raw, defaultOrigin) {
    if (!raw || typeof raw !== 'object') return null;
    const ytId = String(raw.youtubeId || '').trim();
    if (!YT_ID_RE.test(ytId)) return null;

    const origin = (raw.origin === 'famous' || raw.origin === 'global' || raw.origin === 'creator')
      ? raw.origin
      : (defaultOrigin || 'global');

    const genres = Array.isArray(raw.genres)
      ? raw.genres.map(canonicalizeTag).filter((t) => t && GENRE_TAGS.includes(t)).slice(0, 3)
      : [];
    const moods = Array.isArray(raw.moods)
      ? raw.moods.map(canonicalizeTag).filter((t) => t && MOOD_TAGS.includes(t)).slice(0, 3)
      : [];

    let tags = Array.isArray(raw.tags)
      ? raw.tags.map(canonicalizeTag).filter(Boolean).slice(0, 3)
      : [];
    if (tags.length === 0) {
      tags = extractTagsFromItem(raw).slice(0, 3);
    }
    if (tags.length === 0) {
      tags = ['Electronic'];
    }

    const derivedGenres = genres.length > 0
      ? genres
      : tags.filter((t) => GENRE_TAGS.includes(t)).slice(0, 3);
    const derivedMoods = moods.length > 0
      ? moods
      : tags.filter((t) => MOOD_TAGS.includes(t)).slice(0, 3);

    const id = String(raw.id || `tr-${ytId}`).slice(0, 128);
    const title = String(raw.title || 'Untitled').trim().slice(0, 120) || 'Untitled';
    const artistName = String(raw.artistName || raw.artist || 'Unknown Artist').trim().slice(0, 80) || 'Unknown Artist';
    const duration = Math.max(1, Math.min(7200, Math.round(Number(raw.duration) || 180)));
    const note = String(raw.note || '').trim().slice(0, 300);
    const tier = resolveTrackTier(raw, origin);
    const viewCount = (raw.viewCount != null && Number.isFinite(Number(raw.viewCount)))
      ? Math.max(0, Math.floor(Number(raw.viewCount)))
      : null;
    const subscriberCount = (raw.subscriberCount != null && Number.isFinite(Number(raw.subscriberCount)))
      ? Math.max(0, Math.floor(Number(raw.subscriberCount)))
      : null;
    const publishedAt = raw.publishedAt ? String(raw.publishedAt) : null;
    const isPublic = raw.isPublic !== false && raw.visibility !== 'private' && raw.status !== 'draft';

    return {
      id,
      youtubeId: ytId,
      youtubeUrl: `https://www.youtube.com/watch?v=${ytId}`,
      title,
      artistName,
      artist: artistName,
      duration,
      genres: derivedGenres,
      moods: derivedMoods,
      tags,
      genre: tags.join(' / '),
      note,
      origin,
      originLabel: ORIGIN_LABELS[origin] || '世界の良曲',
      tier,
      isPublic,
      viewCount,
      subscriberCount,
      publishedAt,
      region: raw.region ? String(raw.region).trim() : (origin === 'creator' ? 'JP' : ''),
      era: raw.era ? String(raw.era).trim() : (origin === 'creator' ? '2020s' : ''),
      silhouetteHint: raw.silhouetteHint || 'wave',
      boosted: !!raw.boosted,
      bins: Array.isArray(raw.bins) ? raw.bins : null
    };
  }

  function mergeCandidatePool(catalogTracks, firestoreTracks, discoverTracks) {
    const byYoutubeId = new Map();

    // 1) まずカタログ曲を追加（tier未付与は famous/hidden_gem に自動マッピング）
    (Array.isArray(catalogTracks) ? catalogTracks : []).forEach((item) => {
      const norm = normalizeTrack(item, 'global');
      if (!norm) return;
      if (!byYoutubeId.has(norm.youtubeId)) {
        byYoutubeId.set(norm.youtubeId, norm);
      }
    });

    // 2) /api/discover 動的発掘曲を統合（既存カタログ曲と一致した場合は再生数・登録者数・tierのみ補完）
    (Array.isArray(discoverTracks) ? discoverTracks : []).forEach((item) => {
      const norm = normalizeTrack(item, item && item.tier === 'famous' ? 'famous' : 'global');
      if (!norm) return;
      if (byYoutubeId.has(norm.youtubeId)) {
        const prev = byYoutubeId.get(norm.youtubeId);
        if (prev.viewCount == null && norm.viewCount != null) prev.viewCount = norm.viewCount;
        if (prev.subscriberCount == null && norm.subscriberCount != null) prev.subscriberCount = norm.subscriberCount;
        if (!prev.publishedAt && norm.publishedAt) prev.publishedAt = norm.publishedAt;
        if (norm.tier) prev.tier = norm.tier;
      } else {
        byYoutubeId.set(norm.youtubeId, norm);
      }
    });

    // 3) Firestore クリエイター曲を優先上書き（非公開・下書きは確実に除外、同一 youtubeId 重複排除）
    (Array.isArray(firestoreTracks) ? firestoreTracks : []).forEach((item) => {
      const norm = normalizeTrack(item, 'creator');
      if (!norm || norm.isPublic === false) return;
      byYoutubeId.set(norm.youtubeId, norm);
    });

    return Array.from(byYoutubeId.values()).filter((t) => t && t.isPublic !== false);
  }

  /* ---- 共通スコアヘルパー ---- */
  function getInfluenceMultiplier(influence) {
    if (influence === 'subtle' || influence === 'mild') return 0.65;
    if (influence === 'strong') return 1.45;
    return 1.0;
  }

  function getArtistKey(track) {
    return String((track && (track.artistName || track.artist)) || '').trim().toLowerCase();
  }

  function getPrimaryGenre(track) {
    if (!track) return '';
    if (Array.isArray(track.genres) && track.genres.length > 0) return track.genres[0];
    if (Array.isArray(track.tags) && track.tags.length > 0) return track.tags[0];
    return '';
  }

  function computeTagAffinity(track, profile) {
    let sum = 0;
    let bestTag = '';
    let bestWeight = 0;
    const tags = Array.isArray(track.tags) ? track.tags : [];
    tags.forEach((tg) => {
      const w = (profile && profile.tagWeights && profile.tagWeights[tg]) || 0;
      if (w > 0) {
        sum += w;
        if (w > bestWeight) {
          bestWeight = w;
          bestTag = tg;
        }
      }
    });
    return { sum, bestTag };
  }

  /* ---- dislike 類似度評価（完全一致 / 同一アーティスト / 高類似 / 中類似） ---- */
  function evaluateDislikeRelation(track, profile) {
    if (!track || !profile) {
      return { level: 'none', maxShared: 0, maxJaccard: 0, sharedTags: [] };
    }
    const tid = String(track.id || '');
    const ytid = String(track.youtubeId || '');
    if ((profile.dislikedIds && profile.dislikedIds.has(tid))
        || (profile.dislikedYtIds && profile.dislikedYtIds.has(ytid))) {
      return { level: 'exact', maxShared: 99, maxJaccard: 1, sharedTags: [] };
    }

    const ak = getArtistKey(track);
    if (ak && profile.dislikedArtists && profile.dislikedArtists.has(ak)) {
      return { level: 'same_artist', maxShared: 99, maxJaccard: 1, sharedTags: [] };
    }

    const items = Array.isArray(profile.dislikedItems) ? profile.dislikedItems : [];
    if (items.length === 0) {
      return { level: 'none', maxShared: 0, maxJaccard: 0, sharedTags: [] };
    }

    const trackTags = new Set(extractTagsFromItem(track));
    if (trackTags.size === 0) {
      return { level: 'none', maxShared: 0, maxJaccard: 0, sharedTags: [] };
    }

    let maxShared = 0;
    let maxJaccard = 0;
    let sharedSet = new Set();

    items.forEach((d) => {
      if (!d || !d.tagSet || d.tagSet.size === 0) return;
      let inter = 0;
      const curShared = [];
      trackTags.forEach((tg) => {
        if (d.tagSet.has(tg)) {
          inter += 1;
          curShared.push(tg);
        }
      });
      const union = trackTags.size + d.tagSet.size - inter;
      const jacc = union > 0 ? inter / union : 0;
      if (inter > maxShared) maxShared = inter;
      if (jacc > maxJaccard) maxJaccard = jacc;
      curShared.forEach((tg) => sharedSet.add(tg));
    });

    if (maxShared >= 2 || maxJaccard >= 0.50) {
      return { level: 'high_sim', maxShared, maxJaccard, sharedTags: Array.from(sharedSet) };
    }
    if (maxShared === 1) {
      return { level: 'mid_sim', maxShared, maxJaccard, sharedTags: Array.from(sharedSet) };
    }
    return { level: 'none', maxShared: 0, maxJaccard: 0, sharedTags: [] };
  }

  function isWithinDurationLimit(track) {
    if (!track) return false;
    const dur = Number(track.duration);
    if (!Number.isFinite(dur) || dur <= 0) return true;
    return dur <= MAX_DURATION_SEC;
  }

  // 曲尺フィルタ：まず 90〜360秒を優先、不足時のみ90秒未満へ緩和（360秒超は通常選出しない）
  // 360秒以下そのものが minRequired 未満で停止する恐れがある場合のみ安全退避
  function filterPoolByDuration(candidates, minRequired) {
    const need = Math.max(1, minRequired || 1);
    const list = Array.isArray(candidates) ? candidates : [];
    const withinMax = list.filter((t) => isWithinDurationLimit(t));
    const overMaxCount = list.length - withinMax.length;

    const preferred = withinMax.filter((t) => (Number(t.duration) || 180) >= MIN_RECOMMENDED_DURATION_SEC);
    if (preferred.length >= need) {
      return { pool: preferred, overMaxCount, relaxedMin: false, emergencyFallback: false };
    }
    if (withinMax.length >= need) {
      return { pool: withinMax, overMaxCount, relaxedMin: true, emergencyFallback: false };
    }
    return { pool: list, overMaxCount, relaxedMin: true, emergencyFallback: true };
  }

  // 段階的フィルタ（exactは絶対に緩和しない）
  // Tier 0: exact + same_artist + high_sim を除外
  // Tier 1: (mid_sim減点を緩めるだけで対象はTier0と同じ)
  // Tier 2: high_sim 除外を解除（exact + same_artist は除外維持）
  // Tier 3: same_artist 除外も解除（exact のみ厳格除外維持）
  function filterPoolByDislikeTier(candidates, profile, minRequired) {
    const exactExcluded = [];
    const sameArtistExcluded = [];
    const highSimExcluded = [];
    const midSimCandidates = [];
    const cleanCandidates = [];

    candidates.forEach((t) => {
      const rel = evaluateDislikeRelation(t, profile);
      if (rel.level === 'exact') exactExcluded.push(t);
      else if (rel.level === 'same_artist') sameArtistExcluded.push(t);
      else if (rel.level === 'high_sim') highSimExcluded.push(t);
      else if (rel.level === 'mid_sim') midSimCandidates.push(t);
      else cleanCandidates.push(t);
    });

    const need = Math.max(1, minRequired || 1);
    const tier0 = cleanCandidates.concat(midSimCandidates);
    let selected = tier0;
    let relaxedTier = 0;

    if (cleanCandidates.length < need && tier0.length >= need) {
      selected = tier0;
      relaxedTier = 1; // 中類似の減点を緩める
    } else if (tier0.length < need) {
      const tier2 = tier0.concat(highSimExcluded);
      if (tier2.length >= need) {
        selected = tier2;
        relaxedTier = 2; // 高類似除外を解除
      } else {
        selected = tier2.concat(sameArtistExcluded);
        relaxedTier = 3; // 同一アーティスト除外も解除（exact本人は絶対除外維持）
      }
    }

    return {
      pool: selected,
      relaxedTier,
      stats: {
        exactExcluded: exactExcluded.length,
        sameArtistExcluded: sameArtistExcluded.length,
        highSimExcluded: highSimExcluded.length,
        midSimCount: midSimCandidates.length,
        skippedTotal: exactExcluded.length + sameArtistExcluded.length + highSimExcluded.length
      }
    };
  }

  function computeCommonPenalties(track, profile, chosenTracks, relaxedTier) {
    let penalty = 0;
    const tier = Number(relaxedTier) || 0;
    if (profile) {
      const rel = evaluateDislikeRelation(track, profile);
      if (rel.level === 'exact') {
        penalty += 500;
      } else if (rel.level === 'same_artist') {
        penalty += (tier >= 3 ? 25 : 140);
      } else if (rel.level === 'high_sim') {
        penalty += (tier >= 2 ? 18 : 90);
      } else if (rel.level === 'mid_sim') {
        // ユーザーが刻印/liked_quietで高く評価したタグが1つ偶然被っただけなら全滅しないよう控えめ配慮
        const sharedTag = rel.sharedTags[0];
        const strongPos = sharedTag && profile.positiveTagWeights && (profile.positiveTagWeights[sharedTag] || 0) >= 3.0;
        if (tier >= 1) {
          penalty += strongPos ? 3.5 : 6.0;
        } else {
          penalty += strongPos ? 7.5 : 14.5;
        }
      }

      if (profile.recent14Ids.has(track.id) || profile.recent14YtIds.has(track.youtubeId)) {
        penalty += 50;
      }
      const ak = getArtistKey(track);
      const stampedCount = (ak && profile.stampedArtists[ak]) || 0;
      if (stampedCount > 0) {
        penalty += Math.min(10, 4.0 + stampedCount * 1.5);
      }
    }

    const myArtist = getArtistKey(track);
    const myGenre = getPrimaryGenre(track);
    (chosenTracks || []).forEach((ct) => {
      if (!ct) return;
      if (ct.youtubeId === track.youtubeId || ct.id === track.id) {
        penalty += 1000;
      }
      if (myArtist && getArtistKey(ct) === myArtist) {
        penalty += 35;
      }
      if (myGenre && getPrimaryGenre(ct) === myGenre) {
        penalty += 4.5;
      }
    });

    return penalty;
  }

  function pickWeightedTopK(scoredList, rng, topK) {
    if (!scoredList || scoredList.length === 0) return null;
    const sorted = scoredList.slice().sort((a, b) => b.score - a.score);
    const slice = sorted.slice(0, Math.min(topK || 6, sorted.length));
    const minScore = slice[slice.length - 1].score;
    const weights = slice.map((item) => Math.max(0.25, (item.score - minScore) + 1.4));
    const total = weights.reduce((acc, w) => acc + w, 0);
    let r = rng() * total;
    for (let i = 0; i < slice.length; i++) {
      r -= weights[i];
      if (r <= 0) return slice[i];
    }
    return slice[0];
  }

  function scoreForSlot(slotIdx, track, profile, chosenTracks, influenceMult, rng, hasCreatorPool, relaxedTier, targetTier, hasTargetCandidates) {
    const commonPenalty = computeCommonPenalties(track, profile, chosenTracks, relaxedTier);
    const aff = computeTagAffinity(track, profile);
    const jitter = rng() * 1.2;
    let score = jitter - commonPenalty;
    let reason = '';

    // 案2：段階移行ターゲットティア一致ボーナス（枯渇時は隣接ティアへ穏やかにフォールバック）
    if (targetTier) {
      if (matchesTargetTier(track, targetTier)) {
        score += 11.5;
        if (targetTier === 'minor_or_creator' && track.origin === 'creator' && hasCreatorPool) {
          score += track.boosted ? 4.2 : 2.6;
        }
      } else if (!hasTargetCandidates && isAdjacentTier(track, targetTier)) {
        score += 5.5;
      } else {
        score -= 4.0;
      }
    }

    // ※聞く前のネタバレ防止のため、recommendReason には「有名・名曲・マイナー・原石」等を一切含めない
    if (slotIdx === 0) {
      // メイン枠（共鳴枠）：好み一致重視
      if (profile && profile.hasPreferences) {
        score += aff.sum * 2.4 * influenceMult;
        if (track.origin === 'creator' && track.boosted) score += 1.6;
        reason = aff.bestTag
          ? `あなたの好きな「${aff.bestTag}」に共鳴する一曲`
          : '今夜の軸に選んだメインセレクト';
      } else {
        reason = '今夜の入り口に選んだ一曲';
      }
    } else if (slotIdx === 1) {
      // サブ枠（拡張枠）：好みの輪郭を広げるセレクト
      if (profile && profile.hasPreferences) {
        score += Math.min(8, aff.sum * 1.5) * influenceMult;
      }
      if (track.origin === 'creator' && track.boosted) score += 2.2;
      reason = aff.bestTag
        ? `「${aff.bestTag}」の感性から輪郭を広げる一曲`
        : '今夜の聴き方を広げるサブセレクト';
    } else {
      // スパイス枠（越境枠）：未開拓タグ・別地域・別年代を優先
      const trackTags = Array.isArray(track.tags) ? track.tags : [];
      const unexploredHits = profile && profile.unexploredTags
        ? trackTags.filter((tg) => profile.unexploredTags.has(tg))
        : [];

      score += unexploredHits.length * 4.8;
      if (track.region && track.region !== 'JP') score += 2.8;
      if (profile && track.region && !profile.exploredRegions.has(track.region)) score += 2.4;
      if (profile && track.era && !profile.exploredEras.has(track.era)) score += 1.5;

      // 既知タグへの偏りすぎを軽く抑える
      if (profile && profile.hasPreferences && aff.sum > 0 && unexploredHits.length === 0) {
        score -= 2.2;
      }

      if (unexploredHits.length > 0) {
        reason = `まだ未開拓の「${unexploredHits[0]}」への越境セレクト`;
      } else if (track.region && track.region !== 'JP') {
        const rName = REGION_LABELS[track.region] || track.region;
        reason = `${rName}のサウンドへ越境するスパイス枠`;
      } else {
        reason = '普段の聴き方を広げる未知のスパイス枠';
      }
    }

    return { track, score, reason };
  }

  /* ---- 3. 3通選出 ＆ 予備候補生成 ---- */
  function pickDailyThree(options) {
    const opts = options || {};
    const pool = Array.isArray(opts.pool) ? opts.pool : [];
    const profile = opts.profile || buildPreferenceProfile([], []);
    const dateKey = opts.dateKey || getDeliveryDateKey();
    const rerollNonce = Number(opts.rerollNonce) || 0;
    const influenceMult = getInfluenceMultiplier(opts.influence || 'balanced');

    const excludedIds = new Set(opts.excludeIds ? Array.from(opts.excludeIds) : []);
    const excludedYtIds = new Set(opts.excludeYtIds ? Array.from(opts.excludeYtIds) : []);
    if (profile && profile.dislikedIds) {
      profile.dislikedIds.forEach((id) => excludedIds.add(id));
    }
    if (profile && profile.dislikedYtIds) {
      profile.dislikedYtIds.forEach((yt) => excludedYtIds.add(yt));
    }

    // まず再生エラー除外と完全一致dislikeを除外
    const nonExactPool = pool.filter((t) => {
      if (!t || !t.youtubeId || t.isPublic === false) return false;
      if (excludedIds.has(t.id) || excludedYtIds.has(t.youtubeId)) return false;
      return true;
    });

    // 全枠 6分（360秒）以下・推奨90秒以上フィルタ（カタログ本体は削除せず選出段で制御）
    const durFiltered = filterPoolByDuration(nonExactPool, 3);
    const durationSafePool = durFiltered.pool;

    // dislike類似曲（同一アーティスト・高類似）を段階的フィルタで強く除外（main/sub/spice/fallback全共通）
    const filtered = filterPoolByDislikeTier(durationSafePool, profile, 3);
    const workingPool = filtered.pool.length >= 1 ? filtered.pool : durationSafePool;
    const relaxedTier = filtered.relaxedTier;
    const hasCreatorPool = workingPool.some((t) => t.origin === 'creator' && !profile.recent14YtIds.has(t.youtubeId));

    // 案2：カード枚数に応じた段階移行フェーズ＆ターゲットティア配分
    const phase = getDiscoveryPhase(profile && profile.cardCount);
    const slotTargets = pickPhaseSlotTargets(phase, dateKey, rerollNonce);
    const tierCounts = {
      famous: workingPool.filter((t) => t.tier === 'famous').length,
      hidden_gem: workingPool.filter((t) => t.tier === 'hidden_gem').length,
      minor: workingPool.filter((t) => t.tier === 'minor' && t.origin !== 'creator').length,
      creator: workingPool.filter((t) => t.origin === 'creator').length
    };

    const chosen = [];
    const slotScoredLists = [[], [], []];

    for (let slotIdx = 0; slotIdx < 3; slotIdx++) {
      const rng = createRng(`yugen|${dateKey}|nonce:${rerollNonce}|slot:${slotIdx}`);
      const targetTier = slotTargets[slotIdx];
      const remaining = workingPool.filter((t) => !chosen.some((c) => c.youtubeId === t.youtubeId || c.id === t.id));
      const hasTargetCandidates = remaining.some((t) => matchesTargetTier(t, targetTier));
      const scored = remaining.map((t) =>
        scoreForSlot(slotIdx, t, profile, chosen, influenceMult, rng, hasCreatorPool, relaxedTier, targetTier, hasTargetCandidates)
      );

      slotScoredLists[slotIdx] = scored.slice().sort((a, b) => b.score - a.score);

      const picked = pickWeightedTopK(scored, rng, 6);
      if (picked && picked.track) {
        const def = SLOT_DEFS[slotIdx];
        chosen.push(Object.assign({}, picked.track, {
          slot: def.slot,
          slotSub: def.slotSub,
          icon: def.icon,
          originLabel: ORIGIN_LABELS[picked.track.origin] || '世界の良曲',
          recommendReason: picked.reason
        }));
      }
    }

    const chosenYtSet = new Set(chosen.map((c) => c.youtubeId));
    const fallbackCandidates = {};

    SLOT_DEFS.forEach((def, slotIdx) => {
      fallbackCandidates[def.slot] = slotScoredLists[slotIdx]
        .filter((item) => item.track && !chosenYtSet.has(item.track.youtubeId))
        .slice(0, 8)
        .map((item) => Object.assign({}, item.track, {
          slot: def.slot,
          slotSub: def.slotSub,
          icon: def.icon,
          originLabel: ORIGIN_LABELS[item.track.origin] || '世界の良曲',
          recommendReason: item.reason
        }));
    });

    const exactCount = (profile && profile.dislikedYtIds) ? profile.dislikedYtIds.size : 0;
    const dislikeStats = {
      exactExcluded: exactCount,
      sameArtistExcluded: filtered.stats.sameArtistExcluded,
      highSimExcluded: filtered.stats.highSimExcluded,
      midSimPenalized: filtered.stats.midSimCount,
      skippedTotal: exactCount + filtered.stats.sameArtistExcluded + filtered.stats.highSimExcluded,
      durationExcluded: durFiltered.overMaxCount,
      relaxedTier
    };

    return {
      tracks: chosen,
      fallbackCandidates,
      dislikeStats,
      phaseMeta: {
        key: phase.key,
        label: phase.label,
        desc: phase.desc,
        targets: slotTargets,
        tierCounts
      },
      dateKey,
      rerollNonce
    };
  }

  /* ---- 4. ボーナス枠「秘密の1通」選出 ＆ 予備候補生成 ---- */
  function pickBonusTrack(options) {
    const opts = options || {};
    const pool = Array.isArray(opts.pool) ? opts.pool : [];
    const profile = opts.profile || buildPreferenceProfile([], []);
    const dateKey = opts.dateKey || getDeliveryDateKey();
    const rerollNonce = Number(opts.rerollNonce) || 0;
    const unlockReason = opts.unlockReason || 'complete3';
    const influenceMult = getInfluenceMultiplier(opts.influence || 'balanced');
    const regularThree = Array.isArray(opts.regularThree) ? opts.regularThree : [];

    const hardExcludeIds = new Set(opts.excludeIds ? Array.from(opts.excludeIds) : []);
    const hardExcludeYtIds = new Set(opts.excludeYtIds ? Array.from(opts.excludeYtIds) : []);
    const regularArtists = new Set();

    regularThree.forEach((t) => {
      if (!t) return;
      if (t.id) hardExcludeIds.add(String(t.id));
      if (t.youtubeId) hardExcludeYtIds.add(String(t.youtubeId));
      const ak = getArtistKey(t);
      if (ak) regularArtists.add(ak);
    });

    if (profile && profile.dislikedIds) {
      profile.dislikedIds.forEach((id) => hardExcludeIds.add(id));
    }
    if (profile && profile.dislikedYtIds) {
      profile.dislikedYtIds.forEach((yt) => hardExcludeYtIds.add(yt));
    }

    // 厳格除外（非公開・通常3曲・完全一致dislike・再生エラー）
    const nonHardExcluded = pool.filter((t) => {
      if (!t || !t.youtubeId || t.isPublic === false) return false;
      if (hardExcludeIds.has(String(t.id)) || hardExcludeYtIds.has(String(t.youtubeId))) return false;
      return true;
    });

    // ボーナス枠＆予備候補にも 6分（360秒）以下フィルタを同一適用
    const durFiltered = filterPoolByDuration(nonHardExcluded, 1);
    const durationSafePool = durFiltered.pool;

    // dislike類似曲（同一アーティスト・高類似）の段階的除外をボーナス枠＆予備候補にも同一適用
    const simFiltered = filterPoolByDislikeTier(durationSafePool, profile, 1);
    const simSafePool = simFiltered.pool.length > 0 ? simFiltered.pool : durationSafePool;
    const bonusRelaxedTier = simFiltered.relaxedTier;

    // まず直近14日既聴も除外し、枯渇した場合のみ直近14日ルールを段階的に緩和（今夜の3曲とdislikeは維持）
    const freshCandidates = simSafePool.filter((t) => {
      if (!profile) return true;
      if (profile.recent14Ids && profile.recent14Ids.has(String(t.id))) return false;
      if (profile.recent14YtIds && profile.recent14YtIds.has(String(t.youtubeId))) return false;
      return true;
    });

    const candidateList = freshCandidates.length > 0 ? freshCandidates : simSafePool;
    if (candidateList.length === 0) {
      return { track: null, bonusFallbackCandidates: [], dateKey };
    }

    const rng = createRng(`yugen|${dateKey}:bonus|nonce:${rerollNonce}`);
    const reasonText = unlockReason === 'share'
      ? 'シェアへの感謝を込めた、今夜限りのアンコール'
      : '今夜の3通を聴き切ったあなたへ贈る、秘密の1通';

    const scored = candidateList.map((track) => {
      const aff = computeTagAffinity(track, profile);
      const ak = getArtistKey(track);
      const rel = evaluateDislikeRelation(track, profile);
      const unexploredHits = (profile && profile.unexploredTags && Array.isArray(track.tags))
        ? track.tags.filter((tg) => profile.unexploredTags.has(tg))
        : [];

      let score = rng() * 1.3;

      // 未再生クリエイター登録曲を最優先（boosted加点）、少ない場合は好み一致の global / famous を選出
      if (track.origin === 'creator') {
        score += 11.0;
        if (track.boosted) score += 4.2;
      } else if (track.origin === 'global') {
        score += 5.4;
      } else {
        score += 3.4;
      }

      if (profile && profile.hasPreferences) {
        score += aff.sum * 2.0 * influenceMult;
      }
      score += Math.min(4.4, unexploredHits.length * 2.2);

      if (ak && regularArtists.has(ak)) score -= 20;
      if (rel.level === 'same_artist') score -= (bonusRelaxedTier >= 3 ? 25 : 140);
      else if (rel.level === 'high_sim') score -= (bonusRelaxedTier >= 2 ? 18 : 90);
      else if (rel.level === 'mid_sim') {
        const sharedTag = rel.sharedTags[0];
        const strongPos = sharedTag && profile.positiveTagWeights && (profile.positiveTagWeights[sharedTag] || 0) >= 3.0;
        score -= (bonusRelaxedTier >= 1 ? (strongPos ? 3.5 : 6.0) : (strongPos ? 7.5 : 14.5));
      }
      if (profile && ak && profile.stampedArtists && profile.stampedArtists[ak]) {
        score -= Math.min(8, 3.0 + profile.stampedArtists[ak]);
      }

      return { track, score };
    }).sort((a, b) => b.score - a.score);

    const decorateBonus = (t) => Object.assign({}, t, {
      slot: 'bonus',
      slotLabel: '秘密の1通',
      slotSub: '今夜限りのアンコール',
      icon: '✧',
      originLabel: ORIGIN_LABELS[t.origin] || '世界の良曲',
      recommendReason: reasonText
    });

    const picked = pickWeightedTopK(scored, rng, 5);
    const bonusTrack = picked && picked.track ? decorateBonus(picked.track) : null;
    const bonusFallbackCandidates = scored
      .filter((item) => item.track && (!bonusTrack || item.track.youtubeId !== bonusTrack.youtubeId))
      .slice(0, 8)
      .map((item) => decorateBonus(item.track));

    return {
      track: bonusTrack,
      bonusFallbackCandidates,
      dateKey
    };
  }

  window.YugenRecommender = {
    GENRE_TAGS,
    MOOD_TAGS,
    ORIGIN_LABELS,
    SLOT_DEFS,
    PHASE_DEFS,
    MAX_DURATION_SEC,
    MIN_RECOMMENDED_DURATION_SEC,
    isWithinDurationLimit,
    getDeliveryDateKey,
    getDiscoveryPhase,
    buildPreferenceProfile,
    mergeCandidatePool,
    pickDailyThree,
    pickBonusTrack,
    evaluateDislikeRelation
  };
})();
