import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MapContainer,
  TileLayer,
  Marker,
  ZoomControl,
  Circle,
  Polyline,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import apiClient from '../api/axios';
import { socket } from '../api/socket';
import {
  VIRAC_HUB,
  getCoordinatesForDestination,
} from '../components/townCoordinates';

// Public commuter tracking page.
//
// Current Terminalink rules:
// - A van has one unfinished trip at a time because its permanent QR identifies
//   the van, not an individual trip.
// - Terminal QR check-in changes the trip to RETURN / BOARDING immediately.
// - Every checked-in van may board simultaneously. There are no cooperative
//   FIFO queues, queue positions, or waiting-for-another-van states.
// - The backend is authoritative for seat counts and resets them to Van.capacity
//   at terminal check-in.
// - /trips/live returns all unfinished trips plus completed trips for the
//   current Asia/Manila calendar day.
// - Completed trips remain visible in the Completed today section but are not
//   plotted as active vehicles on the map.

const MAP_CENTER = [13.5820477, 124.2192987];
const REFETCH_INTERVAL_MS = 30_000;
const GPS_STALE_THRESHOLD_MS = 60_000;
const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving';

const HOME_TERMINAL_NAME =
  'Provincial Integrated Transport Terminal and Business Complex';
const HOME_TERMINAL_SHORT = 'Terminal';
const THEME_KEY = 'terminalink_admin_theme';

const BOARDING_STATUSES = ['BOARDING'];
const DRIVING_STATUSES = [
  'DEPARTING',
  'DEPARTED',
  'ARRIVING',
  'DELAYED',
];
const LEGACY_TERMINAL_STATUSES = ['QUEUED'];
const ETA_STATUSES = [
  'DEPARTING',
  'DEPARTED',
  'ARRIVING',
  'DELAYED',
];
const MAP_VISIBLE_STATUSES = [
  ...BOARDING_STATUSES,
  ...DRIVING_STATUSES,
  ...LEGACY_TERMINAL_STATUSES,
];
const STATUS_PRIORITY = [
  'DEPARTED',
  'ARRIVING',
  'DEPARTING',
  'DELAYED',
  'BOARDING',
  'QUEUED',
];

const STOPPED_THRESHOLD_KMH = 2;
const MOVING_HEADING_KMH = 4;
const LOW_ACCURACY_THRESHOLD_M = 75;
const UNUSABLE_ACCURACY_M = 250;
const ROUTE_RECALC_DISTANCE_M = 250;

const EMPTY_ROUTE = {
  tripId: null,
  coords: [],
  loading: false,
  error: '',
  distanceMeters: null,
  durationSeconds: null,
};

const TABS = [
  { id: 'vans', label: 'Vans', icon: 'list' },
  { id: 'map', label: 'Map', icon: 'map' },
];

// ─── Van colour = municipality of origin ─────────────────────────────────────

const TOWN_COLORS = {
  gigmoto: '#2563eb',
  viga: '#dc2626',
  virac: '#059669',
  baras: '#d97706',
  bato: '#7c3aed',
  caramoran: '#0891b2',
  pandan: '#db2777',
  panganiban: '#ea580c',
  'san andres': '#65a30d',
  'san miguel': '#0d9488',
  bagamanoc: '#4f46e5',
};

const FALLBACK_COLORS = [
  '#be185d',
  '#0369a1',
  '#a16207',
  '#6d28d9',
  '#15803d',
  '#b91c1c',
];

const UNKNOWN_TOWN_COLOR = '#475467';

function hashString(value) {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }

  return hash;
}

const normaliseTown = (name) =>
  String(name ?? '')
    .replace(/\s*terminal$/i, '')
    .trim()
    .toLowerCase();

function townColor(key) {
  if (!key || key === 'unknown') return UNKNOWN_TOWN_COLOR;
  if (TOWN_COLORS[key]) return TOWN_COLORS[key];

  const match = Object.keys(TOWN_COLORS).find(
    (town) => key.startsWith(town) || town.startsWith(key),
  );

  if (match) return TOWN_COLORS[match];

  return FALLBACK_COLORS[hashString(key) % FALLBACK_COLORS.length];
}

// ─── Status ──────────────────────────────────────────────────────────────────

const STATUS_META = {
  BOARDING: {
    label: 'Boarding now',
    tone: 'ok',
    hex: '#059669',
  },
  DEPARTING: {
    label: 'Preparing to depart',
    tone: 'warn',
    hex: '#d97706',
  },
  DEPARTED: {
    label: 'On the road',
    tone: 'info',
    hex: '#2563eb',
  },
  ARRIVING: {
    label: 'On the road',
    tone: 'info',
    hex: '#2563eb',
  },
  QUEUED: {
    label: 'Terminal status updating',
    tone: 'warn',
    hex: '#d97706',
  },
  DELAYED: {
    label: 'Delayed',
    tone: 'warn',
    hex: '#ea580c',
  },
  COMPLETED: {
    label: 'Completed',
    tone: 'muted',
    hex: '#667085',
  },
};

const statusMeta = (status) =>
  STATUS_META[status] ?? STATUS_META.DEPARTED;

// ─── Theme ───────────────────────────────────────────────────────────────────

const THEME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
.ui-root{
  --bg:#F2F4F7;--surface:#FFFFFF;--surface-2:#F6F8FA;--text:#0B1220;--muted:#475467;--line:#E4E7EC;
  --primary:#00873D;--on-primary:#FFFFFF;--primary-bg:#E3F5EA;
  --ok:#067647;--ok-bg:#E3F5EA;--warn:#B54708;--warn-bg:#FFF1DB;--bad:#B42318;--bad-bg:#FEE9E7;
  --info:#175CD3;--info-bg:#E6EEFD;--violet:#5925DC;--violet-bg:#EEE9FE;--neutral-bg:#EAECF0;
  --shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.08);
  --scrim:rgba(11,18,32,.5);
  font-family:'Plus Jakarta Sans',Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
  background:var(--bg);color:var(--text);color-scheme:light;
  -webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;
}
.ui-root[data-theme="dark"]{
  --bg:#0B0F14;--surface:#151B23;--surface-2:#1B232D;--text:#F4F6F8;--muted:#A9B3C1;--line:#2A3441;
  --primary:#3DD879;--on-primary:#04210F;--primary-bg:#11301E;
  --ok:#5EE09A;--ok-bg:#11301E;--warn:#FDB35C;--warn-bg:#3A2610;--bad:#FF8F85;--bad-bg:#3D1613;
  --info:#8DB8FF;--info-bg:#14264A;--violet:#BDA8FF;--violet-bg:#2A1F55;--neutral-bg:#222B37;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 4px 14px rgba(0,0,0,.35);
  --scrim:rgba(0,0,0,.65);color-scheme:dark;
}
.ui-root *:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.num{font-variant-numeric:tabular-nums;font-weight:800;letter-spacing:-.02em}
.ui-card{background:var(--surface);box-shadow:var(--shadow)}
.ui-soft{background:var(--surface-2)}
.ui-line{border-color:var(--line)}
.ui-divide>*+*{border-top:1px solid var(--line)}
.c-muted{color:var(--muted)}.c-primary{color:var(--primary)}.c-ok{color:var(--ok)}.c-warn{color:var(--warn)}
.c-bad{color:var(--bad)}.c-info{color:var(--info)}.c-violet{color:var(--violet)}
.chip-ok{background:var(--ok-bg);color:var(--ok)}
.chip-warn{background:var(--warn-bg);color:var(--warn)}
.chip-bad{background:var(--bad-bg);color:var(--bad)}
.chip-info{background:var(--info-bg);color:var(--info)}
.chip-violet{background:var(--violet-bg);color:var(--violet)}
.chip-muted{background:var(--neutral-bg);color:var(--muted)}
.chip-primary{background:var(--primary-bg);color:var(--primary)}
.ui-btn{border:1.5px solid transparent;transition:background .15s,filter .15s,transform .1s;touch-action:manipulation}
.ui-btn:active:not(:disabled){transform:scale(.98)}
.ui-btn:disabled{opacity:.5;cursor:not-allowed}
.b-default{background:var(--surface);color:var(--text);border-color:var(--line)}
.b-primary{background:var(--primary);color:var(--on-primary)}
.b-ghost{background:transparent;color:var(--text)}
@media (hover:hover){
  .b-default:hover:not(:disabled),.b-ghost:hover:not(:disabled){background:var(--surface-2)}
  .b-primary:hover:not(:disabled){filter:brightness(.92)}
  .ui-row:hover{background:var(--surface-2)}
}
.ui-row{transition:background .12s}
.ui-row:active{background:var(--surface-2)}
.town-pill{border:1.5px solid var(--line);background:var(--surface);color:var(--text);transition:background .12s,border-color .12s;touch-action:manipulation}
.town-pill[aria-pressed="true"]{background:var(--text);color:var(--surface);border-color:var(--text)}
.no-scrollbar{scrollbar-width:none;-ms-overflow-style:none}
.no-scrollbar::-webkit-scrollbar{display:none}
.ui-header{background:var(--surface);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top)}
.ui-nav{background:var(--surface);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom);box-shadow:0 -4px 14px rgba(16,24,40,.06)}
.ui-pad{padding-left:max(1rem,env(safe-area-inset-left));padding-right:max(1rem,env(safe-area-inset-right))}
.van-marker{transition:transform 1.2s linear}
.ui-map-overlay{background:var(--surface);box-shadow:var(--shadow)}
@keyframes sheet-up{from{transform:translateY(100%)}to{transform:none}}
@keyframes fade-in{from{opacity:0}to{opacity:1}}
@keyframes pop-in{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}
.sheet-scrim{background:var(--scrim);animation:fade-in .18s ease-out}
.sheet-panel{background:var(--surface);box-shadow:0 -10px 40px rgba(16,24,40,.22);max-height:92vh;max-height:92dvh;animation:sheet-up .26s cubic-bezier(.2,.8,.2,1)}
.sheet-handle{touch-action:none;cursor:grab}
.sheet-bar{background:var(--line);filter:brightness(.85)}
.sheet-safe{padding-bottom:calc(.75rem + env(safe-area-inset-bottom))}
@media (min-width:768px){
  .sheet-panel{box-shadow:0 24px 64px rgba(16,24,40,.28);max-height:88vh;max-height:88dvh;animation:pop-in .18s ease-out}
  .sheet-safe{padding-bottom:1rem}
}
@media (min-width:1024px){
  .sheet-dock-wrap{background:transparent!important;pointer-events:none;align-items:flex-start!important;justify-content:flex-end!important;padding:1rem!important}
  .sheet-dock-wrap .sheet-panel{pointer-events:auto;max-width:24rem!important;margin-top:4.25rem;max-height:calc(100dvh - 7rem);box-shadow:0 12px 40px rgba(0,0,0,.22)}
}
@media (prefers-reduced-motion:reduce){.sheet-scrim,.sheet-panel{animation:none}.ui-btn,.van-marker{transition:none}}
`;

// ─── Icons ───────────────────────────────────────────────────────────────────

const VAN_PATH =
  'M3 16V7a1 1 0 011-1h9l5 5h2a1 1 0 011 1v4M3 16h2m12 0h-6M7 18a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 18a1.5 1.5 0 100-3 1.5 1.5 0 000 3z';

const ICONS = {
  van: VAN_PATH,
  building:
    'M4 21V5a1 1 0 011-1h8a1 1 0 011 1v16M14 9h5a1 1 0 011 1v11M3 21h18M8 8h2M8 12h2M8 16h2',
  map: 'M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  chevron: 'M9 6l6 6-6 6',
  sun:
    'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 16a4 4 0 100-8 4 4 0 000 8z',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  lock:
    'M7 11V8a5 5 0 0110 0v3M6 11h12a1 1 0 011 1v7a1 1 0 01-1 1H6a1 1 0 01-1-1v-7a1 1 0 011-1z',
  x: 'M6 6l12 12M18 6L6 18',
  alert:
    'M12 9v4M12 17h.01M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z',
  phone:
    'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z',
  locate:
    'M12 2v3M12 19v3M2 12h3M19 12h3M12 17a5 5 0 100-10 5 5 0 000 10z',
  signal: 'M5 19v-3M10 19v-7M15 19V9M20 19V5',
  users:
    'M16 20v-1a4 4 0 00-4-4H8a4 4 0 00-4 4v1M10 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM20 20v-1a4 4 0 00-3-3.9M16 4.1a3.5 3.5 0 010 6.8',
  check: 'M5 13l4 4L19 7',
  clock: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
};

function Icon({ name, className = 'h-5 w-5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={ICONS[name] ?? ICONS.alert} />
    </svg>
  );
}

// ─── Map marker icons ────────────────────────────────────────────────────────

const markerCache = new Map();

function getVanMarkerIcon(color, statusHex, heading, selected) {
  const bucket =
    typeof heading === 'number'
      ? (Math.round(heading / 30) * 30) % 360
      : null;

  const key = `${color}|${statusHex}|${bucket ?? 'n'}|${selected}`;

  if (markerCache.has(key)) {
    return markerCache.get(key);
  }

  const size = selected ? 44 : 36;
  const glyph = selected ? 24 : 20;
  const pointer =
    bucket === null
      ? ''
      : `<div style="position:absolute;inset:-8px;transform:rotate(${bucket}deg)">
          <div style="position:absolute;left:50%;top:-3px;margin-left:-6px;width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:10px solid ${color}"></div>
        </div>`;

  const icon = L.divIcon({
    className: 'van-marker',
    html: `<div style="position:relative;width:${size}px;height:${size}px">${pointer}
      <div style="width:100%;height:100%;border-radius:50%;background:${color};border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:${
        selected ? `0 0 0 4px ${color}40,` : ''
      }0 3px 10px rgba(15,23,42,.4)">
        <svg viewBox="0 0 24 24" width="${glyph}" height="${glyph}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${VAN_PATH}"/></svg>
      </div>
      <span style="position:absolute;right:-3px;bottom:-3px;width:13px;height:13px;border-radius:50%;background:${statusHex};border:2.5px solid #fff"></span>
    </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });

  markerCache.set(key, icon);
  return icon;
}

const hubIcon = L.divIcon({
  className: '',
  html: `<div style="width:34px;height:34px;border-radius:10px;background:#0B1220;border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(15,23,42,.4)">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS.building}"/></svg>
  </div>`,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
});

// ─── Data helpers ────────────────────────────────────────────────────────────

const msToKmh = (mps) =>
  typeof mps !== 'number' || Number.isNaN(mps)
    ? null
    : Math.round(mps * 3.6);

function relativeTime(timestamp) {
  if (!timestamp) return null;

  const seconds = Math.max(
    0,
    Math.floor((Date.now() - timestamp) / 1000),
  );

  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  return 'over an hour ago';
}

const isHomeTerminal = (name) =>
  typeof name === 'string' &&
  name.trim().toLowerCase() === HOME_TERMINAL_NAME.toLowerCase();

const shortPlaceName = (name) =>
  isHomeTerminal(name)
    ? HOME_TERMINAL_SHORT
    : (name ?? 'Unknown').replace(/\s*Terminal$/i, '');

function formatTime(value) {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatDateTime(value) {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return null;

  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;

  return remainder > 0
    ? `${hours}h ${remainder}m`
    : `${hours}h`;
}

function speedLabel(smoothedSpeedMps) {
  const kmh = msToKmh(smoothedSpeedMps);

  if (kmh === null) return 'Speed unavailable';
  if (kmh < STOPPED_THRESHOLD_KMH) return 'Stopped';

  return `${kmh} km/h`;
}

function haversineMeters(a, b) {
  const radius = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(dLng / 2) ** 2;

  return 2 * radius * Math.asin(Math.sqrt(h));
}

function accuracyRing(accuracy) {
  return typeof accuracy === 'number' &&
    accuracy > LOW_ACCURACY_THRESHOLD_M
    ? '#f59e0b'
    : '#0f766e';
}

function normaliseFix(input) {
  if (!input) return null;

  const lat = typeof input.lat === 'number' ? input.lat : null;
  const lng = typeof input.lng === 'number' ? input.lng : null;

  if (
    lat === null ||
    lng === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  const rawSpeed =
    typeof input.speed === 'number'
      ? input.speed
      : null;

  const smoothedSpeed =
    typeof input.smoothedSpeed === 'number'
      ? input.smoothedSpeed
      : rawSpeed;

  const rawStamp =
    typeof input.timestamp === 'number'
      ? input.timestamp
      : typeof input.lastSeen === 'number'
        ? input.lastSeen
        : Date.now();

  const stamp = rawStamp < 10_000_000_000
    ? rawStamp * 1000
    : rawStamp;

  return {
    lat,
    lng,
    speed: rawSpeed,
    smoothedSpeed,
    accuracy:
      typeof input.accuracy === 'number'
        ? input.accuracy
        : null,
    heading:
      typeof input.heading === 'number'
        ? input.heading
        : null,
    positionTrusted: input.positionTrusted !== false,
    lastSeen: Math.min(stamp, Date.now()),
  };
}

function resolveSeatInfo(trip) {
  const capacity =
    typeof trip?.van?.capacity === 'number'
      ? trip.van.capacity
      : null;

  const total =
    typeof trip?.totalSeats === 'number'
      ? trip.totalSeats
      : capacity;

  const rawAvailable =
    typeof trip?.availableSeats === 'number'
      ? trip.availableSeats
      : total;

  const available =
    typeof rawAvailable === 'number' &&
    typeof total === 'number'
      ? Math.max(0, Math.min(rawAvailable, total))
      : rawAvailable;

  return { available, total };
}

function getDriverContacts(driver) {
  if (!driver) return [];

  // contactNumber is the phone captured during driver registration. Keep it
  // as the first passenger contact even when additional contactNumbers exist.
  const registeredNumber =
    typeof driver.contactNumber === 'string'
      ? driver.contactNumber.trim()
      : '';
  const additionalNumbers = Array.isArray(driver.contactNumbers)
    ? driver.contactNumbers
        .filter((number) => typeof number === 'string')
        .map((number) => number.trim())
    : [];

  return [...new Set([registeredNumber, ...additionalNumbers].filter(Boolean))];
}

const getDirection = (trip) =>
  trip?.direction === 'RETURN' ? 'RETURN' : 'OUTBOUND';

function townOf(trip) {
  const name = shortPlaceName(trip?.route?.origin);
  const key = normaliseTown(name) || 'unknown';

  return {
    key,
    name: name || 'Unknown town',
    color: townColor(key),
  };
}

function getTripEndpoints(trip) {
  const originName = trip?.route?.origin;
  const destinationName = trip?.route?.destination;

  const originCoords =
    getCoordinatesForDestination(originName) ??
    (isHomeTerminal(originName) ? VIRAC_HUB : null);

  const destinationCoords =
    getCoordinatesForDestination(destinationName) ??
    (isHomeTerminal(destinationName) ? VIRAC_HUB : null);

  if (getDirection(trip) === 'RETURN') {
    return {
      start: VIRAC_HUB,
      end: originCoords ?? VIRAC_HUB,
    };
  }

  return {
    start: originCoords ?? VIRAC_HUB,
    end: destinationCoords ?? VIRAC_HUB,
  };
}

function tripRouteLabel(trip) {
  const origin = shortPlaceName(trip?.route?.origin);

  return getDirection(trip) === 'RETURN'
    ? `${HOME_TERMINAL_SHORT} → ${origin}`
    : `${origin} → ${HOME_TERMINAL_SHORT}`;
}

function legDestination(trip) {
  return getDirection(trip) === 'RETURN'
    ? shortPlaceName(trip?.route?.origin)
    : HOME_TERMINAL_SHORT;
}

function tripDirectionText(trip) {
  const origin = shortPlaceName(trip?.route?.origin);

  if (trip?.status === 'COMPLETED') {
    return `Trip completed at ${formatTime(trip.actualArrival) ?? 'the recorded time'}.`;
  }

  if (trip?.status === 'QUEUED') {
    return 'Terminal check-in status is being updated. Please refresh shortly.';
  }

  if (getDirection(trip) === 'RETURN') {
    if (trip.status === 'BOARDING') {
      return `Boarding at the terminal for ${origin}. All checked-in vans may board simultaneously.`;
    }

    if (trip.status === 'DEPARTING') {
      return `Preparing to leave the terminal for ${origin}.`;
    }

    return `Heading to ${origin}.`;
  }

  if (trip.status === 'BOARDING') {
    return `Boarding at ${origin}.`;
  }

  if (trip.status === 'DEPARTING') {
    return `Preparing to leave ${origin} for the terminal.`;
  }

  return 'Heading to the terminal.';
}

function useIsDesktop() {
  const query = '(min-width: 1024px)';

  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    const onChange = (event) => setMatches(event.matches);

    setMatches(mediaQuery.matches);
    mediaQuery.addEventListener?.('change', onChange);

    return () => {
      mediaQuery.removeEventListener?.('change', onChange);
    };
  }, []);

  return matches;
}

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // Ignore storage errors.
    }

    return window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  });

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  const toggle = useCallback(() => {
    setTheme((current) =>
      current === 'dark' ? 'light' : 'dark',
    );
  }, []);

  return [theme, toggle];
}

// ─── UI primitives ───────────────────────────────────────────────────────────

const BTN_BASE =
  'ui-btn inline-flex items-center justify-center gap-2 rounded-xl text-sm font-bold';

const BTN_SIZES = {
  md: 'h-11 px-4 sm:h-10',
  sm: 'h-10 px-3 text-xs sm:h-9',
  lg: 'h-12 px-5 text-base',
  icon: 'h-11 w-11 sm:h-10 sm:w-10',
};

const BTN_VARIANTS = {
  default: 'b-default',
  primary: 'b-primary',
  ghost: 'b-ghost',
};

function Btn({
  variant = 'default',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}) {
  return (
    <button
      type={type}
      className={`${BTN_BASE} ${BTN_SIZES[size]} ${BTN_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

function Card({ className = '', children, ...rest }) {
  return (
    <section
      className={`ui-card rounded-2xl ${className}`}
      {...rest}
    >
      {children}
    </section>
  );
}

function Chip({ tone = 'muted', children }) {
  return (
    <span
      className={`chip-${tone} inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold`}
    >
      {children}
    </span>
  );
}

function Spinner({ className = 'h-4 w-4' }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
      role="status"
      aria-label="Loading"
    />
  );
}

function Notice({ tone = 'bad', children, action }) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : undefined}
      className={`chip-${tone} flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold`}
    >
      <Icon
        name="alert"
        className="mt-0.5 h-4 w-4 shrink-0"
      />
      <div className="min-w-0 flex-1 break-words">
        {children}
      </div>
      {action}
    </div>
  );
}

function EmptyState({ icon = 'van', title, children }) {
  return (
    <div className="flex flex-col items-center px-6 py-8 text-center">
      <span className="chip-muted mb-3 flex h-14 w-14 items-center justify-center rounded-full">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <p className="font-bold">{title}</p>
      {children && (
        <p className="c-muted mt-1 max-w-xs text-sm font-medium">
          {children}
        </p>
      )}
    </div>
  );
}

function DetailRow({ label, children }) {
  return (
    <div className="ui-line flex items-start justify-between gap-4 border-b py-3 last:border-b-0">
      <dt className="c-muted shrink-0 text-sm font-medium">
        {label}
      </dt>
      <dd className="min-w-0 break-words text-right text-sm font-bold">
        {children}
      </dd>
    </div>
  );
}

function SectionHeader({ title, count, hint }) {
  return (
    <div className="mb-2 mt-1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold tracking-tight">
          {title}
        </h2>
        {count !== undefined && <Chip>{count}</Chip>}
      </div>
      {hint && (
        <p className="c-muted text-xs font-medium">{hint}</p>
      )}
    </div>
  );
}

function StatusChip({ status }) {
  const meta = statusMeta(status);
  return <Chip tone={meta.tone}>{meta.label}</Chip>;
}

function Seats({ available, total, big = false }) {
  if (available == null || total == null) return null;

  return (
    <span
      className={`num leading-none ${big ? 'text-4xl' : 'text-lg'} ${
        available === 0 ? 'c-bad' : ''
      }`}
    >
      {available}
      <span className="c-muted font-bold">/{total}</span>
    </span>
  );
}

function MetricTile({ label, value, tone }) {
  return (
    <div className="ui-card min-w-0 rounded-2xl px-2 py-3 text-center">
      <p className={`num text-2xl leading-none ${tone ? `c-${tone}` : ''}`}>
        {value}
      </p>
      <p className="c-muted mt-1.5 truncate text-[11px] font-bold">
        {label}
      </p>
    </div>
  );
}

function TownTag({ town }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ background: town.color }}
      />
      <span>{town.name}</span>
    </span>
  );
}

function VanAvatar({ color }) {
  return (
    <span
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white"
      style={{
        background: color,
        boxShadow: `0 0 0 3px var(--surface), 0 0 0 4.5px ${color}55`,
      }}
    >
      <Icon name="van" />
    </span>
  );
}

function DriverContacts({ driver }) {
  const numbers = getDriverContacts(driver);

  if (!numbers.length) {
    return <span className="c-muted">None on file</span>;
  }

  return (
    <span className="flex flex-wrap justify-end gap-1.5">
      {numbers.map((number) => (
        <a
          key={number}
          href={`tel:${number.replace(/\s/g, '')}`}
          onClick={(event) => event.stopPropagation()}
          className="chip-info inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
        >
          <Icon name="phone" className="h-3 w-3" />
          {number}
        </a>
      ))}
    </span>
  );
}

function EtaCountdown({ etaIso }) {
  const [label, setLabel] = useState('');

  useEffect(() => {
    if (!etaIso) return undefined;

    const tick = () => {
      const difference =
        new Date(etaIso).getTime() - Date.now();

      if (!Number.isFinite(difference)) {
        setLabel('');
        return;
      }

      if (difference <= 0) {
        setLabel('Arriving now');
        return;
      }

      const hours = Math.floor(difference / 3_600_000);
      const minutes = Math.floor(
        (difference % 3_600_000) / 60_000,
      );
      const seconds = Math.floor(
        (difference % 60_000) / 1000,
      );

      setLabel(
        hours > 0
          ? `${hours}h ${minutes}m away`
          : minutes > 0
            ? `${minutes}m ${seconds}s away`
            : `${seconds}s away`,
      );
    };

    tick();

    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [etaIso]);

  if (!etaIso || !label) return null;

  return <span className="tabular-nums">{label}</span>;
}

function GpsLine({ gps, data }) {
  if (gps?.isLive) {
    const weak =
      typeof gps.accuracy === 'number' &&
      gps.accuracy > LOW_ACCURACY_THRESHOLD_M;

    return (
      <div className="chip-ok flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="relative flex h-2 w-2 shrink-0">
            <span
              className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70"
              style={{ background: 'var(--ok)' }}
            />
            <span
              className="relative inline-flex h-2 w-2 rounded-full"
              style={{ background: 'var(--ok)' }}
            />
          </span>
          <span className="truncate">
            Live · {speedLabel(data?.smoothedSpeed)}
            {weak && (
              <span className="c-warn font-semibold"> · weak GPS</span>
            )}
          </span>
        </span>

        {data?.lastSeen && (
          <span className="shrink-0 font-semibold opacity-80">
            {relativeTime(data.lastSeen)}
          </span>
        )}
      </div>
    );
  }

  if (data?.sharingStopped) {
    return (
      <div className="chip-warn flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold">
        <Icon name="signal" className="h-3.5 w-3.5" />
        Location sharing stopped
        {data?.lastSeen ? ` · last seen ${relativeTime(data.lastSeen)}` : ''}
      </div>
    );
  }

  if (gps?.isStale) {
    return (
      <div className="chip-warn flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold">
        <Icon name="signal" className="h-3.5 w-3.5" />
        GPS signal lost · last seen {relativeTime(data?.lastSeen)}
      </div>
    );
  }

  if (gps?.hasFix && !gps.isTrusted) {
    return (
      <div className="chip-warn flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold">
        <Icon name="signal" className="h-3.5 w-3.5" />
        GPS too weak to plot
        {typeof gps.accuracy === 'number' &&
          ` (±${Math.round(gps.accuracy)} m)`}
      </div>
    );
  }

  return (
    <div className="chip-muted flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold">
      <Spinner className="h-3 w-3" />
      Waiting for the driver's GPS…
    </div>
  );
}

// ─── Bottom sheet ────────────────────────────────────────────────────────────

function Sheet({
  open,
  onClose,
  title,
  subtitle,
  footer,
  dock = false,
  children,
}) {
  const [dy, setDy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startY = useRef(0);

  useEffect(() => {
    if (open) setDy(0);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const onPointerDown = (event) => {
    startY.current = event.clientY;
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event) => {
    if (dragging) {
      setDy(Math.max(0, event.clientY - startY.current));
    }
  };

  const onPointerUp = () => {
    if (!dragging) return;

    setDragging(false);

    if (dy > 110) onClose();
    else setDy(0);
  };

  return (
    <div
      role="dialog"
      aria-modal={!dock}
      aria-label={title}
      className={`sheet-scrim fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4 ${
        dock ? 'sheet-dock-wrap' : ''
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="sheet-panel flex w-full min-w-0 flex-col rounded-t-2xl md:max-w-md md:rounded-2xl"
        style={{
          transform: dy ? `translateY(${dy}px)` : undefined,
          transition: dragging
            ? 'none'
            : 'transform .2s ease-out',
        }}
      >
        <div
          className="sheet-handle flex justify-center py-3 md:hidden"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="sheet-bar h-1.5 w-10 rounded-full" />
        </div>

        <div className="flex items-start justify-between gap-3 px-4 pb-3 md:p-5 md:pb-3">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-extrabold tracking-tight">
              {title}
            </h2>
            {subtitle && (
              <div className="c-muted text-sm font-medium">
                {subtitle}
              </div>
            )}
          </div>

          <Btn
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 shrink-0"
          >
            <Icon name="x" />
          </Btn>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 md:px-5">
          {children}
        </div>

        {footer && (
          <div className="ui-line sheet-safe border-t px-4 pt-3 md:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Van list row ────────────────────────────────────────────────────────────

function VanRow({ trip, onOpen, trailing, subtitle }) {
  const town = townOf(trip);

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(trip.id)}
        aria-label={`Open ${trip.van?.plateNumber ?? 'van'}`}
        className="ui-row flex min-h-[68px] w-full items-center gap-3 px-4 py-3 text-left"
      >
        <VanAvatar color={town.color} />

        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">
            {trip.van?.plateNumber ?? 'Unknown plate'}
          </span>

          <span className="c-muted block truncate text-sm font-medium">
            <TownTag town={town} />
            {getDirection(trip) === 'RETURN' &&
              trip.van?.cooperative?.name &&
              ` · ${trip.van.cooperative.name}`}
          </span>

          <span className="c-muted block truncate text-xs font-medium">
            {subtitle ?? tripDirectionText(trip)}
          </span>
        </span>

        {trailing}
        <Icon name="chevron" className="c-muted h-4 w-4 shrink-0" />
      </button>
    </li>
  );
}

// ─── Map helpers ─────────────────────────────────────────────────────────────

function MapInvalidator({ active }) {
  const map = useMap();

  useEffect(() => {
    if (!active) return undefined;

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 60);

    return () => clearTimeout(timer);
  }, [active, map]);

  return null;
}

function MapBoundsFitter({ positions, active }) {
  const map = useMap();
  const fittedRef = useRef(false);

  useEffect(() => {
    if (!active || fittedRef.current || !positions.length) {
      return undefined;
    }

    const timer = setTimeout(() => {
      try {
        map.invalidateSize();
        map.fitBounds(
          L.latLngBounds([VIRAC_HUB, ...positions]),
          {
            padding: [50, 50],
            maxZoom: 13,
          },
        );
        fittedRef.current = true;
      } catch {
        // Ignore malformed coordinates.
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [map, positions, active]);

  return null;
}

function SelectionFocus({
  tripId,
  position,
  routeCoords,
  active,
}) {
  const map = useMap();
  const stateRef = useRef({ tripId: null, fitted: false });
  const positionLat = position?.[0] ?? null;
  const positionLng = position?.[1] ?? null;

  useEffect(() => {
    if (!tripId) {
      stateRef.current = {
        tripId: null,
        fitted: false,
      };
      return undefined;
    }

    if (!active) return undefined;

    const timer = setTimeout(() => {
      if (stateRef.current.tripId !== tripId) {
        stateRef.current = {
          tripId,
          fitted: false,
        };

        if (positionLat != null && positionLng != null) {
          map.panTo(
            [positionLat, positionLng],
            { animate: true, duration: 0.6 },
          );
        }
      }

      if (!stateRef.current.fitted && routeCoords.length > 1) {
        try {
          map.fitBounds(L.latLngBounds(routeCoords), {
            padding: [50, 50],
            maxZoom: 14,
            animate: true,
          });
          stateRef.current.fitted = true;
        } catch {
          // Ignore malformed route geometry.
        }
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [
    map,
    tripId,
    positionLat,
    positionLng,
    routeCoords,
    active,
  ]);

  return null;
}

async function fetchOsrmRoute(startCoords, endCoords, signal) {
  const [startLat, startLng] = startCoords;
  const [endLat, endLng] = endCoords;

  const url =
    `${OSRM_BASE_URL}/` +
    `${startLng},${startLat};${endLng},${endLat}` +
    '?overview=full&geometries=geojson&steps=false';

  const response = await fetch(url, { signal });

  if (!response.ok) {
    throw new Error(`OSRM request failed (${response.status})`);
  }

  const data = await response.json();
  const route = data?.routes?.[0];

  if (!route?.geometry?.coordinates?.length) {
    return null;
  }

  return {
    coords: route.geometry.coordinates.map(
      ([lng, lat]) => [lat, lng],
    ),
    distanceMeters: route.distance ?? null,
    durationSeconds: route.duration ?? null,
  };
}

// ─── Navigation ──────────────────────────────────────────────────────────────

function BottomNav({ tab, onChange, counts }) {
  return (
    <nav
      className="ui-nav fixed inset-x-0 bottom-0 z-40 lg:hidden"
      aria-label="Public views"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-2">
        {TABS.map((item) => {
          const active = tab === item.id;
          const count = counts[item.id] ?? 0;

          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onChange(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[58px] w-full flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                  active ? 'c-primary' : 'c-muted'
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 h-[3px] w-10 rounded-b-full"
                    style={{ background: 'var(--primary)' }}
                  />
                )}

                <span className="relative">
                  <Icon name={item.icon} className="h-6 w-6" />
                  {count > 0 && (
                    <span
                      className="num absolute -right-3 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full px-1 text-[10px]"
                      style={{
                        background: active
                          ? 'var(--primary)'
                          : 'var(--muted)',
                        color: active
                          ? 'var(--on-primary)'
                          : 'var(--surface)',
                      }}
                    >
                      {count}
                    </span>
                  )}
                </span>

                {item.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// ─── Main commuter page ──────────────────────────────────────────────────────

export default function PublicTracking() {
  const navigate = useNavigate();
  const [theme, toggleTheme] = useTheme();
  const isDesktop = useIsDesktop();

  // Includes active trips and completed trips returned for today's Manila date.
  const [trips, setTrips] = useState([]);
  const [liveData, setLiveData] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [, setTick] = useState(0);
  const [liveEtas, setLiveEtas] = useState({});
  const [selectedRoute, setSelectedRoute] = useState(EMPTY_ROUTE);

  const [activeTab, setActiveTab] = useState('vans');
  const [townFilter, setTownFilter] = useState(null);
  const [sheetTripId, setSheetTripId] = useState(null);
  const [selectedTripId, setSelectedTripId] = useState(null);

  const selectedTripIdRef = useRef(selectedTripId);
  const tripsRef = useRef(trips);
  const routeStartRef = useRef({
    tripId: null,
    direction: null,
    start: null,
  });
  const routeAbortRef = useRef(null);
  const mapRef = useRef(null);

  useEffect(() => {
    selectedTripIdRef.current = selectedTripId;
  }, [selectedTripId]);

  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);

  const mapVisible = activeTab === 'map' || isDesktop;

  // ── Fetch the API snapshot ─────────────────────────────────────────────────

  const fetchTrips = useCallback(async (signal, { silent = true } = {}) => {
    try {
      const response = await apiClient.get(
        '/trips/live',
        { signal },
      );

      const list = Array.isArray(response.data)
        ? response.data
        : [];

      // The API is authoritative for seat counts and trip status.
      setTrips(list);

      const ids = new Set(list.map((trip) => trip.id));

      setLiveData((previous) => {
        const next = {};

        // Keep recent accepted GPS fixes only for trips still returned by API.
        for (const [tripId, fix] of Object.entries(previous)) {
          if (ids.has(tripId)) next[tripId] = fix;
        }

        for (const trip of list) {
          const fix = normaliseFix(trip.liveLocation);
          if (!fix) continue;

          const existing = next[trip.id];
          if (
            !existing ||
            (!existing.sharingStopped && fix.lastSeen > (existing.lastSeen ?? 0))
          ) {
            next[trip.id] = fix;
          }
        }

        return next;
      });

      // Remove ETAs for trips no longer present in the API snapshot.
      setLiveEtas((previous) => {
        const next = {};
        for (const [tripId, eta] of Object.entries(previous)) {
          if (ids.has(tripId)) next[tripId] = eta;
        }
        return next;
      });

      setError('');
      return list;
    } catch (err) {
      if (
        err?.name === 'CanceledError' ||
        err?.code === 'ERR_CANCELED'
      ) {
        return null;
      }

      setError(
        'Unable to load live tracking data. Check your connection.',
      );

      console.error(
        '[PublicTracking] fetchTrips failed',
        err,
      );

      if (!silent && tripsRef.current.length === 0) {
        setTrips([]);
      }

      return null;
    }
  }, []);

  // ── Socket lifecycle ───────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;

    setLoading(true);

    fetchTrips(controller.signal, { silent: false }).finally(() => {
      if (mounted) setLoading(false);
    });

    const onConnect = () => {
      setSocketStatus('connected');
      socket.emit('subscribe_to_map');
      // Reconcile any status or seat events missed while disconnected.
      fetchTrips(undefined, { silent: true });
    };

    const onDisconnect = () => {
      setSocketStatus('disconnected');
    };

    const onConnectError = (connectError) => {
      setSocketStatus('disconnected');
      console.warn(
        '[PublicTracking] socket connection failed:',
        connectError?.message,
      );
    };

    const onInitialLocations = (payload = []) => {
      if (!Array.isArray(payload)) return;

      setLiveData((previous) => {
        const next = { ...previous };

        for (const pair of payload) {
          if (!Array.isArray(pair) || pair.length < 2) continue;

          const [tripId, raw] = pair;
          if (typeof tripId !== 'string') continue;

          const fix = normaliseFix(raw);
          if (!fix) continue;

          const existing = next[tripId];

          if (
            !existing ||
            (!existing.sharingStopped && fix.lastSeen > (existing.lastSeen ?? 0))
          ) {
            next[tripId] = fix;
          }
        }

        return next;
      });
    };

    const onVanMoved = (data) => {
      if (!data?.tripId) return;

      const fix = normaliseFix(data);
      if (!fix) return;

      setLiveData((previous) => {
        const existing = previous[data.tripId];

        if (
          existing &&
          (fix.lastSeen < (existing.lastSeen ?? 0) ||
            (existing.sharingStopped && fix.lastSeen <= (existing.lastSeen ?? 0)))
        ) {
          return previous;
        }

        return {
          ...previous,
          [data.tripId]: fix,
        };
      });
    };

    const onVanLocationRemoved = ({ tripId, removedAt } = {}) => {
      if (typeof tripId !== 'string') return;

      // Retain the last accepted fix as a trip record, but mark it unavailable
      // for plotting. A newer van_moved event replaces this stopped record.
      setLiveData((previous) => {
        const existing = previous[tripId] ?? {};
        return {
          ...previous,
          [tripId]: {
            ...existing,
            sharingStopped: true,
            stoppedAt: typeof removedAt === 'number' ? removedAt : Date.now(),
          },
        };
      });
    };

    // Seat changes are sent only by the backend after the database update.
    // Update the trip object, not the GPS object, so a GPS refresh cannot
    // accidentally overwrite the current seat count.
    const onSeatUpdate = (data = {}) => {
      if (
        typeof data.tripId !== 'string' ||
        typeof data.availableSeats !== 'number'
      ) {
        return;
      }

      setTrips((previous) =>
        previous.map((trip) => {
          if (trip.id !== data.tripId) return trip;

          const totalSeats =
            typeof data.totalSeats === 'number'
              ? data.totalSeats
              : trip.totalSeats ?? trip.van?.capacity ?? null;

          return {
            ...trip,
            availableSeats: data.availableSeats,
            ...(totalSeats != null ? { totalSeats } : {}),
          };
        }),
      );
    };

    const clearTripLiveState = (tripId) => {
      setLiveData((previous) => {
        if (!(tripId in previous)) return previous;

        const next = { ...previous };
        delete next[tripId];
        return next;
      });

      setLiveEtas((previous) => {
        if (!(tripId in previous)) return previous;

        const next = { ...previous };
        delete next[tripId];
        return next;
      });

      if (selectedTripIdRef.current === tripId) {
        setSelectedTripId(null);
      }

      setSheetTripId((current) =>
        current === tripId ? null : current,
      );
    };

    const onTripStatusChanged = ({
      tripId,
      status,
      trip: updatedTrip,
    } = {}) => {
      const id = tripId ?? updatedTrip?.id;
      if (!id) return;

      const previousTrip = tripsRef.current.find(
        (item) => item.id === id,
      );

      const nextStatus =
        updatedTrip?.status ?? status ?? previousTrip?.status;

      if (nextStatus === 'CANCELLED') {
        setTrips((previous) =>
          previous.filter((item) => item.id !== id),
        );
        clearTripLiveState(id);
        return;
      }

      if (!updatedTrip && !previousTrip) {
        fetchTrips(undefined, { silent: true });
        return;
      }

      const mergedTrip = updatedTrip
        ? {
            ...(previousTrip ?? {}),
            ...updatedTrip,
            id,
            van: {
              ...(previousTrip?.van ?? {}),
              ...(updatedTrip.van ?? {}),
            },
            route: {
              ...(previousTrip?.route ?? {}),
              ...(updatedTrip.route ?? {}),
            },
          }
        : {
            ...previousTrip,
            status: nextStatus,
          };

      if (nextStatus === 'COMPLETED') {
        mergedTrip.status = 'COMPLETED';
        clearTripLiveState(id);
      }

      const directionChanged =
        previousTrip &&
        mergedTrip.direction &&
        previousTrip.direction !== mergedTrip.direction;

      if (directionChanged) {
        setLiveEtas((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
      }

      setTrips((previous) => {
        const exists = previous.some((item) => item.id === id);

        if (exists) {
          return previous.map((item) =>
            item.id === id ? mergedTrip : item,
          );
        }

        return [mergedTrip, ...previous];
      });
    };

    const onTripDispatched = ({ trip: newTrip } = {}) => {
      if (!newTrip?.id) return;

      setTrips((previous) => {
        if (previous.some((item) => item.id === newTrip.id)) {
          return previous.map((item) =>
            item.id === newTrip.id
              ? { ...item, ...newTrip }
              : item,
          );
        }

        return [newTrip, ...previous];
      });
    };

    const onEtaUpdate = ({ tripId, eta, delayMinutes } = {}) => {
      if (
        typeof tripId !== 'string' ||
        typeof eta !== 'string' ||
        !Number.isFinite(Date.parse(eta))
      ) {
        return;
      }

      setLiveEtas((previous) => ({
        ...previous,
        [tripId]: {
          eta,
          delayMinutes:
            typeof delayMinutes === 'number'
              ? Math.max(0, delayMinutes)
              : 0,
        },
      }));
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('initial_locations', onInitialLocations);
    socket.on('van_moved', onVanMoved);
    socket.on('van_location_removed', onVanLocationRemoved);
    socket.on('seat_update_broadcast', onSeatUpdate);
    socket.on('trip_status_changed', onTripStatusChanged);
    socket.on('trip_dispatched', onTripDispatched);
    socket.on('eta_update', onEtaUpdate);

    socket.connect();

    if (socket.connected) {
      onConnect();
    }

    return () => {
      mounted = false;
      controller.abort();

      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('initial_locations', onInitialLocations);
      socket.off('van_moved', onVanMoved);
      socket.off('van_location_removed', onVanLocationRemoved);
      socket.off('seat_update_broadcast', onSeatUpdate);
      socket.off('trip_status_changed', onTripStatusChanged);
      socket.off('trip_dispatched', onTripDispatched);
      socket.off('eta_update', onEtaUpdate);

      // Do not disconnect the shared socket here. Other authenticated pages
      // may have listeners on the same singleton in the current browser tab.
    };
  }, [fetchTrips, reloadToken]);

  // Polling is the recovery path if a socket event is missed or unavailable.
  useEffect(() => {
    let controller = null;

    const id = setInterval(() => {
      controller?.abort();
      controller = new AbortController();
      fetchTrips(controller.signal, { silent: true });
    }, REFETCH_INTERVAL_MS);

    return () => {
      clearInterval(id);
      controller?.abort();
    };
  }, [fetchTrips]);

  // Refresh relative-time labels periodically.
  useEffect(() => {
    const id = setInterval(() => {
      setTick((value) => value + 1);
    }, 15_000);

    return () => clearInterval(id);
  }, []);

  // ── Active and completed lists ────────────────────────────────────────────

  const activeTrips = useMemo(
    () => trips.filter((trip) =>
      !['COMPLETED', 'CANCELLED'].includes(trip.status),
    ),
    [trips],
  );

  // The backend already scopes these completed records to today's Manila date.
  // Do not filter by the browser's local timezone here.
  const completedTrips = useMemo(
    () =>
      trips
        .filter((trip) => trip.status === 'COMPLETED')
        .sort(
          (a, b) =>
            new Date(b.actualArrival ?? b.actualDeparture ?? b.scheduledTime ?? 0) -
            new Date(a.actualArrival ?? a.actualDeparture ?? a.scheduledTime ?? 0),
        ),
    [trips],
  );

  // ── Town filter ───────────────────────────────────────────────────────────

  const townChips = useMemo(() => {
    const map = new Map();

    for (const trip of [...activeTrips, ...completedTrips]) {
      const town = townOf(trip);

      if (!map.has(town.key)) {
        map.set(town.key, {
          ...town,
          count: 0,
        });
      }

      map.get(town.key).count += 1;
    }

    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [activeTrips, completedTrips]);

  const effectiveFilter =
    townFilter && townChips.some((town) => town.key === townFilter)
      ? townFilter
      : null;

  const matchesTown = useCallback(
    (trip) =>
      !effectiveFilter || townOf(trip).key === effectiveFilter,
    [effectiveFilter],
  );

  const visibleActiveTrips = useMemo(
    () => activeTrips.filter(matchesTown),
    [activeTrips, matchesTown],
  );

  const visibleCompletedTrips = useMemo(
    () => completedTrips.filter(matchesTown),
    [completedTrips, matchesTown],
  );

  // ── Sections ──────────────────────────────────────────────────────────────

  const boardingTrips = useMemo(
    () =>
      visibleActiveTrips.filter((trip) =>
        BOARDING_STATUSES.includes(trip.status),
      ),
    [visibleActiveTrips],
  );

  const drivingTrips = useMemo(
    () =>
      visibleActiveTrips.filter((trip) =>
        DRIVING_STATUSES.includes(trip.status),
      ),
    [visibleActiveTrips],
  );

  const legacyTerminalTrips = useMemo(
    () =>
      visibleActiveTrips.filter((trip) =>
        LEGACY_TERMINAL_STATUSES.includes(trip.status),
      ),
    [visibleActiveTrips],
  );

  const mapTrips = useMemo(
    () =>
      visibleActiveTrips.filter((trip) =>
        MAP_VISIBLE_STATUSES.includes(trip.status),
      ),
    [visibleActiveTrips],
  );

  // ── Resolve live or fallback positions ────────────────────────────────────

  const resolveTripPosition = useCallback(
    (trip) => {
      const data = liveData[trip.id];
      const hasGps =
        typeof data?.lat === 'number' &&
        typeof data?.lng === 'number';

      const accuracy =
        typeof data?.accuracy === 'number'
          ? data.accuracy
          : null;

      const isStale = Boolean(
        hasGps &&
        data.lastSeen &&
        Date.now() - data.lastSeen > GPS_STALE_THRESHOLD_MS,
      );

      const isTrusted =
        data?.positionTrusted !== false &&
        (accuracy === null || accuracy <= UNUSABLE_ACCURACY_M);

      const isStopped = Boolean(data?.sharingStopped);
      const isLive = hasGps && !isStale && isTrusted && !isStopped;

      if (isLive) {
        return {
          position: [data.lat, data.lng],
          hasFix: true,
          isStale: false,
          isStopped: false,
          isTrusted,
          isLive: true,
          accuracy,
        };
      }

      // Never place a van at its municipality or route origin when GPS is
      // unavailable. The trip remains in the list and its last fix is retained
      // for the details panel, but the map marker disappears.
      return {
        position: null,
        hasFix: hasGps,
        isStale: isStale || isStopped,
        isStopped,
        isTrusted,
        isLive: false,
        accuracy,
      };
    },
    [liveData],
  );

  // One marker per van. The backend now enforces one unfinished trip per van;
  // the grouping remains defensive for legacy records during migration.
  const markerGroups = useMemo(() => {
    const groups = new Map();

    for (const trip of mapTrips) {
      const resolved = resolveTripPosition(trip);
      if (!resolved.position) continue;

      const vanKey = trip.van?.id ?? trip.vanId ?? trip.id;
      const key = resolved.isLive
        ? `van:${vanKey}`
        : `trip:${trip.id}`;

      if (!groups.has(key)) {
        groups.set(key, {
          key,
          position: resolved.position,
          isLive: resolved.isLive,
          trips: [],
        });
      }

      groups.get(key).trips.push(trip);
    }

    const list = Array.from(groups.values()).map((group) => {
      const primary =
        group.trips.find((trip) => trip.id === selectedTripId) ??
        [...group.trips].sort(
          (a, b) =>
            STATUS_PRIORITY.indexOf(a.status) -
            STATUS_PRIORITY.indexOf(b.status),
        )[0];

      return {
        ...group,
        primary,
      };
    });

    // Offset multiple non-live markers at the same fallback location so they
    // remain selectable. Live vans are never artificially moved on the map.
    const stacks = new Map();

    for (const group of list) {
      if (group.isLive) continue;

      const key = group.position.join(',');
      if (!stacks.has(key)) stacks.set(key, []);
      stacks.get(key).push(group);
    }

    for (const stack of stacks.values()) {
      if (stack.length < 2) continue;

      stack.sort((a, b) =>
        String(a.primary.id).localeCompare(String(b.primary.id)),
      );

      stack.forEach((group, index) => {
        const angle = (index / stack.length) * 2 * Math.PI;
        const radius = 0.0007 * (1 + Math.floor(index / 8));

        group.position = [
          group.position[0] + radius * Math.sin(angle),
          group.position[1] + radius * Math.cos(angle),
        ];
      });
    }

    return list;
  }, [mapTrips, resolveTripPosition, selectedTripId]);

  const activeVanPositions = useMemo(
    () => markerGroups.map((group) => group.position),
    [markerGroups],
  );

  const liveCount = useMemo(
    () =>
      activeTrips.filter((trip) =>
        resolveTripPosition(trip).isLive,
      ).length,
    [activeTrips, resolveTripPosition],
  );

  // ── Selected trip and details ─────────────────────────────────────────────

  const sheetTrip = useMemo(
    () => trips.find((trip) => trip.id === sheetTripId) ?? null,
    [trips, sheetTripId],
  );

  const selectedTrip = useMemo(
    () => trips.find((trip) => trip.id === selectedTripId) ?? null,
    [trips, selectedTripId],
  );

  const selectedLive = selectedTripId
    ? liveData[selectedTripId]
    : null;

  const selectedGps = useMemo(
    () =>
      selectedTrip
        ? resolveTripPosition(selectedTrip)
        : null,
    [selectedTrip, resolveTripPosition],
  );

  const selectedPosition = selectedGps?.position ?? null;
  const selectedTown = selectedTrip ? townOf(selectedTrip) : null;

  // ── Road route for the selected active trip ────────────────────────────────

  const selectedDirection = selectedTrip?.direction;
  const selectedOrigin = selectedTrip?.route?.origin;
  const selectedDestination = selectedTrip?.route?.destination;
  const selectedStatus = selectedTrip?.status;
  const liveLat = selectedLive?.lat;
  const liveLng = selectedLive?.lng;

  useEffect(() => {
    if (
      !selectedTripId ||
      !selectedTrip ||
      selectedTrip.status === 'COMPLETED' ||
      selectedTrip.status === 'CANCELLED'
    ) {
      routeAbortRef.current?.abort();
      routeStartRef.current = {
        tripId: null,
        direction: null,
        start: null,
      };
      setSelectedRoute(EMPTY_ROUTE);
      return undefined;
    }

    const endpoints = getTripEndpoints(selectedTrip);
    const hasLive =
      Number.isFinite(liveLat) &&
      Number.isFinite(liveLng);

    const start = hasLive
      ? [liveLat, liveLng]
      : endpoints.start;

    const end = endpoints.end;

    if (!start || !end) {
      setSelectedRoute({
        ...EMPTY_ROUTE,
        tripId: selectedTripId,
        error: 'Route coordinates are unavailable.',
      });
      return undefined;
    }

    const previous = routeStartRef.current;
    const sameRoute =
      previous.tripId === selectedTripId &&
      previous.direction === selectedDirection;

    const moved =
      !previous.start ||
      haversineMeters(
        {
          lat: previous.start[0],
          lng: previous.start[1],
        },
        {
          lat: start[0],
          lng: start[1],
        },
      ) > ROUTE_RECALC_DISTANCE_M;

    if (sameRoute && !moved) return undefined;

    routeStartRef.current = {
      tripId: selectedTripId,
      direction: selectedDirection,
      start,
    };

    routeAbortRef.current?.abort();

    const controller = new AbortController();
    routeAbortRef.current = controller;

    setSelectedRoute((previousRoute) =>
      previousRoute.tripId === selectedTripId
        ? {
            ...previousRoute,
            loading: true,
            error: '',
          }
        : {
            ...EMPTY_ROUTE,
            tripId: selectedTripId,
            loading: true,
          },
    );

    fetchOsrmRoute(start, end, controller.signal)
      .then((route) => {
        if (controller.signal.aborted) return;

        if (!route) {
          setSelectedRoute({
            ...EMPTY_ROUTE,
            tripId: selectedTripId,
            error: 'Unable to build a road route for this trip.',
          });
          return;
        }

        setSelectedRoute({
          tripId: selectedTripId,
          coords: route.coords,
          loading: false,
          error: '',
          distanceMeters: route.distanceMeters,
          durationSeconds: route.durationSeconds,
        });
      })
      .catch((routeError) => {
        if (controller.signal.aborted) return;

        console.error(
          '[PublicTracking] route fetch failed',
          routeError,
        );

        setSelectedRoute({
          ...EMPTY_ROUTE,
          tripId: selectedTripId,
          error: 'Unable to load the road route.',
        });
      });

    // Do not abort this request merely because a small GPS update reruns
    // the effect. A new route request or selection change aborts the old one.
    // selectedTrip is read for its route endpoints; these primitives cover
    // every route/direction/status/location change that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedTripId,
    selectedDirection,
    selectedOrigin,
    selectedDestination,
    selectedStatus,
    liveLat,
    liveLng,
  ]);

  useEffect(
    () => () => routeAbortRef.current?.abort(),
    [],
  );

  const routeCoords =
    selectedRoute.tripId === selectedTripId
      ? selectedRoute.coords
      : [];

  const mapFocusPositions =
    routeCoords.length > 0
      ? routeCoords
      : activeVanPositions;

  // ── Callbacks ─────────────────────────────────────────────────────────────

  const openTrip = useCallback((tripId) => {
    setSheetTripId(tripId);
    setSelectedTripId(tripId);
  }, []);

  const closeSheet = useCallback(() => {
    setSheetTripId(null);
    setSelectedTripId(null);
  }, []);

  const focusOnMap = useCallback(
    (trip) => {
      const resolved = resolveTripPosition(trip);
      setSelectedTripId(trip.id);
      setSheetTripId(null);

      if (!isDesktop) {
        setActiveTab('map');
      }

      if (resolved.position) {
        setTimeout(() => {
          mapRef.current?.setView(
            resolved.position,
            14,
            { animate: true },
          );
        }, isDesktop ? 0 : 200);
      }
    },
    [resolveTripPosition, isDesktop],
  );

  const refreshNow = useCallback(() => {
    const controller = new AbortController();
    fetchTrips(controller.signal, { silent: true });
  }, [fetchTrips]);

  // ── Derived detail-sheet information ──────────────────────────────────────

  const sheetTown = sheetTrip ? townOf(sheetTrip) : null;
  const sheetLive = sheetTrip ? liveData[sheetTrip.id] : null;
  const sheetGps = sheetTrip
    ? resolveTripPosition(sheetTrip)
    : null;
  const sheetSeats = sheetTrip
    ? resolveSeatInfo(sheetTrip)
    : null;
  const sheetEta =
    sheetTrip && ETA_STATUSES.includes(sheetTrip.status)
      ? liveEtas[sheetTrip.id] ?? null
      : null;
  const sheetRoute =
    sheetTrip && selectedRoute.tripId === sheetTrip.id
      ? selectedRoute
      : null;
  const sheetRouteCoords = sheetRoute?.coords ?? [];
  const isCompletedSheet = sheetTrip?.status === 'COMPLETED';

  // ── Sections ──────────────────────────────────────────────────────────────

  const vansSection = (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2">
        <MetricTile
          label="Boarding"
          value={boardingTrips.length}
          tone="ok"
        />
        <MetricTile
          label="On the road"
          value={drivingTrips.length}
          tone="info"
        />
        <MetricTile
          label="Completed today"
          value={visibleCompletedTrips.length}
          tone="muted"
        />
      </div>

      {legacyTerminalTrips.length > 0 && (
        <section>
          <SectionHeader
            title="Terminal status updating"
            count={legacyTerminalTrips.length}
            hint="These are older terminal records. Their status will be refreshed by the dispatcher. They are not waiting in a FIFO queue."
          />
          <Card className="overflow-hidden">
            <ul className="ui-divide">
              {legacyTerminalTrips.map((trip) => (
                <VanRow
                  key={trip.id}
                  trip={trip}
                  onOpen={openTrip}
                  trailing={
                    <span className="flex flex-col items-end gap-1.5">
                      <Seats {...resolveSeatInfo(trip)} />
                      <StatusChip status={trip.status} />
                    </span>
                  }
                />
              ))}
            </ul>
          </Card>
        </section>
      )}

      <section>
        <SectionHeader
          title="Boarding now"
          count={boardingTrips.length}
          hint="These vans are accepting passengers. Each van may board independently; there is no cooperative FIFO waiting line."
        />

        <Card className="overflow-hidden">
          {boardingTrips.length === 0 ? (
            <EmptyState
              icon="van"
              title="No vans boarding right now"
            >
              Vans appear here as soon as they are ready to accept
              passengers. Seat availability is updated from the server.
            </EmptyState>
          ) : (
            <ul className="ui-divide">
              {boardingTrips.map((trip) => {
                const seats = resolveSeatInfo(trip);
                const isFull = seats.available === 0;
                const data = liveData[trip.id];
                const gps = resolveTripPosition(trip);
                const locationRecord = data?.lastSeen
                  ? `${data.sharingStopped ? 'Sharing stopped' : gps.isLive ? 'Live GPS' : 'GPS offline'} · last seen ${relativeTime(data.lastSeen)}`
                  : data?.sharingStopped
                    ? 'Location sharing stopped'
                    : 'No live location shared yet';

                return (
                  <VanRow
                    key={trip.id}
                    trip={trip}
                    onOpen={openTrip}
                    subtitle={`${tripDirectionText(trip)} · ${locationRecord}`}
                    trailing={
                      <span className="flex flex-col items-end gap-1.5">
                        <Seats
                          available={seats.available}
                          total={seats.total}
                          big
                        />
                        <Chip tone={isFull ? 'bad' : 'ok'}>
                          {isFull ? 'Full' : 'seats free'}
                        </Chip>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      <section>
        <SectionHeader
          title="On the road"
          count={drivingTrips.length}
          hint="Track vans travelling to the terminal or returning to their municipality."
        />

        <Card className="overflow-hidden">
          {drivingTrips.length === 0 ? (
            <EmptyState
              icon="van"
              title="No vans in transit"
            >
              Vans that have departed will appear here with their latest
              location and estimated arrival when available.
            </EmptyState>
          ) : (
            <ul className="ui-divide">
              {drivingTrips.map((trip) => {
                const data = liveData[trip.id];
                const seats = resolveSeatInfo(trip);
                const gps = resolveTripPosition(trip);
                const eta = liveEtas[trip.id];
                const locationRecord = data?.lastSeen
                  ? `${data.sharingStopped ? 'Sharing stopped' : gps.isLive ? 'Live GPS' : 'GPS offline'} · last seen ${relativeTime(data.lastSeen)}`
                  : 'No live location shared yet';

                return (
                  <VanRow
                    key={trip.id}
                    trip={trip}
                    onOpen={openTrip}
                    subtitle={`${tripRouteLabel(trip)}${eta ? ` · arrives ${formatTime(eta.eta) ?? '—'}` : ''} · ${locationRecord}`}
                    trailing={
                      <span className="flex flex-col items-end gap-1.5">
                        <Seats
                          available={seats.available}
                          total={seats.total}
                        />
                        <Chip tone={statusMeta(trip.status).tone}>
                          {gps.isLive
                            ? speedLabel(data?.smoothedSpeed)
                            : statusMeta(trip.status).label}
                        </Chip>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      <section>
        <SectionHeader
          title="Completed today"
          count={visibleCompletedTrips.length}
          hint="Trips completed today, using the terminal's Asia/Manila calendar date."
        />

        <Card className="overflow-hidden">
          {visibleCompletedTrips.length === 0 ? (
            <EmptyState
              icon="check"
              title="No completed trips yet"
            >
              Completed trips will remain listed here for the rest of today.
            </EmptyState>
          ) : (
            <ul className="ui-divide">
              {visibleCompletedTrips.map((trip) => {
                const seats = resolveSeatInfo(trip);
                const completedAt =
                  trip.actualArrival ??
                  trip.actualDeparture ??
                  trip.scheduledTime;

                return (
                  <VanRow
                    key={trip.id}
                    trip={trip}
                    onOpen={openTrip}
                    subtitle={`Completed ${formatTime(completedAt) ?? 'today'} · ${tripRouteLabel(trip)}`}
                    trailing={
                      <span className="flex flex-col items-end gap-1.5">
                        <Seats
                          available={seats.available}
                          total={seats.total}
                        />
                        <Chip tone="muted">Completed</Chip>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      <p className="c-muted px-1 pb-2 text-center text-xs font-medium">
        Van colour indicates its municipality of origin. Locations are shared
        by drivers and may be delayed or unavailable when GPS signal is weak.
      </p>
    </div>
  );

  // ── Render states ─────────────────────────────────────────────────────────

  const shell = (children) => (
    <div
      className="ui-root"
      data-theme={theme}
      style={{ height: '100dvh' }}
    >
      <style>{THEME_CSS}</style>
      {children}
    </div>
  );

  if (loading) {
    return shell(
      <div className="flex h-full items-center justify-center p-6">
        <Card className="flex items-center gap-3 px-5 py-4">
          <Spinner className="c-primary h-5 w-5" />
          <span className="font-bold">Loading live vans…</span>
        </Card>
      </div>,
    );
  }

  if (error && trips.length === 0) {
    return shell(
      <div className="flex h-full items-center justify-center p-6">
        <Card className="w-full max-w-md space-y-4 p-6 text-center">
          <h1 className="text-xl font-extrabold">
            Can't reach live tracking
          </h1>
          <Notice>{error}</Notice>
          <Btn
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => setReloadToken((value) => value + 1)}
          >
            Try again
          </Btn>
        </Card>
      </div>,
    );
  }

  const socketChip =
    socketStatus === 'connected'
      ? { text: 'Live', tone: 'ok', ping: true }
      : socketStatus === 'disconnected'
        ? { text: 'Offline', tone: 'bad', ping: false }
        : { text: 'Connecting', tone: 'warn', ping: false };

  return shell(
    <div className="flex h-full flex-col overflow-hidden">
      <header className="ui-header z-30 shrink-0">
        <div className="ui-pad flex h-14 items-center gap-3 lg:h-16">
          <span className="b-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            <Icon name="van" />
          </span>

          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-extrabold leading-tight tracking-tight">
              Terminalink
            </p>
            <p className="c-muted truncate text-xs font-semibold leading-tight">
              Live van tracking
            </p>
          </div>

          <span
            className={`chip-${socketChip.tone} inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold`}
          >
            <span className="relative flex h-2 w-2">
              {socketChip.ping && (
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70"
                  style={{ background: 'currentColor' }}
                />
              )}
              <span
                className="relative inline-flex h-2 w-2 rounded-full"
                style={{ background: 'currentColor' }}
              />
            </span>
            {socketChip.text}
          </span>

          <Btn
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={
              theme === 'dark'
                ? 'Switch to light mode'
                : 'Switch to dark mode'
            }
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </Btn>

          <Btn
            onClick={() => navigate('/login')}
            aria-label="Staff access"
          >
            <Icon name="lock" className="h-[18px] w-[18px]" />
            <span className="hidden sm:inline">Staff</span>
          </Btn>
        </div>

        {townChips.length > 1 && (
          <div
            className="ui-pad no-scrollbar flex gap-2 overflow-x-auto pb-3"
            role="group"
            aria-label="Filter vans by town"
          >
            <button
              type="button"
              className="town-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold"
              aria-pressed={effectiveFilter === null}
              onClick={() => setTownFilter(null)}
            >
              All towns
              <span className="num text-xs opacity-70">
                {activeTrips.length + completedTrips.length}
              </span>
            </button>

            {townChips.map((town) => (
              <button
                key={town.key}
                type="button"
                className="town-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold"
                aria-pressed={effectiveFilter === town.key}
                onClick={() =>
                  setTownFilter(
                    effectiveFilter === town.key
                      ? null
                      : town.key,
                  )
                }
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: town.color }}
                />
                {town.name}
                <span className="num text-xs opacity-70">
                  {town.count}
                </span>
              </button>
            ))}
          </div>
        )}
      </header>

      {socketStatus === 'disconnected' && (
        <div className="chip-warn z-10 shrink-0 px-4 py-2 text-center text-sm font-bold">
          Live updates paused. Reconnecting…{' '}
          <button
            type="button"
            onClick={refreshNow}
            className="ml-1 font-extrabold underline underline-offset-2"
          >
            Refresh data
          </button>
        </div>
      )}

      {error && trips.length > 0 && (
        <div className="chip-bad z-10 shrink-0 px-4 py-2 text-center text-sm font-bold">
          {error} Showing the latest data already received.
        </div>
      )}

      <div className="relative z-0 flex min-h-0 flex-1 overflow-hidden">
        <aside
          className={`${activeTab === 'map' ? 'hidden lg:flex' : 'flex'} ui-line min-w-0 flex-1 flex-col overflow-hidden lg:w-[26rem] lg:flex-none lg:border-r xl:w-[28rem]`}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-28 lg:pb-6">
            <div className="ui-pad pt-4 lg:pr-4">
              {vansSection}
            </div>
          </div>
        </aside>

        <main
          className={`${activeTab === 'map' ? 'block' : 'hidden'} relative z-0 flex-1 lg:block`}
          style={{ background: 'var(--surface-2)' }}
        >
          <MapContainer
            center={MAP_CENTER}
            zoom={11}
            className="h-full w-full"
            ref={mapRef}
            zoomControl={false}
          >
            <MapInvalidator active={mapVisible} />
            <ZoomControl position="topright" />

            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapBoundsFitter
              positions={mapFocusPositions}
              active={mapVisible}
            />

            <SelectionFocus
              tripId={selectedTripId}
              position={selectedPosition}
              routeCoords={routeCoords}
              active={mapVisible}
            />

            <Marker position={VIRAC_HUB} icon={hubIcon} />

            {selectedTrip &&
              selectedTrip.status !== 'COMPLETED' &&
              selectedGps?.isLive &&
              typeof selectedGps.accuracy === 'number' &&
              selectedGps.accuracy > 0 && (
                <Circle
                  center={selectedPosition}
                  radius={selectedGps.accuracy}
                  pathOptions={{
                    color: accuracyRing(selectedGps.accuracy),
                    fillColor: accuracyRing(selectedGps.accuracy),
                    fillOpacity: 0.08,
                    weight: 1,
                  }}
                />
              )}

            {routeCoords.length > 1 && (
              <Polyline
                positions={routeCoords}
                pathOptions={{
                  color: selectedTown?.color ?? '#0f766e',
                  weight: 5,
                  opacity: 0.85,
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
              />
            )}

            {markerGroups.map((group) => {
              const trip = group.primary;
              const data = liveData[trip.id];
              const moving =
                (msToKmh(data?.smoothedSpeed) ?? 0) >=
                MOVING_HEADING_KMH;

              const heading =
                group.isLive &&
                moving &&
                typeof data?.heading === 'number'
                  ? data.heading
                  : null;

              const isSelected = group.trips.some(
                (item) => item.id === selectedTripId,
              );

              const town = townOf(trip);
              const statusHex = statusMeta(trip.status).hex;

              return (
                <Marker
                  key={group.key}
                  position={group.position}
                  icon={getVanMarkerIcon(
                    town.color,
                    statusHex,
                    heading,
                    isSelected,
                  )}
                  zIndexOffset={isSelected ? 1000 : 0}
                  eventHandlers={{
                    click: () => openTrip(trip.id),
                  }}
                />
              );
            })}
          </MapContainer>

          <div className="pointer-events-none absolute left-3 top-3 z-[1000] flex max-w-[calc(100%-5rem)] flex-col items-start gap-2">
            <span className="ui-map-overlay inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold">
              <span className="relative flex h-2 w-2">
                {liveCount > 0 && (
                  <span
                    className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70"
                    style={{ background: 'var(--primary)' }}
                  />
                )}
                <span
                  className="relative inline-flex h-2 w-2 rounded-full"
                  style={{
                    background:
                      liveCount > 0
                        ? 'var(--primary)'
                        : 'var(--muted)',
                  }}
                />
              </span>
              <span className="num">{liveCount}</span>
              {liveCount === 1 ? 'van' : 'vans'} live
            </span>

            {selectedTrip && !sheetTripId && (
              <span className="ui-map-overlay pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full py-1.5 pl-3 pr-1.5 text-xs font-bold">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: selectedTown?.color }}
                />
                <span className="min-w-0 truncate">
                  {selectedTrip.van?.plateNumber ?? 'Van'} ·{' '}
                  {tripRouteLabel(selectedTrip)}
                </span>
                <button
                  type="button"
                  onClick={() => setSheetTripId(selectedTrip.id)}
                  className="b-primary ui-btn h-7 shrink-0 rounded-full px-3 text-xs font-bold"
                >
                  Details
                </button>
                <button
                  type="button"
                  onClick={closeSheet}
                  aria-label="Stop following"
                  className="chip-muted flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                >
                  <Icon name="x" className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>

          {townChips.length > 0 && (
            <div
              className="ui-map-overlay pointer-events-none absolute left-3 z-[1000] max-w-[calc(100%-1.5rem)] rounded-2xl px-3 py-2 lg:bottom-4"
              style={{
                bottom: 'calc(env(safe-area-inset-bottom, 0px) + 4.5rem)',
              }}
            >
              <p className="c-muted mb-1 text-[10px] font-extrabold uppercase tracking-wider">
                Vans from
              </p>
              <ul className="flex flex-wrap gap-x-3 gap-y-1">
                {townChips.map((town) => (
                  <li
                    key={town.key}
                    className="flex items-center gap-1.5 text-xs font-bold"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: town.color }}
                    />
                    {town.name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeTrips.length > 0 && liveCount === 0 && (
            <div className="ui-map-overlay pointer-events-none absolute left-1/2 top-16 z-[1000] flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-center text-xs font-bold">
              <Icon name="signal" className="h-4 w-4 shrink-0" />
              No vans are sharing live GPS right now. Their trip records remain listed.
            </div>
          )}
        </main>
      </div>

      <BottomNav
        tab={activeTab}
        onChange={setActiveTab}
        counts={{
          vans: visibleActiveTrips.length,
          map: 0,
        }}
      />

      <Sheet
        open={Boolean(sheetTrip)}
        onClose={closeSheet}
        dock
        title={sheetTrip?.van?.plateNumber ?? ''}
        subtitle={
          sheetTrip ? (
            <span className="inline-flex items-center gap-2">
              <TownTag town={sheetTown} />
              <span>·</span>
              <span className="truncate">
                {sheetTrip.driver?.name ?? 'No driver assigned'}
              </span>
            </span>
          ) : ''
        }
        footer={
          sheetTrip && !isCompletedSheet && (
            <Btn
              variant="primary"
              size="lg"
              className="w-full"
              onClick={() => focusOnMap(sheetTrip)}
              disabled={!sheetGps?.position}
            >
              <Icon name="locate" />
              Show on map
            </Btn>
          )
        }
      >
        {sheetTrip && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={sheetTrip.status} />
              <Chip
                tone={
                  getDirection(sheetTrip) === 'RETURN'
                    ? 'violet'
                    : 'info'
                }
              >
                {getDirection(sheetTrip) === 'RETURN'
                  ? 'Return to municipality'
                  : 'Going to terminal'}
              </Chip>
              {getDirection(sheetTrip) === 'RETURN' &&
                sheetTrip.van?.cooperative?.name && (
                  <Chip>{sheetTrip.van.cooperative.name}</Chip>
                )}
            </div>

            <p className="c-muted text-sm font-semibold">
              {tripDirectionText(sheetTrip)}
            </p>

            {sheetTrip.status === 'BOARDING' &&
              getDirection(sheetTrip) === 'RETURN' && (
                <Notice tone="ok">
                  This van has checked in and is boarding at the terminal.
                  Other checked-in vans may board at the same time.
                </Notice>
              )}

            {sheetTrip.status === 'QUEUED' && (
              <Notice tone="warn">
                This is an older terminal status. The dispatcher terminal
                view will convert it to boarding. It is not a current FIFO
                queue position.
              </Notice>
            )}

            {sheetTrip.status === 'DELAYED' && (
              <Notice tone="warn">
                The driver has reported a delay. The displayed location may
                be unavailable until a fresh GPS update arrives.
              </Notice>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="ui-soft rounded-2xl p-4">
                <Seats
                  available={sheetSeats?.available}
                  total={sheetSeats?.total}
                  big
                />
                <p className="c-muted mt-1 flex items-center gap-1.5 text-sm font-semibold">
                  <Icon name="users" className="h-3.5 w-3.5" />
                  seats free
                </p>
              </div>

              <div className="ui-soft rounded-2xl p-4">
                <p className="num text-3xl leading-none">
                  {sheetGps?.isLive
                    ? speedLabel(sheetLive?.smoothedSpeed)
                    : '—'}
                </p>
                <p className="c-muted mt-1 text-sm font-semibold">
                  current speed
                </p>
              </div>
            </div>

            {sheetEta && (
              <div className="chip-primary flex items-end justify-between rounded-2xl px-4 py-3">
                <div>
                  <p className="text-xs font-bold">
                    Estimated arrival at {legDestination(sheetTrip)}
                  </p>
                  <p className="num mt-0.5 text-3xl leading-none">
                    {formatTime(sheetEta.eta) ?? '—'}
                  </p>
                </div>

                <div className="text-right text-xs font-bold">
                  <EtaCountdown etaIso={sheetEta.eta} />
                  {sheetEta.delayMinutes > 0 && (
                    <p className="mt-1">
                      <Chip tone="warn">
                        +{sheetEta.delayMinutes} min delay
                      </Chip>
                    </p>
                  )}
                </div>
              </div>
            )}

            <GpsLine gps={sheetGps} data={sheetLive} />

            <dl>
              <DetailRow label="Route">
                {tripRouteLabel(sheetTrip)}
              </DetailRow>

              <DetailRow label="Heading to">
                {legDestination(sheetTrip)}
              </DetailRow>

              {formatDateTime(sheetTrip.scheduledTime) && (
                <DetailRow label="Trip started">
                  {formatDateTime(sheetTrip.scheduledTime)}
                </DetailRow>
              )}

              {sheetTrip.actualDeparture && (
                <DetailRow label="Last departure">
                  {formatDateTime(sheetTrip.actualDeparture)}
                </DetailRow>
              )}

              {sheetLive?.lastSeen && !sheetGps?.isLive && (
                <DetailRow label="Last known GPS update">
                  {formatDateTime(sheetLive.lastSeen)}
                </DetailRow>
              )}

              {isCompletedSheet && sheetTrip.actualArrival && (
                <DetailRow label="Completed at">
                  {formatDateTime(sheetTrip.actualArrival)}
                </DetailRow>
              )}

              {sheetGps?.isLive &&
                typeof sheetLive?.accuracy === 'number' && (
                  <DetailRow label="GPS accuracy">
                    <span className="num">
                      ±{Math.round(sheetLive.accuracy)} m
                    </span>
                    {sheetLive.accuracy > LOW_ACCURACY_THRESHOLD_M && (
                      <span className="c-warn ml-1 text-xs">weak</span>
                    )}
                  </DetailRow>
                )}

              <DetailRow label="Call the driver">
                <DriverContacts driver={sheetTrip.driver} />
              </DetailRow>
            </dl>

            {sheetRoute?.loading && (
              <p className="c-muted flex items-center gap-2 text-xs font-semibold">
                <Spinner className="h-3 w-3" />
                Building road route…
              </p>
            )}

            {sheetRoute?.error && !sheetRoute.loading && (
              <Notice tone="warn">{sheetRoute.error}</Notice>
            )}

            {sheetRouteCoords.length > 1 &&
              sheetRoute?.distanceMeters != null &&
              sheetRoute?.durationSeconds != null && (
                <p className="c-muted text-xs font-semibold">
                  Road route: {Math.round(sheetRoute.distanceMeters / 1000)} km,
                  {' '}about {formatDuration(sheetRoute.durationSeconds)}
                </p>
              )}

            {isCompletedSheet && (
              <Notice tone="ok">
                This trip is completed. It remains visible in today's trip
                history and is no longer treated as an active vehicle.
              </Notice>
            )}
          </div>
        )}
      </Sheet>
    </div>,
  );
}
