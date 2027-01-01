// Firebase Authentication & Cloud Firestore Data Layer for 有限ミュージック
(function () {
  const LOCAL_CARDS_KEY = 'yugen_saved_cards_v1';
  const GENRE_TAGS = [
    'Electronic',
    'Rock',
    'Lo-Fi',
    'Ambient',
    'Acoustic',
    'Experimental',
    'J-Pop',
    'IDM'
  ];
  const MOOD_TAGS = [
    '深夜',
    '疾走感',
    '癒やし',
    '切ない',
    '中毒性',
    '壮大'
  ];
  const MAX_TAGS = 3;
  const MAX_BOOST = 20;
  const DENSITY_BINS = 60;

  function fb() {
    return window.YugenFirebase || { isReady: false };
  }

  function isAvailable() {
    return !!(fb().isReady && fb().auth && fb().db);
  }

  /* ---- Utilities ---- */
  function extractYouTubeId(input) {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
      return trimmed;
    }

    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
      const u = new URL(normalized);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();

      if (host === 'youtu.be') {
        const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
        if (/^[A-Za-z0-9_-]{11}$/.test(seg)) return seg;
      }

      if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
        const vParam = u.searchParams.get('v');
        if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;

        const pathMatch = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
        if (pathMatch) return pathMatch[1];
      }
    } catch (_) {
      // Fallback to regex matching below
    }

    const regexMatch = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
    return regexMatch ? regexMatch[1] : null;
  }

  function toMillis(ts) {
    if (!ts) return 0;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    if (ts instanceof Date) return ts.getTime();
    if (typeof ts === 'number') return ts;
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function formatTimestamp(ts) {
    const ms = toMillis(ts);
    if (!ms) return 'たった今';
    const d = new Date(ms);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayDiff = Math.round((startOfToday - startOfTarget) / 86400000);

    if (dayDiff === 0) return `今日 ${hh}:${mm}`;
    if (dayDiff === 1) return `昨日 ${hh}:${mm}`;
    if (dayDiff > 1 && dayDiff <= 6) return `${dayDiff}日前 ${hh}:${mm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  }

  function resampleBins(bins, targetLen) {
    const len = targetLen || DENSITY_BINS;
    const out = new Array(len).fill(0);
    if (!Array.isArray(bins) || bins.length === 0) return out;
    if (bins.length === len) {
      return bins.map((v) => Math.max(0, Number(v) || 0));
    }
    const srcLen = bins.length;
    for (let i = 0; i < len; i++) {
      const pos = (i / Math.max(1, len - 1)) * (srcLen - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(srcLen - 1, Math.ceil(pos));
      const frac = pos - lo;
      const val = (Number(bins[lo]) || 0) * (1 - frac) + (Number(bins[hi]) || 0) * frac;
      out[i] = Math.max(0, val);
    }
    return out;
  }

  function computeBinsFromTaps(taps, duration, binCount) {
    const len = binCount || DENSITY_BINS;
    const dur = Math.max(1, Number(duration) || 60);
    const out = new Array(len).fill(0);
    if (!Array.isArray(taps)) return out;
    const kernel = [0.22, 1.0, 0.22];
    taps.forEach((sec) => {
      const s = Math.max(0, Number(sec) || 0);
      const center = Math.min(len - 1, Math.floor((s / dur) * len));
      for (let k = -1; k <= 1; k++) {
        const idx = center + k;
        if (idx >= 0 && idx < len) out[idx] += kernel[k + 1];
      }
    });
    return out;
  }

  function formatAuthError(err) {
    const code = err && err.code ? err.code : '';
    if (code === 'auth/popup-closed-by-user') return 'ログイン画面が閉じられました';
    if (code === 'auth/cancelled-popup-request') return 'ログイン処理がキャンセルされました';
    if (code === 'auth/popup-blocked') return 'ポップアップがブロックされました。ブラウザの設定を確認してください';
    if (code === 'auth/unauthorized-domain') return 'このドメインはFirebase Authenticationで承認されていません';
    if (code === 'auth/network-request-failed') return 'ネットワーク接続を確認してください';
    return 'Googleログインに失敗しました（' + (code || 'unknown') + '）';
  }

  /* ---- Authentication ---- */
  function getCurrentUser() {
    return isAvailable() ? fb().auth.currentUser : null;
  }

  function onAuthStateChanged(callback) {
    if (!isAvailable()) {
      callback(null);
      return function () {};
    }
    return fb().auth.onAuthStateChanged(callback);
  }

  async function signInWithGoogle() {
    if (!isAvailable()) {
      throw new Error('Firebaseが初期化されていません');
    }
    const provider = new (fb().GoogleAuthProvider)();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await fb().auth.signInWithPopup(provider);
    return result.user;
  }

  async function signOut() {
    if (!isAvailable()) return;
    await fb().auth.signOut();
  }

  /* ---- Users Collection (users/{uid}) ---- */
  async function getUserProfile(uid) {
    if (!isAvailable() || !uid) return null;
    const snap = await fb().db.collection('users').doc(uid).get();
    if (!snap.exists) return null;
    return Object.assign({ uid: snap.id }, snap.data());
  }

  async function ensureUserProfile(user) {
    if (!isAvailable() || !user) return { profile: null, needsArtistNameSetup: false };
    const ref = fb().db.collection('users').doc(user.uid);
    const snap = await ref.get();

    if (!snap.exists) {
      const initialDoc = {
        uid: user.uid,
        artistName: '',
        displayName: user.displayName || '',
        email: user.email || '',
        photoURL: user.photoURL || '',
        createdAt: fb().FieldValue.serverTimestamp(),
        updatedAt: fb().FieldValue.serverTimestamp()
      };
      await ref.set(initialDoc, { merge: true });
      return {
        profile: Object.assign({}, initialDoc, { artistName: '' }),
        needsArtistNameSetup: true
      };
    }

    const data = Object.assign({ uid: snap.id }, snap.data());
    const updates = {};
    if (user.displayName && data.displayName !== user.displayName) updates.displayName = user.displayName;
    if (user.email && data.email !== user.email) updates.email = user.email;
    if (user.photoURL && data.photoURL !== user.photoURL) updates.photoURL = user.photoURL;

    if (Object.keys(updates).length > 0) {
      updates.updatedAt = fb().FieldValue.serverTimestamp();
      await ref.set(updates, { merge: true });
      Object.assign(data, updates);
    }

    const hasArtistName = typeof data.artistName === 'string' && data.artistName.trim().length > 0;
    return {
      profile: data,
      needsArtistNameSetup: !hasArtistName
    };
  }

  async function saveArtistName(uid, artistName) {
    if (!isAvailable() || !uid) throw new Error('ログインが必要です');
    const trimmed = String(artistName || '').trim();
    if (!trimmed) throw new Error('アーティスト名を入力してください');

    await fb().db.collection('users').doc(uid).set(
      {
        uid,
        artistName: trimmed,
        updatedAt: fb().FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    return trimmed;
  }

  async function saveUserInfluence(uid, influence) {
    if (!isAvailable() || !uid) return;
    await fb().db.collection('users').doc(uid).set(
      {
        influence,
        updatedAt: fb().FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  }

  /* ---- Tracks Collection (tracks) ---- */
  function normalizeTrackDoc(doc) {
    const d = doc.data ? doc.data() : doc;
    const id = doc.id || d.id;
    const genres = Array.isArray(d.genres) ? d.genres : [];
    const moods = Array.isArray(d.moods) ? d.moods : [];
    const tags = Array.isArray(d.tags) && d.tags.length > 0
      ? d.tags
      : genres.concat(moods);
    const youtubeId = d.youtubeId || extractYouTubeId(d.youtubeUrl) || '';
    const youtubeUrl = d.youtubeUrl || (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : '');

    return {
      id,
      ownerUid: d.ownerUid || '',
      title: d.title || 'Untitled',
      artistName: d.artistName || d.artist || 'Unknown Artist',
      artist: d.artistName || d.artist || 'Unknown Artist',
      genres,
      moods,
      tags,
      genre: d.genre || tags.join(' / ') || 'Electronic',
      youtubeId,
      youtubeUrl,
      duration: Math.max(1, Number(d.duration) || 180),
      note: d.note || '',
      boosted: !!d.boosted,
      isPublic: d.isPublic !== false,
      deliveries: Number(d.deliveries) || 0,
      taps: Number(d.taps) || 0,
      logCount: 0,
      peakSec: 0,
      bins: new Array(DENSITY_BINS).fill(0),
      createdAtMs: toMillis(d.createdAt)
    };
  }

  async function createTrack(payload) {
    if (!isAvailable()) throw new Error('Firebaseが利用できません');
    const youtubeId = extractYouTubeId(payload.youtubeId || payload.youtubeUrl);
    if (!youtubeId) {
      throw new Error('有効なYouTube URLまたは11文字の動画IDを入力してください');
    }

    const genres = Array.isArray(payload.genres) ? payload.genres : [];
    const moods = Array.isArray(payload.moods) ? payload.moods : [];
    const tags = (Array.isArray(payload.tags) && payload.tags.length > 0
      ? payload.tags
      : genres.concat(moods)
    ).slice(0, MAX_TAGS);

    const docData = {
      ownerUid: payload.ownerUid,
      title: String(payload.title || '').trim().slice(0, 120),
      artistName: (String(payload.artistName || '').trim() || 'Unknown Artist').slice(0, 80),
      genres,
      moods,
      tags,
      genre: (tags.join(' / ') || 'Electronic').slice(0, 100),
      youtubeId,
      youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
      duration: Math.max(1, Math.min(7200, Math.round(Number(payload.duration) || 180))),
      note: String(payload.note || '').trim().slice(0, 300),
      boosted: !!payload.boosted,
      deliveries: 0,
      taps: 0,
      createdAt: fb().FieldValue.serverTimestamp(),
      updatedAt: fb().FieldValue.serverTimestamp()
    };
    // デフォルト公開(true)時は省略して旧ルール下でも作成可能にし、非公開(false)指定時のみ明示保存
    if (payload.isPublic === false) {
      docData.isPublic = false;
    }

    const ref = await fb().db.collection('tracks').add(docData);
    return normalizeTrackDoc({ id: ref.id, data: () => Object.assign({}, docData, { isPublic: payload.isPublic !== false, createdAt: Date.now() }) });
  }

  async function updateTrack(trackId, payload) {
    if (!isAvailable() || !trackId) throw new Error('Firebaseが利用できません');
    const genres = Array.isArray(payload.genres) ? payload.genres.slice(0, MAX_TAGS) : [];
    const moods = Array.isArray(payload.moods) ? payload.moods.slice(0, MAX_TAGS) : [];
    const tags = (Array.isArray(payload.tags) && payload.tags.length > 0
      ? payload.tags
      : genres.concat(moods)
    ).slice(0, MAX_TAGS);

    const updateData = {
      title: String(payload.title || '').trim().slice(0, 120),
      artistName: (String(payload.artistName || '').trim() || 'Unknown Artist').slice(0, 80),
      genres,
      moods,
      tags,
      genre: (tags.join(' / ') || 'Electronic').slice(0, 100),
      duration: Math.max(1, Math.min(7200, Math.round(Number(payload.duration) || 180))),
      note: String(payload.note || '').trim().slice(0, 300),
      updatedAt: fb().FieldValue.serverTimestamp()
    };

    if (payload.youtubeIdChanged) {
      const youtubeId = extractYouTubeId(payload.youtubeId || payload.youtubeUrl);
      if (!youtubeId) {
        throw new Error('有効なYouTube URLまたは11文字の動画IDを入力してください');
      }
      updateData.youtubeId = youtubeId;
      updateData.youtubeUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
    }

    if (payload.isPublicChanged && typeof payload.isPublic === 'boolean') {
      updateData.isPublic = payload.isPublic;
    }

    await fb().db.collection('tracks').doc(trackId).update(updateData);
    return updateData;
  }

  async function updateTrackVisibility(trackId, isPublic) {
    if (!isAvailable() || !trackId) throw new Error('Firebaseが利用できません');
    await fb().db.collection('tracks').doc(trackId).update({
      isPublic: !!isPublic,
      updatedAt: fb().FieldValue.serverTimestamp()
    });
  }

  async function deleteTrack(trackId) {
    if (!isAvailable() || !trackId) throw new Error('Firebaseが利用できません');
    await fb().db.collection('tracks').doc(trackId).delete();
  }

  async function getCreatorTracks(ownerUid) {
    if (!isAvailable() || !ownerUid) return [];
    const snap = await fb().db.collection('tracks')
      .where('ownerUid', '==', ownerUid)
      .get();

    const list = snap.docs.map(normalizeTrackDoc);
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
  }

  async function getPublicTracks(limitCount) {
    if (!isAvailable()) return [];
    const snap = await fb().db.collection('tracks')
      .limit(limitCount || 30)
      .get();
    const list = snap.docs.map(normalizeTrackDoc).filter((t) => t.isPublic !== false);
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
  }

  async function updateTrackBoost(trackId, boosted) {
    if (!isAvailable() || !trackId) throw new Error('Firebaseが利用できません');
    await fb().db.collection('tracks').doc(trackId).update({
      boosted: !!boosted,
      updatedAt: fb().FieldValue.serverTimestamp()
    });
  }

  /* ---- Kizamu Logs (kizamu_logs) ---- */
  async function saveKizamuLog(payload) {
    if (!isAvailable()) return null;
    const taps = Array.isArray(payload.taps)
      ? payload.taps.map((s) => Math.max(0, Math.floor(Number(s) || 0)))
      : [];
    const bins = Array.isArray(payload.bins)
      ? payload.bins.map((v) => Number((Number(v) || 0).toFixed(2)))
      : new Array(DENSITY_BINS).fill(0);
    const duration = Math.max(1, Math.round(Number(payload.duration) || 60));
    const peakSec = Math.max(0, Math.round(Number(payload.peakSec) || 0));

    const docData = {
      trackId: String(payload.trackId || ''),
      youtubeId: String(payload.youtubeId || ''),
      trackTitle: String(payload.trackTitle || ''),
      artistName: String(payload.artistName || ''),
      userUid: payload.userUid || null,
      taps,
      bins,
      peakSec,
      totalTaps: taps.length,
      duration,
      createdAt: fb().FieldValue.serverTimestamp()
    };

    const ref = await fb().db.collection('kizamu_logs').add(docData);
    return { id: ref.id, data: docData };
  }

  function aggregateKizamuLogs(logs, defaultDuration, binCount) {
    const len = binCount || DENSITY_BINS;
    const sumBins = new Array(len).fill(0);
    let totalTaps = 0;
    let maxDur = 0;

    (logs || []).forEach((log) => {
      const dur = Math.max(1, Number(log.duration) || defaultDuration || 60);
      if (dur > maxDur) maxDur = dur;

      const tapsArr = Array.isArray(log.taps) ? log.taps : [];
      const tapCount = typeof log.totalTaps === 'number' ? log.totalTaps : tapsArr.length;
      totalTaps += tapCount;

      let contrib;
      if (Array.isArray(log.bins) && log.bins.length > 0) {
        contrib = resampleBins(log.bins, len);
      } else if (tapsArr.length > 0) {
        contrib = computeBinsFromTaps(tapsArr, dur, len);
      } else {
        contrib = new Array(len).fill(0);
      }

      for (let i = 0; i < len; i++) {
        sumBins[i] += contrib[i];
      }
    });

    const duration = maxDur || defaultDuration || 180;
    const roundedBins = sumBins.map((v) => Number(v.toFixed(2)));
    const maxVal = Math.max(...roundedBins);
    const peakSec = maxVal > 0
      ? Math.round((roundedBins.indexOf(maxVal) / Math.max(1, len - 1)) * duration)
      : 0;

    return {
      bins: roundedBins,
      totalTaps,
      logCount: (logs || []).length,
      duration,
      peakSec
    };
  }

  async function getKizamuAggregationForTrack(trackId, defaultDuration) {
    if (!isAvailable() || !trackId) {
      return aggregateKizamuLogs([], defaultDuration, DENSITY_BINS);
    }
    const snap = await fb().db.collection('kizamu_logs')
      .where('trackId', '==', trackId)
      .get();
    const logs = snap.docs.map((d) => d.data());
    return aggregateKizamuLogs(logs, defaultDuration, DENSITY_BINS);
  }

  async function getKizamuAggregationsForTracks(tracks) {
    const result = {};
    if (!isAvailable() || !Array.isArray(tracks) || tracks.length === 0) {
      return result;
    }

    const byTrackId = {};
    const ids = tracks.map((t) => t.id).filter(Boolean);
    ids.forEach((id) => { byTrackId[id] = []; });

    // Firestore 'in' query supports up to 10 values safely across all SDK versions
    const chunks = [];
    for (let i = 0; i < ids.length; i += 10) {
      chunks.push(ids.slice(i, i + 10));
    }

    const snaps = await Promise.all(
      chunks.map((chunk) =>
        fb().db.collection('kizamu_logs').where('trackId', 'in', chunk).get()
      )
    );

    snaps.forEach((snap) => {
      snap.docs.forEach((doc) => {
        const d = doc.data();
        if (d.trackId && byTrackId[d.trackId]) {
          byTrackId[d.trackId].push(d);
        }
      });
    });

    tracks.forEach((t) => {
      result[t.id] = aggregateKizamuLogs(byTrackId[t.id] || [], t.duration || 180, DENSITY_BINS);
    });

    return result;
  }

  /* ---- Saved Kansei Cards (users/{uid}/cards + localStorage fallback) ---- */
  function getLocalCards() {
    try {
      const raw = localStorage.getItem(LOCAL_CARDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((c) => Object.assign({ source: 'local' }, c));
        }
      }
    } catch (_) {}
    const fallback = (window.YUGEN_DATA && window.YUGEN_DATA.initialSavedCards) || [];
    return JSON.parse(JSON.stringify(fallback)).map((c) => Object.assign({}, c, { source: 'sample' }));
  }

  function hasCustomLocalCards() {
    try {
      const raw = localStorage.getItem(LOCAL_CARDS_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0;
    } catch (_) {
      return false;
    }
  }

  function saveLocalCards(cards) {
    try {
      localStorage.setItem(LOCAL_CARDS_KEY, JSON.stringify(cards));
    } catch (_) {}
  }

  function normalizeCardPayload(card) {
    const duration = Math.max(1, Math.round(Number(card.duration) || 60));
    const bins = Array.isArray(card.bins)
      ? card.bins.map((v) => Number((Number(v) || 0).toFixed(2)))
      : new Array(DENSITY_BINS).fill(0);
    const taps = Array.isArray(card.taps)
      ? card.taps.map((s) => Math.max(0, Math.floor(Number(s) || 0)))
      : [];
    const totalTaps = typeof card.totalTaps === 'number' ? card.totalTaps : taps.length;
    const peakSec = Math.max(0, Math.round(Number(card.peakSec) || 0));

    return {
      trackId: String(card.trackId || ''),
      title: String(card.title || 'Untitled'),
      artist: String(card.artist || 'Unknown Artist'),
      genre: String(card.genre || ''),
      youtubeId: String(card.youtubeId || ''),
      duration,
      totalTaps,
      taps,
      bins,
      peakSec
    };
  }

  async function saveKanseiCard(uid, card) {
    const payload = normalizeCardPayload(card);

    if (uid && isAvailable()) {
      const ref = await fb().db
        .collection('users')
        .doc(uid)
        .collection('cards')
        .add(Object.assign({}, payload, {
          createdAt: fb().FieldValue.serverTimestamp()
        }));

      return Object.assign({}, payload, {
        id: ref.id,
        date: 'たった今',
        source: 'cloud'
      });
    }

    const localCard = Object.assign({}, payload, {
      id: 'local-' + Date.now(),
      date: formatTimestamp(Date.now()),
      createdAtMs: Date.now(),
      source: 'local'
    });
    const current = getLocalCards();
    current.unshift(localCard);
    saveLocalCards(current);
    return localCard;
  }

  async function getKanseiCards(uid) {
    if (uid && isAvailable()) {
      const snap = await fb().db
        .collection('users')
        .doc(uid)
        .collection('cards')
        .orderBy('createdAt', 'desc')
        .limit(100)
        .get();

      return snap.docs.map((doc) => {
        const d = doc.data();
        return {
          id: doc.id,
          trackId: d.trackId || '',
          title: d.title || 'Untitled',
          artist: d.artist || 'Unknown Artist',
          genre: d.genre || '',
          youtubeId: d.youtubeId || '',
          duration: Math.max(1, Number(d.duration) || 60),
          totalTaps: Number(d.totalTaps) || 0,
          taps: Array.isArray(d.taps) ? d.taps : [],
          bins: Array.isArray(d.bins) ? d.bins : new Array(DENSITY_BINS).fill(0),
          peakSec: Number(d.peakSec) || 0,
          date: formatTimestamp(d.createdAt),
          source: 'cloud'
        };
      });
    }

    return getLocalCards();
  }

  window.YugenDB = {
    GENRE_TAGS,
    MOOD_TAGS,
    MAX_TAGS,
    MAX_BOOST,
    DENSITY_BINS,
    isAvailable,
    extractYouTubeId,
    formatTimestamp,
    formatAuthError,
    resampleBins,
    getCurrentUser,
    onAuthStateChanged,
    signInWithGoogle,
    signOut,
    getUserProfile,
    ensureUserProfile,
    saveArtistName,
    saveUserInfluence,
    createTrack,
    updateTrack,
    updateTrackVisibility,
    deleteTrack,
    getCreatorTracks,
    getPublicTracks,
    updateTrackBoost,
    saveKizamuLog,
    aggregateKizamuLogs,
    getKizamuAggregationForTrack,
    getKizamuAggregationsForTracks,
    getLocalCards,
    hasCustomLocalCards,
    saveLocalCards,
    saveKanseiCard,
    getKanseiCards
  };
})();
