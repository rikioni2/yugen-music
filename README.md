# 有限ミュージック（YUGEN MUSIC）PWA プロジェクト

## ディレクトリ構成
- `index.html` : アプリ本体（PWAメタタグ設定済み）
- `manifest.json` : ホーム画面追加用マニフェスト
- `sw.js` : オフラインキャッシュ用 Service Worker
- `vercel.json` : Vercel デプロイ用ヘッダー設定
- `css/styles.css` : 3テーマ（森と木 / 可愛らしい / 近未来的）＋クリエイター専用ダーク＆ゴールド
- `js/data.js` : 今日の3曲・感性カード・クリエイター21曲データ
- `js/sound.js` : Web Audio API ＆ 近未来テーマ用 MP3 再生エンジン
- `js/fluid.js` : 封筒開封パーティクル ＆ プレイヤー2D流体
- `js/app.js` : 画面制御・イベント委譲・20曲ブースト上限ロジック
- `sounds/` : 近未来テーマ用MP3効果音（`futuristic-open.mp3` / `futuristic-close.mp3`）
- `icons/` : PWAアプリアイコン（192px / 512px）

## GitHub → Vercel 公開手順
1. このフォルダの中身を新しい GitHub リポジトリにアップロード（Push）します。
2. Vercel ダッシュボードで「Add New... → Project」を開き、作成したリポジトリを Import します。
3. Framework Preset は「Other」（静的サイト）、Build Command は空欄、Output Directory も空欄のままで「Deploy」を押します。
4. 発行された `https://xxxx.vercel.app` にスマホのブラウザ（Chrome等）でアクセスし、「ホーム画面に追加」を選ぶとPWAアプリとして全画面起動できます。

## 効果音の差し替え方法
`sounds/futuristic-open.mp3` または `sounds/futuristic-close.mp3` を別のMP3ファイルで上書きして Push するだけで、即座に反映されます。
