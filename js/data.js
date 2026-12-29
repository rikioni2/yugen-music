window.YUGEN_DATA = {
  dailyTracks: [
    {
      id: "track-main",
      slot: "メイン枠",
      slotSub: "あなたの王道",
      icon: "♪",
      title: "Midnight Amber Echo",
      artist: "RiKMoT",
      genre: "IDM / Ambient",
      duration: 60,
      playsLeft: 3,
      youtubeId: "5dSTK6D4JyY3K3tk",
      note: "深夜の静寂に溶けるピアノと繊細なグリッチビート。32秒目の転調が聴きどころです。"
    },
    {
      id: "track-sub",
      slot: "サブ枠",
      slotSub: "好みの拡張",
      icon: "★",
      title: "Glass Horizon",
      artist: "Sora Watanabe",
      genre: "Lo-Fi / Electronic",
      duration: 60,
      playsLeft: 3,
      youtubeId: "5dSTK6D4JyY3K3tk",
      note: "浮遊感のあるシンセパッドと温かいアナログノイズ。朝の散歩にも似合う1曲。"
    },
    {
      id: "track-spice",
      slot: "スパイス枠",
      slotSub: "未知の出会い",
      icon: "✦",
      title: "Neon Tea Ceremony",
      artist: "KotoSynth Lab",
      genre: "Neo-Traditional / Glitch",
      duration: 60,
      playsLeft: 2,
      youtubeId: "5dSTK6D4JyY3K3tk",
      note: "箏のフレーズを高速チョップした異色トラック。普段聴かないジャンルからの一振り。"
    }
  ],

  initialSavedCards: [
    {
      id: "card-1",
      title: "Rage and Grief (Acoustic Edit)",
      artist: "RiKMoT",
      genre: "Alternative / IDM",
      youtubeId: "5dSTK6D4JyY3K3tk",
      date: "昨日 21:14",
      totalTaps: 24,
      bins: [1, 0, 2, 1, 3, 2, 6, 4, 2, 1, 1, 1],
      peakSec: 34
    },
    {
      id: "card-2",
      title: "Raindrop Geometry",
      artist: "Mina Aoki",
      genre: "Ambient Piano",
      youtubeId: "5dSTK6D4JyY3K3tk",
      date: "2日前 21:08",
      totalTaps: 17,
      bins: [0, 1, 1, 4, 3, 1, 1, 2, 3, 1, 0, 0],
      peakSec: 18
    }
  ],

  creatorTracks: Array.from({ length: 21 }, (_, idx) => {
    const genres = ["IDM", "Ambient", "Lo-Fi", "Synthwave", "Acoustic", "Electronic"];
    const titles = [
      "Midnight Amber Echo", "Rage and Grief", "Signal in the Mist", "Velvet Pulse",
      "Paper Satellite", "Cedar & Static", "Quiet Voltage", "Amber Drift",
      "Katsuhara Rain", "Neural Lullaby", "Orbit 21:00", "Warm Glitch",
      "Echoes of Kyoto", "Prism Walk", "Slow Horizon", "Dust & Gold",
      "Chromatic Tea", "Night Train FM", "Fading Spark", "Silver Moss", "Dawn Circuit"
    ];
    const bins = Array.from({ length: 12 }, (_, b) => Math.max(1, ((idx * 3 + b * 5) % 11) + (b === 6 ? 7 : 0)));
    return {
      id: "cr-" + (idx + 1),
      title: titles[idx],
      genre: genres[idx % genres.length],
      youtubeUrl: "https://www.youtube.com/watch?v=5dSTK6D4JyY3K3tk",
      boosted: idx < 18, // 初期ブーストON: 18曲（上限20曲テスト用）
      deliveries: 42 + idx * 7,
      taps: bins.reduce((a, b) => a + b, 0) * 3,
      bins
    };
  })
};
