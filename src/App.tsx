import { MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  SelectChangeEvent,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import { MealType, ShopRecord } from './types';
import { parseShopCsv } from './utils/csv';

function shopPinIcon(selected: boolean, favorite: boolean, closed = false): L.DivIcon {
  const size = selected ? 34 : 24;
  return L.divIcon({
    className: 'shop-pin',
    html: `<span class="shop-pin-dot${selected ? ' is-selected' : ''}${closed && !selected ? ' is-closed' : ''}">${favorite ? '★' : ''}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2]
  });
}

// BLOCKS MEGURO（東京都品川区上大崎2-15-19）
const COMPANY_LOCATION: [number, number] = [35.634345, 139.716626];
const DEFAULT_ZOOM = 16;
const FAVORITES_KEY = 'gourmegro:favorites';

const companyIcon = L.divIcon({
  className: 'company-pin',
  html: '<span class="company-pin-wrap"><span class="company-pin-dot"></span><span class="company-pin-label">会社</span></span>',
  iconSize: [52, 22],
  iconAnchor: [11, 11]
});

type SortKey = 'distance' | 'name' | 'favorites';

function shopId(shop: ShopRecord): string {
  return `${shop.name}|${shop.address}|${shop.lat}|${shop.lng}`;
}

function isCompanyRecord(shop: ShopRecord): boolean {
  return shop.type === 'company';
}

function sanitizeExternalUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** 会社からの直線距離（メートル）。徒歩時間は分速80mの目安。 */
function distanceMeters(shop: ShopRecord, origin: [number, number] = COMPANY_LOCATION): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const [lat1, lng1] = origin;
  const dLat = toRad(shop.lat - lat1);
  const dLng = toRad(shop.lng - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(shop.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters: number, originLabel = '会社'): string {
  const walkMinutes = Math.max(1, Math.ceil(meters / 80));
  const distance = meters < 15 ? 'すぐ近く' : meters < 1000 ? `約${Math.round(meters / 10) * 10}m` : `約${(meters / 1000).toFixed(1)}km`;
  return meters < 15 ? `${originLabel}から${distance}・徒歩約${walkMinutes}分` : `${originLabel}から${distance}・徒歩約${walkMinutes}分`;
}

/** 閲覧者のタイムゾーンによらず、getHours等が日本時間として読めるDateを返す。 */
function jstNow(): Date {
  const now = new Date();
  return new Date(now.getTime() + (9 * 60 + now.getTimezoneOffset()) * 60 * 1000);
}

function minutesUntilClose(shop: ShopRecord, now = jstNow()): number | null {
  if (!shop.hours || openStatus(shop, now) !== true) return null;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const isWeekend = now.getDay() === 0 || now.getDay() === 6;
  for (const segment of shop.hours.split(/\s+/)) {
    const match = segment.match(/^(平日|土日祝|土日)?(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!match) continue;
    const [, scope, sh, sm, eh, em] = match;
    if (scope === '平日' && isWeekend) continue;
    if ((scope === '土日祝' || scope === '土日') && !isWeekend) continue;
    const start = Number(sh) * 60 + Number(sm);
    let end = Number(eh) * 60 + Number(em);
    if (end <= start) end += 24 * 60;
    const current = minutes < start && end > 24 * 60 ? minutes + 24 * 60 : minutes;
    if (current >= start && current < end) return end - current;
  }
  return null;
}

function googleMapsUrl(shop: ShopRecord): string {
  const query = encodeURIComponent(`${shop.name} ${shop.address}`);
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

function initialMealType(): MealType {
  const hour = jstNow().getHours();
  return hour >= 15 ? 'dinner' : 'lunch';
}

function loadFavorites(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
  } catch {
    return new Set();
  }
}

const WEEKDAY_CHARS = ['日', '月', '火', '水', '木', '金', '土'];

/** hours/closed から現在の営業状態を判定する。判定できない場合は null。 */
function openStatus(shop: ShopRecord, now = jstNow()): boolean | null {
  if (!shop.hours) return null;
  const closed = shop.closed ?? '';
  if (closed && !closed.includes('無休') && !closed.includes('不定休') && !closed.includes('なし')) {
    if (closed.includes(WEEKDAY_CHARS[now.getDay()])) return false;
  }
  const minutes = now.getHours() * 60 + now.getMinutes();
  const isWeekend = now.getDay() === 0 || now.getDay() === 6;
  for (const segment of shop.hours.split(/\s+/)) {
    const match = segment.match(/^(平日|土日祝|土日)?(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!match) continue;
    const [, scope, sh, sm, eh, em] = match;
    if (scope === '平日' && isWeekend) continue;
    if ((scope === '土日祝' || scope === '土日') && !isWeekend) continue;
    const start = Number(sh) * 60 + Number(sm);
    let end = Number(eh) * 60 + Number(em);
    if (end <= start) end += 24 * 60;
    const current = minutes < start && end > 24 * 60 ? minutes + 24 * 60 : minutes;
    if (current >= start && current < end) return true;
  }
  return false;
}

/** 近接するピンを円状にずらして重なりを解消する（表示用座標のみ）。 */
function displayPositions(shops: ShopRecord[]): Map<string, [number, number]> {
  const result = new Map<string, [number, number]>();
  const placed: { lat: number; lng: number }[] = [
    { lat: COMPANY_LOCATION[0], lng: COMPANY_LOCATION[1] }
  ];
  for (const shop of shops) {
    let { lat, lng } = shop;
    let attempt = 0;
    const overlaps = () =>
      placed.some((point) => Math.abs(point.lat - lat) < 0.00035 && Math.abs(point.lng - lng) < 0.00045);
    while (overlaps() && attempt < 12) {
      attempt += 1;
      const angle = (attempt / 6) * Math.PI * 2;
      const radius = 0.00055 * Math.ceil(attempt / 6);
      lat = shop.lat + Math.sin(angle) * radius;
      lng = shop.lng + Math.cos(angle) * radius * 1.25;
    }
    placed.push({ lat, lng });
    result.set(shopId(shop), [lat, lng]);
  }
  return result;
}

function MapViewportController({
  shops,
  selectedShop,
  fitSignal
}: {
  shops: ShopRecord[];
  selectedShop: ShopRecord | null;
  fitSignal: number;
}) {
  const map = useMap();
  const lastFitSignal = useRef(-1);
  useEffect(() => { map.scrollWheelZoom.disable(); }, [map]);

  useEffect(() => {
    if (selectedShop) {
      map.flyTo([selectedShop.lat, selectedShop.lng], Math.max(map.getZoom(), 17), {
        duration: 0.6
      });
    }
  }, [map, selectedShop]);

  useEffect(() => {
    if (fitSignal === lastFitSignal.current || shops.length === 0) return;
    lastFitSignal.current = fitSignal;
    const points: [number, number][] = [
      COMPANY_LOCATION,
      ...shops.map((shop) => [shop.lat, shop.lng] as [number, number])
    ];
    map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [36, 110], paddingBottomRight: [36, 36], maxZoom: 17 });
  }, [map, shops, fitSignal]);

  const shopsKey = shops.map((shop) => shopId(shop)).join(',');
  const lastShopsKey = useRef('');
  useEffect(() => {
    if (shopsKey === lastShopsKey.current) return;
    const isFirst = lastShopsKey.current === '';
    lastShopsKey.current = shopsKey;
    if (isFirst) return;
    const timer = window.setTimeout(() => {
      const points: [number, number][] = [
        COMPANY_LOCATION,
        ...shops.map((shop) => [shop.lat, shop.lng] as [number, number])
      ];
      map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [36, 110], paddingBottomRight: [36, 36], maxZoom: 17 });
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, shopsKey]);

  return null;
}

function SunIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ marginRight: 6, flexShrink: 0 }}>
      <circle cx="12" cy="12" r="4.5" fill="#f9a825" stroke="#ef6c00" strokeWidth="1.5" />
      {Array.from({ length: 8 }).map((_, i) => {
        const angle = (i * Math.PI) / 4;
        const x1 = 12 + Math.cos(angle) * 6.5;
        const y1 = 12 + Math.sin(angle) * 6.5;
        const x2 = 12 + Math.cos(angle) * 9.5;
        const y2 = 12 + Math.sin(angle) * 9.5;
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#ef6c00" strokeWidth="2" strokeLinecap="round" />;
      })}
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ marginRight: 6, flexShrink: 0 }}>
      <path
        d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 1 0 11 11z"
        fill="#ffecb3"
        stroke="#5c6bc0"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="18" cy="5" r="1.1" fill="#9fa8da" />
      <circle cx="21" cy="9" r="0.8" fill="#9fa8da" />
    </svg>
  );
}

const initialParams = new URLSearchParams(window.location.search);

/** 検索用正規化: 小文字化＋ひらがな→カタカナ（「かれー」で「カレー」がヒットする） */
function normalizeForSearch(value: string): string {
  return value.toLowerCase().replace(/[ぁ-ん]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

export default function App() {
  const [mealType, setMealType] = useState<MealType>(
    initialParams.get('meal') === 'dinner' || initialParams.get('meal') === 'lunch'
      ? (initialParams.get('meal') as MealType)
      : initialMealType()
  );
  const [shops, setShops] = useState<ShopRecord[]>([]);
  const [isCsvLoading, setIsCsvLoading] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [query, setQuery] = useState(initialParams.get('q') ?? '');
  const [genre, setGenre] = useState(initialParams.get('genre') ?? 'all');
  const [sortKey, setSortKey] = useState<SortKey>('distance');
  const [favoritesOnly, setFavoritesOnly] = useState(initialParams.get('fav') === '1');
  const [favorites, setFavorites] = useState<Set<string>>(loadFavorites);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [walkMinutes, setWalkMinutes] = useState<number>(Number(initialParams.get('walk')) || 0);
  const [openNowOnly, setOpenNowOnly] = useState(initialParams.get('open') === '1');
  const [helpOpen, setHelpOpen] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<[number, number] | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const origin = currentLocation ?? COMPANY_LOCATION;
  const originLabel = currentLocation ? '現在地' : '会社';

  const toggleCurrentLocation = () => {
    if (currentLocation) { setCurrentLocation(null); return; }
    if (!navigator.geolocation) { setLocationError('このブラウザでは現在地を取得できません。'); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => { setLocationError(null); setCurrentLocation([position.coords.latitude, position.coords.longitude]); },
      () => { setLocationError('現在地を取得できませんでした。ブラウザの位置情報許可を確認してください。'); window.setTimeout(() => setLocationError(null), 6000); },
      { timeout: 8000 }
    );
  };

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = command;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopiedCommand(command);
    window.setTimeout(() => setCopiedCommand((current) => (current === command ? null : current)), 2000);
  };
  const [isRoulette, setIsRoulette] = useState(false);
  const [randomResultId, setRandomResultId] = useState<string | null>(null);
  const [randomTime, setRandomTime] = useState<string>('now');
  const [randomError, setRandomError] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [genreNotice, setGenreNotice] = useState<string | null>(null);
  const markerRefs = useRef(new Map<string, L.Marker>());
  const csvCacheRef = useRef(new Map<MealType, ShopRecord[]>());

  const csvPath = useMemo(() => `${import.meta.env.BASE_URL}data/${mealType}.csv`, [mealType]);

  useEffect(() => {
    let isCancelled = false;
    const fetchMeal = async (meal: MealType) => {
      const response = await fetch(`${import.meta.env.BASE_URL}data/${meal}.csv`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`CSV file was not found (${response.status})`);
      const parsed = parseShopCsv(await response.text());
      csvCacheRef.current.set(meal, parsed);
      return parsed;
    };
    const cached = csvCacheRef.current.get(mealType);
    if (cached) {
      setShops(cached);
      setCsvError(null);
      setIsCsvLoading(false);
      setFitSignal((value) => value + 1);
    } else {
      setIsCsvLoading(true);
      fetchMeal(mealType)
        .then((parsed) => {
          if (isCancelled) return;
          setShops(parsed);
          setCsvError(null);
          setFitSignal((value) => value + 1);
        })
        .catch((error) => {
          console.error(error);
          if (!isCancelled) {
            setShops([]);
            setCsvError(`店舗データを読み込めませんでした。public/data/${mealType}.csv を確認してください。`);
          }
        })
        .finally(() => {
          if (!isCancelled) setIsCsvLoading(false);
        });
    }
    const other: MealType = mealType === 'lunch' ? 'dinner' : 'lunch';
    if (!csvCacheRef.current.has(other)) fetchMeal(other).catch(() => undefined);
    return () => {
      isCancelled = true;
    };
  }, [csvPath, mealType]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
    } catch {
      // localStorage が使えない環境ではお気に入りを保持しない
    }
  }, [favorites]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set('meal', mealType);
    if (genre !== 'all') params.set('genre', genre); else params.delete('genre');
    if (query) params.set('q', query); else params.delete('q');
    if (walkMinutes) params.set('walk', String(walkMinutes)); else params.delete('walk');
    if (favoritesOnly) params.set('fav', '1'); else params.delete('fav');
    if (openNowOnly) params.set('open', '1'); else params.delete('open');
    window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  }, [mealType, genre, query, walkMinutes, favoritesOnly, openNowOnly]);

  const companyRecord = shops.find(isCompanyRecord);
  const regularShops = useMemo(() => shops.filter((shop) => !isCompanyRecord(shop)), [shops]);
  const genres = useMemo(
    () => [...new Set(regularShops.map((shop) => shop.genre).filter((genre): genre is string => Boolean(genre)))].sort(),
    [regularShops]
  );

  const filteredShops = useMemo(() => {
    const normalizedQuery = normalizeForSearch(query.trim());
    const filtered = regularShops.filter((shop) => {
      if (genre !== 'all' && shop.genre !== genre) return false;
      if (favoritesOnly && !favorites.has(shopId(shop))) return false;
      if (walkMinutes && distanceMeters(shop, origin) / 80 > walkMinutes) return false;
      if (openNowOnly && openStatus(shop) !== true) return false;
      if (!normalizedQuery) return true;
      return [shop.name, shop.genre, shop.address, shop.note]
        .filter(Boolean)
        .some((value) => normalizeForSearch(value!).includes(normalizedQuery));
    });
    return [...filtered].sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name, 'ja');
      if (sortKey === 'favorites') {
        const favDiff = Number(favorites.has(shopId(b))) - Number(favorites.has(shopId(a)));
        if (favDiff !== 0) return favDiff;
      }
      return distanceMeters(a, origin) - distanceMeters(b, origin);
    });
  }, [regularShops, query, genre, favoritesOnly, favorites, sortKey, walkMinutes, openNowOnly]);

  const baseShops = useMemo(() => {
    const normalizedQuery = normalizeForSearch(query.trim());
    return regularShops.filter((shop) => {
      if (favoritesOnly && !favorites.has(shopId(shop))) return false;
      if (walkMinutes && distanceMeters(shop, origin) / 80 > walkMinutes) return false;
      if (openNowOnly && openStatus(shop) !== true) return false;
      if (!normalizedQuery) return true;
      return [shop.name, shop.genre, shop.address, shop.note]
        .filter(Boolean)
        .some((value) => normalizeForSearch(value!).includes(normalizedQuery));
    });
  }, [regularShops, query, favoritesOnly, favorites, walkMinutes, openNowOnly, origin]);
  const genreCount = (value: string) => baseShops.filter((shop) => shop.genre === value).length;
  useEffect(() => {
    if (!genreNotice) return;
    const timer = window.setTimeout(() => setGenreNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [genreNotice]);
  useEffect(() => {
    if (genre !== 'all' && baseShops.length > 0 && !baseShops.some((shop) => shop.genre === genre)) {
      setGenreNotice(`「${genre}」は現在の条件にないため全ジャンルに戻しました`);
      setGenre('all');
    }
  }, [genre, baseShops]);

  const pinPositions = useMemo(() => displayPositions(filteredShops), [filteredShops]);
  const randomResult = useMemo(
    () => filteredShops.find((shop) => shopId(shop) === randomResultId) ?? null,
    [filteredShops, randomResultId]
  );

  useEffect(() => {
    if (selectedId && !filteredShops.some((shop) => shopId(shop) === selectedId) && !isRoulette) {
      setSelectedId(null);
      markerRefs.current.forEach((marker) => marker.closePopup());
    }
  }, [filteredShops, selectedId, isRoulette]);

  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [mealType, genre, query, walkMinutes, favoritesOnly, openNowOnly]);

  const selectedShop = useMemo(
    () => filteredShops.find((shop) => shopId(shop) === selectedId) ?? null,
    [filteredShops, selectedId]
  );

  const selectShop = useCallback((shop: ShopRecord, scrollIntoView = false, keepRandom = false, openPopup = true) => {
    const id = shopId(shop);
    if (!keepRandom) setRandomResultId((current) => (current === id ? current : null));
    markerRefs.current.forEach((marker, markerId) => {
      if (markerId !== id) marker.closePopup();
    });
    setSelectedId(id);
    if (openPopup) window.setTimeout(() => markerRefs.current.get(id)?.openPopup(), 650);
    if (scrollIntoView) {
      document.getElementById(`shop-${CSS.escape(id)}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest'
      });
    }
  }, []);

  const onMealTypeChange = (_event: MouseEvent<HTMLElement>, value: MealType | null) => {
    if (!value) return;
    setMealType(value);
    setGenreNotice(null);
    setSelectedId(null);
    setRandomResultId(null);
    setRandomTime('now');
    setRandomError(null);
    markerRefs.current.forEach((marker) => marker.closePopup());
  };

  const randomTargetDate = (): Date | null => {
    if (randomTime === 'all') return null;
    const date = jstNow();
    if (randomTime !== 'now') {
      const [hour, minute] = randomTime.split(':').map(Number);
      date.setHours(hour, minute, 0, 0);
    }
    return date;
  };

  const pickRandom = () => {
    if (filteredShops.length === 0 || isRoulette) return;
    const target = randomTargetDate();
    const eligible = target
      ? filteredShops.filter((shop) => openStatus(shop, target) === true)
      : filteredShops;
    if (eligible.length === 0) {
      setRandomResultId(null);
      setRandomError(
        `${randomTime === 'now' ? '現在' : randomTime}に営業しているお店が、絞り込み条件内にありません。時刻を変えるか「全件対象」にしてください。`
      );
      return;
    }
    setRandomError(null);
    const candidates =
      eligible.length > 1
        ? eligible.filter((shop) => shopId(shop) !== randomResultId)
        : eligible;
    const winner = candidates[Math.floor(Math.random() * candidates.length)];
    setIsRoulette(true);
    setRandomResultId(null);
    let step = 0;
    const totalSteps = 12;
    const tick = () => {
      step += 1;
      if (step >= totalSteps) {
        setIsRoulette(false);
        setRandomResultId(shopId(winner));
        selectShop(winner, true, true, false);
        return;
      }
      const interim = eligible[Math.floor(Math.random() * eligible.length)];
      setSelectedId(shopId(interim));
      window.setTimeout(tick, 60 + step * 22);
    };
    tick();
  };

  const closeRandomResult = useCallback(() => {
    setRandomResultId(null);
    setSelectedId(null);
    markerRefs.current.forEach((marker) => marker.closePopup());
    setFitSignal((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!randomResultId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRandomResult();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [randomResultId, closeRandomResult]);

  const toggleFavorite = (shop: ShopRecord) => {
    const id = shopId(shop);
    setFavorites((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearFilters = () => {
    setQuery('');
    setGenre('all');
    setFavoritesOnly(false);
    setWalkMinutes(0);
    setOpenNowOnly(false);
  };

  const mealLabel = mealType === 'lunch' ? 'ランチ' : 'ディナー';

  return (
    <Box className={mealType === 'dinner' ? 'app-shell night-theme' : 'app-shell'}>
      <Container maxWidth="lg" sx={{ py: { xs: 1, md: 2 }, px: { xs: 1, sm: 2 } }}>
        <Paper
          elevation={6}
          sx={{
            p: { xs: 1.25, md: 3 }, pt: { xs: 1, md: 3 },
            borderRadius: 4,
            backgroundColor: mealType === 'dinner' ? 'rgba(222, 227, 248, 0.97)' : 'rgba(255, 255, 255, 0.92)',
            border: '1px solid rgba(77, 62, 46, 0.12)'
          }}
        >
          <Stack spacing={{ xs: 1, md: 1.4 }}>
            <Stack direction="row" spacing={1.5} alignItems="baseline" flexWrap="wrap" useFlexGap sx={{ px: { xs: 0.75, md: 0 }, pt: { xs: 0.75, md: 0 } }}>
              <Typography
                component="h1"
                sx={{ fontSize: { xs: '1.4rem', md: '2.1rem' }, fontWeight: 700, letterSpacing: '0.03em', lineHeight: 1.2 }}
              >
                GourMegro
              </Typography>
              <Typography color="text.secondary" sx={{ fontSize: { xs: '0.8rem', md: '1rem' } }}>
                目黒の会社周辺グルメマップ
              </Typography>
            </Stack>

            <Stack
              direction={{ xs: 'column', md: 'row' }}
              spacing={1.5}
              justifyContent="space-between"
              alignItems={{ xs: 'stretch', md: 'center' }}
            >
              <ToggleButtonGroup
                color="primary"
                exclusive
                value={mealType}
                onChange={onMealTypeChange}
                aria-label="食事の種類"
                sx={{ width: { xs: '100%', md: 'fit-content' }, '& .MuiToggleButton-root': { flex: 1, whiteSpace: 'nowrap', minWidth: 112 } }}
              >
                <ToggleButton
                  value="lunch"
                  sx={{
                    px: 3,
                    '&.Mui-selected': {
                      backgroundColor: '#ffe082',
                      color: '#5d4037',
                      fontWeight: 700,
                      '&:hover': { backgroundColor: '#ffd54f' }
                    }
                  }}
                >
                  <SunIcon />
                  ランチ
                </ToggleButton>
                <ToggleButton
                  value="dinner"
                  sx={{
                    px: 3,
                    '&.Mui-selected': {
                      backgroundColor: '#283593',
                      color: '#e8eaf6',
                      fontWeight: 700,
                      '&:hover': { backgroundColor: '#1a237e' }
                    }
                  }}
                >
                  <MoonIcon />
                  ディナー
                </ToggleButton>
              </ToggleButtonGroup>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ width: { xs: '100%', md: 'auto' }, '& .MuiButton-root': { whiteSpace: 'nowrap', px: { xs: 1, md: 2 }, fontSize: { xs: '0.8rem', md: '0.875rem' } } }}>
                <Button variant="outlined" sx={{ flex: { xs: '1 1 30%', md: 'none' } }} onClick={() => setHelpOpen(true)}>
                  Slackで編集
                </Button>
                <Button variant="outlined" sx={{ flex: { xs: '1 1 30%', md: 'none' } }} onClick={async () => { await copyCommand(window.location.href); setShareCopied(true); window.setTimeout(() => setShareCopied(false), 2000); }}>
                  {shareCopied ? 'URLコピー済み' : 'URLをコピー'}
                </Button>
                <Button variant={currentLocation ? 'contained' : 'outlined'} sx={{ flex: { xs: '1 1 30%', md: 'none' } }} onClick={toggleCurrentLocation}>
                  {currentLocation ? '会社起点に戻す' : '現在地から測る'}
                </Button>
                <FormControl size="small" sx={{ minWidth: { xs: 0, md: 168 }, flex: { xs: '1 1 40%', md: 'none' } }}>
                  <Select
                    inputProps={{ 'aria-label': 'ランダム対象時刻' }}
                    value={randomTime}
                    onChange={(event: SelectChangeEvent) => setRandomTime(event.target.value)}
                  >
                    <MenuItem value="now">今すぐ行く</MenuItem>
                    {(mealType === 'lunch'
                      ? ['11:30', '12:00', '12:30', '13:00']
                      : ['17:00', '18:00', '19:00', '20:00']
                    ).map((time) => (
                      <MenuItem key={time} value={time}>{time}に行く</MenuItem>
                    ))}
                    <MenuItem value="all">全件対象（営業時間不問）</MenuItem>
                  </Select>
                </FormControl>
                <Button
                  variant="contained"
                  color="secondary"
                  sx={{ flex: { xs: '1 1 50%', md: 'none' }, py: { xs: 1, md: 0.75 } }}
                  onClick={pickRandom}
                  disabled={filteredShops.length === 0 || isRoulette}
                >
                  {isRoulette ? '抽選中…' : '今日はここ（ランダム）'}
                </Button>
              </Stack>
            </Stack>

            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <TextField
                label="店名・ジャンル・住所で検索"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                size="small"
                sx={{ flex: { xs: '1 1 100%', sm: '1 1 auto' } }}
                InputProps={{
                  endAdornment: query ? (
                    <InputAdornment position="end">
                      <IconButton size="small" aria-label="検索をクリア" onClick={() => setQuery('')}>
                        ×
                      </IconButton>
                    </InputAdornment>
                  ) : undefined
                }}
              />
              <FormControl size="small" sx={{ minWidth: 0, flex: { xs: '1.3 1 0', sm: 'none' }, width: { sm: 196 } }}>
                <Select
                  inputProps={{ 'aria-label': '並び順' }}
                  value={sortKey}
                  onChange={(event: SelectChangeEvent) => setSortKey(event.target.value as SortKey)}
                >
                  <MenuItem value="distance">近い順</MenuItem>
                  <MenuItem value="favorites">お気に入り優先</MenuItem>
                  <MenuItem value="name">店名順</MenuItem>
                </Select>
              </FormControl>
              <ToggleButton
                value="favorites"
                selected={favoritesOnly}
                onChange={() => setFavoritesOnly((value) => !value)}
                size="small"
                sx={{ whiteSpace: 'nowrap', px: { xs: 1, sm: 2 }, flex: { xs: '1 1 0', sm: 'none' }, fontSize: { xs: '0.75rem', sm: '0.875rem' }, minWidth: 0, '&.Mui-selected': { backgroundColor: 'secondary.main', color: '#fff', '&:hover': { backgroundColor: 'secondary.dark' } } }}
              >
                ★ お気に入りのみ
              </ToggleButton>
              <ToggleButton
                value="openNow"
                selected={openNowOnly}
                onChange={() => setOpenNowOnly((value) => !value)}
                size="small"
                sx={{ whiteSpace: 'nowrap', px: { xs: 1, sm: 2 }, flex: { xs: '1 1 0', sm: 'none' }, fontSize: { xs: '0.75rem', sm: '0.875rem' }, minWidth: 0, '&.Mui-selected': { backgroundColor: 'secondary.main', color: '#fff', '&:hover': { backgroundColor: 'secondary.dark' } } }}
              >
                今開いてるのみ
              </ToggleButton>
            </Stack>

            <Stack direction="row" spacing={1} alignItems="center" className="filter-chips" sx={{ flexWrap: { xs: 'nowrap', md: 'wrap' }, overflowX: { xs: 'auto', md: 'visible' }, pb: { xs: 0.5, md: 0 }, mx: { xs: -0.5, md: 0 }, px: { xs: 0.5, md: 0 }, '& .MuiChip-root': { flexShrink: 0 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', md: 'block' }, flexShrink: 0, whiteSpace: 'nowrap' }}>ジャンル</Typography>
              <Chip
                label={`全ジャンル ${baseShops.length}`}
                color={genre === 'all' ? 'primary' : 'default'}
                variant={genre === 'all' ? 'filled' : 'outlined'}
                onClick={() => setGenre('all')}
                aria-pressed={genre === 'all'}
              />
              {[...genres].filter((value) => genreCount(value) > 0 || genre === value).sort((a, b) => genreCount(b) - genreCount(a) || a.localeCompare(b, 'ja')).map((value) => (
                <Chip
                  key={value}
                  label={`${value} ${genreCount(value)}`}
                  disabled={genreCount(value) === 0 && genre !== value}
                  color={genre === value ? 'primary' : 'default'}
                  variant={genre === value ? 'filled' : 'outlined'}
                  onClick={() => setGenre(genre === value ? 'all' : value)}
                  aria-pressed={genre === value}
                />
              ))}
              </Stack>
            <Stack direction="row" spacing={1} alignItems="center" className="filter-chips" sx={{ flexWrap: { xs: 'nowrap', md: 'wrap' }, overflowX: { xs: 'auto', md: 'visible' }, pb: { xs: 0.5, md: 0 }, mx: { xs: -0.5, md: 0 }, px: { xs: 0.5, md: 0 }, '& .MuiChip-root': { flexShrink: 0 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', md: 'block' }, flexShrink: 0, whiteSpace: 'nowrap' }}>徒歩</Typography>
              {[
                { label: '徒歩制限なし', value: 0 },
                { label: '徒歩3分以内', value: 3 },
                { label: '徒歩5分以内', value: 5 },
                { label: '徒歩10分以内', value: 10 }
              ].map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  color={walkMinutes === option.value ? 'secondary' : 'default'}
                  variant={walkMinutes === option.value ? 'filled' : 'outlined'}
                  onClick={() => setWalkMinutes(option.value)}
                  aria-pressed={walkMinutes === option.value}
                />
              ))}
            </Stack>

            {genreNotice && <Alert severity="info" onClose={() => setGenreNotice(null)} sx={{ py: 0 }}>{genreNotice}</Alert>}
            <Box sx={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 16, zIndex: 1300, width: 'min(600px, 94vw)', display: 'flex', flexDirection: 'column', gap: 1, filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.25))' }}>
            {randomError && !isRoulette && <Alert severity="warning">{randomError}</Alert>}
            {randomResult && !isRoulette && (
              <Paper
                variant="outlined"
                elevation={8}
                sx={{ p: 2, borderColor: 'secondary.main', borderWidth: 2, backgroundColor: '#f2f8f4', borderRadius: 3 }}
              >
                <Stack direction="column" spacing={1.5}>
                  <Box>
                    <Typography variant="body2" color="text.secondary">今日はここ</Typography>
                    <Typography sx={{ fontWeight: 700, fontSize: '1.15rem', wordBreak: 'keep-all' }}>{randomResult.name}</Typography>
                    <Typography variant="body2">
                      {randomResult.genre}・{formatDistance(distanceMeters(randomResult, origin), originLabel)}
                      {randomResult.hours ? `・${randomResult.hours}` : ''}
                      {randomTime !== 'all'
                        ? `（${randomTime === 'now' ? '現在' : randomTime}時点で営業中）`
                        : openStatus(randomResult) === false
                          ? '（現在は営業時間外）'
                          : ''}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">{randomResult.address}</Typography>
                  </Box>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
                    <Button variant="outlined" onClick={pickRandom} sx={{ whiteSpace: 'nowrap' }}>もう一回</Button>
                    <Button variant="outlined" color="inherit" onClick={closeRandomResult} sx={{ whiteSpace: 'nowrap', ml: 'auto' }}>閉じる</Button>
                    <Button
                      variant="contained"
                      color="secondary"
                      href={googleMapsUrl(randomResult)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span style={{ whiteSpace: 'nowrap' }}>Googleマップで開く</span>
                    </Button>
                  </Stack>
                </Stack>
              </Paper>
            )}
            </Box>

            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip
                color="primary"
                variant="outlined"
                label={isCsvLoading ? '読み込み中…' : `${mealLabel} ${filteredShops.length}件`}
              />
              {companyRecord && <Chip variant="outlined" label={`起点：${companyRecord.name}`} />}
              {selectedShop && <Chip color="secondary" label={`選択中：${selectedShop.name}`} />}
            </Stack>

            {csvError && <Alert severity="error">{csvError}</Alert>}
            {locationError && <Alert severity="warning" onClose={() => setLocationError(null)}>{locationError}</Alert>}

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.35fr) minmax(300px, 1fr)' },
                gap: 2,
                alignItems: 'start'
              }}
            >
              <Box sx={{ position: 'relative', zIndex: 500 }}>
                <Box sx={{ position: 'absolute', left: 8, bottom: 8, zIndex: 450, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 2, px: { xs: 0.8, md: 1.2 }, py: 0.5, fontSize: { xs: '0.62rem', md: '0.72rem' }, display: 'flex', gap: { xs: 0.6, md: 1 }, flexWrap: 'nowrap', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
                  <span><span style={{ color: '#d32f2f' }}>●</span> 会社</span>
                  <span><span style={{ color: '#2e7d32' }}>●</span> 営業中</span>
                  <span><span style={{ color: '#757575' }}>●</span> 時間外</span>
                  <span><span style={{ color: '#ef6c00' }}>●</span> 選択中</span>
                  <span>★ お気に入り</span>
                </Box>
                <Button size="small" variant="contained" color="inherit" onClick={() => { setSelectedId(null); markerRefs.current.forEach((marker) => marker.closePopup()); setFitSignal((value) => value + 1); }} sx={{ position: 'absolute', right: 8, top: 8, zIndex: 600, backgroundColor: 'rgba(255,255,255,0.95)', color: '#333', boxShadow: 2 }}>
                  全体を表示
                </Button>
                <Box
                  sx={{
                    width: '100%',
                    height: { xs: 320, md: 560 },
                    borderRadius: 3,
                    border: '1px solid #d8cebb',
                    overflow: 'hidden',
                    '& .leaflet-container': { width: '100%', height: '100%' }
                  }}
                >
                  <MapContainer center={COMPANY_LOCATION} zoom={DEFAULT_ZOOM} minZoom={14} scrollWheelZoom={false} dragging={!(typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches)} touchZoom>
                    <TileLayer
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <MapViewportController
                      shops={filteredShops}
                      selectedShop={selectedShop}
                      fitSignal={fitSignal}
                    />
                    {companyRecord && (
                      <Marker position={[companyRecord.lat, companyRecord.lng]} icon={companyIcon}>
                        <Popup>
                          <Stack spacing={0.4} sx={{ width: 200, maxWidth: '68vw' }}>
                            <Chip size="small" color="error" variant="outlined" label="会社" sx={{ width: 'fit-content' }} />
                            <Typography sx={{ fontWeight: 700 }}>{companyRecord.name}</Typography>
                            <Typography variant="body2">{companyRecord.address}</Typography>
                          </Stack>
                        </Popup>
                      </Marker>
                    )}
                    {filteredShops.map((shop) => {
                      const id = shopId(shop);
                      const safeUrl = sanitizeExternalUrl(shop.url);
                      return (
                        <Marker
                          key={id}
                          title={shop.name}
                          position={pinPositions.get(id) ?? [shop.lat, shop.lng]}
                          icon={shopPinIcon(id === selectedId, favorites.has(id), openStatus(shop) === false)}
                          zIndexOffset={id === selectedId ? 1000 : 0}
                          ref={(marker) => {
                            if (marker) markerRefs.current.set(id, marker);
                            else markerRefs.current.delete(id);
                          }}
                          eventHandlers={{ click: () => selectShop(shop, true) }}
                        >
                          <Popup autoPanPaddingTopLeft={[16, 60]} autoPanPaddingBottomRight={[16, 16]} maxHeight={300} maxWidth={250} minWidth={0}>
                            <Stack spacing={0.4} sx={{ width: 215, maxWidth: '68vw', '& .MuiTypography-root': { fontSize: '0.82rem', lineHeight: 1.4, overflowWrap: 'anywhere' } }}>
                              <Typography sx={{ fontWeight: 700, fontSize: '0.95rem' }}>{shop.name}</Typography>
                              {shop.genre && <Typography variant="body2">{shop.genre}</Typography>}
                              <Typography variant="body2">{formatDistance(distanceMeters(shop, origin), originLabel)}</Typography>
                              {shop.hours && (
                                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                                  {openStatus(shop) !== null && (
                                    <Chip size="small" color={openStatus(shop) ? 'success' : 'default'} variant={openStatus(shop) ? 'filled' : 'outlined'} label={openStatus(shop) ? '営業中' : '営業時間外'} />
                                  )}
                                  <Typography variant="body2">{`${shop.hours}${shop.closed ? `（定休日: ${shop.closed}）` : ''}`}</Typography>
                                </Stack>
                              )}
                              {shop.address && <Typography variant="body2">{shop.address}</Typography>}
                              {shop.note && <Typography variant="body2">{shop.note}</Typography>}
                              <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ "& a, & button": { whiteSpace: "nowrap" } }}>
                                <Link href={googleMapsUrl(shop)} target="_blank" rel="noopener noreferrer">
                                  Googleマップで開く
                                </Link>
                                {safeUrl && (
                                  <Link href={safeUrl} target="_blank" rel="noopener noreferrer">
                                    店舗ページ
                                  </Link>
                                )}
                                <Link component="button" type="button" onClick={() => toggleFavorite(shop)}>
                                  {favorites.has(id) ? '★ お気に入り解除' : '☆ お気に入り'}
                                </Link>
                              </Stack>
                            </Stack>
                          </Popup>
                        </Marker>
                      );
                    })}
                  </MapContainer>
                </Box>
                {isCsvLoading && (
                  <Stack
                    alignItems="center"
                    justifyContent="center"
                    sx={{
                      position: 'absolute',
                      inset: 0,
                      backgroundColor: 'rgba(252, 249, 243, 0.65)',
                      borderRadius: 3
                    }}
                  >
                    <CircularProgress color="secondary" />
                  </Stack>
                )}
              </Box>

              <Box ref={listRef} sx={{ maxHeight: { md: 560 }, overflowY: { md: 'auto' }, pr: { md: 0.5 } }}>
                <Typography variant="h6" sx={{ mb: 1 }}>{mealLabel}のお店</Typography>
                {filteredShops.length === 0 && !isCsvLoading ? (
                  <Stack spacing={1.5} alignItems="flex-start">
                    <Typography color="text.secondary">
                      条件に合うお店がありません。検索条件を変えてみてください。
                    </Typography>
                    <Button variant="outlined" size="small" onClick={clearFilters}>
                      条件をリセット
                    </Button>
                  </Stack>
                ) : (
                  <Stack spacing={1.2}>
                    {filteredShops.map((shop) => {
                      const id = shopId(shop);
                      const safeUrl = sanitizeExternalUrl(shop.url);
                      const isSelected = id === selectedId;
                      const isFavorite = favorites.has(id);
                      return (
                        <Paper
                          key={id}
                          id={`shop-${id}`}
                          variant="outlined"
                          onClick={() => selectShop(shop)}
                          tabIndex={0}
                          role="button"
                          aria-pressed={isSelected}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              selectShop(shop);
                            }
                          }}
                          sx={{
                            p: 1.5,
                            cursor: 'pointer',
                            borderColor: isSelected ? 'secondary.main' : '#e0d5c2',
                            borderWidth: isSelected ? 2 : 1,
                            backgroundColor: isSelected ? 'rgba(47, 111, 82, 0.06)' : 'transparent',
                            opacity: openStatus(shop) === false && !isSelected ? 0.72 : 1,
                            transition: 'box-shadow 0.15s, border-color 0.15s',
                            '&:hover': { boxShadow: 2, borderColor: 'secondary.main' }
                          }}
                        >
                          <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                            <Typography sx={{ fontWeight: 700 }}>{shop.name}</Typography>
                            <IconButton
                              size="small"
                              aria-label={isFavorite ? `${shop.name}をお気に入りから外す` : `${shop.name}をお気に入りに追加`}
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleFavorite(shop);
                              }}
                              sx={{ color: isFavorite ? '#e6a817' : 'text.disabled', mt: -0.5 }}
                            >
                              {isFavorite ? '★' : '☆'}
                            </IconButton>
                          </Stack>
                          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ my: 0.5 }}>
                            {shop.genre && <Chip size="small" label={shop.genre} />}
                            <Chip size="small" variant="outlined" label={formatDistance(distanceMeters(shop, origin), originLabel)} />
                            {shop.price && <Chip size="small" variant="outlined" label={shop.price} />}
                            {openStatus(shop) === true && <Chip size="small" color="success" label="営業中" />}
                            {(() => { const remain = minutesUntilClose(shop); return remain !== null && remain <= 45 ? <Chip size="small" color="warning" label={`あと${remain}分で閉店`} /> : null; })()}
                            {openStatus(shop) === false && <Chip size="small" label="営業時間外" />}
                          </Stack>
                          {shop.hours && (
                            <Typography variant="body2" color="text.secondary">
                              {shop.hours}
                              {shop.closed ? `（定休日: ${shop.closed}）` : ''}
                            </Typography>
                          )}
                          {shop.address && (
                            <Typography variant="body2" color="text.secondary">{shop.address}</Typography>
                          )}
                          {shop.note && <Typography variant="body2">{shop.note}</Typography>}
                          <Stack direction="row" spacing={1.5} sx={{ mt: 0.5 }}>
                            <Link
                              href={googleMapsUrl(shop)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(event) => event.stopPropagation()}
                            >
                              Googleマップで開く
                            </Link>
                            {safeUrl && (
                              <Link
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(event) => event.stopPropagation()}
                              >
                                店舗ページ
                              </Link>
                            )}
                          </Stack>
                        </Paper>
                      );
                    })}
                  </Stack>
                )}
              </Box>
            </Box>

            <Typography variant="body2" color="text.secondary">
              距離は会社からの直線距離、徒歩時間は分速80mでの目安です。営業時間・定休日は公開情報に基づく目安で、臨時休業等は店舗ページで確認してください。
            </Typography>
          </Stack>
        </Paper>
      </Container>

      <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Slackでお店を編集する</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ pb: 1 }}>
            <Typography variant="body2">
              Slackで <code>/gourmegro</code> だけ打つとこの地図のURLが返ります。コマンドを使うとお店を追加・編集・削除できます。変更はGitHubにcommitされ、数分で地図に反映されます。
            </Typography>
            {[
              ['/gourmegro', '地図のURL'],
              ['/gourmegro random', '今の時間帯に営業中のお店を1件抽選'],
              ['/gourmegro list lunch カレー', '一覧（近い順・営業状態付き、絞り込み可）'],
              ['/gourmegro search キーワード', 'ランチ・ディナー両方から検索'],
              ['/gourmegro lunch カレー', '絞り込んだ地図のURL'],
              ['/gourmegro add lunch 店名 | ジャンル | 住所 | URL | メモ', 'お店を追加'],
              ['/gourmegro edit lunch 店名 | genre=中華 | hours=11:30-15:00 | closed=日曜', 'お店を編集（店名は部分一致可）'],
              ['/gourmegro remove lunch 店名', 'お店を削除']
            ].map(([command, description]) => (
              <Paper
                key={command}
                variant="outlined"
                sx={{ p: 1, pl: 1.5, display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 0.5 }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Box component="code" sx={{ display: 'block', fontFamily: 'monospace', fontSize: '0.85rem', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: 'normal' }}>
                    {command}
                  </Box>
                  <Typography variant="caption" color="text.secondary">{description}</Typography>
                </Box>
                <Button size="small" variant="outlined" onClick={() => copyCommand(command)} sx={{ alignSelf: 'flex-end' }}>
                  {copiedCommand === command ? 'コピー済み' : 'コピー'}
                </Button>
              </Paper>
            ))}
            <Typography variant="body2" color="text.secondary">
              lunch は dinner / ランチ / ディナー でも指定できます。住所から座標は自動取得されます。
            </Typography>
          </Stack>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
