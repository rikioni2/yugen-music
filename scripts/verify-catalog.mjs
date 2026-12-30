#!/usr/bin/env node
/**
 * 有限ミュージック — data/catalog.json スキーマ＆YouTube oEmbed 検証スクリプト
 *
 * 使い方:
 *   node scripts/verify-catalog.mjs
 *   node scripts/verify-catalog.mjs --schema-only
 *   node scripts/verify-catalog.mjs --check-url "https://www.youtube.com/watch?v=XXXXXXXXXXX"
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CATALOG_PATH = path.resolve(__dirname, '..', 'data', 'catalog.json');

const VALID_GENRES = new Set([
  'Electronic', 'Rock', 'Lo-Fi', 'Ambient', 'Acoustic', 'Experimental', 'J-Pop', 'IDM'
]);
const VALID_MOODS = new Set([
  '深夜', '疾走感', '癒やし', '切ない', '中毒性', '壮大'
]);
const VALID_TAGS = new Set([...VALID_GENRES, ...VALID_MOODS]);
const VALID_ORIGINS = new Set(['famous', 'global']);
const VALID_SILHOUETTES = new Set(['intro', 'build', 'climax', 'wave']);
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function extractYouTubeId(input) {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (YT_ID_RE.test(trimmed)) return trimmed;
  const m = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function fetchOEmbed(youtubeId) {
  const target = `https://www.youtube.com/watch?v=${youtubeId}`;
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(target)}&format=json`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'yugen-music-catalog-verifier/1.0' }
  });
  if (!res.ok) {
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  }
  const data = await res.json();
  return {
    ok: true,
    status: res.status,
    title: data.title || '',
    authorName: data.author_name || '',
    authorUrl: data.author_url || ''
  };
}

function validateSchema(entries) {
  const errors = [];
  const seenIds = new Set();
  const seenYtIds = new Set();

  if (!Array.isArray(entries)) {
    return ['catalog.json のルートは配列である必要があります'];
  }

  entries.forEach((item, idx) => {
    const prefix = `[#${idx + 1} ${item && item.id ? item.id : 'NO_ID'}]`;
    if (!item || typeof item !== 'object') {
      errors.push(`${prefix} オブジェクトではありません`);
      return;
    }

    if (typeof item.id !== 'string' || item.id.length < 1 || item.id.length > 128) {
      errors.push(`${prefix} id は 1〜128 文字の文字列が必要です`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix} id が重複しています: ${item.id}`);
    } else {
      seenIds.add(item.id);
    }

    if (typeof item.youtubeId !== 'string' || !YT_ID_RE.test(item.youtubeId)) {
      errors.push(`${prefix} youtubeId が 11 文字形式ではありません: ${item.youtubeId}`);
    } else if (seenYtIds.has(item.youtubeId)) {
      errors.push(`${prefix} youtubeId が重複しています: ${item.youtubeId}`);
    } else {
      seenYtIds.add(item.youtubeId);
    }

    const expectedUrl = `https://www.youtube.com/watch?v=${item.youtubeId}`;
    if (item.youtubeUrl !== expectedUrl) {
      errors.push(`${prefix} youtubeUrl が youtubeId と一致しません (${item.youtubeUrl})`);
    }

    if (typeof item.title !== 'string' || item.title.trim().length < 1 || item.title.length > 120) {
      errors.push(`${prefix} title は 1〜120 文字が必要です`);
    }

    if (typeof item.artistName !== 'string' || item.artistName.trim().length < 1 || item.artistName.length > 80) {
      errors.push(`${prefix} artistName は 1〜80 文字が必要です`);
    }

    if (!Number.isInteger(item.duration) || item.duration < 1 || item.duration > 7200) {
      errors.push(`${prefix} duration は 1〜7200 の整数が必要です (${item.duration})`);
    }

    if (!Array.isArray(item.genres) || item.genres.length > 3 || item.genres.some((g) => !VALID_GENRES.has(g))) {
      errors.push(`${prefix} genres が不正です: ${JSON.stringify(item.genres)}`);
    }

    if (!Array.isArray(item.moods) || item.moods.length > 3 || item.moods.some((m) => !VALID_MOODS.has(m))) {
      errors.push(`${prefix} moods が不正です: ${JSON.stringify(item.moods)}`);
    }

    if (!Array.isArray(item.tags) || item.tags.length < 1 || item.tags.length > 3 || item.tags.some((t) => !VALID_TAGS.has(t))) {
      errors.push(`${prefix} tags は 1〜3 件の既定タグ配列が必要です: ${JSON.stringify(item.tags)}`);
    }

    if (typeof item.note !== 'string' || item.note.length > 300) {
      errors.push(`${prefix} note は 0〜300 文字の文字列が必要です`);
    }

    if (!VALID_ORIGINS.has(item.origin)) {
      errors.push(`${prefix} origin は "famous" または "global" が必要です (${item.origin})`);
    }

    if (item.silhouetteHint != null && !VALID_SILHOUETTES.has(item.silhouetteHint)) {
      errors.push(`${prefix} silhouetteHint が不正です (${item.silhouetteHint})`);
    }
  });

  return errors;
}

async function handleCheckUrl(rawUrl) {
  const youtubeId = extractYouTubeId(rawUrl);
  if (!youtubeId) {
    console.error('❌ 有効な YouTube URL または 11 文字の動画 ID を指定してください:', rawUrl);
    process.exit(1);
  }

  console.log(`🔍 oEmbed 確認中: ${youtubeId} ...`);
  const res = await fetchOEmbed(youtubeId);
  if (!res.ok) {
    console.error(`❌ 取得失敗 (${res.error}): 埋め込み不可・削除済み・または非公開の可能性があります`);
    process.exit(1);
  }

  let nextNum = 1;
  if (fs.existsSync(CATALOG_PATH)) {
    try {
      const existing = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      if (Array.isArray(existing)) nextNum = existing.length + 1;
    } catch (_) {}
  }

  const draft = {
    id: `cat-${String(nextNum).padStart(3, '0')}`,
    youtubeId,
    youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
    title: res.title,
    artistName: res.authorName,
    duration: 210,
    genres: ['Electronic'],
    moods: ['深夜'],
    tags: ['Electronic', '深夜'],
    note: 'ここに曲の聴きどころや背景（300文字以内）を記入してください。',
    origin: 'global',
    region: 'JP',
    era: '2020s',
    silhouetteHint: 'wave'
  };

  console.log('✅ 埋め込み可能 (HTTP 200)');
  console.log(`   oEmbed Title : ${res.title}`);
  console.log(`   Channel      : ${res.authorName}`);
  console.log('\n--- data/catalog.json 追記用ドラフト ---');
  console.log(JSON.stringify(draft, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  const checkIdx = args.indexOf('--check-url');
  if (checkIdx >= 0) {
    await handleCheckUrl(args[checkIdx + 1]);
    return;
  }

  const schemaOnly = args.includes('--schema-only');
  const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
  const entries = JSON.parse(raw);

  const schemaErrors = validateSchema(entries);
  if (schemaErrors.length > 0) {
    console.error('❌ スキーマ検証エラー:');
    schemaErrors.forEach((e) => console.error('  -', e));
    process.exit(1);
  }
  console.log(`✅ スキーマ検証 OK: ${entries.length} 曲`);

  const over6Min = entries.filter((e) => Number(e.duration) > 360);
  if (over6Min.length > 0) {
    console.warn(`⚠️ 曲尺360秒（6分）超のため通常選曲対象外: ${over6Min.length} 曲`);
    over6Min.forEach((e) => {
      const mm = Math.floor(e.duration / 60);
      const ss = String(e.duration % 60).padStart(2, '0');
      console.warn(`  - ${e.id} | ${e.artistName} - ${e.title} (${e.duration}s / ${mm}:${ss})`);
    });
  }

  if (schemaOnly) return;

  console.log('🌐 YouTube oEmbed 実在・埋め込み検証中...');
  const ngList = [];
  const warnList = [];

  for (const item of entries) {
    try {
      const res = await fetchOEmbed(item.youtubeId);
      if (!res.ok) {
        ngList.push({ item, reason: res.error });
        console.log(`  ❌ NG  ${item.id} (${item.youtubeId}) ${item.artistName} - ${item.title} => ${res.error}`);
      } else {
        const hay = `${res.title} ${res.authorName}`.toLowerCase();
        const titleHit = hay.includes(item.title.toLowerCase().slice(0, Math.min(4, item.title.length)));
        const artistHit = hay.includes(item.artistName.toLowerCase().slice(0, Math.min(3, item.artistName.length)));
        if (!titleHit && !artistHit) {
          warnList.push({ item, oembedTitle: res.title, authorName: res.authorName });
          console.log(`  ⚠️ WARN ${item.id} (${item.youtubeId}) 登録名不一致の疑い: [${res.title}] by [${res.authorName}]`);
        } else {
          console.log(`  ✅ OK  ${item.id} (${item.youtubeId}) [${res.title}] by [${res.authorName}]`);
        }
      }
    } catch (err) {
      ngList.push({ item, reason: err.message });
      console.log(`  ❌ ERR ${item.id} (${item.youtubeId}) => ${err.message}`);
    }
  }

  console.log(`\n結果: 全 ${entries.length} 曲 / OK ${entries.length - ngList.length} / 警告 ${warnList.length} / NG ${ngList.length}`);
  if (ngList.length > 0) {
    console.error('\n❌ 以下の曲は埋め込みエラーまたは無効です:');
    ngList.forEach(({ item, reason }) => {
      console.error(`  - ${item.id} | ${item.youtubeId} | ${item.artistName} - ${item.title} (${reason})`);
    });
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ 実行エラー:', err);
  process.exit(1);
});
