// SlackコマンドのパースとCSV編集の純粋ロジック（Worker本体から分離してテスト可能にする）

export const CSV_HEADERS = ['name', 'address', 'lat', 'lng', 'genre', 'price', 'note', 'url', 'hours', 'closed', 'type'];

const MEAL_ALIASES = {
  lunch: 'lunch',
  'ランチ': 'lunch',
  '昼': 'lunch',
  dinner: 'dinner',
  'ディナー': 'dinner',
  '夜': 'dinner'
};

export const SITE_URL_TEXT = '目黒グルメマップ GourMegro: https://dt-torachan.github.io/Gourmegro/\n編集コマンドは `/gourmegro help` で確認できます。';

export const HELP_TEXT = [
  '使い方:',
  '`/gourmegro list lunch` … ランチ一覧（dinner / ランチ / ディナーも可）',
  '`/gourmegro add lunch 店名 | ジャンル | 住所 | URL | メモ` … 追加（URLとメモは省略可、住所から座標を自動取得）',
  '`/gourmegro edit lunch 店名 | genre=中華 | note=メモ | url=https://...` … 編集（name/address/price/genre/note/url/hours/closed）',
  '`/gourmegro remove lunch 店名` … 削除'
].join('\n');

export function parseMeal(token) {
  return MEAL_ALIASES[(token ?? '').trim().toLowerCase()] ?? null;
}

/**
 * Slackコマンドのテキストを構造化する。
 * 戻り値: { action: 'url'|'help'|'list'|'add'|'edit'|'remove', meal?, name?, fields? }
 * 不正な入力は Error を投げる（メッセージはそのままSlackに返せる日本語）。
 */
export function parseCommand(text) {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return { action: 'url' };
  if (trimmed === 'help' || trimmed === 'ヘルプ') return { action: 'help' };

  const [actionToken, mealToken, ...rest] = trimmed.split(/\s+/);
  const action = actionToken.toLowerCase();
  if (!['list', 'add', 'edit', 'remove'].includes(action)) {
    throw new Error(`不明なコマンドです: ${actionToken}\n${HELP_TEXT}`);
  }
  const meal = parseMeal(mealToken);
  if (!meal) throw new Error('lunch か dinner（ランチ／ディナー）を指定してください。');

  const body = rest.join(' ').trim();
  if (action === 'list') return { action, meal };
  if (!body) throw new Error('店名を指定してください。');

  const parts = body.split('|').map((part) => part.trim());
  const name = parts[0];
  if (!name) throw new Error('店名を指定してください。');

  if (action === 'remove') return { action, meal, name };

  if (action === 'add') {
    const [, genre = '', address = '', url = '', note = ''] = parts;
    if (!genre || !address) {
      throw new Error('追加にはジャンルと住所が必要です。例: add lunch 店名 | 和食 | 東京都品川区上大崎2-15-19');
    }
    return { action, meal, name, fields: { genre, address, url, note } };
  }

  // edit
  const fields = {};
  for (const part of parts.slice(1)) {
    const match = part.match(/^([a-z]+)\s*=\s*(.*)$/);
    if (!match) throw new Error(`編集項目は key=value 形式で指定してください: ${part}`);
    const [, key, value] = match;
    if (!['name', 'address', 'genre', 'price', 'note', 'url', 'hours', 'closed'].includes(key)) {
      throw new Error(`編集できない項目です: ${key}（name/address/genre/price/note/url/hours/closed のみ）`);
    }
    fields[key] = value;
  }
  if (Object.keys(fields).length === 0) throw new Error('編集項目がありません。例: edit lunch 店名 | note=新しいメモ');
  return { action, meal, name, fields };
}

/** 住所末尾の `@lat,lng` 指定を分離する。座標を直接指定したい場合の逃げ道。 */
export function splitAddressCoords(address) {
  const match = (address ?? '').match(/^(.*?)\s*@\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return { address: (address ?? '').trim(), lat: null, lng: null };
  return { address: match[1].trim(), lat: Number(match[2]), lng: Number(match[3]) };
}

function splitCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

export function parseCsv(csvText) {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) throw new Error('CSVが空です。');
  const headers = splitCsvLine(lines[0]).map((header) => header.toLowerCase());
  for (const required of CSV_HEADERS) {
    if (!headers.includes(required)) throw new Error(`CSVヘッダーに ${required} がありません。`);
  }
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });
}

function escapeCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function serializeCsv(rows) {
  const lines = [CSV_HEADERS.join(',')];
  for (const row of rows) {
    lines.push(CSV_HEADERS.map((header) => escapeCell(row[header])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function findShopIndex(rows, name) {
  return rows.findIndex((row) => row.type !== 'company' && row.name === name);
}

export function addShop(rows, shop) {
  if (findShopIndex(rows, shop.name) >= 0) {
    throw new Error(`「${shop.name}」は既に登録されています。edit で編集してください。`);
  }
  return [...rows, { price: '', hours: '', closed: '', type: 'shop', ...shop }];
}

export function removeShop(rows, name) {
  const index = findShopIndex(rows, name);
  if (index < 0) throw new Error(`「${name}」が見つかりません。list で店名を確認してください。`);
  return rows.filter((_, i) => i !== index);
}

export function editShop(rows, name, fields) {
  const index = findShopIndex(rows, name);
  if (index < 0) throw new Error(`「${name}」が見つかりません。list で店名を確認してください。`);
  if (fields.name && fields.name !== name && findShopIndex(rows, fields.name) >= 0) {
    throw new Error(`「${fields.name}」は既に登録されています。`);
  }
  return rows.map((row, i) => (i === index ? { ...row, ...fields } : row));
}

export function formatShopList(rows, meal) {
  const shops = rows.filter((row) => row.type !== 'company');
  const label = meal === 'lunch' ? 'ランチ' : 'ディナー';
  if (shops.length === 0) return `${label}の登録はまだありません。`;
  const lines = shops.map((shop) => `• ${shop.name}（${shop.genre || 'ジャンル未設定'}）${shop.address ? ` ${shop.address}` : ''}`);
  return `${label} ${shops.length}件:\n${lines.join('\n')}`;
}

/** 国土地理院 住所検索APIのレスポンスから座標を取り出す。 */
export function parseGsiResponse(data) {
  const coordinates = data?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const [lng, lat] = coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat: Number(lat).toFixed(6), lng: Number(lng).toFixed(6) };
}

/** Nominatim向けに住所表記のゆれを作る（日本の番地表記はそのままだと引けないことが多い）。 */
export function addressVariants(address) {
  const variants = new Set([address]);
  // 上大崎2-15-19 → 上大崎2丁目15-19
  variants.add(address.replace(/(\d+)-(\d+)-(\d+)/, '$1丁目$2-$3'));
  // 東京都を落とす
  variants.add(address.replace(/^東京都/, ''));
  variants.add(address.replace(/^東京都/, '').replace(/(\d+)-(\d+)-(\d+)/, '$1丁目$2-$3'));
  return [...variants];
}

/** CSISシンプルジオコーディング（東大）のXMLレスポンスから座標を取り出す。 */
export function parseCsisResponse(xmlText) {
  const lat = xmlText?.match(/<lat>([\d.]+)<\/lat>/)?.[1];
  const lng = xmlText?.match(/<lng>([\d.]+)<\/lng>/)?.[1];
  if (!lat || !lng) return null;
  return { lat: Number(lat).toFixed(6), lng: Number(lng).toFixed(6) };
}

/** HeartRails Geo APIのレスポンスから座標を取り出す。 */
export function parseHeartRailsResponse(data) {
  const location = data?.response?.location?.[0];
  if (!location) return null;
  const lat = Number(location.y);
  const lng = Number(location.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat: lat.toFixed(6), lng: lng.toFixed(6) };
}
