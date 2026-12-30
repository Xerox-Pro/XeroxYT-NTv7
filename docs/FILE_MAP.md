# ファイル索引

パスまたは機能名で検索する。ルートの補助スクリプトにはソースを直接書き換えるものがあるため、実行前に対象を確認する。

## `./` — ルートの設定、サーバー本体、動画処理と補助スクリプト

- `.env.example` — 環境変数の記入例
- `.gitignore` — Git管理の除外規則
- `AGENTS.md` — 作業方針と索引の使い方
- `README.md` — プロジェクト概要と利用手順
- `add-endpoints.cjs` — 配信エンドポイント追加用スクリプト
- `add-endpoints2.cjs` — 配信エンドポイント追加用の別版
- `bun.lock` — Bun依存バージョン固定
- `comment-pages.mjs` — コメントのページ送り
- `deploy_fix.md` — デプロイ修正メモ
- `edu.txt` — エンコード済み文字列の資料（用途未確認）
- `filtered-search.mjs` — 条件付き動画検索
- `firebase-applet-config.json` — Firebase接続設定
- `fix-server.cjs` — server.ts修正用スクリプト
- `fix2.cjs` — server.ts修正用の別版
- `fix_pool.js` — APIプール書き換え補助
- `get_lines.js` — サーバー内の対象行を検索
- `get_rec_code.js` — おすすめ処理のコード抽出
- `index.html` — 通常版HTML入口
- `metadata.json` — アプリの基本情報
- `package-lock.json` — npm依存バージョン固定
- `package.json` — 依存一覧と実行コマンド
- `parse_collab.js` — 履歴ベースの推薦処理の位置を調査
- `public-video-reads.mjs` — 公開動画情報の読み出し
- `rewrite.js` — 動画プレーヤーのチャンネル欄書き換え補助
- `rewrite_recs.js` — サーバーの推薦処理書き換え補助
- `search-filters.mjs` — 検索条件の処理
- `server.ts` — サーバーのAPI実装
- `shorts-discovery.mjs` — ショート候補の探索
- `shorts-ranking.mjs` — ショート候補の順位付け
- `shorts.mjs` — ショート共通処理
- `test-error.cjs` — Expressエラー動作確認（CommonJS）
- `test-error.js` — Expressエラー動作確認（JS）
- `test-poll.js` — Innertubeポーリング調査
- `test-search.js` — 検索の動作確認
- `test-youtubei.js` — Innertube急上昇の調査
- `test-youtubei2.js` — Innertubeホームの調査
- `test-youtubei3.js` — Innertube検索の調査
- `test-youtubei4.js` — Innertubeホーム・探索の調査
- `tsconfig.json` — TypeScript検査設定
- `update_css.js` — 読込中の光沢効果を追加する補助スクリプト
- `vercel.json` — Vercelのビルド・ルート・ヘッダー設定
- `vite.config.ts` — 通常版ViteとPWAのビルド設定
- `watch-next.mjs` — 次に見る動画の候補
- `youtube-account.mjs` — YouTubeアカウント処理
- `youtube-feed.mjs` — YouTubeフィード取得
- `youtube-mix.mjs` — ミックスリスト処理
- `youtube-profile.mjs` — YouTubeプロフィール処理
- `youtube-shorts-sequence.mjs` — ショートの連続再生候補

## `.github/` — GitHub の自動化設定


## `.github/workflows/` — GitHub Actions の実行手順

- `.github/workflows/gas-assets.yml` — GAS配信用ビルドと公開

## `api/` — Vercel 関数とAPI転送

- `api/search.ts` — 認証済みの検索で取得元が拒否した場合の切り替え
- `server/lib/publicSearch.mjs` — 公開検索結果の取得と表示用の変換
- `api/[...path].ts` — VercelのAPI転送、非公開報告の権限確認、Xerox Games 向けの一回限りのアカウント連携

## `api/account/` — アカウント用API


## `api/account/realtime/` — リアルタイム同期

- `api/account/realtime/events.ts` — アカウントのイベント配信

## `api/internal/` — 内部用処理

- `api/internal/account-crypto.ts` — アカウント用暗号処理

## `assets/` — 開発ツール関連の素材と設定


## `assets/.aistudio/` — AI Studio の設定

- `assets/.aistudio/.gitignore` — AI Studio内のGit除外規則

## `cloudflare/` — Cloudflare Workers と関連設定


## `cloudflare/auth/` — 認証とアカウントDB

- `cloudflare/auth/schema.sql` — 認証DBのテーブル定義
- `cloudflare/auth/worker.mjs` — 認証・アカウント用Worker
- `cloudflare/auth/wrangler.jsonc` — 認証Workerの設定

## `cloudflare/feedback/` — 非公開の要望・バグ報告

- `cloudflare/feedback/schema.sql` — 暗号文と一回限りの閲覧許可のD1定義
- `cloudflare/feedback/worker.mjs` — 報告の検証、保存、復号と閲覧制御

## `cloudflare/stream-proxy/` — 動画配信の中継

- `cloudflare/stream-proxy/worker.mjs` — 動画ストリーム中継Worker
- `cloudflare/stream-proxy/wrangler.jsonc` — 中継Workerの設定

## `docs/` — 設計資料とファイル索引

- `docs/FILE_MAP.md` — この索引。ファイルを追加・移動・削除したら更新する
- `docs/LOCAL_RECOMMENDATIONS.md` — 端末内おすすめの設計
- `docs/integrated-apps.md` — 外部アプリ統合の経緯

## `gas/` — Google Apps Script 版の配信と設定

- `gas/API_SETUP.md` — GAS用APIの準備手順
- `gas/Code.gs` — GASのWeb入口と中継
- `gas/Index.html` — GASのHTMLひな形
- `gas/README.md` — GAS版の導入手順
- `gas/appsscript.json` — Apps Script実行設定
- `gas/prepare-api.mjs` — GAS向けAPI設定の生成
- `gas/vite.config.ts` — GAS版ビルド設定

## `gas/client/` — GAS 版のブラウザ側処理

- `gas/client/bridge.mjs` — ブラウザ通信とGASの橋渡し
- `gas/client/main.tsx` — GAS版React起動とハッシュルーティング
- `gas/client/transport.mjs` — GAS通信処理

## `public/` — 静的配信ファイル

- `public/apple-touch-icon.png` — Apple端末ホーム用アイコン
- `public/favicon-16x16.png` — 16pxタブアイコン
- `public/favicon-32x32.png` — 32pxタブアイコン
- `public/favicon.ico` — ブラウザ用ICO
- `public/favicon.png` — ブラウザ用PNG
- `public/icon_orig.png` — 元アイコン素材
- `public/open-launch.js` — 起動リンクと状態表示
- `public/open-tabs.js` — 複数タブの起動処理
- `public/open.html` — 起動用ページ
- `public/pwa-192x192.png` — PWAアイコン小
- `public/pwa-512x512.png` — PWAアイコン大
- `public/pwa-maskable-512x512.png` — 切り抜き対応PWAアイコン
- `public/robots.txt` — クローラーへの指示

## `public/app-icons/` — アプリのアイコン素材

- `public/app-icons/youtube.jpeg` — YouTubeアイコン素材

## `scripts/` — ビルドと事前検査

- `scripts/build-gas.mjs` — GAS配信素材のビルド
- `scripts/check-env.mjs` — 環境変数の検査
- `scripts/generate-icons.mjs` — 各サイズのアイコン生成

## `server/` — サーバー側の補助処理


## `server/lib/` — API通信とリクエスト検査

- `server/lib/apiAvailability.mjs` — API稼働可否の判定
- `server/lib/apiPool.mjs` — API接続先の管理
- `server/lib/apiRequest.mjs` — APIリクエスト処理
- `server/lib/requestSecurity.mjs` — リクエストの安全性検査

## `src/` — React の起動、画面構成、共通スタイル

- `src/App.tsx` — 全体のルーティングと利用制御
- `src/MainApp.tsx` — ホーム・検索・視聴画面の切り替えとデータ取得
- `src/display-settings.css` — 表示設定のスタイル
- `src/index.css` — 全体の基本スタイル
- `src/main.tsx` — 通常版React起動と画面履歴
- `src/pwa.ts` — PWA初期化
- `src/terms.css` — 規約画面の外観
- `src/theme-surfaces.css` — テーマ別の背景とパネル色
- `src/theme.css` — テーマ共通スタイル
- `src/types.ts` — 共有型定義
- `src/utils.ts` — 日次利用制限などの共通関数
- `src/vite-env.d.ts` — ViteとPWAの型参照

## `src/components/` — 画面とUI部品

- `src/components/AccountGate.tsx` — Xerox Account のログインとゲスト利用の入口
- `src/components/GamesLink.tsx` — Xerox Games の同意画面と小窓用の動画選択
- `src/components/AddToPlaylistModal.tsx` — 再生リスト追加ダイアログ
- `src/components/AdminActionHistory.tsx` — 管理操作履歴
- `src/components/AdminPanel.tsx` — 管理画面
- `src/components/Feedback.tsx` — 暗号化投稿フォームとマスター専用受信箱
- `src/components/Announcements.tsx` — お知らせ
- `src/components/Avatar.tsx` — ユーザー画像
- `src/components/CategoryBar.tsx` — カテゴリ選択
- `src/components/ChannelLoading.tsx` — チャンネル読込表示
- `src/components/ChannelPage.tsx` — チャンネル詳細
- `src/components/CompactError.tsx` — 小型エラー表示
- `src/components/DebugAPI.tsx` — API診断画面
- `src/components/DetectedSearchHeader.tsx` — 検索内容の検出結果ヘッダー
- `src/components/DirectMessages.tsx` — 個別メッセージ
- `src/components/DisplaySettings.tsx` — 表示設定
- `src/components/ElementalScene.tsx` — 自然現象の視覚演出
- `src/components/FloatingPlayerFrame.tsx` — フローティング再生枠
- `src/components/GoogleLinkAnnouncement.tsx` — Google連携のお知らせ
- `src/components/GroupMessages.tsx` — グループ会話
- `src/components/HistoryPage.tsx` — 視聴履歴画面
- `src/components/HomeSpotlight.tsx` — ホームの注目動画
- `src/components/KeyboardShortcutsModal.tsx` — キーボード操作一覧
- `src/components/LibraryPage.tsx` — ライブラリ画面
- `src/components/LicensePage.tsx` — ライセンスとクレジット
- `src/components/LiveChat.tsx` — ライブチャット
- `src/components/LocalDataPanel.tsx` — 端末データ管理
- `src/components/MessageNotifications.tsx` — メッセージ通知
- `src/components/MyPage.tsx` — マイページ
- `src/components/Navbar.tsx` — 上部ナビと検索欄
- `src/components/PWAInstallButton.tsx` — PWAインストールボタン
- `src/components/PWAUpdateIndicator.tsx` — PWA更新表示
- `src/components/PlaybackSettings.tsx` — 再生設定画面
- `src/components/PlaylistDetail.tsx` — 再生リスト詳細
- `src/components/PlaylistQueuePanel.tsx` — 再生待ちリスト
- `src/components/PrivateModeGate.tsx` — プライベートモードの入口
- `src/components/RadialNavigation.tsx` — 円形メニュー
- `src/components/RecommendationDebug.tsx` — おすすめ診断
- `src/components/ReleaseStatus.tsx` — リリース状況
- `src/components/RichText.tsx` — 装飾付きテキスト表示
- `src/components/SearchChannelCard.tsx` — 検索結果のチャンネルカード
- `src/components/SearchFilters.tsx` — 検索絞り込みUI
- `src/components/ShortsComments.tsx` — ショートのコメント
- `src/components/ShortsShelf.tsx` — ショート一覧枠
- `src/components/ShortsSkeleton.tsx` — ショート読込表示
- `src/components/ShortsViewer.tsx` — ショート視聴画面
- `src/components/SubscriptionsFeed.tsx` — 登録チャンネルの新着画面
- `src/components/SystemLogPanel.tsx` — システムログ表示
- `src/components/TermsAgreement.tsx` — 利用規約への同意
- `src/components/ThemeSettings.tsx` — テーマ選択
- `src/components/TopProgressBar.tsx` — 上部進捗バー
- `src/components/TransportSettings.tsx` — 通信方式の設定
- `src/components/VideoCard.tsx` — 動画一覧カード
- `src/components/VideoDescriptionSheet.tsx` — 動画説明の詳細表示
- `src/components/VideoPlayer.tsx` — 動画再生画面と操作
- `src/components/VideoSkeleton.tsx` — 動画読込表示
- `src/components/VideoThumbnail.tsx` — 動画サムネイル
- `src/components/VisualModes.tsx` — 視覚効果の切り替え
- `src/components/YouTubeAccountPanel.tsx` — YouTubeアカウント管理
- `src/components/YouTubePersonalLibrary.tsx` — YouTube個人ライブラリ
- `src/components/burning.css` — 炎の表示効果
- `src/components/home-spotlight.css` — ホーム注目枠の外観
- `src/components/messages-refinements.css` — メッセージ画面の追加調整
- `src/components/messages.css` — メッセージ画面の基本スタイル
- `src/components/radial-navigation.css` — 円形メニューの配置

## `src/hooks/` — React の再利用可能な状態管理

- `src/hooks/usePWAInstall.ts` — PWAインストール状態管理
- `src/hooks/useSleepTimer.ts` — スリープタイマー

## `src/lib/` — ブラウザ側の通信、保存、再生、推薦ロジック

- `src/lib/accountRealtime.ts` — アカウントのリアルタイム同期
- `src/lib/apiTransport.mjs` — API通信経路の選択
- `src/lib/audioPreference.ts` — 音声の設定保持
- `src/lib/deviceEmbed.mjs` — 端末別の埋め込み再生
- `src/lib/deviceProfile.ts` — 端末特性の判定
- `src/lib/displayPreferences.ts` — 表示設定の保存と復元
- `src/lib/homeOrder.mjs` — ホームの並び順
- `src/lib/homeSnapshot.mjs` — ホーム表示の保存と復元
- `src/lib/inflightJson.mjs` — 実行中のJSON通信を共有
- `src/lib/intelligence.ts` — 興味プロフィールの計算
- `src/lib/localRecommendations.mjs` — 端末内でおすすめを生成
- `src/lib/pipedPlayback.mjs` — Piped経由の再生
- `src/lib/playbackPosition.mjs` — 再生位置の保存と復元
- `src/lib/playerPreferences.ts` — プレーヤー設定の保持
- `src/lib/playlistPlayback.mjs` — 再生リストの連続再生
- `src/lib/privateMode.mjs` — プライベートモードの状態管理
- `src/lib/rankingClient.mjs` — ランキング取得
- `src/lib/recommendationImpressions.mjs` — おすすめの表示記録
- `src/lib/shortsEmbedCache.mjs` — ショート埋め込みのキャッシュ
- `src/lib/shortsFeed.mjs` — ショート一覧の取得と管理
- `src/lib/shortsInterests.mjs` — ショートの興味推定
- `src/lib/shortsShelfOrder.mjs` — ショート枠の並び順
- `src/lib/streamPlayback.mjs` — ストリーム再生処理
- `src/lib/subscriptionFeed.mjs` — 登録チャンネルの新着取得
- `src/lib/subscriptionOrder.mjs` — 登録チャンネルの並び順
- `src/lib/theme.mjs` — テーマの適用と監視
- `src/lib/visualPhysics.mjs` — 視覚効果の物理計算
- `src/lib/watchHistory.mjs` — 視聴履歴の管理
- `src/lib/youtubeConnection.ts` — YouTube接続状態
- `src/lib/youtubePlayer.ts` — YouTubeプレーヤー制御

## `src/utils/` — 認証や画像取得の補助関数

- `src/utils/batchAvatarFetcher.ts` — アバターの一括取得
- `src/utils/webauthn.ts` — パスキー認証

## `tests/` — 自動テスト。各行は検証対象を示す

- `tests/account-worker.test.mjs` — アカウントWorker
- `tests/feedback.test.mjs` — 暗号化報告と閲覧権限の検証
- `tests/api-availability.test.mjs` — API稼働判定
- `tests/api-gateway.test.mjs` — APIゲートウェイ
- `tests/api-pool.test.mjs` — APIプール
- `tests/api-response.test.mjs` — API応答
- `tests/api-secondary-routing.test.mjs` — 予備APIへの切替
- `tests/api-transport.test.mjs` — API通信経路
- `tests/avatar-audio.test.mjs` — アバターと音声
- `tests/cloudflare-private-transport.test.mjs` — Cloudflare非公開通信
- `tests/comment-pages.test.mjs` — コメントのページ送り
- `tests/comments-lazy.test.mjs` — コメント遅延読込
- `tests/daily-ranking.test.mjs` — 日次ランキング
- `tests/device-embed.test.mjs` — 端末別埋め込み
- `tests/filtered-search.test.mjs` — 条件付き検索
- `tests/gas-api-setup.test.mjs` — GAS用API設定生成
- `tests/gas-bridge.test.mjs` — GAS通信ブリッジ
- `tests/gas-proxy.test.mjs` — GAS中継
- `tests/google-announcement.test.mjs` — Google連携のお知らせ
- `tests/google-playlist-layout.test.mjs` — Google再生リストの配置
- `tests/guest-access.test.mjs` — ゲスト利用
- `tests/home-order.test.mjs` — ホーム順序
- `tests/home-snapshot-order.test.mjs` — 保存したホームの順序
- `tests/home-thumbnail.test.mjs` — ホームサムネイル
- `tests/local-recommendations.test.mjs` — 端末内推薦
- `tests/mini-player.test.mjs` — ミニプレーヤー
- `tests/piped-playback.test.mjs` — Piped再生
- `tests/playback-position.test.mjs` — 再生位置
- `tests/player-comments-visibility.test.mjs` — コメント欄の表示条件
- `tests/player-resume.test.mjs` — 再生再開
- `tests/player-settings.test.mjs` — 再生設定
- `tests/playlist-controls.test.mjs` — 再生リスト操作
- `tests/playlist-links.test.mjs` — 再生リストリンク
- `tests/profile-ui.test.mjs` — プロフィール画面
- `tests/recommendation-impressions.test.mjs` — おすすめ表示記録
- `tests/search-filters.test.mjs` — 検索フィルター
- `tests/security-hardening.test.mjs` — セキュリティ対策
- `tests/shorts-discovery.test.mjs` — ショート探索
- `tests/shorts-embed-cache.test.mjs` — ショート埋め込みキャッシュ
- `tests/shorts-interests.test.mjs` — ショートの興味推定
- `tests/shorts-navigation.test.mjs` — ショート画面遷移
- `tests/shorts-ranking.test.mjs` — ショート順位付け
- `tests/shorts-retry.test.mjs` — ショート再試行
- `tests/shorts-sequence-viewer.test.mjs` — ショート連続視聴画面
- `tests/shorts.test.mjs` — ショート共通処理
- `tests/stream-playback.test.mjs` — ストリーム再生
- `tests/stream-proxy.test.mjs` — ストリーム中継
- `tests/subscription-feed.test.mjs` — 登録チャンネル新着
- `tests/usage-optimization.test.mjs` — 利用量の最適化
- `tests/watch-history.test.mjs` — 視聴履歴
- `tests/watch-next.test.mjs` — 次の動画
- `tests/youtube-account.test.mjs` — YouTubeアカウント
- `tests/youtube-error-privacy.test.mjs` — YouTubeエラー時の情報保護
- `tests/youtube-feed.test.mjs` — YouTubeフィード
- `tests/youtube-mix.test.mjs` — YouTubeミックス
- `tests/youtube-panel.test.mjs` — YouTube管理パネル
- `tests/youtube-private-cache.test.mjs` — YouTube個人キャッシュ
- `tests/youtube-profile.test.mjs` — YouTubeプロフィール
- `tests/youtube-shorts-sequence.test.mjs` — YouTubeショート連続再生
