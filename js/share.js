/* =========================================================
   有限ミュージック — 純粋 Canvas 2D 感性カード画像生成＆シェア (v19)
   1080 x 1350px (4:5 縦型) / 外部ライブラリ・CORS画像一切不使用
   ========================================================= */
(function () {
  const WIDTH = 1080;
  const HEIGHT = 1350;
  const FONT_SERIF = '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", Georgia, serif';
  const FONT_SANS = '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", system-ui, -apple-system, sans-serif';

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function resample60(bins) {
    const target = 60;
    const out = new Array(target).fill(0);
    if (!Array.isArray(bins) || bins.length === 0) return out;
    if (bins.length === target) {
      return bins.map((v) => Math.max(0, Number(v) || 0));
    }
    const srcLen = bins.length;
    for (let i = 0; i < target; i++) {
      const pos = (i / (target - 1)) * (srcLen - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(srcLen - 1, Math.ceil(pos));
      const frac = pos - lo;
      out[i] = Math.max(0, (Number(bins[lo]) || 0) * (1 - frac) + (Number(bins[hi]) || 0) * frac);
    }
    return out;
  }

  function getPalette(slot, isMidnight, rankTier) {
    if (slot === 'bonus' || slot === '秘密の1通') {
      return {
        accent: '#FCE394',
        accentSoft: 'rgba(244, 206, 101, 0.28)',
        borderA: '#8C6216',
        borderB: '#F4CE65',
        borderC: '#FFF8D6',
        waveStroke: '#FFE89E',
        waveTop: 'rgba(244, 206, 101, 0.84)',
        waveBot: 'rgba(244, 206, 101, 0.05)',
        stampInk: '#F0C04E',
        slotCode: 'BONUS',
        bgTop: '#171108',
        bgMid: '#21180C',
        bgBot: '#0B0905'
      };
    }
    if (slot === 'スパイス枠') {
      return {
        accent: '#E05A4F',
        accentSoft: 'rgba(224, 90, 79, 0.24)',
        borderA: '#8B2E27',
        borderB: '#E05A4F',
        borderC: '#FFC5BC',
        waveStroke: '#F28B7D',
        waveTop: 'rgba(224, 90, 79, 0.72)',
        waveBot: 'rgba(224, 90, 79, 0.04)',
        stampInk: '#E34E44',
        slotCode: 'SPICE',
        bgTop: isMidnight ? '#140B10' : '#181014',
        bgMid: '#1C1319',
        bgBot: '#0B080C'
      };
    }
    if (slot === 'サブ枠') {
      return {
        accent: '#82B4E8',
        accentSoft: 'rgba(130, 180, 232, 0.22)',
        borderA: '#3A587A',
        borderB: '#82B4E8',
        borderC: '#DCEEFF',
        waveStroke: '#A7D0F9',
        waveTop: 'rgba(130, 180, 232, 0.72)',
        waveBot: 'rgba(130, 180, 232, 0.04)',
        stampInk: '#7FB4EA',
        slotCode: 'SUB',
        bgTop: isMidnight ? '#09101C' : '#0E1522',
        bgMid: '#131C2D',
        bgBot: '#080C14'
      };
    }
    // メイン枠（深金／琥珀）
    const goldBoost = rankTier === 'gold' || isMidnight;
    return {
      accent: goldBoost ? '#F4D57A' : '#D9AE52',
      accentSoft: 'rgba(217, 174, 82, 0.22)',
      borderA: '#7A5818',
      borderB: '#D9AE52',
      borderC: '#FFF1BD',
      waveStroke: '#F6D884',
      waveTop: 'rgba(217, 174, 82, 0.78)',
      waveBot: 'rgba(217, 174, 82, 0.04)',
      stampInk: '#E4B857',
      slotCode: 'MAIN',
      bgTop: isMidnight ? '#0A0D16' : '#12151E',
      bgMid: '#191D29',
      bgBot: '#090B10'
    };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const str = String(text || '').replace(/\s+/g, ' ').trim();
    if (!str) return [];
    const lines = [];
    let current = '';

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
        if (lines.length >= maxLines) {
          // 末尾を省略記号で丸める
          let last = lines[maxLines - 1];
          while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
            last = last.slice(0, -1);
          }
          lines[maxLines - 1] = last + '…';
          return lines;
        }
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    return lines.slice(0, maxLines);
  }

  function drawCornerOrnament(ctx, x, y, dx, dy, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + dy * 28);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * 28, y);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + dx * 9, y + dy * 9, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawStampSeal(ctx, cx, cy, radius, color, slotCode) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((-12 * Math.PI) / 180);
    ctx.globalAlpha = 0.92;

    // わずかな印影バックグラウンドの滲み
    const glow = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius * 1.12);
    glow.addColorStop(0, 'rgba(0,0,0,0)');
    glow.addColorStop(0.85, 'rgba(0,0,0,0)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;

    // 外環（太線）
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    // 破線リング
    ctx.save();
    ctx.setLineDash([7, 6]);
    ctx.lineWidth = 2.6;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, radius - 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 内環（細線）
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, radius - 20, 0, Math.PI * 2);
    ctx.stroke();

    // 4方向のダイヤ装飾
    ctx.fillStyle = color;
    const pipR = radius - 6;
    [
      [0, -pipR],
      [0, pipR],
      [-pipR, 0],
      [pipR, 0]
    ].forEach(([px, py]) => {
      ctx.beginPath();
      ctx.moveTo(px, py - 5);
      ctx.lineTo(px + 5, py);
      ctx.lineTo(px, py + 5);
      ctx.lineTo(px - 5, py);
      ctx.closePath();
      ctx.fill();
    });

    // 上部 ENGRAVED
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 16px ${FONT_SANS}`;
    ctx.fillText('ENGRAVED', 0, -48);

    // 中央「刻印」
    ctx.font = `900 58px ${FONT_SERIF}`;
    ctx.fillText('刻印', 0, 2);

    // 仕切り線
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-48, 36);
    ctx.lineTo(48, 36);
    ctx.stroke();

    // 下部 枠コード
    ctx.font = `800 17px ${FONT_SANS}`;
    ctx.fillText(slotCode || 'MAIN', 0, 56);

    ctx.restore();
  }

  function formatApproxViews(n) {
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

  function formatJstStampDate(card) {
    if (card && typeof card.createdAtMs === 'number' && card.createdAtMs > 0) {
      const d = new Date(card.createdAtMs + 9 * 3600 * 1000);
      return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
    }
    const now = new Date(Date.now() + 9 * 3600 * 1000);
    return `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}.${String(now.getUTCDate()).padStart(2, '0')}`;
  }

  function renderCardToCanvas(card, options) {
    const opts = options || {};
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');

    const slot = opts.slot || 'メイン枠';
    const isMidnight = !!opts.isMidnight;
    const rank = opts.rank || { tier: 'novice', label: '見習いリスナー', icon: '○' };
    const palette = getPalette(slot, isMidnight, rank.tier);

    // 1. 暗色ベルベット背景
    const bgGrad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    bgGrad.addColorStop(0, palette.bgTop);
    bgGrad.addColorStop(0.5, palette.bgMid);
    bgGrad.addColorStop(1, palette.bgBot);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // さりげない中心ラジアル光彩
    const radGlow = ctx.createRadialGradient(WIDTH * 0.5, HEIGHT * 0.34, 40, WIDTH * 0.5, HEIGHT * 0.38, 620);
    radGlow.addColorStop(0, palette.accentSoft);
    radGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = radGlow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // 2. 二重フレーム＋四隅のコーナー装飾
    const borderGrad = ctx.createLinearGradient(44, 44, WIDTH - 44, HEIGHT - 44);
    borderGrad.addColorStop(0, palette.borderA);
    borderGrad.addColorStop(0.35, palette.borderC);
    borderGrad.addColorStop(0.65, palette.borderB);
    borderGrad.addColorStop(1, palette.borderA);

    ctx.lineWidth = rank.tier === 'gold' ? 5 : 4;
    ctx.strokeStyle = borderGrad;
    drawRoundedRect(ctx, 42, 42, WIDTH - 84, HEIGHT - 84, 34);
    ctx.stroke();

    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 245, 214, 0.25)';
    drawRoundedRect(ctx, 58, 58, WIDTH - 116, HEIGHT - 116, 24);
    ctx.stroke();

    drawCornerOrnament(ctx, 76, 76, 1, 1, palette.borderC);
    drawCornerOrnament(ctx, WIDTH - 76, 76, -1, 1, palette.borderC);
    drawCornerOrnament(ctx, 76, HEIGHT - 76, 1, -1, palette.borderC);
    drawCornerOrnament(ctx, WIDTH - 76, HEIGHT - 76, -1, -1, palette.borderC);

    // 3. 上部ブランド ＆ 枠・刻印日ヘッダー
    ctx.fillStyle = palette.borderC;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `800 28px ${FONT_SERIF}`;
    ctx.fillText('有限ミュージック', 96, 134);

    ctx.fillStyle = 'rgba(232, 224, 202, 0.65)';
    ctx.font = `700 17px ${FONT_SANS}`;
    ctx.fillText('YUGEN MUSIC  //  KANSEI CARD', 96, 162);

    const dateStr = formatJstStampDate(card);
    const slotDisplay = slot === 'bonus' ? '秘密の1通' : slot;
    const metaRight = `${slotDisplay}  ・  ${dateStr}${isMidnight ? '  🌙' : ''}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.accent;
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(metaRight, WIDTH - 96, 134);

    if (rank && rank.label) {
      ctx.fillStyle = 'rgba(244, 232, 198, 0.8)';
      ctx.font = `700 19px ${FONT_SANS}`;
      ctx.fillText(`${rank.icon || '✦'} ${rank.label}`, WIDTH - 96, 164);
    }

    // ヘッダー区切り線
    ctx.strokeStyle = 'rgba(255, 240, 198, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(96, 192);
    ctx.lineTo(WIDTH - 96, 192);
    ctx.stroke();

    // 4. 曲名・アーティスト名・タグ・紹介文抜粋
    ctx.textAlign = 'left';
    ctx.fillStyle = '#FFF9EB';
    ctx.font = `900 56px ${FONT_SANS}`;
    const titleLines = wrapLines(ctx, card.title || 'Untitled', WIDTH - 192, 2);
    let curY = 276;
    titleLines.forEach((line) => {
      ctx.fillText(line, 96, curY);
      curY += 72;
    });

    ctx.fillStyle = '#E5D8B8';
    ctx.font = `700 32px ${FONT_SANS}`;
    const artistLine = wrapLines(ctx, card.artist || card.artistName || 'Unknown Artist', WIDTH - 192, 1)[0] || '';
    ctx.fillText(artistLine, 96, curY + 6);
    curY += 54;

    // タグピル（最大3件）
    const tags = (Array.isArray(card.tags) && card.tags.length > 0)
      ? card.tags
      : String(card.genre || '').split('/').map((s) => s.trim()).filter(Boolean);
    let pillX = 96;
    ctx.font = `700 22px ${FONT_SANS}`;
    tags.slice(0, 3).forEach((tg) => {
      const label = `# ${tg}`;
      const tw = ctx.measureText(label).width;
      const pw = tw + 34;
      const ph = 42;
      if (pillX + pw > WIDTH - 96) return;

      drawRoundedRect(ctx, pillX, curY, pw, ph, 21);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = palette.accent;
      ctx.stroke();

      ctx.fillStyle = '#FFF2CF';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + 17, curY + ph / 2 + 1);
      ctx.textBaseline = 'alphabetic';
      pillX += pw + 14;
    });
    curY += 72;

    // 紹介文の抜粋（存在すれば最大2行）
    const noteRaw = String(opts.note || card.note || '').trim();
    if (noteRaw) {
      ctx.fillStyle = 'rgba(222, 214, 194, 0.78)';
      ctx.font = `500 23px ${FONT_SANS}`;
      const noteLines = wrapLines(ctx, noteRaw, WIDTH - 192, 2);
      noteLines.forEach((line) => {
        ctx.fillText(line, 96, curY + 12);
        curY += 36;
      });
    }

    // 5. 60ビン・シャープ波形グラフパネル
    const boxX = 88;
    const boxY = Math.max(570, curY + 24);
    const boxW = WIDTH - 176;
    const boxH = 385;

    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 24);
    ctx.fillStyle = 'rgba(5, 7, 12, 0.72)';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 240, 198, 0.22)';
    ctx.stroke();

    const bins = resample60(card.bins);
    const dur = Math.max(1, Math.round(Number(card.duration) || 60));
    const totalTaps = Math.max(0, Math.round(Number(card.totalTaps) || 0));
    const peakSec = Math.max(0, Math.min(dur, Math.round(Number(card.peakSec) || 0)));

    const padL = 44;
    const padR = 44;
    const padT = 68;
    const padB = 76;
    const gX = boxX + padL;
    const gY = boxY + padT;
    const gW = boxW - padL - padR;
    const gH = boxH - padT - padB;
    const baseY = gY + gH;

    // 参照グリッド
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach((r) => {
      const gx = gX + gW * r;
      ctx.beginPath();
      ctx.moveTo(gx, gY);
      ctx.lineTo(gx, baseY);
      ctx.stroke();
    });
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.beginPath();
    ctx.moveTo(gX, baseY);
    ctx.lineTo(gX + gW, baseY);
    ctx.stroke();

    // 60ビン座標計算
    const maxVal = Math.max(1.5, ...bins);
    let peakIdx = 0;
    let peakVal = -1;
    bins.forEach((v, i) => {
      if (v > peakVal) {
        peakVal = v;
        peakIdx = i;
      }
    });

    const pts = bins.map((v, i) => ({
      x: gX + (i / (bins.length - 1)) * gW,
      y: baseY - (v / maxVal) * gH
    }));

    // グラデーション塗り
    const areaGrad = ctx.createLinearGradient(0, gY, 0, baseY);
    areaGrad.addColorStop(0, palette.waveTop);
    areaGrad.addColorStop(1, palette.waveBot);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, baseY);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(pts[pts.length - 1].x, baseY);
    ctx.closePath();
    ctx.fillStyle = areaGrad;
    ctx.fill();

    // シャープ波形ストローク
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.strokeStyle = palette.waveStroke;
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // ピーク縦ガイド＋光点＋ラベル
    const peakPt = pts[peakIdx] || pts[0];
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(peakPt.x, gY - 8);
    ctx.lineTo(peakPt.x, baseY);
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(peakPt.x, peakPt.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = palette.accentSoft;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(peakPt.x, peakPt.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF7DB';
    ctx.fill();

    const peakLabel = `★ ${fmtTime(peakSec)} 最高潮`;
    ctx.font = `800 22px ${FONT_SANS}`;
    const labelW = ctx.measureText(peakLabel).width + 26;
    const labelX = Math.max(gX, Math.min(gX + gW - labelW, peakPt.x - labelW / 2));
    drawRoundedRect(ctx, labelX, boxY + 20, labelW, 36, 18);
    ctx.fillStyle = palette.accentSoft;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#FFF7DB';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(peakLabel, labelX + labelW / 2, boxY + 38);
    ctx.textBaseline = 'alphabetic';

    // 5点時間軸ラベル
    ctx.fillStyle = 'rgba(214, 206, 186, 0.65)';
    ctx.font = `600 18px ${FONT_SANS}`;
    [0, 0.25, 0.5, 0.75, 1].forEach((r, idx) => {
      const tx = gX + gW * r;
      ctx.textAlign = idx === 0 ? 'left' : (idx === 4 ? 'right' : 'center');
      ctx.fillText(fmtTime(Math.round(dur * r)), tx, baseY + 36);
    });

    // 6. 数値サマリー（左下）＋「刻印」スタンプ印影（右下）
    const statsY = boxY + boxH + 74;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(220, 212, 192, 0.65)';
    ctx.font = `700 20px ${FONT_SANS}`;
    ctx.fillText('PEAK MOMENT', 96, statsY);
    ctx.fillStyle = '#FFF6DE';
    ctx.font = `900 44px ${FONT_SANS}`;
    ctx.fillText(fmtTime(peakSec), 96, statsY + 52);

    ctx.fillStyle = 'rgba(220, 212, 192, 0.65)';
    ctx.font = `700 20px ${FONT_SANS}`;
    ctx.fillText('ENGRAVED', 340, statsY);
    ctx.fillStyle = palette.accent;
    ctx.font = `900 44px ${FONT_SANS}`;
    ctx.fillText(`${totalTaps} taps`, 340, statsY + 52);

    // 原石発掘（minorティア）の上品なバッジをスタンプ印影と重ならない左下帯へ描画
    const revealMeta = opts.revealMeta || null;
    if (revealMeta && revealMeta.tier === 'minor') {
      const viewsLabel = revealMeta.viewCount ? formatApproxViews(revealMeta.viewCount) : '';
      const gemText = viewsLabel
        ? `◆ 原石発掘  ・  再生 ${viewsLabel}回`
        : '◆ 原石発掘';
      ctx.font = `800 21px ${FONT_SANS}`;
      const gw = Math.min(600, ctx.measureText(gemText).width + 38);
      const gh = 40;
      const gx = 96;
      const gy = Math.min(HEIGHT - 198, statsY + 74);

      drawRoundedRect(ctx, gx, gy, gw, gh, 20);
      ctx.fillStyle = 'rgba(125, 211, 252, 0.14)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.65)';
      ctx.stroke();

      ctx.fillStyle = '#E0F7FF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(gemText, gx + 19, gy + gh / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }

    // 右下に傾けたスタンプ印影
    drawStampSeal(ctx, WIDTH - 210, Math.min(HEIGHT - 220, statsY + 30), 102, palette.stampInk, palette.slotCode);

    // 7. フッター
    ctx.strokeStyle = 'rgba(255, 240, 198, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(96, HEIGHT - 150);
    ctx.lineTo(WIDTH - 96, HEIGHT - 150);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#EFE4C8';
    ctx.font = `700 24px ${FONT_SERIF}`;
    ctx.fillText('心が動いた瞬間を、秒で刻む。', 96, HEIGHT - 104);

    const originText = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
      ? window.location.origin
      : 'yugen-music';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(218, 210, 190, 0.68)';
    ctx.font = `600 21px ${FONT_SANS}`;
    ctx.fillText(originText, WIDTH - 96, HEIGHT - 104);

    return canvas;
  }

  function generateCardPngBlob(card, options) {
    return new Promise((resolve, reject) => {
      try {
        const canvas = renderCardToCanvas(card, options);
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('PNG生成に失敗しました'));
          }, 'image/png');
        } else {
          const dataUrl = canvas.toDataURL('image/png');
          const bin = atob(dataUrl.split(',')[1]);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          resolve(new Blob([arr], { type: 'image/png' }));
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function buildShareText(card) {
    const title = (card && card.title) || 'Untitled';
    const artist = (card && (card.artist || card.artistName)) || 'Unknown Artist';
    const peak = fmtTime(card && card.peakSec);
    const taps = Math.max(0, Math.round(Number(card && card.totalTaps) || 0));
    const origin = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
      ? window.location.origin
      : '';
    return [
      `「${title}」/ ${artist}`,
      `最高潮 ${peak}（${taps}回刻印）`,
      '心が動いた瞬間を、秒で刻む。 #有限ミュージック',
      origin
    ].filter(Boolean).join('\n');
  }

  async function copyTextFallback(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  function triggerPngDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function shareCardImage(card, options) {
    const opts = options || {};
    const blob = opts.cachedBlob || await generateCardPngBlob(card, opts);
    const safeId = String((card && card.youtubeId) || (card && card.id) || Date.now()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
    const filename = `yugen-card-${safeId || 'engraved'}.png`;
    const text = buildShareText(card);
    const title = `有限ミュージック｜${(card && card.title) || '感性カード'}`;

    let file = null;
    try {
      file = new File([blob], filename, { type: 'image/png' });
    } catch (_) {}

    if (file && navigator.canShare && typeof navigator.share === 'function') {
      let canShareFile = false;
      try {
        canShareFile = navigator.canShare({ files: [file] });
      } catch (_) {}

      if (canShareFile) {
        try {
          await navigator.share({ files: [file], title, text });
          return { method: 'webshare', aborted: false };
        } catch (err) {
          if (err && err.name === 'AbortError') {
            return { method: 'webshare', aborted: true };
          }
          // NotAllowedError 等はダウンロード＋コピーへ安全フォールバック
        }
      }
    }

    triggerPngDownload(blob, filename);
    const copied = await copyTextFallback(text);
    return { method: 'download', copied, aborted: false };
  }

  window.YugenShare = {
    WIDTH,
    HEIGHT,
    generateCardPngBlob,
    shareCardImage,
    buildShareText
  };
})();
