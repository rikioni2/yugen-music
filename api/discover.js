/* =========================================================
   有限ミュージック — YouTube Data API v3 動的発掘エンドポイント (v31)
   GET /api/discover?bucket=YYYY-MM-DD-0
   - process.env.YOUTUBE_API_KEY はサーバー側のみで参照
   - 未設定・クォータ超過・例外時は HTTP 200 fallback (Cache-Control: no-store)
   - type beat / 販売ビート除外・同一チャンネル/アーティスト1曲制限・
     Artist - Title 解析・再アップ疑いの minor 誤判定緩和・タグ/note多様化
   ========================================================= */

const GENRE_TAGS = [
  'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
];
const MOOD_TAGS = [
  '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
];

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

// 基本ノイズ除外パターン（カバー・耐久・作業用・カラオケ・リアクション等）
const NOISE_RE = /(?:cover|歌ってみた|弾いてみた|演奏してみた|叩いてみた|踊ってみた|作業用|耐久|メドレー|medley|karaoke|カラオケ|nightcore|slowed|reverb|reaction|リアクション|1時間|2時間|3時間|1\s*hours?|2\s*hours?|10\s*hours?|bgm集|sleep\s*music|study\s*music|full\s*album|フルアルバム|playlist|プレイリスト|live\s*stream|ライブ配信|ピアノアレンジ|piano\s*ver|instrumental\s*cover|off\s*vocal|オフボーカル)/i;

// 販売ビート・type beat系ノイズ除外（単語境界を守り "Heartbeat" 等の曲名誤爆を防止）
const BEAT_NOISE_RE = /(?:\btype\s*beats?\b|\bfree\s+for\s+profit\b|\[\s*(?:free|sold|buy)\b|\(\s*(?:free|sold|buy)\b|\b(?:free\s+beats?|instrumentals?\s+beats?|royalty[\s-]*free|no\s+copyright|copyright\s+free|leasing|beat\s+store|beatstars|traktrain)\b)/i;
const PROD_BEAT_TRIGGER_RE = /\b(?:prod\.|produced\s+by)\b/i;
const STANDALONE_BEAT_WORD_RE = /\bbeats?\b/i;
// タイトルが「genre x genre ... beat」形式で終わる販売ビート羅列パターン
const X_CHAIN_BEAT_TITLE_RE = /\bx\b[^|()\[\]]*\bbeats?\b(?:\s*[\(\[][^\)\]]*[\)\]])*\s*$/i;
// 「shoegaze x ROCK x alternative x emo x sad」のような beat 非付属のジャンル羅列スパム判定
const X_SEP_RE = /\s+[x×]\s+/gi;
const GENRE_SPAM_WORD_RE = /\b(?:shoegaze|rock|alternative|alt|emo|sad|indie|pop|metal|punk|grunge|dream\s*pop|post[-\s]?rock|post[-\s]?punk|lo[-\s]?fi|ambient|synthwave|darkwave|electronic|hip[-\s]?hop|rap|trap|r&b|rnb|chill|jazz|folk|acoustic|glitch|idm|house|techno|type|instrumental)\b/gi;

// 左側がアーティスト名ではないタイトル断片のガード
const INVALID_ARTIST_LEFT_RE = /^(?:\[|\(|\d+[\.\)]|\b(?:official|music\s*video|lyric\s*video|official\s*audio|audio|mv|pv|live|full|hd|4k|session|episode|vol\.?|part|mix|playlist|track|new|release|single|album|ep|teaser|trailer)\b)/i;

// 明確な再アップ・まとめ系チャンネルのみを限定判定（一般語 "music" / "records" 等は除外し正規インディーズを保護）
const CURATOR_CHANNEL_RE = /\b(?:reupload|archive|compilation|playlist|mix|tapes?|daily|radio|fm|curated|vault|beats?)\b|(?:postrock\.instrumental|retrosynth)/i;
const OFFICIAL_TITLE_RE = /(?:\bofficial\s*(?:music\s*)?video\b|\bofficial\s*audio\b|\bofficial\s*mv\b|\bofficial\s*lyric\s*video\b|公式\s*mv)/i;

// ジャンル・言語圏・尺バランスを広く巡回する日次検索レシピ（tierHintで mainstream 1枠 + indie 2枠を毎バッチ確保）
const QUERY_RECIPES = [
  // インディーズ・原石寄り（短〜中尺）
  { q: 'インディーズ バンド MV 公式 -カラオケ', lang: 'ja', dur: 'short', tierHint: 'indie', genres: ['Rock', 'J-Pop'], moods: ['疾走感', '切ない'] },
  { q: 'indie electronic bedroom pop official audio -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'indie', genres: ['Electronic', 'Lo-Fi'], moods: ['深夜', '中毒性'] },
  { q: '邦ロック 新人 バンド Music Video -カラオケ', lang: 'ja', dur: 'medium', tierHint: 'indie', genres: ['Rock', 'J-Pop'], moods: ['切ない', '疾走感'] },
  { q: 'lo-fi chillhop beat tape official -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'indie', genres: ['Lo-Fi', 'Electronic'], moods: ['深夜', '癒やし'] },
  { q: 'ambient modular synth experimental official -"type beat" -karaoke', lang: 'en', dur: 'medium', tierHint: 'indie', genres: ['Ambient', 'Experimental'], moods: ['深夜', '壮大'] },
  { q: 'アコースティック シンガーソングライター 公式 MV -カラオケ', lang: 'ja', dur: 'medium', tierHint: 'indie', genres: ['Acoustic', 'J-Pop'], moods: ['癒やし', '切ない'] },
  { q: 'korean indie r&b dream pop official mv -"type beat" -karaoke', lang: 'ko', dur: 'short', tierHint: 'indie', genres: ['Lo-Fi', 'Electronic'], moods: ['深夜', '切ない'] },
  { q: 'french electro synthpop indie official video -"type beat" -karaoke', lang: 'fr', dur: 'short', tierHint: 'indie', genres: ['Electronic', 'IDM'], moods: ['中毒性', '疾走感'] },
  { q: 'idm breakbeat glitch electronic official -"type beat" -karaoke', lang: 'en', dur: 'medium', tierHint: 'indie', genres: ['IDM', 'Experimental'], moods: ['中毒性', '深夜'] },
  { q: 'brazilian mpb indie acoustic official -"type beat" -karaoke', lang: 'pt', dur: 'short', tierHint: 'indie', genres: ['Acoustic', 'Lo-Fi'], moods: ['癒やし', '深夜'] },
  { q: 'nordic post rock ambient official video -"type beat" -karaoke', lang: 'en', dur: 'medium', tierHint: 'indie', genres: ['Ambient', 'Rock'], moods: ['壮大', '切ない'] },
  { q: 'エレクトロニカ 日本語 インディーズ MV -カラオケ', lang: 'ja', dur: 'short', tierHint: 'indie', genres: ['Electronic', 'Ambient'], moods: ['深夜', '癒やし'] },
  // 世界の良曲・王道名曲（famous / hidden_gem 安定確保枠）
  { q: 'city pop japanese official music video -karaoke', lang: 'ja', dur: 'medium', tierHint: 'mainstream', genres: ['J-Pop', 'Electronic'], moods: ['深夜', '中毒性'] },
  { q: 'alternative rock shoegaze official music video -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'mainstream', genres: ['Rock', 'Experimental'], moods: ['切ない', '壮大'] },
  { q: 'acoustic folk indie singer official video -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'mainstream', genres: ['Acoustic', 'Ambient'], moods: ['癒やし', '切ない'] },
  { q: 'synthwave electronic official music video -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'mainstream', genres: ['Electronic', 'IDM'], moods: ['疾走感', '深夜'] },
  { q: 'indie rock classic official music video -"type beat" -karaoke', lang: 'en', dur: 'short', tierHint: 'mainstream', genres: ['Rock', 'Acoustic'], moods: ['疾走感', '切ない'] },
  { q: 'j-pop official music video -karaoke', lang: 'ja', dur: 'short', tierHint: 'mainstream', genres: ['J-Pop', 'Rock'], moods: ['疾走感', '切ない'] }
];

const VIBE_NOTE_VARIANTS = {
  'Electronic': [
    '電子音の質感とリズムの輪郭が心地よく広がる一曲。',
    '繊細なシンセのレイヤーが夜気のように溶け合うサウンド。',
    'パルス感のあるビートと浮遊する音色が印象的なトラック。'
  ],
  'Rock': [
    'ギターとビートの推進力が胸の奥に響くサウンド。',
    '歪みと余白のコントラストが際立つバンドアンサンブル。',
    'うねるリフと熱量がすっと身体に届くロックナンバー。'
  ],
  'Lo-Fi': [
    '肩の力を抜いて浸れる、柔らかな質感のグルーヴ。',
    'ほのかな揺らぎと温もりが心地よいリラックスサウンド。',
    '控えめなビートに淡いメロディが寄り添う一曲。'
  ],
  'Ambient': [
    '空間の広がりと静かな余韻に身を委ねたくなる音像。',
    '時間の流れが少し緩むような、透明感のあるサウンドスケープ。',
    '柔らかな残響が静かに満ちていくアンビエント作品。'
  ],
  'Acoustic': [
    '生楽器のぬくもりと繊細な息遣いが伝わる楽曲。',
    '弦の響きと素朴なメロディが静かに心へ染み込む一曲。',
    '飾らない音の手触りが心地よいアコースティックサウンド。'
  ],
  'Experimental': [
    '予想を裏切る音の構造と新鮮な手触りが魅力の一曲。',
    '既成の枠を軽やかに越えていく個性的なサウンドデザイン。',
    '細部のギミックと独特の浮遊感に引き込まれるトラック。'
  ],
  'J-Pop': [
    'メロディの抑揚と言葉の響きがすっと心に残る一曲。',
    '鮮やかなフレーズと情感の揺れが心地よく重なるナンバー。',
    '日常の風景にそっと色を重ねてくれるポップサウンド。'
  ],
  'IDM': [
    '緻密に組み上げられたビートと浮遊感がクセになるサウンド。',
    '細やかなリズムの変奏が耳を刺激するエレクトロニクス。',
    'シャープな質感と奥行きのある音場が同居する一曲。'
  ]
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

// フロント（js/recommender.js）と完全一致する 21:00 JST 境界の配信日キー（YYYY-MM-DD）
function getDeliveryDateKey(nowMs) {
  const ms = typeof nowMs === 'number' ? nowMs : Date.now();
  const shifted = new Date(ms - 12 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultBucket(nowMs) {
  return `${getDeliveryDateKey(nowMs)}-0`;
}

// 許可バケット：当日 -0 と切替直後のズレ吸収用・直近前日 -0 の最大2件のみ
function getAllowedBuckets(nowMs) {
  const ms = typeof nowMs === 'number' ? nowMs : Date.now();
  return [
    `${getDeliveryDateKey(ms)}-0`,
    `${getDeliveryDateKey(ms - 86400000)}-0`
  ];
}

function validateBucketParam(rawBucket, nowMs) {
  const allowed = getAllowedBuckets(nowMs);
  if (rawBucket == null || String(rawBucket).trim() === '') {
    return { valid: true, bucket: allowed[0], allowed };
  }
  const normalized = String(rawBucket).trim();
  if (allowed.includes(normalized)) {
    return { valid: true, bucket: normalized, allowed };
  }
  return { valid: false, bucket: null, allowed };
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

function normalizeArtistKey(name) {
  return cleanArtistName(name)
    .toLowerCase()
    .replace(/[\s\u3000・_\-\.]+/g, '')
    .trim();
}

function cleanTitle(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  s = s.replace(/\s+/g, ' ').trim();
  return (s || 'Untitled').slice(0, 120);
}

function countGenreSpamWords(text) {
  const matches = String(text || '').toLowerCase().match(GENRE_SPAM_WORD_RE);
  if (!matches) return 0;
  return new Set(matches.map((s) => s.trim())).size;
}

function isGenreChainSpamTitle(title) {
  const t = String(title || '');
  const sepMatches = t.match(X_SEP_RE);
  if (!sepMatches || sepMatches.length < 2) return false;
  // 3語以上を x / × で繋ぎ、かつジャンル語を2語以上含むタイトルを除外（通常のコラボ曲は誤爆させない）
  return countGenreSpamWords(t) >= 2;
}

function isNoisyTrack(title, description) {
  const t = String(title || '');
  const d = String(description || '').slice(0, 320);
  const combined = `${t}\n${d}`;

  if (NOISE_RE.test(t) || NOISE_RE.test(d)) return true;
  if (BEAT_NOISE_RE.test(t) || BEAT_NOISE_RE.test(d)) return true;
  if (X_CHAIN_BEAT_TITLE_RE.test(t)) return true;
  if (isGenreChainSpamTitle(t)) return true;
  if (PROD_BEAT_TRIGGER_RE.test(combined) && STANDALONE_BEAT_WORD_RE.test(combined)) return true;
  return false;
}

// タイトルが "Artist - Title" / "Artist – Title" 形式なら左側のアーティスト名を慎重に抽出
function resolveArtistFromTitleAndChannel(title, rawChannelTitle) {
  const channelRaw = String(rawChannelTitle || '').trim();
  const isTopicChannel = /\s*-\s*Topic$/i.test(channelRaw);
  const channelClean = cleanArtistName(channelRaw);
  const channelKey = normalizeArtistKey(channelClean);
  const hasOfficialTitle = OFFICIAL_TITLE_RE.test(String(title || ''));

  let parsedArtist = '';
  const sepMatch = String(title || '').match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    const left = sepMatch[1].trim().replace(/^["'「『]|["'」』]$/g, '').trim();
    const symCount = (left.match(/[|\/\\,\[\]()#×]/g) || []).length + ((left.match(X_SEP_RE) || []).length * 2);
    const looksLikeGenreSpam = countGenreSpamWords(left) >= 2 || (left.length > 30 && symCount >= 2);
    if (
      left.length >= 2 &&
      left.length <= 44 &&
      !looksLikeGenreSpam &&
      !INVALID_ARTIST_LEFT_RE.test(left) &&
      !/[|]/.test(left) &&
      !/(?:music\s*video|official\s*video|official\s*audio|lyric\s*video)/i.test(left)
    ) {
      parsedArtist = cleanArtistName(left);
    }
  }

  // "- Topic" 公式自動生成チャンネルはチャンネル名が最も信頼できる
  const artistName = (!isTopicChannel && parsedArtist) ? parsedArtist : channelClean;
  const artistKey = normalizeArtistKey(artistName);

  const channelMatchesArtist = isTopicChannel || (
    Boolean(channelKey) &&
    Boolean(artistKey) &&
    (channelKey === artistKey || channelKey.includes(artistKey) || artistKey.includes(channelKey))
  );

  // 明確な再アップ・まとめ系チャンネルのみを警告対象とし、公式MV/Audioや本人一致は正規投稿として minor 判定を保持
  const isCuratorChannel = !isTopicChannel && CURATOR_CHANNEL_RE.test(channelRaw);
  const isRegularUpload = isTopicChannel || channelMatchesArtist || (hasOfficialTitle && !isCuratorChannel);
  const hasPipeMismatch = String(title || '').includes('|') && !channelMatchesArtist;
  const hasTitleChannelMismatch = Boolean(parsedArtist) && !channelMatchesArtist;
  const suspectedReuploadOrShowcase = !isRegularUpload && (
    isCuratorChannel || hasPipeMismatch || hasTitleChannelMismatch
  );

  return {
    artistName,
    artistKey,
    isTopicChannel,
    hasOfficialTitle,
    channelMatchesArtist,
    suspectedReuploadOrShowcase
  };
}

// タイトル・説明文の具体的なキーワードを最優先し、レシピ一律の同一3タグ化を防ぐ
function inferTags(recipe, title, description, videoId) {
  const hay = `${title || ''} ${(description || '').slice(0, 320)}`.toLowerCase();
  const h = hashSeed(`tags|${videoId || title}`);

  const genreMatchers = [
    ['IDM', /(?:\bidm\b|glitch|breakbeat|microsound|modular|braindance|aphex|autechre)/],
    ['Ambient', /(?:ambient|drone|soundscape|downtempo|post.?rock|ethereal|atmospheric|アンビエント)/],
    ['Lo-Fi', /(?:lo-?fi|chillhop|bedroom\s*pop|dream\s*pop|chillwave|city\s*lofi|ローファイ)/],
    ['Acoustic', /(?:acoustic|folk|unplugged|singer.?songwriter|mpb|bossa|アコースティック|弾き語り)/],
    ['Experimental', /(?:experimental|shoegaze|avant|art.?pop|noise|math\s*rock|post.?punk|krautrock|nu.?jazz|エクスペリメンタル|実験)/],
    ['J-Pop', /(?:j-?pop|city\s*pop|邦楽|シティポップ|日本語|邦ロック)/],
    ['Electronic', /(?:electronic|synthpop|synthwave|darkwave|electro|house|techno|dubstep|dnb|drum.?n.?bass|retrowave|エレクトロ)/],
    ['Rock', /(?:indie\s*rock|alt(?:ernative)?\s*rock|\brock\b|punk|grunge|metal|guitar|band|ロック|バンド)/]
  ];
  const moodMatchers = [
    ['深夜', /(?:night|midnight|late|moon|darkwave|dark|neon|shadow|深夜|夜|真夜中)/],
    ['疾走感', /(?:run|fast|drive|speed|rush|cyber|turbo|highway|疾走|ドライブ|爽快)/],
    ['癒やし', /(?:calm|warm|heal|gentle|soft|relax|dream|breeze|sun|癒|穏やか|優し)/],
    ['切ない', /(?:sad|melanchol|nostalg|blue|cry|miss|past|memory|shoegaze|切な|儚|哀愁)/],
    ['中毒性', /(?:groove|funk|hook|loop|electro|house|synthpop|club|dance|中毒|クセ)/],
    ['壮大', /(?:epic|cinema|orchestra|vast|sky|post.?rock|space|cosmos|horizon|壮大|宇宙)/]
  ];

  const matchedGenres = [];
  genreMatchers.forEach(([tag, re]) => {
    if (re.test(hay) && !matchedGenres.includes(tag)) matchedGenres.push(tag);
  });

  const matchedMoods = [];
  moodMatchers.forEach(([tag, re]) => {
    if (re.test(hay) && !matchedMoods.includes(tag)) matchedMoods.push(tag);
  });

  const recipeGenres = (recipe && Array.isArray(recipe.genres)) ? recipe.genres : ['Electronic'];
  const recipeMoods = (recipe && Array.isArray(recipe.moods)) ? recipe.moods : ['深夜'];

  // 曲固有のヒットを先頭に置き、不足分のみレシピから決定論的に補完
  const finalGenres = matchedGenres.slice();
  const rgStart = h % Math.max(1, recipeGenres.length);
  for (let i = 0; i < recipeGenres.length && finalGenres.length < 2; i++) {
    const g = recipeGenres[(rgStart + i) % recipeGenres.length];
    if (GENRE_TAGS.includes(g) && !finalGenres.includes(g)) finalGenres.push(g);
  }
  if (finalGenres.length === 0) finalGenres.push('Electronic');

  const finalMoods = matchedMoods.slice();
  const rmStart = (h >>> 3) % Math.max(1, recipeMoods.length);
  for (let i = 0; i < recipeMoods.length && finalMoods.length < 2; i++) {
    const m = recipeMoods[(rmStart + i) % recipeMoods.length];
    if (MOOD_TAGS.includes(m) && !finalMoods.includes(m)) finalMoods.push(m);
  }

  // tags（最大3件）：曲ごとに主ジャンル＋主ムード＋（副ジャンル or 副ムード）を変化させて組み合わせ
  const tags = [];
  if (finalGenres[0]) tags.push(finalGenres[0]);
  if (finalMoods[0] && tags.length < 3) tags.push(finalMoods[0]);
  const preferSecondMood = matchedMoods.length >= 2 || ((h >>> 7) % 2 === 1 && finalMoods[1]);
  if (preferSecondMood && finalMoods[1] && !tags.includes(finalMoods[1]) && tags.length < 3) {
    tags.push(finalMoods[1]);
  } else if (finalGenres[1] && !tags.includes(finalGenres[1]) && tags.length < 3) {
    tags.push(finalGenres[1]);
  } else if (finalMoods[1] && !tags.includes(finalMoods[1]) && tags.length < 3) {
    tags.push(finalMoods[1]);
  }

  return {
    genres: finalGenres.slice(0, 3),
    moods: finalMoods.slice(0, 3),
    tags: tags.slice(0, 3)
  };
}

function classifyTier(viewCount, subscriberCount, subscriberKnown, publishedAt, suspectedReuploadOrShowcase) {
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
    // 紹介・アーカイブ・再アップ疑いのチャンネルは有名アーティスト誤判定を防ぐため hidden_gem へ倒す
    return suspectedReuploadOrShowcase ? 'hidden_gem' : 'minor';
  }
  return 'hidden_gem';
}

// 再生数・ティア語句を一切含めず、ジャンル・副ムード・曲尺帯・年代で自然な表現に分散
function buildAtmosphereNote(genres, moods, duration, era, videoId) {
  const primaryGenre = (genres && genres[0]) || 'Electronic';
  const variants = VIBE_NOTE_VARIANTS[primaryGenre] || ['静かに耳を澄ませて味わいたい一曲。'];
  const h = hashSeed(`note|${videoId || primaryGenre}`);
  const base = variants[h % variants.length];

  const mood = (moods && moods[0]) ? moods[0] : '';
  const durPhrase = duration <= 165
    ? 'コンパクトな尺に魅力が凝縮された、'
    : (duration >= 260 ? 'じっくりと展開を味わえる、' : '');
  const eraPhrase = (era && ((h >>> 4) % 3 === 0)) ? `${era}の空気をまとった、` : '';
  const moodPhrase = mood
    ? (((h >>> 2) % 2 === 0) ? `「${mood}」の気配が漂う、` : `「${mood}」のムードに寄り添う、`)
    : '';

  const prefix = moodPhrase || durPhrase || eraPhrase;
  const secondPrefix = (prefix === moodPhrase && durPhrase && ((h >>> 6) % 2 === 0))
    ? durPhrase
    : ((prefix === moodPhrase && eraPhrase) ? eraPhrase : '');

  return `${secondPrefix}${prefix}${base}`.slice(0, 300);
}

// 1バッチ内の重複制限：同一 channelId 最大1曲 ＆ 正規化 artistName 最大1曲
function deduplicateCandidates(candidates) {
  const sorted = candidates.slice().sort((a, b) => {
    // 公式・本人チャンネルを優先し、次に再生数が極端に低すぎない方を残す
    const aDirect = a._channelMatchesArtist ? 1 : 0;
    const bDirect = b._channelMatchesArtist ? 1 : 0;
    if (aDirect !== bDirect) return bDirect - aDirect;
    return (b.viewCount || 0) - (a.viewCount || 0);
  });

  const seenChannelIds = new Set();
  const seenArtistKeys = new Set();
  const kept = [];

  sorted.forEach((item) => {
    const chKey = item._channelId ? String(item._channelId) : '';
    const artKey = item._artistKey || normalizeArtistKey(item.artistName);
    if (chKey && seenChannelIds.has(chKey)) return;
    if (artKey && seenArtistKeys.has(artKey)) return;
    if (chKey) seenChannelIds.add(chKey);
    if (artKey) seenArtistKeys.add(artKey);

    // 内部用フィールドを除去してクリーンな返却オブジェクトにする
    const clean = Object.assign({}, item);
    delete clean._channelId;
    delete clean._artistKey;
    delete clean._channelMatchesArtist;
    kept.push(clean);
  });

  return kept;
}

function pickDailyRecipes(bucket) {
  const h = hashSeed(`yugen-discover|${bucket}`);
  // 1リクエストあたりの search.list は最大3回を維持しつつ、王道(mainstream)1本 + インディーズ短尺1本 + 多様枠1本でティアと件数を安定確保
  const mainstreamRecipes = QUERY_RECIPES.filter((r) => r.tierHint === 'mainstream');
  const indieShortRecipes = QUERY_RECIPES.filter((r) => r.tierHint === 'indie' && r.dur === 'short');
  const indieMedRecipes = QUERY_RECIPES.filter((r) => r.tierHint === 'indie' && r.dur === 'medium');

  const r1 = mainstreamRecipes[h % mainstreamRecipes.length];
  const r2 = indieShortRecipes[(h >>> 5) % indieShortRecipes.length];
  const r3Pool = indieMedRecipes.filter((r) => r !== r1 && r !== r2);
  const r3 = r3Pool[(h >>> 11) % r3Pool.length] || QUERY_RECIPES.find((r) => r !== r1 && r !== r2);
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

async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ tracks: [], source: 'fallback', reason: 'method_not_allowed' });
    return;
  }

  const rawBucket = (req.query && req.query.bucket != null) ? String(req.query.bucket) : '';
  const bucketCheck = validateBucketParam(rawBucket);
  if (!bucketCheck.valid) {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.status(400).json({
      tracks: [],
      source: 'fallback',
      reason: 'invalid_bucket'
    });
    return;
  }
  const bucket = bucketCheck.bucket;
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

    // 1. search.list（最大3回・maxResults=35でクォータ消費を増やさず候補母数を拡大）
    const searchResults = await Promise.all(
      recipes.map((recipe) => {
        const params = new URLSearchParams({
          part: 'snippet',
          type: 'video',
          videoCategoryId: '10',
          videoEmbeddable: 'true',
          videoDuration: recipe.dur,
          safeSearch: 'moderate',
          maxResults: '35',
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
    // search.list 段階で明らかなノイズタイトルを先に除外し、3レシピから均等にラウンドロビンで最大50件収集
    const recipeCleanLists = [];
    searchResults.forEach(({ recipe, out }) => {
      if (!out || !out.ok || !out.data || !Array.isArray(out.data.items)) {
        if (out && (out.status === 403 || out.status === 429 || out.status === 400)) {
          quotaOrAuthFailed = true;
        }
        return;
      }
      const cleanIds = [];
      out.data.items.forEach((item) => {
        const vid = item && item.id && item.id.videoId;
        if (!vid || !YT_ID_RE.test(vid)) return;
        const sn = item.snippet || {};
        if (isNoisyTrack(cleanTitle(sn.title), sn.description || '')) return;
        cleanIds.push({ vid, recipe });
      });
      if (cleanIds.length > 0) recipeCleanLists.push(cleanIds);
    });

    const maxListLen = recipeCleanLists.reduce((m, list) => Math.max(m, list.length), 0);
    for (let i = 0; i < maxListLen && searchMap.size < 50; i++) {
      for (let r = 0; r < recipeCleanLists.length && searchMap.size < 50; r++) {
        const entry = recipeCleanLists[r][i];
        if (entry && !searchMap.has(entry.vid)) {
          searchMap.set(entry.vid, entry.recipe);
        }
      }
    }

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
      const descHead = String(snippet.description || '').slice(0, 320);
      if (isNoisyTrack(title, descHead)) return;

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

    // 4. ティア判定・アーティスト補正・タグ細分化・重複制限
    const rawCandidates = [];

    preFiltered.forEach(({ v, duration, viewCount, title, descHead, channelId }) => {
      const snippet = v.snippet || {};
      const recipe = searchMap.get(v.id) || {};
      const chStats = channelMap.get(channelId) || {};
      const hiddenSub = chStats.hiddenSubscriberCount === true;
      const rawSub = Number(chStats.subscriberCount);
      const subscriberKnown = !hiddenSub && chStats.subscriberCount != null && Number.isFinite(rawSub);
      const subscriberCount = subscriberKnown ? Math.floor(rawSub) : null;
      const publishedAt = snippet.publishedAt ? String(snippet.publishedAt) : null;

      const artistInfo = resolveArtistFromTitleAndChannel(title, snippet.channelTitle);
      const tier = classifyTier(
        viewCount,
        subscriberCount,
        subscriberKnown,
        publishedAt,
        artistInfo.suspectedReuploadOrShowcase
      );
      const { genres, moods, tags } = inferTags(recipe, title, descHead, v.id);
      const eraYear = publishedAt ? Number(publishedAt.slice(0, 4)) : 0;
      const era = (eraYear >= 1950 && eraYear <= 2099) ? `${Math.floor(eraYear / 10) * 10}s` : '';

      rawCandidates.push({
        id: `yt-${v.id}`,
        youtubeId: v.id,
        youtubeUrl: `https://www.youtube.com/watch?v=${v.id}`,
        title,
        artistName: artistInfo.artistName,
        duration,
        genres,
        moods,
        tags,
        note: buildAtmosphereNote(genres, moods, duration, era, v.id),
        origin: tier === 'famous' ? 'famous' : 'global',
        tier,
        viewCount,
        subscriberCount,
        publishedAt,
        region: '', // 検索レシピの想定国とアーティスト実出身国の誤認を防ぐため空とする
        era,
        silhouetteHint: tier === 'minor' ? 'build' : 'wave',
        _channelId: channelId,
        _artistKey: artistInfo.artistKey,
        _channelMatchesArtist: artistInfo.channelMatchesArtist
      });
    });

    const tracks = deduplicateCandidates(rawCandidates);
    const counts = { total: tracks.length, famous: 0, hidden_gem: 0, minor: 0 };
    tracks.forEach((tr) => {
      counts[tr.tier] = (counts[tr.tier] || 0) + 1;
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
}

handler._internals = {
  getDeliveryDateKey,
  getDefaultBucket,
  getAllowedBuckets,
  validateBucketParam,
  isNoisyTrack,
  resolveArtistFromTitleAndChannel,
  inferTags,
  classifyTier,
  buildAtmosphereNote,
  deduplicateCandidates,
  pickDailyRecipes,
  QUERY_RECIPES
};

module.exports = handler;
