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
  '`/gourmegro` … 地図URL',
  '`/gourmegro random` … 今の時間帯（15時前=ランチ）に営業中のお店を1件抽選（`random dinner` で指定も可）',
  '`/gourmegro list lunch` … 一覧（会社から近い順・営業状態付き。`list lunch カレー` で絞り込み）',
  '`/gourmegro search キーワード` … ランチ・ディナー両方から検索',
  '`/gourmegro lunch カレー` … 絞り込んだ地図URL',
  '`/gourmegro add lunch 店名 | ジャンル | 住所 | URL | メモ` … 追加（URL/メモ省略可、末尾に `hours=11:30-15:00 | closed=日曜` も可）',
  '`/gourmegro edit lunch 店名 | genre=中華 | note=メモ` … 編集（店名は部分一致でも可）',
  '`/gourmegro remove lunch 店名` … 削除（店名は部分一致でも可）'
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
  // `/gourmegro lunch カレー` … 絞り込んだ地図URL
  const shortcutMeal = parseMeal(actionToken);
  if (shortcutMeal) {
    return { action: 'url', meal: shortcutMeal, genre: [mealToken, ...rest].filter(Boolean).join(' ') || null };
  }
  if (action === 'random' || action === 'ランダム' || action === '抽選') {
    return { action: 'random', meal: parseMeal(mealToken) };
  }
  if (action === 'search' || action === '検索') {
    const keyword = [mealToken, ...rest].filter(Boolean).join(' ');
    if (!keyword) throw new Error('検索キーワードを指定してください。例: search カレー');
    return { action: 'search', keyword };
  }
  if (!['list', 'add', 'edit', 'remove'].includes(action)) {
    throw new Error(`不明なコマンドです: ${actionToken}\n${HELP_TEXT}`);
  }
  const meal = parseMeal(mealToken);
  if (!meal) throw new Error('lunch か dinner（ランチ／ディナー）を指定してください。');

  const body = rest.join(' ').trim();
  if (action === 'list') return body ? { action, meal, filter: body } : { action, meal };
  if (!body) throw new Error('店名を指定してください。');

  const parts = body.split('|').map((part) => part.trim());
  const name = parts[0];
  if (!name) throw new Error('店名を指定してください。');

  if (action === 'remove') return { action, meal, name };

  if (action === 'add') {
    const positional = [];
    const extra = {};
    for (const part of parts.slice(1)) {
      const match = part.match(/^(hours|closed|price)\s*=\s*(.*)$/);
      if (match) extra[match[1]] = match[2];
      else positional.push(part);
    }
    const [genre = '', address = '', url = '', note = ''] = positional;
    if (!genre || !address) {
      throw new Error('追加にはジャンルと住所が必要です。例: add lunch 店名 | 和食 | 東京都品川区上大崎2-15-19');
    }
    return { action, meal, name, fields: { genre, address, url, note, ...extra } };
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
  const exact = rows.findIndex((row) => row.type !== 'company' && row.name === name);
  if (exact >= 0) return exact;
  const partial = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.type !== 'company' && row.name.includes(name));
  if (partial.length === 1) return partial[0].index;
  if (partial.length > 1) {
    throw new Error(`「${name}」に複数一致します: ${partial.map(({ row }) => row.name).join(' / ')}\n店名をもう少し長く指定してください。`);
  }
  return -1;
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

const COMPANY_FALLBACK = { lat: 35.634345, lng: 139.716626 };

export function distanceMeters(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

function companyPoint(rows) {
  const company = rows.find((row) => row.type === 'company');
  const lat = Number(company?.lat);
  const lng = Number(company?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : COMPANY_FALLBACK;
}

/** JSTの現在時刻を、getHours等がJSTとして読めるDateで返す。 */
export function jstNow(now = new Date()) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000);
}

const WEEKDAY_KANJI = ['日', '月', '火', '水', '木', '金', '土'];

/** hours/closed から営業中かを判定する。判定不能なら null。dateはJST読みのDate。 */
export function isOpenAt(shop, date) {
  const closed = shop.closed ?? '';
  if (closed && !/無休|不定休|なし/.test(closed)) {
    const day = WEEKDAY_KANJI[date.getUTCDay()];
    if (closed.includes(`${day}曜`) || (closed.includes('土日') && (day === '土' || day === '日'))) return false;
  }
  const hours = (shop.hours ?? '').trim();
  if (!hours) return null;
  const isWeekend = [0, 6].includes(date.getUTCDay());
  const segments = hours.split(/\s+/).filter(Boolean);
  const scoped = segments.filter((seg) => {
    if (seg.startsWith('平日')) return !isWeekend;
    if (seg.startsWith('土日')) return isWeekend;
    return true;
  });
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  let parsed = false;
  for (const seg of scoped) {
    const match = seg.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (!match) continue;
    parsed = true;
    const start = Number(match[1]) * 60 + Number(match[2]);
    let end = Number(match[3]) * 60 + Number(match[4]);
    if (end <= start) end += 24 * 60;
    if ((minutes >= start && minutes < end) || (minutes + 24 * 60 >= start && minutes + 24 * 60 < end)) return true;
  }
  return parsed ? false : null;
}

function shopLine(shop, origin, date) {
  const meters = distanceMeters(origin, { lat: Number(shop.lat), lng: Number(shop.lng) });
  const walk = Math.max(1, Math.ceil(meters / 80));
  const open = isOpenAt(shop, date);
  const badge = open === true ? '🟢営業中' : open === false ? '⚪時間外' : '';
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.name} ${shop.address ?? ''}`)}`;
  return {
    meters,
    text: `• <${maps}|${shop.name}>（${shop.genre || 'ジャンル未設定'}）会社から約${Math.round(meters / 10) * 10}m・徒歩約${walk}分${badge ? ` ${badge}` : ''}${shop.hours ? ` ${shop.hours}` : ''}`
  };
}

export function formatShopList(rows, meal, filter = null, date = jstNow()) {
  const label = meal === 'lunch' ? 'ランチ' : 'ディナー';
  let shops = rows.filter((row) => row.type !== 'company');
  if (filter) {
    const keyword = filter.toLowerCase();
    shops = shops.filter((shop) => [shop.name, shop.genre, shop.address, shop.note].some((v) => (v ?? '').toLowerCase().includes(keyword)));
  }
  if (shops.length === 0) return filter ? `${label}で「${filter}」に一致するお店はありません。` : `${label}の登録はまだありません。`;
  const origin = companyPoint(rows);
  const lines = shops.map((shop) => shopLine(shop, origin, date)).sort((a, b) => a.meters - b.meters).map((line) => line.text);
  return `${label} ${shops.length}件（会社から近い順）:\n${lines.join('\n')}`;
}

export function pickRandomShop(rows, meal, date = jstNow(), random = Math.random) {
  const label = meal === 'lunch' ? 'ランチ' : 'ディナー';
  const shops = rows.filter((row) => row.type !== 'company');
  if (shops.length === 0) return `${label}の登録はまだありません。`;
  const open = shops.filter((shop) => isOpenAt(shop, date) === true);
  const pool = open.length > 0 ? open : shops;
  const shop = pool[Math.floor(random() * pool.length)];
  const origin = companyPoint(rows);
  const line = shopLine(shop, origin, date).text.replace(/^• /, '');
  const note = open.length > 0 ? '営業中のお店から抽選しました。' : '営業中のお店がなかったため全件から抽選しました。';
  return `🎲 今日の${label}はここ！\n${line}${shop.note ? `\n${shop.note}` : ''}\n${note}`;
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
