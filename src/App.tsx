import { MouseEvent, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Container,
  Link,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import L from 'leaflet';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import { MealType, ShopRecord } from './types';
import { parseShopCsv } from './utils/csv';

delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;

L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow
});

const defaultLeafletIcon = new L.Icon.Default();

const COMPANY_LOCATION: [number, number] = [35.6338, 139.7156];
const DEFAULT_ZOOM = 15;

const companyIcon = L.divIcon({
  className: 'company-pin',
  html: '<span class="company-pin-dot"></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9]
});

function isCompanyRecord(shop: ShopRecord): boolean {
  return shop.type === 'company';
}

function sanitizeExternalUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }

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

function MapViewportController({
  shops,
  shouldAutoFit
}: {
  shops: ShopRecord[];
  shouldAutoFit: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (!shouldAutoFit || shops.length === 0) {
      map.setView(COMPANY_LOCATION, DEFAULT_ZOOM);
      return;
    }

    if (shops.length === 1) {
      map.setView([shops[0].lat, shops[0].lng], 16);
      return;
    }

    const bounds = L.latLngBounds(shops.map((shop) => [shop.lat, shop.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [64, 64] });
  }, [map, shops, shouldAutoFit]);

  return null;
}

export default function App() {
  const [mealType, setMealType] = useState<MealType>('lunch');
  const [shops, setShops] = useState<ShopRecord[]>([]);
  const [hasUserToggledMeal, setHasUserToggledMeal] = useState(false);
  const [isMapLoading, setIsMapLoading] = useState(true);
  const [isCsvLoading, setIsCsvLoading] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);

  const csvPath = useMemo(() => `${import.meta.env.BASE_URL}data/${mealType}.csv`, [mealType]);

  useEffect(() => {
    let isCancelled = false;

    const loadCsv = async () => {
      setIsCsvLoading(true);

      try {
        const response = await fetch(csvPath, { cache: 'no-store' });

        if (!response.ok) {
          throw new Error(`CSV file was not found (${response.status})`);
        }

        const text = await response.text();
        const parsedShops = parseShopCsv(text);

        if (!isCancelled) {
          setShops(parsedShops);
          setCsvError(null);
        }
      } catch (error) {
        console.error(error);

        if (!isCancelled) {
          setShops([]);
          setCsvError(
            `Failed to load CSV. Check public/data/${mealType}.csv and the header format.`
          );
        }
      } finally {
        if (!isCancelled) {
          setIsCsvLoading(false);
        }
      }
    };

    loadCsv();

    return () => {
      isCancelled = true;
    };
  }, [csvPath, mealType]);

  const onMealTypeChange = (_event: MouseEvent<HTMLElement>, value: MealType | null) => {
    if (value) {
      setMealType(value);
      setHasUserToggledMeal(true);
    }
  };

  const hasLoadingOverlay = isMapLoading || isCsvLoading;
  const companyRecord = shops.find((shop) => isCompanyRecord(shop));
  const regularShops = shops.filter((shop) => !isCompanyRecord(shop));

  return (
    <Box className="app-shell">
      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 5 } }}>
        <Paper
          elevation={6}
          sx={{
            p: { xs: 2, md: 4 },
            borderRadius: 4,
            backgroundColor: 'rgba(255, 255, 255, 0.9)',
            border: '1px solid rgba(77, 62, 46, 0.12)'
          }}
        >
          <Stack spacing={2.5}>
            <Typography
              component="h1"
              sx={{
                fontSize: { xs: '1.6rem', md: '2rem' },
                fontWeight: 700,
                letterSpacing: '0.03em'
              }}
            >
              GourMeguro
            </Typography>

            <Typography color="text.secondary" sx={{ fontSize: { xs: '0.9rem', md: '1rem' } }}>
              Red: Office location / Blue: Shops
            </Typography>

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
                sx={{ width: { xs: '100%', md: 'fit-content' } }}
              >
                <ToggleButton value="lunch" sx={{ px: 4 }}>
                  Lunch
                </ToggleButton>
                <ToggleButton value="dinner" sx={{ px: 4 }}>
                  Dinner
                </ToggleButton>
              </ToggleButtonGroup>

              <Stack direction="row" spacing={1}>
                <Chip
                  color="primary"
                  variant="outlined"
                  label={`Current: ${mealType === 'lunch' ? 'Lunch' : 'Dinner'}`}
                />
                <Chip variant="outlined" label={`Shops: ${regularShops.length}`} />
              </Stack>
            </Stack>

            {csvError && <Alert severity="error">{csvError}</Alert>}

            <Box sx={{ position: 'relative' }}>
              <Box
                sx={{
                  width: '100%',
                  height: { xs: 360, md: 560 },
                  borderRadius: 3,
                  border: '1px solid #d8cebb',
                  overflow: 'hidden',
                  boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.4)',
                  '& .leaflet-container': {
                    width: '100%',
                    height: '100%'
                  }
                }}
              >
                <MapContainer
                  center={COMPANY_LOCATION}
                  zoom={DEFAULT_ZOOM}
                  scrollWheelZoom
                  whenReady={() => setIsMapLoading(false)}
                >
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  <MapViewportController shops={shops} shouldAutoFit={hasUserToggledMeal} />
                  {shops.map((shop) => {
                    const safeUrl = sanitizeExternalUrl(shop.url);
                    const markerIconInstance = isCompanyRecord(shop) ? companyIcon : defaultLeafletIcon;

                    return (
                      <Marker
                        key={`${shop.name}-${shop.lat}-${shop.lng}`}
                        position={[shop.lat, shop.lng]}
                        icon={markerIconInstance}
                      >
                        <Popup>
                          <Stack spacing={0.5} sx={{ minWidth: 200 }}>
                            {isCompanyRecord(shop) && (
                              <Chip
                                size="small"
                                color="error"
                                variant="outlined"
                                label="Office location"
                                sx={{ width: 'fit-content' }}
                              />
                            )}
                            <Typography sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
                              {shop.name}
                            </Typography>
                            {shop.genre && <Typography variant="body2">Genre: {shop.genre}</Typography>}
                            {shop.price && <Typography variant="body2">Budget: {shop.price}</Typography>}
                            {shop.address && <Typography variant="body2">Address: {shop.address}</Typography>}
                            {shop.note && <Typography variant="body2">{shop.note}</Typography>}
                            {safeUrl && (
                              <Link href={safeUrl} target="_blank" rel="noopener noreferrer">
                                Shop page
                              </Link>
                            )}
                          </Stack>
                        </Popup>
                      </Marker>
                    );
                  })}
                </MapContainer>
              </Box>

              {hasLoadingOverlay && (
                <Stack
                  alignItems="center"
                  justifyContent="center"
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    backdropFilter: 'blur(1px)',
                    backgroundColor: 'rgba(252, 249, 243, 0.65)'
                  }}
                >
                  <CircularProgress color="secondary" />
                </Stack>
              )}
            </Box>

            {companyRecord && (
              <Paper variant="outlined" sx={{ p: 1.5, borderColor: '#ef9a9a', backgroundColor: '#fff5f5' }}>
                <Stack spacing={0.5}>
                  <Chip
                    size="small"
                    color="error"
                    variant="outlined"
                    label="Office location"
                    sx={{ width: 'fit-content' }}
                  />
                  <Typography sx={{ fontWeight: 700 }}>{companyRecord.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Address: {companyRecord.address}
                  </Typography>
                </Stack>
              </Paper>
            )}

            <Box>
              <Typography variant="h6" sx={{ mb: 1 }}>
                Shop list
              </Typography>

              {regularShops.length === 0 ? (
                <Typography color="text.secondary" sx={{ fontSize: '0.95rem' }}>
                  CSV is empty or failed to load. Check public/data/{mealType}.csv.
                </Typography>
              ) : (
                <Stack spacing={1.2}>
                  {regularShops.map((shop) => {
                    const safeUrl = sanitizeExternalUrl(shop.url);

                    return (
                      <Paper
                        key={`${shop.name}-${shop.lat}-${shop.lng}`}
                        variant="outlined"
                        sx={{ p: 1.5, borderColor: '#e0d5c2' }}
                      >
                        <Typography sx={{ fontWeight: 700 }}>{shop.name}</Typography>
                        {shop.genre && (
                          <Typography variant="body2" color="text.secondary">
                            Genre: {shop.genre}
                          </Typography>
                        )}
                        {shop.price && (
                          <Typography variant="body2" color="text.secondary">
                            Budget: {shop.price}
                          </Typography>
                        )}
                        {shop.address && (
                          <Typography variant="body2" color="text.secondary">
                            Address: {shop.address}
                          </Typography>
                        )}
                        {shop.note && <Typography variant="body2">{shop.note}</Typography>}
                        {safeUrl && (
                          <Link href={safeUrl} target="_blank" rel="noopener noreferrer">
                            Shop page
                          </Link>
                        )}
                      </Paper>
                    );
                  })}
                </Stack>
              )}
            </Box>
          </Stack>
        </Paper>
      </Container>
    </Box>
  );
}
