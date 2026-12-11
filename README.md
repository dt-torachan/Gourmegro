# GourMegro（社員向けグルメマップ）

目黒の会社（BLOCKS MEGURO）周辺のランチ／ディナー店舗をCSVで管理し、OpenStreetMap上にピン表示するGitHub Pages向けアプリです。

## できること

- ランチ／ディナーの切り替え（15時以降はディナーを初期表示）
- 店名・ジャンル・住所での検索、ジャンル絞り込み
- 会社からの直線距離と徒歩目安の表示、近い順／店名順の並び替え
- 一覧と地図ピンの連動（クリックで地図が移動して詳細を表示）
- 「今日はここ（ランダム）」で絞り込み結果から1店を選ぶ
- お気に入り登録（ブラウザのlocalStorageに保存）
- Googleマップ・店舗ページへのリンク

## 技術スタック

- React / Vite / TypeScript
- MUI
- Leaflet + OpenStreetMap
- GitHub Actions（GitHub Pagesデプロイ）

## セットアップ

```bash
npm install
npm run dev
```

本番ビルドの確認:

```bash
npm run build
npm run preview
```

## CSV管理

CSVは `public/data` 配下に配置します。

- ランチ: `public/data/lunch.csv`
- ディナー: `public/data/dinner.csv`

1行目のヘッダーは固定です。

```csv
name,address,lat,lng,genre,price,note,url,hours,closed,type
```

- 必須列: `name`, `lat`, `lng`
- `type=company` の行は会社所在地として特別扱い（赤色ピン、距離計算の起点）
- それ以外は `type=shop`（未指定でも通常店舗として扱う）
- 値にカンマを含める場合はダブルクォートで囲む（例: `"1,000円"`）
- `hours` は `11:30-15:00` 形式（`平日8:00-22:00 土日祝10:00-21:00` のような曜日別も可）、`closed` は `日曜` `無休` `不定休` など。画面の「今開いてる」判定に使う（2026-12-11時点の公開情報。変更時はSlackのeditで `hours=` `closed=` を更新できる）

## GitHub Pages公開

1. リポジトリ設定の Pages で Source を `GitHub Actions` に設定
2. `master`（または `main`）ブランチへ push すると `.github/workflows/deploy.yml` が実行され公開

## 運用フロー

1. `public/data/lunch.csv` / `public/data/dinner.csv` を更新
2. 変更を push
3. GitHub Pages に自動反映

## Slackコマンドで編集する

GitHub Pagesは静的なので、SlackのPOSTを受ける小さなCloudflare Worker（`worker/`）を置き、WorkerがGitHub APIでCSVをcommitする。commitされると既存のGitHub Actionsが走ってPagesに反映される。

```text
/gourmegro list lunch
/gourmegro add lunch 店名 | ジャンル | 住所 | URL | メモ
/gourmegro edit lunch 店名 | genre=中華 | note=メモ
/gourmegro remove lunch 店名
```

- `lunch` / `dinner` の代わりに `ランチ` / `ディナー` も可
- 追加時は住所から座標を自動取得する（国土地理院 住所検索API、引けなければOpenStreetMap Nominatim）。住所末尾に `@緯度,経度` を付ければ直接指定も可
- 会社の行（`type=company`）はSlackからは編集・削除できない

### セットアップ（初回のみ）

1. GitHubでFine-grained PATを作る。対象リポジトリはGourmegroのみ、権限は Contents: Read and write だけ
2. Cloudflareアカウントを用意し、Workerをデプロイする

   ```bash
   npx wrangler login
   npm run deploy:worker
   npx wrangler secret put GITHUB_TOKEN
   ```

3. Slackアプリを作る（api.slack.com/apps）。Slash Commandsで `/gourmegro` を追加し、Request URLに `https://<workerのドメイン>/slack/command` を設定してワークスペースにインストール
4. SlackアプリのSigning SecretをWorkerに登録する

   ```bash
   npx wrangler secret put SLACK_SIGNING_SECRET
   ```

5. 必要なら `wrangler.toml` の `SLACK_ALLOWED_CHANNEL_IDS` / `SLACK_ALLOWED_USER_IDS` で実行できるチャンネル・ユーザーを絞る

WorkerはSlackの署名検証（Signing Secret）を行い、不正なリクエストは401で弾く。ローカル確認は `npm run test:worker` と `npm run dev:worker`。
