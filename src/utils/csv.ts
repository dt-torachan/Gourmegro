import { ShopRecord } from '../types';

const REQUIRED_HEADERS = ['name', 'lat', 'lng'];

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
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

function normalizeLines(csvText: string): string[] {
  return csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

function mapRow(headers: string[], cells: string[]): Record<string, string> {
  const row: Record<string, string> = {};

  headers.forEach((header, index) => {
    row[header] = cells[index] ?? '';
  });

  return row;
}

export function parseShopCsv(csvText: string): ShopRecord[] {
  const lines = normalizeLines(csvText);

  if (lines.length === 0) {
    return [];
  }

  const headers = splitCsvLine(lines[0]).map((header) => header.toLowerCase());
  const missingHeader = REQUIRED_HEADERS.find((requiredHeader) => !headers.includes(requiredHeader));

  if (missingHeader) {
    throw new Error(`CSV header is missing required column: ${missingHeader}`);
  }

  const shops: ShopRecord[] = [];

  lines.slice(1).forEach((line) => {
    const row = mapRow(headers, splitCsvLine(line));
    const lat = Number.parseFloat(row.lat);
    const lng = Number.parseFloat(row.lng);

    if (!row.name || Number.isNaN(lat) || Number.isNaN(lng)) {
      return;
    }

    const normalizedType = (row.type ?? '').toLowerCase();
    const type = normalizedType === 'company' ? 'company' : 'shop';

    shops.push({
      name: row.name,
      address: row.address ?? '',
      lat,
      lng,
      genre: row.genre ?? '',
      price: row.price ?? '',
      note: row.note ?? '',
      url: row.url ?? '',
      hours: row.hours ?? '',
      closed: row.closed ?? '',
      type
    });
  });

  return shops;
}