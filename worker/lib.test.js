import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addShop,
  editShop,
  formatShopList,
  parseCommand,
  parseCsv,
  removeShop,
  serializeCsv,
  splitAddressCoords,
  parseGsiResponse,
  addressVariants,
  parseCsisResponse,
  parseHeartRailsResponse
} from './lib.js';

const CSV = `name,address,lat,lng,genre,price,note,url,hours,closed,type
会社（BLOCKS MEGURO）,東京都品川区上大崎2-15-19,35.634345,139.716626,会社所在地,,,https://example.com,,,company
こめ笑 目黒店,東京都品川区上大崎2-15-19,35.634541,139.716636,和食,,会社と同じビル,https://example.com,,,shop
`;

test('parseCommand: add', () => {
  const command = parseCommand('add ランチ 新しい店 | 中華 | 東京都目黒区目黒1-5-16 | https://example.com | メモ');
  assert.deepEqual(command, {
    action: 'add',
    meal: 'lunch',
    name: '新しい店',
    fields: { genre: '中華', address: '東京都目黒区目黒1-5-16', url: 'https://example.com', note: 'メモ' }
  });
});

test('parseCommand: edit / remove / list / help', () => {
  assert.deepEqual(parseCommand('edit dinner こめ笑 目黒店 | note=夜も営業'), {
    action: 'edit', meal: 'dinner', name: 'こめ笑 目黒店', fields: { note: '夜も営業' }
  });
  assert.deepEqual(parseCommand('remove lunch こめ笑 目黒店'), { action: 'remove', meal: 'lunch', name: 'こめ笑 目黒店' });
  assert.deepEqual(parseCommand('list ディナー'), { action: 'list', meal: 'dinner' });
  assert.deepEqual(parseCommand(''), { action: 'url' });
  assert.deepEqual(parseCommand('help'), { action: 'help' });
});

test('parseCommand: 不正な入力はエラー', () => {
  assert.throws(() => parseCommand('add lunch 店名だけ'));
  assert.throws(() => parseCommand('bogus lunch 店名'));
  assert.throws(() => parseCommand('edit lunch 店名 | lat=35.6'));
});

test('splitAddressCoords', () => {
  assert.deepEqual(splitAddressCoords('東京都品川区上大崎2-15-19 @35.634,139.717'), {
    address: '東京都品川区上大崎2-15-19', lat: 35.634, lng: 139.717
  });
  assert.deepEqual(splitAddressCoords('東京都品川区上大崎2-15-19'), {
    address: '東京都品川区上大崎2-15-19', lat: null, lng: null
  });
});

test('CSV編集: add/edit/removeと往復', () => {
  const rows = parseCsv(CSV);
  const added = addShop(rows, {
    name: '新しい店', address: '東京都目黒区目黒1-5-16', lat: '35.634668', lng: '139.712980',
    genre: '中華', url: '', note: 'カンマ,入りメモ'
  });
  assert.equal(added.length, 3);
  assert.throws(() => addShop(added, { name: '新しい店' }));

  const edited = editShop(added, '新しい店', { note: '更新済み' });
  assert.equal(edited[2].note, '更新済み');

  const removed = removeShop(edited, '新しい店');
  assert.equal(removed.length, 2);
  assert.throws(() => removeShop(removed, '会社（BLOCKS MEGURO）'));

  assert.deepEqual(parseCsv(serializeCsv(added)), added);
  assert.match(formatShopList(added, 'lunch'), /ランチ 2件/);
});

test('parseGsiResponse / addressVariants', () => {
  assert.deepEqual(
    parseGsiResponse([{ geometry: { coordinates: [139.716626, 35.634345] } }]),
    { lat: '35.634345', lng: '139.716626' }
  );
  assert.equal(parseGsiResponse([]), null);
  assert.ok(addressVariants('東京都品川区上大崎2-15-19').includes('東京都品川区上大崎2丁目15-19'));
});

test('parseCsisResponse / parseHeartRailsResponse', () => {
  assert.deepEqual(
    parseCsisResponse('<result><coordinate><lat>35.634296</lat><lng>139.716537</lng></coordinate></result>'),
    { lat: '35.634296', lng: '139.716537' }
  );
  assert.equal(parseCsisResponse('<result/>'), null);
  assert.deepEqual(
    parseHeartRailsResponse({ response: { location: [{ x: '139.716537', y: '35.634296' }] } }),
    { lat: '35.634296', lng: '139.716537' }
  );
  assert.equal(parseHeartRailsResponse({ response: { error: 'x' } }), null);
});

import { isOpenAt, jstNow, pickRandomShop } from './lib.js';

test('parseCommand: random / search / shortcut / list filter', () => {
  assert.deepEqual(parseCommand('random'), { action: 'random', meal: null });
  assert.deepEqual(parseCommand('抽選 dinner'), { action: 'random', meal: 'dinner' });
  assert.deepEqual(parseCommand('search カレー'), { action: 'search', keyword: 'カレー' });
  assert.deepEqual(parseCommand('lunch カレー'), { action: 'url', meal: 'lunch', genre: 'カレー' });
  assert.deepEqual(parseCommand('list lunch 和食'), { action: 'list', meal: 'lunch', filter: '和食' });
  assert.equal(parseCommand('add lunch 店 | 和食 | 住所 | | | hours=11:30-15:00').fields.hours, '11:30-15:00');
});

test('部分一致 edit/remove と複数一致エラー', () => {
  const rows = parseCsv(CSV);
  assert.equal(editShop(rows, 'こめ笑', { note: 'x' })[1].note, 'x');
  assert.equal(removeShop(rows, 'こめ笑').length, 1);
});

test('isOpenAt / pickRandomShop', () => {
  const rows = parseCsv(CSV.replace('https://example.com,,,shop', 'https://example.com,11:30-15:00,日曜,shop'));
  const mondayNoonJst = jstNow(new Date('2026-12-14T03:00:00Z')); // 月曜12:00 JST
  assert.equal(isOpenAt(rows[1], mondayNoonJst), true);
  assert.match(pickRandomShop(rows, 'lunch', mondayNoonJst, () => 0), /こめ笑/);
  assert.match(formatShopList(rows, 'lunch', '和食', mondayNoonJst), /営業中/);
  assert.match(formatShopList(rows, 'lunch', '中華', mondayNoonJst), /一致するお店はありません/);
});
