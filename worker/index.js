// Slackスラッシュコマンドを受けて、GitHub上のCSVを更新するCloudflare Worker。
// GitHub Pagesは静的なので、SlackのPOSTを受ける場所としてこれを置く。
// 更新がcommitされると既存のGitHub Actionsが走り、Pagesに反映される。

import {
  HELP_TEXT,
  SITE_URL_TEXT,
  addShop,
  editShop,
  formatShopList,
  jstNow,
  parseCommand,
  pickRandomShop,
  parseCsv,
  removeShop,
  serializeCsv,
  splitAddressCoords,
  parseGsiResponse,
  addressVariants,
  parseCsisResponse,
  parseHeartRailsResponse
} from './lib.js';

const DEFAULT_SITE_URL = 'https://dt-torachan.github.io/Gourmegro/';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

function ephemeral(text) {
  return jsonResponse({ response_type: 'ephemeral', text });
}

async function verifySlackSignature(request, rawBody, signingSecret) {
  const timestamp = request.headers.get('x-slack-request-timestamp');
  const signature = request.headers.get('x-slack-signature');
  if (!timestamp || !signature || !signingSecret) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 60 * 5) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(signingSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`v0:${timestamp}:${rawBody}`)
  );
  const expected = `v0=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

function isAllowed(env, params) {
  const channels = (env.SLACK_ALLOWED_CHANNEL_IDS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const users = (env.SLACK_ALLOWED_USER_IDS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  if (channels.length > 0 && !channels.includes(params.get('channel_id'))) return false;
  if (users.length > 0 && !users.includes(params.get('user_id'))) return false;
  return true;
}

const GEOCODE_UA = 'GourMegro/0.1 (https://github.com/dt-torachan/Gourmegro)';

async function tryGeocoder(name, fn, failures) {
  try {
    const coords = await fn();
    if (coords) return coords;
    failures.push(`${name}:empty`);
  } catch (error) {
    failures.push(`${name}:${error.message}`);
  }
  return null;
}

async function geocode(address) {
  const failures = [];
  const providers = [
    ['gsi', async () => {
      const url = new URL('https://msearch.gsi.go.jp/address-search/AddressSearch');
      url.searchParams.set('q', address);
      const response = await fetch(url, { headers: { 'user-agent': GEOCODE_UA } });
      if (!response.ok) throw new Error(`http${response.status}`);
      return parseGsiResponse(await response.json());
    }],
    ['csis', async () => {
      const url = new URL('https://geocode.csis.u-tokyo.ac.jp/cgi-bin/simple_geocode.cgi');
      url.searchParams.set('addr', address);
      const response = await fetch(url, { headers: { 'user-agent': GEOCODE_UA } });
      if (!response.ok) throw new Error(`http${response.status}`);
      return parseCsisResponse(await response.text());
    }],
    ['heartrails', async () => {
      const url = new URL('https://geoapi.heartrails.com/api/json');
      url.searchParams.set('method', 'searchByAddress');
      url.searchParams.set('address', address);
      const response = await fetch(url, { headers: { 'user-agent': GEOCODE_UA } });
      if (!response.ok) throw new Error(`http${response.status}`);
      return parseHeartRailsResponse(await response.json());
    }],
    ['nominatim', async () => {
      for (const variant of addressVariants(address)) {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('limit', '1');
        url.searchParams.set('countrycodes', 'jp');
        url.searchParams.set('q', variant);
        const response = await fetch(url, {
          headers: { 'user-agent': GEOCODE_UA, 'accept-language': 'ja' }
        });
        if (!response.ok) continue;
        const results = await response.json();
        if (results.length) {
          return { lat: Number(results[0].lat).toFixed(6), lng: Number(results[0].lon).toFixed(6) };
        }
      }
      return null;
    }]
  ];
  for (const [name, fn] of providers) {
    const coords = await tryGeocoder(name, fn, failures);
    if (coords) return coords;
  }
  throw new Error(
    `住所から座標が見つかりませんでした: ${address}（${failures.join(', ')}）\n住所の末尾に @緯度,経度 を付けて直接指定もできます。`
  );
}

async function resolveCoords(addressField) {
  const { address, lat, lng } = splitAddressCoords(addressField);
  if (lat !== null && lng !== null) return { address, lat: String(lat), lng: String(lng) };
  return { address, ...(await geocode(address)) };
}

function githubHeaders(env) {
  return {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'GourMegro-Slack-Worker'
  };
}

function decodeBase64Utf8(base64) {
  const bytes = Uint8Array.from(atob(base64.replace(/\n/g, '')), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function fetchCsv(env, meal) {
  const path = `public/data/${meal}.csv`;
  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}?ref=${env.GITHUB_BRANCH}`;
  const response = await fetch(url, { headers: githubHeaders(env) });
  if (!response.ok) throw new Error(`GitHubからCSVを取得できませんでした（${response.status}）。`);
  const data = await response.json();
  return { path, sha: data.sha, rows: parseCsv(decodeBase64Utf8(data.content)) };
}

async function commitCsv(env, meal, path, sha, rows, message) {
  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}`;
  const response = await fetch(url, {
    method: 'PUT',
    headers: { ...githubHeaders(env), 'content-type': 'application/json' },
    body: JSON.stringify({
      message,
      content: encodeBase64Utf8(serializeCsv(rows)),
      sha,
      branch: env.GITHUB_BRANCH
    })
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`GitHubへのcommitに失敗しました（${response.status}）。${detail.slice(0, 200)}`);
  }
  return response.json();
}

async function handleCommand(env, command, userName) {
  const siteUrl = env.SITE_URL || DEFAULT_SITE_URL;
  if (command.action === 'url') {
    if (!command.meal) return SITE_URL_TEXT;
    const params = new URLSearchParams({ meal: command.meal });
    if (command.genre) params.set('genre', command.genre);
    return `目黒グルメマップ GourMegro: ${siteUrl}?${params.toString()}`;
  }
  if (command.action === 'help') return HELP_TEXT;
  if (command.action === 'search') {
    const [lunch, dinner] = await Promise.all([fetchCsv(env, 'lunch'), fetchCsv(env, 'dinner')]);
    return [
      formatShopList(lunch.rows, 'lunch', command.keyword),
      formatShopList(dinner.rows, 'dinner', command.keyword)
    ].join('\n');
  }
  if (command.action === 'random') {
    const meal = command.meal ?? (jstNow().getUTCHours() < 15 ? 'lunch' : 'dinner');
    const { rows } = await fetchCsv(env, meal);
    return `${pickRandomShop(rows, meal)}\n地図: ${siteUrl}?meal=${meal}`;
  }

  const { path, sha, rows } = await fetchCsv(env, command.meal);
  const mealLabel = command.meal === 'lunch' ? 'ランチ' : 'ディナー';

  if (command.action === 'list') return formatShopList(rows, command.meal, command.filter ?? null);

  let nextRows;
  let summary;
  if (command.action === 'add') {
    const coords = await resolveCoords(command.fields.address);
    nextRows = addShop(rows, {
      name: command.name,
      address: coords.address,
      lat: coords.lat,
      lng: coords.lng,
      genre: command.fields.genre,
      url: command.fields.url,
      note: command.fields.note,
      hours: command.fields.hours ?? '',
      closed: command.fields.closed ?? '',
      price: command.fields.price ?? ''
    });
    summary = `${mealLabel}に「${command.name}」を追加しました。`;
  } else if (command.action === 'remove') {
    nextRows = removeShop(rows, command.name);
    summary = `${mealLabel}から「${command.name}」を削除しました。`;
  } else {
    const fields = { ...command.fields };
    if (fields.address) {
      const coords = await resolveCoords(fields.address);
      fields.address = coords.address;
      fields.lat = coords.lat;
      fields.lng = coords.lng;
    }
    nextRows = editShop(rows, command.name, fields);
    summary = `${mealLabel}の「${command.name}」を編集しました。`;
  }

  await commitCsv(
    env,
    command.meal,
    path,
    sha,
    nextRows,
    `【data】Slackから${mealLabel}を更新（${command.action}: ${command.name}）by ${userName}`
  );
  return `${summary}\n数分で地図に反映されます: ${siteUrl}`;
}

async function postToSlack(responseUrl, text) {
  await fetch(responseUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ response_type: 'ephemeral', text })
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response('GourMegro Slack Worker is running. (slack v3: random/search/list+)', { status: 200 });
    }
    if (request.method !== 'POST' || url.pathname !== '/slack/command') {
      return new Response('Not found', { status: 404 });
    }

    const rawBody = await request.text();
    if (!(await verifySlackSignature(request, rawBody, env.SLACK_SIGNING_SECRET))) {
      return new Response('Invalid signature', { status: 401 });
    }
    const params = new URLSearchParams(rawBody);
    if (!isAllowed(env, params)) {
      return ephemeral('このチャンネル／ユーザーでは実行できません。');
    }

    let command;
    try {
      command = parseCommand(params.get('text') ?? '');
    } catch (error) {
      return ephemeral(error.message);
    }
    if (command.action === 'url' && !command.meal) return ephemeral(SITE_URL_TEXT);
    if (command.action === 'help') return ephemeral(HELP_TEXT);

    // Slackの3秒制限に引っかからないよう、先に応答して結果はresponse_urlへ送る
    const responseUrl = params.get('response_url');
    const userName = params.get('user_name') ?? 'unknown';
    ctx.waitUntil(
      handleCommand(env, command, userName)
        .then((text) => postToSlack(responseUrl, text))
        .catch((error) => postToSlack(responseUrl, `エラー: ${error.message}`))
    );
    return ephemeral('処理中です…');
  }
};
