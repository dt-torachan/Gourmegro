# GourMegro (社員向けグルメマップ)

目黒周辺のランチ/ディナー店舗をCSVで管理し、OpenStreetMap上にピン表示するGitHub Pages向けアプリです。

## 技術スタック
- React
- Vite
- TypeScript
- MUI
- Leaflet + OpenStreetMap
- GitHub Actions (GitHub Pages デプロイ)

## セットアップ
1. 依存関係をインストール

```bash
npm install
```

2. 開発サーバーを起動

```bash
npm run dev
```

## CSV管理
CSVは `public/data` 配下に配置します。
- ランチ: `public/data/lunch.csv`
- ディナー: `public/data/dinner.csv`

### CSVヘッダー
1行目は以下のヘッダー固定です。

```csv
name,address,lat,lng,genre,price,note,url,type
```

- 必須列: `name`, `lat`, `lng`
- `type=company` の行は会社所在地として特別扱い
  - 初回アクセス時の地図中心
  - 赤色ピンで表示
- それ以外は `type=shop` （未指定でも通常店舗として扱う）

## GitHub Pages公開
1. リポジトリ設定の Pages で Source を `GitHub Actions` に設定
2. `main` ブランチへ push すると `.github/workflows/deploy.yml` が実行され公開

## 運用フロー
1. `public/data/lunch.csv` / `public/data/dinner.csv` を更新
2. 変更を push
3. GitHub Pages に自動反映