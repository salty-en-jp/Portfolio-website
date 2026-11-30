# Portfolio | 塩田 颯

**公開中のサイト：https://salty-en-jp.github.io/Portfolio-website/**

さいたまIT・WEB専門学校 プロジェクトマネージャー専攻（4年制、2028年卒業予定）の塩田 颯のポートフォリオサイトです。GitHub Pages で公開しています。

## Overview

企画と仕様づくり、動作確認を自分で担当し、AI と一緒に学習支援の Web アプリやゲームを形にしています。
このサイトでは、主に以下の内容を紹介しています。

- About：制作に対する考え方と経歴
- Skills：できること（企画・仕様化、プロジェクト管理、AI を使った開発）と、使ったことのある技術
- Works：制作した作品（それぞれ、自分と AI の担当を明記）
- Activities：学校での活動・ボランティア

## Works

| # | 作品 | 内容 | リンク |
|---|---|---|---|
| 01 | Educational Video Creator | 動画学習を「再生しただけ」で終わらせないための学習管理システム（Python / FastAPI） | [紹介](https://salty-en-jp.github.io/Portfolio-website/#work-evc)・[リポジトリ](https://github.com/salty-en-jp/Educational_video_creator) |
| 02 | Elevator Talk | エレベーターピッチの考え方で、30〜60秒で英語を話し切る練習ツール（JavaScript / Gemini API） | [使ってみる](https://salty-en-jp.github.io/Portfolio-website/works/elevator-talk/)・[紹介](https://salty-en-jp.github.io/Portfolio-website/#work-et)・[仕様書](docs/elevator-talk-spec.md)・[コード](works/elevator-talk/) |
| 03 | メカローグライク | 機体を組み上げて20分間を生き抜く3Dメカのローグライク・アクション（Three.js） | [遊んでみる](https://mech-roguelike.pages.dev/)・[紹介](https://salty-en-jp.github.io/Portfolio-website/#work-mech) |

## Activities

- 学生ブログ（さいたまIT・WEB専門学校 学生プレス）：https://www.siw.ac.jp/archives/4059
- 蛍めぐり祭のボランティア（2015年〜）：https://ecomuseum.visitor-center.jp/hotaru/
- 保育園 キラここキッズ軽井沢のボランティアスタッフ（英語指導、教材とカリキュラムの構成）

## Design

サイトは、作品そのものと文章が見やすくなることを優先し、
白を基調としたシンプルなデザインにしています。

大きな写真や装飾を多用せず、余白と文字の大きさ・配置によって
情報を整理しています。

## File Structure

```text
.
├── index.html
├── style.css
├── analytics.js     # GA4 の独自イベント（タグ本体は各ページの <head> 直下）
├── favicon.svg      # ブラウザのタブに表示するアイコン
├── ogp.png          # SNS共有時のプレビュー画像（1200×630）
├── sitemap.xml      # 検索エンジン向けのページ一覧（Google Search Console に登録）
├── images/          # 作品ごとの画像・動画
│   ├── evc/                     # Educational Video Creator
│   ├── elevator-talk/           # Elevator Talk（ページ用 OGP 画像を含む）
│   └── mech/                    # メカローグライク
├── docs/
│   ├── roadmap.md               # リニューアル計画（ガントチャート・完了条件）
│   ├── elevator-talk-spec.md    # 英語学習ツールの仕様書
│   └── elevator-talk-dialogue-spec.md  # 対話モードの企画・仕様
├── works/
│   └── elevator-talk/           # 英語学習ツール Elevator Talk（静的ページ。dialogue.js は対話モード（試作）、building.js はそのビルの施設 1〜100F）
├── tools/
│   └── feedback-worker/         # AIフィードバック用の中継サーバー（Cloudflare Workers）
└── README.md
```

## 開発メモ

- 自分の確認やテストのアクセスを GA4 に数えないよう、使う端末・ブラウザで一度だけ `https://salty-en-jp.github.io/Portfolio-website/?notrack` を開く（`?track` で元に戻る）
- CSS・JS を更新したら、各ページの `?v=日付` を新しくする（GitHub Pages のキャッシュ対策）
- ページを増やしたら `sitemap.xml` にも追加する
- 計画と、あとでやることは `docs/roadmap.md` にまとめている

## License

このポートフォリオは個人の制作物として公開しています。
掲載している外部サービス・作品リポジトリ等については、それぞれの利用規約・ライセンスに従ってください。
