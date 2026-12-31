/* =========================================================
   有限ミュージック — YouTube Data API v3 動的発掘エンドポイント (v29)
   GET /api/discover?bucket=YYYY-MM-DD-0
   - process.env.YOUTUBE_API_KEY はサーバー側のみで参照
   - 未設定・クォータ超過・例外時は HTTP 200 fallback 返却で安全退避
   ========================================================= */

const GENRE_TAGS = [
  'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
];
const MOOD_TAGS = [
  '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
];

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

// ノイズ除外パターン（カバー・耐久・作業用・カラオケ・リアクション等を排除）
const NOISE_RE = /(?:cover|歌ってみた|弾いてみた|演奏してみた|叩いてみた|踊ってみた|作業用|耐久|メドレー|medley|karaoke|カラオケ|nightcore|slowed|reverb|reaction|リアクション|1時間|2時間|3時間|1\s*hours?|2\s*hours?|10\s*hours?|bgm集|sleep\s*music|study\s*music|full\s*album|フルアルバム|playlist|プレイリスト|live\s*stream|ライブ配信|ピアノアレンジ|piano\s*ver|instrumental\s*cover|off\s*vocal|オフボーカル)/i;

// ジャンル・言語圏・尺バランスを広く巡回する日次検索レシピ
const QUERY_RECIPES = [
  // インディーズ・原石寄り（短〜中尺）
  { q: 'インディーズ バンド MV 公式', lang: 'ja', region: 'JP', dur: 'short', genres: ['Rock', 'J-Pop'], moods: ['疾走感', '切ない'] },
  { q: 'indie electronic bedroom pop official audio', lang: 'en', region: 'US', dur: 'short', genres: ['Electronic', 'Lo-Fi'], moods: ['深夜', '中毒性'] },
  { q: '邦ロック 新人 バンド Music Video', lang: 'ja', region: 'JP', dur: 'medium', genres: ['Rock', 'J-Pop'], moods: ['切ない', '疾走感'] },
  { q: 'lo-fi chillhop beat tape official', lang: 'en', region: 'US', dur: 'short', genres: ['Lo-Fi', 'Electronic'], moods: ['深夜', '癒やし'] },
  { q: 'ambient modular synth experimental official', lang: 'en', region: 'UK', dur: 'medium', genres: ['Ambient', 'Experimental'], moods: ['深夜', '壮大'] },
  { q: 'アコースティック シンガーソングライター 公式 MV', lang: 'ja', region: 'JP', dur: 'medium', genres: ['Acoustic', 'J-Pop'], moods: ['癒やし', '切ない'] },
  { q: 'korean indie r&b dream pop official mv', lang: 'ko', region: 'KR', dur: 'short', genres: ['Lo-Fi', 'Electronic'], moods: ['深夜', '切ない'] },
  { q: 'french electro synthpop indie official video', lang: 'fr', region: 'FR', dur: 'short', genres: ['Electronic', 'IDM'], moods: ['中毒性', '疾走感'] },
  { q: 'idm breakbeat glitch electronic official', lang: 'en', region: 'UK', dur: 'medium', genres: ['IDM', 'Experimental'], moods: ['中毒性', '深夜'] },
  { q: 'brazilian mpb indie acoustic official', lang: 'pt', region: 'BR', dur: 'short', genres: ['Acoustic', 'Lo-Fi'], moods: ['癒やし', '深夜'] },
  { q: 'nordic post rock ambient official video', lang: 'en', region: 'IS', dur: 'medium', genres: ['Ambient', 'Rock'], moods: ['壮大', '切ない'] },
  { q: 'エレクトロニカ 日本語 インディーズ MV', lang: 'ja', region: 'JP', dur: 'short', genres: ['Electronic', 'Ambient'], moods: ['深夜', '癒やし'] },
  // 世界の良曲・王道名曲バランス枠
  { q: 'city pop japanese official music video', lang: 'ja', region: 'JP', dur: 'medium', genres: ['J-Pop', 'Electronic'], moods: ['深夜', '中毒性'] },
  { q: 'alternative rock shoegaze official music video', lang: 'en', region: 'UK', dur: 'short', genres: ['Rock', 'Experimental'], moods: ['切ない', '壮大'] },
  { q: 'acoustic folk indie singer official video', lang: 'en', region: 'CA', dur: 'short', genres: ['Acoustic', 'Ambient'], moods: ['癒やし', '切ない'] },
  { q: 'synthwave electronic official music video', lang: 'en', region: 'US', dur: 'short', genres: ['Electronic', 'IDM'], moods: ['疾走感', '深夜'] },
  { q: 'experimental jazz electronic official audio', lang: 'en', region: 'UK', dur: 'medium', genres: ['Experimental', 'IDM'], moods: ['中毒性', '深夜'] },
  { q: 'j-pop official music video', lang: 'ja', region: 'JP', dur: 'short', genres: ['J-Pop', 'Rock'], moods: ['疾走感', '切ない'] }
];

const VIBE_NOTES = {
  'Electronic': '電子音の質感とリズムの輪郭が心地よく広がる一曲。',
  'Rock': 'ギターとビートの推進力が胸の奥に響くサウンド。',
  'Lo-Fi': '肩の力を抜いて浸れる、柔らかな質感のグルーヴ。',
  'Ambient': '空間の広がりと静かな余韻に身を委ねたくなる音像。',
  'Acoustic': '生楽器のぬくもりと繊細な息遣いが伝わる楽曲。',
  'Experimental': '予想を裏切る音の構造と新鮮な手触りが魅力の一曲。',
  'J-Pop': 'メロディの抑揚と言葉の響きがすっと心に残る一曲。',
  'IDM': '緻密に組み上げられたビートと浮遊感がクセになるサウンド。'
};

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getDefaultBucket() {
  const shifted = new Date(Date.now() - 12 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}-0`;
}

function parseIsoDurationSec(iso) {
  if (!iso || typeof iso !== 'string') return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const sec = Number(m[3] || 0);
  return h * 3600 + min * 60 + sec;
}

function cleanArtistName(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/\s*-\s*Topic$/i, '');
  s = s.replace(/\s*(?:Official\s*Channel|Official\s*Artist\s*Channel|Official\s*YouTube|Official|VEVO|公式チャンネル|公式)$/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  return (s || 'Unknown Artist').slice(0, 80);
}

function cleanTitle(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  s = s.replace(/\s+/g, ' ').trim();
  return (s || 'Untitled').slice(0, 120);
}

function inferTags(recipe, title, description) {
  const hay = `${title || ''} ${(description || '').slice(0, 260)}`.toLowerCase();
  const genres = new Set((recipe && recipe.genres) ? recipe.genres : []);
  const moods = new Set((recipe && recipe.moods) ? recipe.moods : []);

  const genreMatchers = [
    ['Electronic', /(electronic|synth|electro|house|techno|dubstep|dnb|drum.?n.?bass|エレクトロ)/],
    ['Rock', /(rock|punk|shoegaze|post.?rock|guitar|band|ロック|バンド)/],
    ['Lo-Fi', /(lo-?fi|chillhop|chill|bedroom|ローファイ)/],
    ['Ambient', /(ambient|drone|soundscape|downtempo|アンビエント)/],
    ['Acoustic', /(acoustic|folk|unplugged|singer.?songwriter|アコースティック|弾き語り)/],
    ['Experimental', /(experimental|avant|noise|art.?pop|エクスペリメンタル|実験)/],
    ['J-Pop', /(j-?pop|city\s*pop|邦楽|シティポップ)/],
    ['IDM', /(idm|glitch|breakbeat|microsound|modular)/]
  ];
  const moodMatchers = [
    ['深夜', /(night|midnight|late|moon|dark|深夜|夜|真夜中)/],
    ['疾走感', /(run|fast|drive|speed|rush|疾走|ドライブ|爽快)/],
    ['癒やし', /(calm|warm|heal|gentle|soft|relax|癒|穏やか)/],
    ['切ない', /(sad|melanchol|nostalg|blue|cry|切な|儚|哀愁)/],
    ['中毒性', /(groove|funk|hook|loop|addict|中毒|クセ)/],
    ['壮大', /(epic|cinema|orchestra|vast|sky|壮大|宇宙)/]
  ];

  genreMatchers.forEach(([tag, re]) => {
    if (re.test(hay)) genres.add(tag);
  });
  moodMatchers.forEach(([tag, re]) => {
    if (re.test(hay)) moods.add(tag);
  });

  const validGenres = Array.from(genres).filter((g) => GENRE_TAGS.includes(g)).slice(0, 2);
  const validMoods = Array.from(moods).filter((m) => MOOD_TAGS.includes(m)).slice(0, 2);

  if (validGenres.length === 0) validGenres.push('Electronic');
  const tags = [];
  if (validGenres[0]) tags.push(validGenres[0]);
  if (validMoods[0]) tags.push(validMoods[0]);
  if (validGenres[1] && tags.length < 3) tags.push(validGenres[1]);
  else if (validMoods[1] && tags.length < 3) tags.push(validMoods[1]);

  return {
    genres: validGenres.slice(0, 3),
    moods: validMoods.slice(0, 3),
    tags: tags.slice(0, 3)
  };
}

function classifyTier(viewCount, subscriberCount, subscriberKnown, publishedAt) {
  const pubMs = Date.parse(publishedAt || '');
  const publishedDays = Number.isFinite(pubMs) ? (Date.now() - pubMs) / 86400000 : 0;

  if (viewCount >= 5000000 || (subscriberKnown && subscriberCount >= 500000)) {
    return 'famous';
  }
  if (
    viewCount >= 500 &&
    viewCount < 100000 &&
    subscriberKnown &&
    subscriberCount < 30000 &&
    publishedDays >= 30
  ) {
    return 'minor';
  }
  return 'hidden_gem';
}

function buildAtmosphereNote(genres, moods) {
  const primaryGenre = (genres && genres[0]) || 'Electronic';
  const moodPart = (moods && moods[0]) ? `「${moods[0]}」の気配を帯びた、` : '';
  const base = VIBE_NOTES[primaryGenre] || '静かに耳を澄ませて味わいたい一曲。';
  return (moodPart + base).slice(0, 300);
}

function pickDailyRecipes(bucket) {
  const h = hashSeed(`yugen-discover|${bucket}`);
  // 1リクエストあたりの search.list は最大3回に厳格制限（short と medium を必ず混在）
  const shortRecipes = QUERY_RECIPES.filter((r) => r.dur === 'short');
  const medRecipes = QUERY_RECIPES.filter((r) => r.dur === 'medium');

  const r1 = shortRecipes[h % shortRecipes.length];
  const r2 = medRecipes[(h >>> 5) % medRecipes.length];
  const r3Pool = QUERY_RECIPES.filter((r) => r !== r1 && r !== r2);
  const r3 = r3Pool[(h >>> 11) % r3Pool.length];
  return [r1, r2, r3].filter(Boolean);
}

async function fetchJsonWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ tracks: [], source: 'fallback', reason: 'method_not_allowed' });
    return;
  }

  const rawBucket = (req.query && req.query.bucket) ? String(req.query.bucket) : '';
  const bucket = /^[A-Za-z0-9_-]{4,32}$/.test(rawBucket) ? rawBucket : getDefaultBucket();
  const apiKey = process.env.YOUTUBE_API_KEY;

  if (!apiKey) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      tracks: [],
      source: 'fallback',
      reason: 'missing_api_key',
      bucket
    });
    return;
  }

  try {
    const recipes = pickDailyRecipes(bucket);
    const searchMap = new Map(); // videoId -> recipe

    // 1. search.list（最大3回、short + medium を組み合わせ）
    const searchResults = await Promise.all(
      recipes.map((recipe) => {
        const params = new URLSearchParams({
          part: 'snippet',
          type: 'video',
          videoCategoryId: '10',
          videoEmbeddable: 'true',
          videoDuration: recipe.dur,
          safeSearch: 'moderate',
          maxResults: '20',
          q: recipe.q,
          key: apiKey
        });
        if (recipe.lang) params.set('relevanceLanguage', recipe.lang);
        return fetchJsonWithTimeout(
          `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
          7000
        ).then((out) => ({ recipe, out })).catch((err) => ({ recipe, error: err }));
      })
    );

    let quotaOrAuthFailed = false;
    searchResults.forEach(({ recipe, out }) => {
      if (!out || !out.ok || !out.data || !Array.isArray(out.data.items)) {
        if (out && (out.status === 403 || out.status === 429 || out.status === 400)) {
          quotaOrAuthFailed = true;
        }
        return;
      }
      out.data.items.forEach((item) => {
        const vid = item && item.id && item.id.videoId;
        if (vid && YT_ID_RE.test(vid) && !searchMap.has(vid)) {
          searchMap.set(vid, recipe);
        }
      });
    });

    const videoIds = Array.from(searchMap.keys()).slice(0, 50);
    if (videoIds.length === 0) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        tracks: [],
        source: 'fallback',
        reason: quotaOrAuthFailed ? 'youtube_api_quota_or_auth' : 'no_search_results',
        bucket
      });
      return;
    }

    // 2. videos.list（最大50件一括詳細取得）
    const vParams = new URLSearchParams({
      part: 'snippet,contentDetails,statistics,status',
      id: videoIds.join(','),
      maxResults: '50',
      key: apiKey
    });
    const vOut = await fetchJsonWithTimeout(
      `https://www.googleapis.com/youtube/v3/videos?${vParams.toString()}`,
      7000
    );

    if (!vOut.ok || !vOut.data || !Array.isArray(vOut.data.items)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        tracks: [],
        source: 'fallback',
        reason: `videos_api_http_${vOut.status || 0}`,
        bucket
      });
      return;
    }

    // 事前フィルタを通った動画のチャンネルIDを一括収集
    const preFiltered = [];
    const channelIds = new Set();

    vOut.data.items.forEach((v) => {
      if (!v || !YT_ID_RE.test(v.id)) return;
      const status = v.status || {};
      if (status.privacyStatus !== 'public' || status.embeddable !== true) return;

      const cd = v.contentDetails || {};
      const rr = cd.regionRestriction || null;
      if (rr) {
        if (Array.isArray(rr.blocked) && rr.blocked.includes('JP')) return;
        if (Array.isArray(rr.allowed) && rr.allowed.length > 0 && !rr.allowed.includes('JP')) return;
      }

      const duration = parseIsoDurationSec(cd.duration);
      if (!Number.isInteger(duration) || duration < 90 || duration > 360) return;

      const stats = v.statistics || {};
      const viewCount = Number(stats.viewCount);
      if (!Number.isFinite(viewCount) || viewCount < 500) return;

      const snippet = v.snippet || {};
      const title = cleanTitle(snippet.title);
      const descHead = String(snippet.description || '').slice(0, 260);
      if (NOISE_RE.test(title) || NOISE_RE.test(descHead)) return;

      const channelId = snippet.channelId ? String(snippet.channelId) : '';
      if (channelId) channelIds.add(channelId);
      preFiltered.push({ v, duration, viewCount: Math.floor(viewCount), title, descHead, channelId });
    });

    // 3. channels.list（最大50件一括登録者数取得）
    const channelMap = new Map();
    const chIdList = Array.from(channelIds).slice(0, 50);
    if (chIdList.length > 0) {
      const cParams = new URLSearchParams({
        part: 'statistics',
        id: chIdList.join(','),
        maxResults: '50',
        key: apiKey
      });
      const cOut = await fetchJsonWithTimeout(
        `https://www.googleapis.com/youtube/v3/channels?${cParams.toString()}`,
        7000
      ).catch(() => null);

      if (cOut && cOut.ok && cOut.data && Array.isArray(cOut.data.items)) {
        cOut.data.items.forEach((ch) => {
          if (ch && ch.id) {
            channelMap.set(ch.id, ch.statistics || {});
          }
        });
      }
    }

    // 4. ティア判定＆アプリ正規化スキーマ生成
    const counts = { total: 0, famous: 0, hidden_gem: 0, minor: 0 };
    const tracks = [];

    preFiltered.forEach(({ v, duration, viewCount, title, descHead, channelId }) => {
      const snippet = v.snippet || {};
      const recipe = searchMap.get(v.id) || {};
      const chStats = channelMap.get(channelId) || {};
      const hiddenSub = chStats.hiddenSubscriberCount === true;
      const rawSub = Number(chStats.subscriberCount);
      const subscriberKnown = !hiddenSub && chStats.subscriberCount != null && Number.isFinite(rawSub);
      const subscriberCount = subscriberKnown ? Math.floor(rawSub) : null;
      const publishedAt = snippet.publishedAt ? String(snippet.publishedAt) : null;

      const tier = classifyTier(viewCount, subscriberCount, subscriberKnown, publishedAt);
      const { genres, moods, tags } = inferTags(recipe, title, descHead);
      const artistName = cleanArtistName(snippet.channelTitle);
      const eraYear = publishedAt ? Number(publishedAt.slice(0, 4)) : 0;
      const era = (eraYear >= 1950 && eraYear <= 2099) ? `${Math.floor(eraYear / 10) * 10}s` : '';

      counts.total += 1;
      counts[tier] = (counts[tier] || 0) + 1;

      tracks.push({
        id: `yt-${v.id}`,
        youtubeId: v.id,
        youtubeUrl: `https://www.youtube.com/watch?v=${v.id}`,
        title,
        artistName,
        duration,
        genres,
        moods,
        tags,
        note: buildAtmosphereNote(genres, moods),
        origin: tier === 'famous' ? 'famous' : 'global',
        tier,
        viewCount,
        subscriberCount,
        publishedAt,
        region: recipe.region || '',
        era,
        silhouetteHint: tier === 'minor' ? 'build' : 'wave'
      });
    });

    if (tracks.length === 0) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        tracks: [],
        source: 'fallback',
        reason: 'all_filtered_out',
        bucket
      });
      return;
    }

    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=43200');
    res.status(200).json({
      tracks,
      source: 'youtube-api',
      bucket,
      fetchedAt: Date.now(),
      counts
    });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      tracks: [],
      source: 'fallback',
      reason: (err && err.name === 'AbortError') ? 'upstream_timeout' : 'unexpected_error',
      bucket
    });
  }
};
