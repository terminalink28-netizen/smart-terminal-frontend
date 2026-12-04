import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { MapContainer, TileLayer, Marker, ZoomControl } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import apiClient from '../api/axios';
import { socket } from '../api/socket';
import { VIRAC_HUB } from '../components/townCoordinates';

const HOME_TERMINAL_NAME = 'Provincial Integrated Transport Terminal and Business Complex';
const HOME_TERMINAL_SHORT = 'Terminal';
const LOCATION_ENDPOINT = '/trips/location';
const PHONE_RE = /^[+\d][\d\s-]{6,14}$/;
const MAX_CONTACT_NUMBERS = 5;
const SEAT_PERSIST_DEBOUNCE_MS = 500;
const META_KEY = 'driver_trip_meta';
const THEME_KEY = 'terminalink_admin_theme';
const FLEET_REFETCH_INTERVAL_MS = 30000;
const FLEET_GPS_STALE_THRESHOLD_MS = 120000;
const MIN_SEND_INTERVAL_MS = 2500;
const MIN_SEND_MOVE_M = 12;
const HEARTBEAT_MS = 8000;
const WEAK_SIGNAL_MS = 15000;
const STALE_FIX_MS = 60000;
const MAX_BUFFER = 100;
const FLUSH_BATCH = 50;
const MAX_PLAUSIBLE_SPEED_MPS = 55;
const MIN_DT_FOR_FALLBACK_SECONDS = 2;
const MIN_DISTANCE_FOR_FALLBACK_M = 3;
const MOVING_HEADING_KMH = 4;

const GPS_LOCKED_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED'];
const ETA_STATUSES = ['DEPARTING', 'DEPARTED', 'ARRIVING', 'DELAYED'];
const DELAY_STATUSES = ['DEPARTING', 'DEPARTED', 'ARRIVING', 'DELAYED'];
const MAP_VISIBLE_STATUSES = ['BOARDING', 'DEPARTING', 'DEPARTED', 'ARRIVING', 'DELAYED'];
const STATUS_PRIORITY = ['DEPARTED', 'ARRIVING', 'DEPARTING', 'DELAYED', 'BOARDING'];
// Seat capacity and availability remain editable throughout boarding and travel.
// The backend prevents capacity exceeding the van's registered capacity.
const SEAT_EDITABLE_STATUSES = ['BOARDING', 'DEPARTING', 'DEPARTED', 'ARRIVING', 'DELAYED'];
const DELAY_OPTIONS = [5, 10, 15, 30];
const MUNICIPALITY_DURATIONS = [
  { name: 'Bato', minutes: 30 },
  { name: 'Baras', minutes: 25 },
  { name: 'San Andres', minutes: 45 },
  { name: 'Gigmoto', minutes: 90 },
  { name: 'Panganiban', minutes: 55 },
  { name: 'Caramoran', minutes: 100 },
  { name: 'Bagamanoc', minutes: 110 },
  { name: 'Viga', minutes: 130 },
  { name: 'Pandan', minutes: 145 },
];
const GPS_STATE = { IDLE: 'IDLE', ACQUIRING: 'ACQUIRING', LIVE: 'LIVE', ERROR: 'ERROR' };
const TABS = [
  { id: 'trip', label: 'Trip', icon: 'van' },
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'account', label: 'Account', icon: 'user' },
];
const STATUS_META = {
  BOARDING: { label: 'Boarding', tone: 'ok', hex: '#059669' },
  DEPARTING: { label: 'Ready to go', tone: 'warn', hex: '#d97706' },
  DEPARTED: { label: 'On the road', tone: 'info', hex: '#2563eb' },
  ARRIVING: { label: 'On the road', tone: 'info', hex: '#2563eb' },
  QUEUED: { label: 'Legacy status', tone: 'warn', hex: '#d97706' },
  DELAYED: { label: 'Delayed', tone: 'warn', hex: '#ea580c' },
};
const statusMeta = (status) => STATUS_META[status] ?? STATUS_META.DEPARTED;

const THEME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
.ui-root{--bg:#F2F4F7;--surface:#fff;--surface-2:#F6F8FA;--text:#0B1220;--muted:#475467;--line:#E4E7EC;--primary:#00873D;--on-primary:#fff;--primary-bg:#E3F5EA;--ok:#067647;--ok-bg:#E3F5EA;--warn:#B54708;--warn-bg:#FFF1DB;--bad:#B42318;--bad-bg:#FEE9E7;--info:#175CD3;--info-bg:#E6EEFD;--violet:#5925DC;--violet-bg:#EEE9FE;--neutral-bg:#EAECF0;--shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.08);--scrim:rgba(11,18,32,.5);font-family:'Plus Jakarta Sans',Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:var(--bg);color:var(--text);color-scheme:light;min-height:100vh;min-height:100dvh;-webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased}
.ui-root[data-theme="dark"]{--bg:#0B0F14;--surface:#151B23;--surface-2:#1B232D;--text:#F4F6F8;--muted:#A9B3C1;--line:#2A3441;--primary:#3DD879;--on-primary:#04210F;--primary-bg:#11301E;--ok:#5EE09A;--ok-bg:#11301E;--warn:#FDB35C;--warn-bg:#3A2610;--bad:#FF8F85;--bad-bg:#3D1613;--info:#8DB8FF;--info-bg:#14264A;--violet:#BDA8FF;--violet-bg:#2A1F55;--neutral-bg:#222B37;--shadow:0 1px 2px rgba(0,0,0,.4),0 4px 14px rgba(0,0,0,.35);--scrim:rgba(0,0,0,.65);color-scheme:dark}
.ui-root *:focus-visible{outline:2px solid var(--primary);outline-offset:2px}.ui-card{background:var(--surface);box-shadow:var(--shadow)}.ui-soft{background:var(--surface-2)}.ui-line{border-color:var(--line)}.ui-divide>*+*{border-top:1px solid var(--line)}.c-muted{color:var(--muted)}.c-primary{color:var(--primary)}.c-ok{color:var(--ok)}.c-warn{color:var(--warn)}.c-bad{color:var(--bad)}.c-info{color:var(--info)}.chip-ok{background:var(--ok-bg);color:var(--ok)}.chip-warn{background:var(--warn-bg);color:var(--warn)}.chip-bad{background:var(--bad-bg);color:var(--bad)}.chip-info{background:var(--info-bg);color:var(--info)}.chip-violet{background:var(--violet-bg);color:var(--violet)}.chip-muted{background:var(--neutral-bg);color:var(--muted)}.chip-primary{background:var(--primary-bg);color:var(--primary)}
.ui-btn{border:1.5px solid transparent;transition:background .15s,filter .15s,transform .1s;touch-action:manipulation}.ui-btn:active:not(:disabled){transform:scale(.98)}.ui-btn:disabled{opacity:.5;cursor:not-allowed}.b-default{background:var(--surface);color:var(--text);border-color:var(--line)}.b-primary{background:var(--primary);color:var(--on-primary)}.b-danger{background:var(--bad-bg);color:var(--bad)}.b-ghost{background:transparent;color:var(--text)}.ui-input{font-size:16px;background:var(--surface);color:var(--text);border:1.5px solid var(--line)}.ui-input::placeholder{color:var(--muted);opacity:.85}.ui-input:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-bg)}.ui-header{background:var(--surface);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top)}.ui-nav{background:var(--surface);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom);box-shadow:0 -4px 14px rgba(16,24,40,.06)}.ui-pad{padding-left:max(1rem,env(safe-area-inset-left));padding-right:max(1rem,env(safe-area-inset-right))}.ui-map-overlay{background:var(--surface);box-shadow:var(--shadow)}.sheet-scrim{background:var(--scrim);animation:fade-in .18s ease-out}.sheet-panel{background:var(--surface);box-shadow:0 -10px 40px rgba(16,24,40,.22);max-height:92vh;max-height:92dvh;animation:sheet-up .26s cubic-bezier(.2,.8,.2,1)}.sheet-safe{padding-bottom:calc(.75rem + env(safe-area-inset-bottom))}@keyframes sheet-up{from{transform:translateY(100%)}to{transform:none}}@keyframes fade-in{from{opacity:0}to{opacity:1}}@media(min-width:768px){.sheet-panel{box-shadow:0 24px 64px rgba(16,24,40,.28);max-height:88vh;max-height:88dvh;animation:fade-in .18s ease-out}.sheet-safe{padding-bottom:1rem}}@media(prefers-reduced-motion:reduce){.sheet-scrim,.sheet-panel{animation:none}.ui-btn{transition:none}}
`;

const VAN_PATH = 'M3 16V7a1 1 0 011-1h9l5 5h2a1 1 0 011 1v4M3 16h2m12 0h-6M7 18a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 18a1.5 1.5 0 100-3 1.5 1.5 0 000 3z';
const ICONS = {
  van: VAN_PATH,
  map: 'M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  building: 'M4 21V5a1 1 0 011-1h8a1 1 0 011 1v16M14 9h5a1 1 0 011 1v11M3 21h18M8 8h2M8 12h2M8 16h2',
  pin: 'M12 21c4-4 7-7.2 7-11a7 7 0 10-14 0c0 3.8 3 7 7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 13l4 4L19 7',
  clock: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v6h-4M14 18h2v2h-2z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  x: 'M6 6l12 12M18 6L6 18',
  sun: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 16a4 4 0 100-8 4 4 0 000 8z',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  logout: 'M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 8l-4 4 4 4M6 12h10',
  alert: 'M12 9v4M12 17h.01M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z',
  refresh: 'M20 11a8 8 0 00-14.9-3M4 5v4h4M4 13a8 8 0 0014.9 3M20 19v-4h-4',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3',
  minus: 'M5 12h14',
};

function Icon({ name, className = 'h-5 w-5' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

function readStoredUser() {
  try { const raw = localStorage.getItem('user'); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
const getStoredUserId = () => { const user = readStoredUser(); return user?.id ?? user?.userId ?? null; };
const getStoredUserName = () => readStoredUser()?.name ?? null;
function cleanContactNumber(value) {
  return typeof value === 'string' ? value.trim() : '';
}
function mergeContactNumbers(primaryNumber, ...numberLists) {
  const merged = [];
  const add = (value) => {
    const number = cleanContactNumber(value);
    if (number && !merged.includes(number)) merged.push(number);
  };
  add(primaryNumber);
  for (const list of numberLists) {
    if (Array.isArray(list)) list.forEach(add);
  }
  return merged.slice(0, MAX_CONTACT_NUMBERS);
}
function getStoredRegisteredContactNumber() {
  const user = readStoredUser();
  return cleanContactNumber(user?.contactNumber);
}
function getStoredContactNumbers() {
  const user = readStoredUser();
  return mergeContactNumbers(user?.contactNumber, user?.contactNumbers);
}
function persistContactNumbersLocally(numbers, registeredNumber = '') {
  try {
    const user = readStoredUser();
    if (!user) return;
    const primary = cleanContactNumber(registeredNumber) || cleanContactNumber(user.contactNumber);
    if (primary && !cleanContactNumber(user.contactNumber)) user.contactNumber = primary;
    user.contactNumbers = mergeContactNumbers(primary, numbers);
    localStorage.setItem('user', JSON.stringify(user));
  } catch { /* ignore */ }
}
function loadMeta() {
  try { const raw = localStorage.getItem(META_KEY); const value = raw ? JSON.parse(raw) : {}; return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}
function geolocationErrorMessage(err) {
  if (err?.code === 1) return 'Location permission is blocked. Allow location access in your browser settings, then tap Share location.';
  if (err?.code === 2) return 'GPS signal unavailable. Move to an open area and try again.';
  if (err?.code === 3) return 'GPS timed out. Try again.';
  return 'GPS error. Try again.';
}
function haversineMeters(lat1, lng1, lat2, lng2) {
  const r = 6371000; const rad = (value) => value * Math.PI / 180;
  const dLat = rad(lat2 - lat1); const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const msToKmh = (mps) => typeof mps !== 'number' || Number.isNaN(mps) ? null : Math.round(mps * 3.6);
const fmtTime = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const getDirection = (trip) => trip?.direction === 'RETURN' ? 'RETURN' : 'OUTBOUND';
const originName = (trip) => trip?.route?.origin ?? trip?.route?.name?.split('→')[0]?.trim() ?? 'Unknown';
const isHomeTerminal = (name) => typeof name === 'string' && name.trim().toLowerCase() === HOME_TERMINAL_NAME.toLowerCase();
const shortPlace = (name) => isHomeTerminal(name) ? HOME_TERMINAL_SHORT : (name ?? 'Unknown').replace(/\s*Terminal$/i, '');
const legDestination = (trip) => getDirection(trip) === 'RETURN' ? shortPlace(originName(trip)) : HOME_TERMINAL_SHORT;
const legOrigin = (trip) => getDirection(trip) === 'RETURN' ? HOME_TERMINAL_SHORT : shortPlace(originName(trip));
const isOnTheRoad = (trip) => trip?.status === 'DEPARTED' || trip?.status === 'ARRIVING';
const needsQr = (trip) => Boolean(trip) && ((getDirection(trip) === 'OUTBOUND' && isOnTheRoad(trip)) || (getDirection(trip) === 'RETURN' && trip.status === 'DEPARTING'));
function routeMinutes(trip) {
  const routeName = `${trip?.route?.name ?? ''} ${trip?.route?.origin ?? ''}`.toLowerCase();
  return MUNICIPALITY_DURATIONS.find((entry) => routeName.includes(entry.name.toLowerCase()))?.minutes ?? 60;
}
function getDeparture(trip, meta) {
  if (meta?.dep) return new Date(meta.dep);
  if (getDirection(trip) === 'RETURN' && trip.status === 'DEPARTED' && trip.actualDeparture) return new Date(trip.actualDeparture);
  return null;
}
function getEta(trip, meta) {
  const departure = getDeparture(trip, meta);
  if (!departure) return null;
  return new Date(departure.getTime() + (routeMinutes(trip) + (meta?.delay ?? 0)) * 60000);
}
function getSeats(trip, seatMap) {
  const registeredCapacity = Number(trip?.van?.capacity ?? trip?.totalSeats ?? 14);
  const mapped = seatMap[trip.id];
  const total = mapped?.total ?? trip.totalSeats ?? registeredCapacity;
  const safeTotal = Math.max(1, Math.min(registeredCapacity, Number(total) || registeredCapacity));
  const available = mapped?.available ?? trip.availableSeats ?? safeTotal;
  return {
    total: safeTotal,
    available: Math.max(0, Math.min(safeTotal, Number(available) || 0)),
    registeredCapacity,
  };
}
function getAdvanceStep(trip) {
  if (trip?.status === 'BOARDING') return { next: 'DEPARTING', label: 'Ready to depart', hint: 'Tap once all passengers are seated.' };
  if (trip?.status === 'DEPARTING' && getDirection(trip) === 'OUTBOUND') return { next: 'DEPARTED', label: 'Confirm departure', hint: 'Tap the moment you pull out.' };
  return null;
}
function getStepperSteps(trip) {
  return [
    { key: 'BOARDING', label: 'Boarding' },
    { key: 'DEPARTING', label: 'Ready' },
    { key: 'DEPARTED', label: 'On road' },
    getDirection(trip) === 'RETURN' ? { key: 'COMPLETED', label: 'Done' } : { key: 'CHECKIN', label: 'Check-in' },
  ];
}
function mergeTrip(previous, updated) {
  if (!previous || previous.id !== updated.id) return updated;
  return { ...previous, ...updated, van: { ...(previous.van ?? {}), ...(updated.van ?? {}), qrToken: updated.van?.qrToken ?? previous.van?.qrToken } };
}
const sortTrips = (list) => [...list].sort((a, b) => new Date(a.scheduledTime ?? 0) - new Date(b.scheduledTime ?? 0));
function toLive(raw) {
  if (!raw || typeof raw.lat !== 'number' || typeof raw.lng !== 'number') return null;
  const stamp = typeof raw.timestamp === 'number' ? raw.timestamp : typeof raw.lastSeen === 'number' ? raw.lastSeen : Date.now();
  const lastSeen = stamp < 10000000000 ? stamp * 1000 : stamp;
  return {
    lat: raw.lat, lng: raw.lng,
    speed: typeof raw.smoothedSpeed === 'number' ? raw.smoothedSpeed : typeof raw.speed === 'number' ? raw.speed : null,
    heading: typeof raw.heading === 'number' ? raw.heading : null,
    accuracy: typeof raw.accuracy === 'number' ? raw.accuracy : null,
    lastSeen: Math.min(lastSeen, Date.now()),
  };
}

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try { const saved = localStorage.getItem(THEME_KEY); if (saved === 'light' || saved === 'dark') return saved; } catch { /* ignore */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => { try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ } }, [theme]);
  const toggle = useCallback(() => setTheme((current) => current === 'dark' ? 'light' : 'dark'), []);
  return [theme, toggle];
}

const BTN_BASE = 'ui-btn inline-flex items-center justify-center gap-2 rounded-xl text-sm font-bold';
const BTN_SIZES = { md: 'h-11 px-4 sm:h-10', sm: 'h-10 px-3 text-xs sm:h-9', lg: 'h-12 px-5 text-base', icon: 'h-11 w-11 sm:h-10 sm:w-10' };
const BTN_VARIANTS = { default: 'b-default', primary: 'b-primary', danger: 'b-danger', ghost: 'b-ghost' };
function Btn({ variant = 'default', size = 'md', className = '', type = 'button', children, ...rest }) {
  return <button type={type} className={`${BTN_BASE} ${BTN_SIZES[size]} ${BTN_VARIANTS[variant]} ${className}`} {...rest}>{children}</button>;
}
function Card({ className = '', children, ...rest }) { return <section className={`ui-card rounded-2xl ${className}`} {...rest}>{children}</section>; }
function Chip({ tone = 'muted', children }) { return <span className={`chip-${tone} inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold`}>{children}</span>; }
function Spinner({ className = 'h-4 w-4' }) { return <span className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} role="status" aria-label="Loading" />; }
function Notice({ tone = 'bad', children }) {
  return <div role={tone === 'bad' ? 'alert' : undefined} className={`chip-${tone} flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold`}><Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" /><div className="min-w-0 flex-1 break-words">{children}</div></div>;
}
function EmptyState({ icon = 'van', title, children, actions }) {
  return <div className="flex flex-col items-center px-6 py-10 text-center"><span className="chip-muted mb-3 flex h-14 w-14 items-center justify-center rounded-full"><Icon name={icon} className="h-6 w-6" /></span><p className="text-lg font-extrabold">{title}</p>{children && <p className="c-muted mt-1 max-w-xs text-sm font-medium">{children}</p>}{actions && <div className="mt-5 flex w-full max-w-xs flex-col gap-2">{actions}</div>}</div>;
}
function DetailRow({ label, children }) {
  return <div className="ui-line flex items-start justify-between gap-4 border-b py-3 last:border-b-0"><dt className="c-muted shrink-0 text-sm font-medium">{label}</dt><dd className="min-w-0 break-words text-right text-sm font-bold">{children}</dd></div>;
}
function StatusChip({ status }) { const meta = statusMeta(status); return <Chip tone={meta.tone}>{meta.label}</Chip>; }

function Sheet({ open, onClose, locked = false, title, subtitle, footer, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape' && !locked) onClose(); };
    document.addEventListener('keydown', onKey);
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = oldOverflow; };
  }, [open, locked, onClose]);
  if (!open) return null;
  return <div role="dialog" aria-modal="true" aria-label={title} className="sheet-scrim fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !locked) onClose(); }}>
    <div className="sheet-panel flex w-full min-w-0 flex-col rounded-t-2xl md:max-w-md md:rounded-2xl">
      <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 md:p-5 md:pb-3"><div className="min-w-0"><h2 className="text-xl font-extrabold tracking-tight">{title}</h2>{subtitle && <p className="c-muted text-sm font-medium">{subtitle}</p>}</div><Btn variant="ghost" size="icon" onClick={onClose} disabled={locked} aria-label="Close" className="-mr-2 shrink-0"><Icon name="x" /></Btn></div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 md:px-5">{children}</div>
      {footer && <div className="ui-line sheet-safe border-t px-4 pt-3 md:px-5">{footer}</div>}
    </div>
  </div>;
}

// The origin is now supplied by the assigned van's cooperative registeredBase.
// The driver only confirms that they want to start the trip.
function StartTripSheet({ open, onStarted, onClose }) {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  useEffect(() => { if (open) setSubmitError(''); }, [open]);
  const handleStart = async () => {
    if (submitting) return;
    setSubmitting(true); setSubmitError('');
    try {
      const response = await apiClient.post('/trips/self-start', { destination: HOME_TERMINAL_NAME });
      const trip = response.data?.trip ?? response.data;
      if (!trip?.id) throw new Error('Server response is missing the trip id.');
      onStarted(trip);
    } catch (err) {
      const message = err?.response?.data?.error ?? err?.response?.data?.message;
      const status = err?.response?.status;
      setSubmitError(message || (status === 401 ? 'Your session expired. Log in again.' : status === 403 ? 'You are not authorised to start a trip.' : status === 404 ? 'Trip start endpoint not found. Contact your administrator.' : status >= 500 ? 'Server error. Try again in a moment.' : err?.code === 'ECONNABORTED' ? 'Request timed out. Check your mobile data and try again.' : 'Could not start your trip. Check your connection and try again.'));
      console.error('[DriverDashboard] start trip error:', err);
    } finally { setSubmitting(false); }
  };
  return <Sheet open={open} onClose={onClose} locked={submitting} title="Start a trip?" subtitle="Are you sure you want to start a trip?" footer={<div className="grid grid-cols-2 gap-2"><Btn size="lg" onClick={onClose} disabled={submitting}>Cancel</Btn><Btn variant="primary" size="lg" onClick={handleStart} disabled={submitting}>{submitting ? <><Spinner />Starting…</> : 'Yes, start trip'}</Btn></div>}>
    <div className="space-y-3"><div className="chip-primary rounded-2xl p-4"><p className="font-extrabold">Your trip starts automatically</p><p className="mt-1 text-sm font-medium">The system uses your assigned van cooperative's registered base as the departure municipality. Your destination is the provincial terminal.</p></div>{submitError && <Notice>{submitError}</Notice>}</div>
  </Sheet>;
}

function QrSheet({ trip, onClose, onRefresh }) {
  const isExit = trip ? getDirection(trip) === 'RETURN' : false;
  return <Sheet open={Boolean(trip)} onClose={onClose} title={isExit ? 'Leaving the terminal' : 'Arriving at the terminal'} subtitle={isExit ? `Show this to the dispatcher to record your departure toward ${trip ? legDestination(trip) : ''}.` : 'Show this to the dispatcher when you arrive. The scan immediately checks your van in for boarding.'} footer={trip && <Btn size="lg" className="w-full" onClick={onRefresh}><Icon name="refresh" />Already scanned? Refresh</Btn>}>
    {trip && <div className="space-y-4 text-center">{trip.van?.qrToken ? <><div className="mx-auto inline-block max-w-full rounded-2xl bg-white p-4 shadow-inner"><QRCodeSVG value={trip.van.qrToken} size={232} bgColor="#FFFFFF" fgColor="#0B1220" style={{ maxWidth: '100%', height: 'auto' }} /></div><p className="num text-3xl">{trip.van?.plateNumber}</p>{!isExit ? <Notice tone="ok">Once the dispatcher scans this QR code, your trip immediately changes to RETURN / BOARDING. You do not need to wait for another van. All checked-in vans can board simultaneously.</Notice> : <Notice tone="warn">Keep this QR code ready. The dispatcher scans it to record your exit from the terminal.</Notice>}</> : <Notice tone="warn">QR code unavailable. Refresh your trips or ask the dispatcher to check the van's QR registration.</Notice>}</div>}
  </Sheet>;
}

function Stepper({ trip }) {
  const steps = getStepperSteps(trip);
  const currentStatus = trip.status === 'ARRIVING' ? 'DEPARTED' : trip.status;
  const index = steps.findIndex((step) => step.key === currentStatus);
  if (index === -1) return null;
  return <ol className="flex items-start" aria-label="Trip progress">{steps.map((step, stepIndex) => {
    const done = stepIndex < index; const current = stepIndex === index;
    return <li key={step.key} className="flex flex-1 flex-col items-center last:flex-none" aria-current={current ? 'step' : undefined}><div className="flex w-full items-center"><span className={`num flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm ${done ? 'b-primary' : current ? 'chip-primary' : 'chip-muted'}`} style={current ? { boxShadow: 'inset 0 0 0 2px var(--primary)' } : undefined}>{done ? <Icon name="check" className="h-4 w-4" /> : stepIndex + 1}</span>{stepIndex < steps.length - 1 && <span className="mx-1 h-1 flex-1 rounded-full" style={{ background: done ? 'var(--primary)' : 'var(--line)' }} />}</div><span className={`mt-1.5 self-start text-[11px] font-bold ${current ? '' : 'c-muted'}`}>{step.label}</span></li>;
  })}</ol>;
}
function EtaCountdown({ eta }) {
  const [label, setLabel] = useState('');
  useEffect(() => {
    if (!eta) return undefined;
    const tick = () => { const diff = eta.getTime() - Date.now(); if (diff <= 0) return setLabel('Due now'); const h = Math.floor(diff / 3600000); const m = Math.floor((diff % 3600000) / 60000); const s = Math.floor((diff % 60000) / 1000); setLabel(h ? `${h}h ${m}m left` : m ? `${m}m ${s}s left` : `${s}s left`); };
    tick(); const id = setInterval(tick, 1000); return () => clearInterval(id);
  }, [eta]);
  return eta ? <span>{label}</span> : null;
}
function TripStrip({ trips, selectedId, onSelect }) {
  return <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Your active trips">{trips.map((trip) => {
    const active = trip.id === selectedId;
    return <button key={trip.id} type="button" role="tab" aria-selected={active} onClick={() => onSelect(trip.id)} className={`ui-btn ${active ? 'b-primary' : 'b-default'} min-w-[11rem] shrink-0 rounded-xl px-3.5 py-2.5 text-left`}><span className="flex items-center gap-2 text-sm font-extrabold"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: active ? 'var(--on-primary)' : statusMeta(trip.status).hex }} /><span className="truncate">{legOrigin(trip)} → {legDestination(trip)}</span></span><span className="mt-0.5 block text-xs font-semibold" style={{ opacity: active ? .85 : 1, color: active ? 'inherit' : 'var(--muted)' }}>{statusMeta(trip.status).label}</span></button>;
  })}</div>;
}
function TripSummaryCard({ trip, eta, delayMinutes }) {
  const direction = getDirection(trip); const showEta = ETA_STATUSES.includes(trip.status);
  const total = trip.totalSeats ?? trip.van?.capacity; const available = trip.availableSeats ?? total;
  return <Card className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="c-muted text-xs font-bold">{direction === 'RETURN' ? 'Return leg' : 'Outbound leg'}</p><h2 className="mt-0.5 text-2xl font-extrabold leading-tight tracking-tight">{legOrigin(trip)} → {legDestination(trip)}</h2></div><StatusChip status={trip.status} /></div><div className="mt-4 grid grid-cols-2 gap-3"><div className="ui-soft rounded-2xl p-4"><p className={`num text-4xl leading-none ${available === 0 ? 'c-bad' : ''}`}>{available ?? '—'}<span className="c-muted font-bold">/{total ?? '—'}</span></p><p className="c-muted mt-1 text-sm font-semibold">seats free</p></div><div className="ui-soft rounded-2xl p-4"><p className="num text-4xl leading-none">{showEta && eta ? fmtTime(eta) : '—'}</p><p className="c-muted mt-1 text-sm font-semibold">{showEta && eta ? <>arrive {legDestination(trip)} · <span className="c-primary"><EtaCountdown eta={eta} /></span></> : 'ETA after you depart'}</p>{delayMinutes > 0 && <div className="mt-2"><Chip tone="warn">+{delayMinutes} min delay</Chip></div>}</div></div><dl className="mt-2"><DetailRow label="Van plate"><span className="num">{trip.van?.plateNumber ?? 'Unknown'}</span></DetailRow>{trip.van?.cooperative?.name && <DetailRow label="Cooperative">{trip.van.cooperative.name}</DetailRow>}<DetailRow label="Trip started">{trip.scheduledTime ? fmtTime(new Date(trip.scheduledTime)) : '—'}</DetailRow></dl></Card>;
}
function ProgressCard({ trip, busy, error, delayMinutes, onAdvance, onShowQr, onFinish, onOpenDelay }) {
  const direction = getDirection(trip); const step = getAdvanceStep(trip); const qr = needsQr(trip);
  const canFinish = direction === 'RETURN' && isOnTheRoad(trip);
  const legacy = trip.status === 'QUEUED';
  return <Card className="space-y-4 p-4" aria-label="Trip progress"><h2 className="text-lg font-extrabold tracking-tight">Trip progress</h2>{!legacy && <Stepper trip={trip} />}{legacy && <Notice tone="warn">This trip still has an old QUEUED status. Ask the dispatcher to refresh the trip's terminal status.</Notice>}{trip.status === 'DELAYED' && <Notice tone="warn">Trip marked as delayed. Contact your dispatcher to resume.</Notice>}{!legacy && step && <div><Btn variant="primary" size="lg" className="w-full" disabled={busy} onClick={() => onAdvance(step.next)}>{busy ? <><Spinner />Updating…</> : step.label}</Btn><p className="c-muted mt-2 text-center text-sm font-medium">{step.hint}</p></div>}{!legacy && qr && <div className="space-y-2"><Notice tone={direction === 'RETURN' ? 'warn' : 'info'}>{direction === 'RETURN' ? 'Ready to leave the terminal. Show your QR code to the dispatcher to record your exit.' : 'You are on the way to the terminal. Show your QR code when you arrive so boarding can begin.'}</Notice><Btn variant="primary" size="lg" className="w-full" onClick={onShowQr}><Icon name="qr" />{direction === 'RETURN' ? 'Show exit QR code' : 'Show check-in QR code'}</Btn></div>}{!legacy && canFinish && <div className="chip-ok rounded-2xl p-4 text-center"><p className="font-extrabold">Heading to {legDestination(trip)}</p><p className="mt-1 text-sm font-medium">Finish the trip once passengers have arrived and gotten off.</p><Btn variant="primary" size="lg" className="mt-3 w-full" disabled={busy} onClick={onFinish}>{busy ? <><Spinner />Finishing…</> : <><Icon name="flag" />Finish trip</>}</Btn></div>}{error && <Notice>{error}</Notice>}{DELAY_STATUSES.includes(trip.status) && <Btn className="w-full" onClick={onOpenDelay}><Icon name="clock" />Report a delay{delayMinutes > 0 && <span className="chip-warn num rounded-full px-2 py-0.5 text-xs">+{delayMinutes} min</span>}</Btn>}</Card>;
}

// Seat availability and temporary capacity controls. Reducing capacity preserves
// the current occupied-seat count; the backend rejects any invalid/stale request.
function SeatCard({ seats, saving, onChange }) {
  const percentage = seats.total > 0 ? Math.round(seats.available / seats.total * 100) : 0;
  const bar = percentage > 50 ? 'var(--ok)' : percentage > 25 ? 'var(--warn)' : 'var(--bad)';
  const occupied = Math.max(0, seats.total - seats.available);
  const round = 'ui-btn flex h-12 w-12 items-center justify-center rounded-full text-3xl font-extrabold disabled:cursor-not-allowed';
  const changeAvailable = (delta) => onChange((current) => ({
    ...current,
    available: Math.max(0, Math.min(current.total, current.available + delta)),
  }));
  const changeCapacity = (delta) => onChange((current) => {
    const currentOccupied = Math.max(0, current.total - current.available);
    const nextTotal = Math.max(1, Math.min(current.registeredCapacity, current.total + delta));
    return {
      ...current,
      total: nextTotal,
      available: Math.max(0, nextTotal - currentOccupied),
    };
  });
  const canReduceCapacity = seats.total > occupied && seats.total > 1;
  const canIncreaseCapacity = seats.total < seats.registeredCapacity;
  return <Card className="space-y-4 p-4" aria-label="Seat availability and temporary van capacity">
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-extrabold">Seats and capacity</h2>{saving ? <span className="c-muted flex items-center gap-1.5 text-xs font-bold"><Spinner className="h-3 w-3" />Saving</span> : <span className="c-muted text-xs font-semibold">Saved automatically</span>}</div>
    <div className="ui-soft rounded-2xl p-3">
      <div className="flex items-center justify-between gap-2"><div><p className="font-extrabold">Temporary trip capacity</p><p className="c-muted text-xs font-medium">Registered maximum: {seats.registeredCapacity}</p></div><Chip tone="info">Trip only</Chip></div>
      <div className="mt-3 flex items-center justify-center gap-5">
        <button type="button" className={`${round} b-default`} aria-label="Reduce temporary capacity by one" disabled={!canReduceCapacity || saving} onClick={() => changeCapacity(-1)}><Icon name="minus" className="h-5 w-5" /></button>
        <div className="w-24 text-center" aria-live="polite"><p className="num text-5xl leading-none">{seats.total}</p><p className="c-muted mt-1 text-xs font-bold">temporary seats</p></div>
        <button type="button" className={`${round} b-primary`} aria-label="Increase temporary capacity by one" disabled={!canIncreaseCapacity || saving} onClick={() => changeCapacity(1)}><Icon name="plus" className="h-5 w-5" /></button>
      </div>
      <p className="c-muted mt-2 text-center text-xs font-medium">You may lower the capacity only when it still covers the seats already occupied.</p>
    </div>
    <div>
      <div className="flex items-center justify-between"><p className="font-extrabold">Available seats</p><span className="c-muted text-xs font-semibold">{occupied} occupied</span></div>
      <div className="flex items-center justify-center gap-5 py-4">
        <button type="button" className={`${round} b-default`} aria-label="Mark one seat taken" disabled={seats.available <= 0 || saving} onClick={() => changeAvailable(-1)}>−</button>
        <div className="w-24 text-center" aria-live="polite"><p className={`num text-5xl leading-none ${seats.available === 0 ? 'c-bad' : ''}`}>{seats.available}</p><p className="c-muted mt-1 text-xs font-bold">of {seats.total} free</p></div>
        <button type="button" className={`${round} b-primary`} aria-label="Free up one seat" disabled={seats.available >= seats.total || saving} onClick={() => changeAvailable(1)}><Icon name="plus" className="h-5 w-5" /></button>
      </div>
      <div className="h-2 overflow-hidden rounded-full" style={{ background: 'var(--neutral-bg)' }}><div className="h-full rounded-full transition-all" style={{ width: `${percentage}%`, background: bar }} /></div>
      {seats.available === 0 && <p className="c-bad mt-2 text-center text-sm font-bold">Van is full</p>}
    </div>
    <p className="c-muted text-xs font-medium">Capacity changes apply to this trip only. Your van's registered capacity is never changed and is restored automatically when the trip is completed or cancelled.</p>
  </Card>;
}

const markerCache = new Map();
function getVanMarkerIcon(status, heading, isOwn) {
  const bucket = typeof heading === 'number' ? Math.round(heading / 30) * 30 % 360 : null;
  const key = `${status}|${bucket ?? 'n'}|${isOwn}`;
  if (markerCache.has(key)) return markerCache.get(key);
  const { hex } = statusMeta(status); const size = isOwn ? 44 : 36; const glyph = isOwn ? 24 : 20;
  const pointer = bucket === null ? '' : `<div style="position:absolute;inset:-8px;transform:rotate(${bucket}deg)"><div style="position:absolute;left:50%;top:-3px;margin-left:-6px;width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:10px solid ${hex}"></div></div>`;
  const icon = L.divIcon({ className: 'van-marker', html: `<div style="position:relative;width:${size}px;height:${size}px">${pointer}<div style="width:100%;height:100%;border-radius:50%;background:${hex};border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:${isOwn ? `0 0 0 4px ${hex}40,` : ''}0 3px 10px rgba(15,23,42,.4)"><svg viewBox="0 0 24 24" width="${glyph}" height="${glyph}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${VAN_PATH}"/></svg></div></div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  markerCache.set(key, icon); return icon;
}
const hubIcon = L.divIcon({ className: '', html: `<div style="width:34px;height:34px;border-radius:10px;background:#0B1220;border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(15,23,42,.4)"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS.building}"/></svg></div>`, iconSize: [34, 34], iconAnchor: [17, 17] });
function FleetMapTab({ markerGroups, onOpen }) {
  return <div className="space-y-3"><div><h1 className="text-2xl font-extrabold tracking-tight">Fleet map</h1><p className="c-muted text-sm font-medium"><span className="num">{markerGroups.length}</span> {markerGroups.length === 1 ? 'van is' : 'vans are'} sharing live location</p></div><Card className="relative overflow-hidden" style={{ height: 'calc(100dvh - 16rem)', minHeight: 320 }}><MapContainer center={VIRAC_HUB} zoom={11} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false} zoomControl={false}><ZoomControl position="topright" /><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" /><Marker position={VIRAC_HUB} icon={hubIcon} />{markerGroups.map((group) => <Marker key={group.key} position={group.position} icon={getVanMarkerIcon(group.primary.status, msToKmh(group.live?.speed) >= MOVING_HEADING_KMH ? group.live?.heading : null, group.isOwn)} zIndexOffset={group.isOwn ? 1000 : 0} eventHandlers={{ click: () => onOpen(group.primary.id) }} />)}</MapContainer>{markerGroups.length === 0 && <div className="ui-map-overlay pointer-events-none absolute bottom-4 left-1/2 z-[1000] flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-center rounded-2xl px-4 py-3 text-center text-xs font-bold">No vans are sharing live location yet.</div>}</Card></div>;
}
function VanInfoSheet({ trip, live, onClose }) {
  const kmh = msToKmh(live?.speed);
  return <Sheet open={Boolean(trip)} onClose={onClose} title={trip?.van?.plateNumber ?? ''} subtitle={trip?.driver?.name ?? 'Driver'}>{trip && <div className="space-y-4"><div className="flex flex-wrap gap-2"><StatusChip status={trip.status} /><Chip tone={getDirection(trip) === 'RETURN' ? 'violet' : 'info'}>{getDirection(trip) === 'RETURN' ? 'Return leg' : 'Outbound'}</Chip></div><div className="grid grid-cols-2 gap-3"><div className="ui-soft rounded-2xl p-4"><p className="num text-4xl">{trip.availableSeats ?? trip.van?.capacity ?? '—'}<span className="c-muted">/{trip.totalSeats ?? trip.van?.capacity ?? '—'}</span></p><p className="c-muted mt-1 text-sm font-semibold">seats free</p></div><div className="ui-soft rounded-2xl p-4"><p className="num text-4xl">{kmh == null ? '—' : kmh}</p><p className="c-muted mt-1 text-sm font-semibold">km/h</p></div></div><dl><DetailRow label="Route">{legOrigin(trip)} → {legDestination(trip)}</DetailRow><DetailRow label="Cooperative">{trip.van?.cooperative?.name ?? 'Unassigned'}</DetailRow></dl></div>}</Sheet>;
}
function BottomNav({ tab, onChange }) {
  return <nav className="ui-nav fixed inset-x-0 bottom-0 z-40" aria-label="Driver views"><ul className="mx-auto grid max-w-lg grid-cols-3">{TABS.map((item) => { const active = tab === item.id; return <li key={item.id}><button type="button" onClick={() => onChange(item.id)} aria-current={active ? 'page' : undefined} className={`relative flex min-h-[58px] w-full flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${active ? 'c-primary' : 'c-muted'}`}>{active && <span className="absolute top-0 h-[3px] w-10 rounded-b-full" style={{ background: 'var(--primary)' }} />}<Icon name={item.icon} className="h-6 w-6" />{item.label}</button></li>; })}</ul></nav>;
}
function LiveLocationCard({ gpsState, gpsError, lastCoords, maxSpeedKmh, signalWeak, tripCount, onStart, onStop }) {
  if (gpsState === GPS_STATE.ACQUIRING) return <Card className="flex items-center gap-3 p-4"><Spinner className="c-primary h-6 w-6" /><div><p className="font-extrabold">Finding your GPS signal…</p><p className="c-muted text-sm">This can take a few seconds outdoors.</p></div></Card>;
  if (gpsState === GPS_STATE.LIVE) {
    const kmh = msToKmh(lastCoords?.speed);
    return <Card className="overflow-hidden"><div className="flex items-center justify-between px-4 pt-4"><span className="flex items-center gap-2 text-sm font-bold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--primary)' }} />Sharing live location</span><span className="c-muted text-xs font-bold">{tripCount} active trip{tripCount === 1 ? '' : 's'}</span></div><div className="flex items-end justify-between px-4 pb-4 pt-3"><div><span className="num text-5xl">{kmh ?? '—'}</span><span className="c-muted ml-1.5 text-sm font-bold">km/h</span></div><div className="c-muted text-right text-xs font-semibold"><p>Peak <span className="num">{maxSpeedKmh}</span> km/h</p><p className="mt-0.5">{lastCoords?.accuracy != null ? <>±{Math.round(lastCoords.accuracy)} m accuracy</> : 'Accuracy unknown'}</p></div></div>{signalWeak && <div className="px-4 pb-3"><Notice tone="warn">Weak GPS signal. Your last known position stays visible.</Notice></div>}<button type="button" onClick={onStop} className="ui-line w-full border-t py-3.5 text-sm font-bold">Stop sharing</button></Card>;
  }
  return <Card className="p-4"><div className="flex items-start gap-3"><span className="chip-primary flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><Icon name="pin" /></span><div className="min-w-0 flex-1"><p className="font-extrabold">Share your live location</p><p className="c-muted text-sm font-medium">Passengers can see your van's live position while your trip is active.</p></div></div>{gpsError && <div className="mt-3"><Notice>{gpsError}</Notice></div>}<Btn variant="primary" size="lg" className="mt-3 w-full" onClick={onStart}>Share location now</Btn></Card>;
}

export default function DriverDashboard() {
  const [theme, toggleTheme] = useTheme();
  const [tab, setTab] = useState('trip');
  const [trips, setTrips] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [seatMap, setSeatMap] = useState({});
  const [seatSaving, setSeatSaving] = useState(false);
  const [tripMeta, setTripMeta] = useState(loadMeta);
  const [busyTripId, setBusyTripId] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [gpsState, setGpsState] = useState(GPS_STATE.IDLE);
  const [gpsError, setGpsError] = useState('');
  const [lastCoords, setLastCoords] = useState(null);
  const [maxSpeedKmh, setMaxSpeedKmh] = useState(0);
  const [signalWeak, setSignalWeak] = useState(false);
  const [pendingAutoStart, setPendingAutoStart] = useState(null);
  const [fleetTrips, setFleetTrips] = useState([]);
  const [fleetLiveData, setFleetLiveData] = useState({});
  const [contactNumbers, setContactNumbers] = useState(getStoredContactNumbers);
  const [registeredContactNumber, setRegisteredContactNumber] = useState(getStoredRegisteredContactNumber);
  const [newContactNumber, setNewContactNumber] = useState('');
  const [contactsSaving, setContactsSaving] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const [startOpen, setStartOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [delayOpen, setDelayOpen] = useState(false);
  const [vanInfoId, setVanInfoId] = useState(null);

  const tripsRef = useRef([]);
  const seatMapRef = useRef({});
  const activeIdsRef = useRef([]);
  const watchIdRef = useRef(null);
  const heartbeatRef = useRef(null);
  const lastFixRef = useRef(null);
  const lastSentFixRef = useRef(null);
  const lastSentAtRef = useRef(0);
  const bufferRef = useRef([]);
  const flushingRef = useRef(false);
  const seatTimersRef = useRef({});
  const lastEtaRef = useRef({});
  const autoResumeTriedRef = useRef(false);
  const userIdRef = useRef(getStoredUserId());

  useEffect(() => { tripsRef.current = trips; }, [trips]);
  useEffect(() => { seatMapRef.current = seatMap; }, [seatMap]);
  const activeTripIds = useMemo(() => trips.filter((trip) => !GPS_LOCKED_STATUSES.includes(trip.status)).map((trip) => trip.id), [trips]);
  useEffect(() => { activeIdsRef.current = activeTripIds; }, [activeTripIds]);
  const selectedTrip = useMemo(() => trips.find((trip) => trip.id === selectedId) ?? trips[0] ?? null, [trips, selectedId]);
  const selectedMeta = selectedTrip ? tripMeta[selectedTrip.id] : null;
  const selectedEta = useMemo(() => selectedTrip ? getEta(selectedTrip, selectedMeta) : null, [selectedTrip, selectedMeta]);
  const ownTripIds = useMemo(() => new Set(trips.map((trip) => trip.id)), [trips]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab]);
  useEffect(() => { try { localStorage.setItem(META_KEY, JSON.stringify(tripMeta)); } catch { /* ignore */ } }, [tripMeta]);

  const patchMeta = useCallback((id, patch) => {
    setTripMeta((previous) => ({ ...previous, [id]: { dep: null, delay: 0, ...(previous[id] ?? {}), ...patch } }));
  }, []);

  const fetchMyTrips = useCallback(async (signal, { silent = false } = {}) => {
    if (!silent) { setLoading(true); setError(''); }
    try {
      const response = await apiClient.get('/trips/my-trips', { signal });
      const list = Array.isArray(response.data) ? response.data : [];
      setTrips((previous) => sortTrips(list.map((trip) => mergeTrip(previous.find((old) => old.id === trip.id), trip))));
      setSelectedId((current) => list.some((trip) => trip.id === current) ? current : sortTrips(list)[0]?.id ?? null);
      setTripMeta((previous) => { const ids = new Set(list.map((trip) => trip.id)); return Object.fromEntries(Object.entries(previous).filter(([id]) => ids.has(id))); });

      // /trips/my-trips includes driver.contactNumber and driver.contactNumbers.
      const tripDriver = list.map((trip) => trip?.driver).find((driver) =>
        cleanContactNumber(driver?.contactNumber) ||
        (Array.isArray(driver?.contactNumbers) && driver.contactNumbers.length > 0),
      );
      if (tripDriver) {
        const registeredNumber = cleanContactNumber(tripDriver.contactNumber);
        const tripNumbers = mergeContactNumbers(registeredNumber, tripDriver.contactNumbers);
        setRegisteredContactNumber((previous) => registeredNumber || previous);
        setContactNumbers((previous) => mergeContactNumbers(registeredNumber, tripNumbers, previous));
        persistContactNumbersLocally(tripNumbers, registeredNumber);
      }

      if (!silent) setSeatMap({});
      return list;
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return null;
      if (!silent) setError('Failed to load your trips. Check your connection and try again.');
      console.error('[DriverDashboard] fetchMyTrips:', err);
      return null;
    } finally { if (!silent) setLoading(false); }
  }, []);

  const fetchFleetTrips = useCallback(async (signal) => {
    try {
      const response = await apiClient.get('/trips/live', { signal });
      const list = Array.isArray(response.data) ? response.data : [];
      setFleetTrips(list);
      const currentUserId = userIdRef.current ?? getStoredUserId();
      const ownTrip = list.find((trip) => currentUserId && (trip.driverId === currentUserId || trip.driver?.id === currentUserId));
      const ownDriver = ownTrip?.driver;
      if (ownDriver) {
        const registeredNumber = cleanContactNumber(ownDriver.contactNumber);
        const ownNumbers = mergeContactNumbers(registeredNumber, ownDriver.contactNumbers);
        if (ownNumbers.length > 0) {
          setRegisteredContactNumber((previous) => registeredNumber || previous);
          setContactNumbers((previous) => mergeContactNumbers(registeredNumber, ownNumbers, previous));
          persistContactNumbersLocally(ownNumbers, registeredNumber);
        }
      }
      setFleetLiveData((previous) => {
        const next = { ...previous };
        for (const trip of list) {
          const live = toLive(trip.liveLocation);
          if (live && (!next[trip.id] || live.lastSeen > (next[trip.id].lastSeen ?? 0))) next[trip.id] = live;
        }
        return next;
      });
    } catch (err) { if (err?.name !== 'CanceledError' && err?.code !== 'ERR_CANCELED') console.warn('[DriverDashboard] fetchFleetTrips:', err); }
  }, []);

  const fetchContactNumbers = useCallback(async (signal) => {
    try {
      const response = await apiClient.get('/drivers/me/contact-numbers', { signal });
      const payload = response.data ?? {};
      const storedUser = readStoredUser() ?? {};
      const tripDriver = tripsRef.current.map((trip) => trip?.driver).find(Boolean);
      const apiNumbers = Array.isArray(payload) ? payload : payload.contactNumbers ?? payload.numbers ?? [];
      const primaryNumber = cleanContactNumber(payload.contactNumber) || cleanContactNumber(payload.primaryContactNumber) || cleanContactNumber(payload.user?.contactNumber) || cleanContactNumber(payload.driver?.contactNumber) || cleanContactNumber(tripDriver?.contactNumber) || cleanContactNumber(storedUser.contactNumber);
      const numbers = mergeContactNumbers(primaryNumber, apiNumbers, payload.driver?.contactNumbers, tripDriver?.contactNumbers, storedUser.contactNumbers);
      setRegisteredContactNumber((previous) => primaryNumber || previous);
      setContactNumbers((previous) => mergeContactNumbers(primaryNumber, numbers, previous));
      persistContactNumbersLocally(numbers, primaryNumber);
    } catch (err) {
      if (err?.name !== 'CanceledError' && err?.code !== 'ERR_CANCELED') {
        console.warn('[DriverDashboard] contact numbers fetch failed:', err?.message);
        const storedUser = readStoredUser() ?? {};
        const tripDriver = tripsRef.current.map((trip) => trip?.driver).find(Boolean);
        const primaryNumber = cleanContactNumber(tripDriver?.contactNumber) || cleanContactNumber(storedUser.contactNumber);
        const fallbackNumbers = mergeContactNumbers(primaryNumber, tripDriver?.contactNumbers, storedUser.contactNumbers);
        setRegisteredContactNumber((previous) => primaryNumber || previous);
        setContactNumbers((previous) => mergeContactNumbers(primaryNumber, fallbackNumbers, previous));
        persistContactNumbersLocally(fallbackNumbers, primaryNumber);
      }
    }
  }, []);

  const saveContactNumbers = useCallback(async (nextNumbers, previous) => {
    setContactsSaving(true); setContactsError('');
    try {
      await apiClient.patch('/drivers/me/contact-numbers', { contactNumbers: nextNumbers });
      persistContactNumbersLocally(nextNumbers);
    } catch (err) {
      setContactsError(err?.response?.data?.error ?? 'Failed to save. Try again.');
      setContactNumbers(previous);
      console.error('[DriverDashboard] save contact numbers:', err);
    } finally { setContactsSaving(false); }
  }, []);

  const handleAddContact = useCallback(() => {
    const trimmed = newContactNumber.trim();
    if (!trimmed) return;
    if (!PHONE_RE.test(trimmed)) return setContactsError('Enter a valid phone number (7–15 digits).');
    if (contactNumbers.includes(trimmed)) return setContactsError('That number is already on your list.');
    if (contactNumbers.length >= MAX_CONTACT_NUMBERS) return setContactsError(`Maximum of ${MAX_CONTACT_NUMBERS} numbers.`);
    const next = [...contactNumbers, trimmed];
    setContactNumbers(next); setNewContactNumber(''); setContactsError('');
    saveContactNumbers(next, contactNumbers);
  }, [newContactNumber, contactNumbers, saveContactNumbers]);

  const handleRemoveContact = useCallback((number) => {
    if (number === registeredContactNumber) {
      setContactsError('Your registered phone number is the primary passenger contact and cannot be removed here.');
      return;
    }
    const next = contactNumbers.filter((item) => item !== number);
    setContactNumbers(next); setContactsError(''); saveContactNumbers(next, contactNumbers);
  }, [contactNumbers, registeredContactNumber, saveContactNumbers]);

  const persistSeats = useCallback((tripId, seats, direction) => {
    clearTimeout(seatTimersRef.current[tripId]);
    seatTimersRef.current[tripId] = setTimeout(async () => {
      setSeatSaving(true);
      try {
        const response = await apiClient.patch(`/trips/${tripId}/seats`, {
          availableSeats: seats.available,
          totalSeats: seats.total,
          direction,
        });
        const saved = response.data ?? {};
        if (typeof saved.totalSeats === 'number' && typeof saved.availableSeats === 'number') {
          setSeatMap((previous) => ({ ...previous, [tripId]: { ...previous[tripId], total: saved.totalSeats, available: saved.availableSeats } }));
          setTrips((previous) => previous.map((trip) => trip.id === tripId ? { ...trip, totalSeats: saved.totalSeats, availableSeats: saved.availableSeats } : trip));
        }
      } catch (err) {
        console.warn('[DriverDashboard] seat update failed:', err?.response?.data?.error ?? err?.message);
        setStatusError(err?.response?.data?.error ?? 'Could not save seat or capacity changes. Refresh your trip and try again.');
        setSeatMap((previous) => { const next = { ...previous }; delete next[tripId]; return next; });
        fetchMyTrips(undefined, { silent: true });
      } finally { setSeatSaving(false); delete seatTimersRef.current[tripId]; }
    }, SEAT_PERSIST_DEBOUNCE_MS);
  }, [fetchMyTrips]);
  const changeSeats = useCallback((trip, updater) => {
    const next = updater(getSeats(trip, seatMapRef.current));
    const registeredCapacity = Number(trip?.van?.capacity ?? next.registeredCapacity ?? next.total);
    const safeTotal = Math.max(1, Math.min(registeredCapacity, Number(next.total) || 1));
    const safeAvailable = Math.max(0, Math.min(safeTotal, Number(next.available) || 0));
    const normalized = { ...next, total: safeTotal, available: safeAvailable, registeredCapacity };
    setSeatMap((previous) => ({ ...previous, [trip.id]: normalized }));
    persistSeats(trip.id, normalized, trip.direction);
  }, [persistSeats]);

  const flushBuffer = useCallback(async () => {
    if (flushingRef.current || bufferRef.current.length === 0) return;
    const ids = activeIdsRef.current;
    if (!ids.length) { bufferRef.current = []; return; }
    flushingRef.current = true;
    const batch = bufferRef.current.splice(0, FLUSH_BATCH);
    try { await apiClient.post(LOCATION_ENDPOINT, { tripIds: ids, fixes: batch }); }
    catch (err) { if (!err?.response) bufferRef.current.unshift(...batch); }
    finally { flushingRef.current = false; }
  }, []);

  const sendFix = useCallback((fix) => {
    const ids = activeIdsRef.current;
    if (!ids.length) return;
    lastSentAtRef.current = Date.now(); lastSentFixRef.current = fix;
    if (socket.connected && navigator.onLine !== false) {
      for (const tripId of ids) socket.emit('driver_location', { tripId, ...fix });
    } else {
      bufferRef.current.push(fix);
      if (bufferRef.current.length > MAX_BUFFER) bufferRef.current.splice(0, bufferRef.current.length - MAX_BUFFER);
    }
  }, []);

  const stopLocationSharing = useCallback(() => {
    const tripIds = activeIdsRef.current;
    if (socket.connected && tripIds.length > 0) socket.emit('driver_location_stopped', { tripIds });
    if (watchIdRef.current !== null) { navigator.geolocation?.clearWatch(watchIdRef.current); watchIdRef.current = null; }
    clearInterval(heartbeatRef.current); heartbeatRef.current = null;
    lastFixRef.current = null; lastSentFixRef.current = null; bufferRef.current = [];
    setSignalWeak(false); setGpsState(GPS_STATE.IDLE); setLastCoords(null);
  }, []);

  const startLocationSharing = useCallback(() => {
    if (!activeIdsRef.current.length) { setGpsError('No active trip to share a location for. Start a trip first.'); setGpsState(GPS_STATE.ERROR); return; }
    if (!navigator.geolocation) { setGpsError('This device does not support GPS.'); setGpsState(GPS_STATE.ERROR); return; }
    if (watchIdRef.current !== null) return;
    setGpsError(''); setSignalWeak(false); setGpsState(GPS_STATE.ACQUIRING); setMaxSpeedKmh(0);
    lastFixRef.current = null; lastSentFixRef.current = null; lastSentAtRef.current = 0;
    const token = localStorage.getItem('token');
    if (token) socket.auth = { ...(socket.auth ?? {}), token };
    if (!socket.connected) socket.connect();
    const onPosition = (position) => {
      const { latitude: lat, longitude: lng, speed, accuracy, heading } = position.coords;
      const timestamp = Number.isFinite(position.timestamp) ? position.timestamp : Date.now();
      const previous = lastFixRef.current;
      let resolvedSpeed = typeof speed === 'number' && speed >= 0 && speed <= MAX_PLAUSIBLE_SPEED_MPS ? speed : null;
      if (resolvedSpeed === null && previous) {
        const dt = (timestamp - previous.timestamp) / 1000;
        if (dt >= MIN_DT_FOR_FALLBACK_SECONDS) {
          const distance = haversineMeters(previous.lat, previous.lng, lat, lng);
          if (distance >= MIN_DISTANCE_FOR_FALLBACK_M) { const derived = distance / dt; resolvedSpeed = derived <= MAX_PLAUSIBLE_SPEED_MPS ? derived : null; }
          else resolvedSpeed = 0;
        }
      }
      const fix = { lat, lng, speed: resolvedSpeed, accuracy: typeof accuracy === 'number' ? accuracy : null, heading: typeof heading === 'number' && !Number.isNaN(heading) ? heading : null, timestamp };
      lastFixRef.current = fix;
      const sent = lastSentFixRef.current;
      const moved = sent ? haversineMeters(sent.lat, sent.lng, lat, lng) : Infinity;
      if (Date.now() - lastSentAtRef.current >= MIN_SEND_INTERVAL_MS || moved >= MIN_SEND_MOVE_M) sendFix(fix);
      setLastCoords({ lat, lng, accuracy: fix.accuracy, speed: resolvedSpeed });
      setGpsState(GPS_STATE.LIVE); setGpsError(''); setSignalWeak(false);
      const kmh = msToKmh(resolvedSpeed); if (kmh !== null) setMaxSpeedKmh((current) => Math.max(current, kmh));
      setFleetLiveData((previousFleet) => {
        const next = { ...previousFleet };
        for (const id of activeIdsRef.current) next[id] = { lat, lng, speed: resolvedSpeed, heading: fix.heading, accuracy: fix.accuracy, lastSeen: Date.now() };
        return next;
      });
    };
    const onGeoError = (err) => {
      console.error('[DriverDashboard] GPS error:', err);
      if (err?.code === 1) { stopLocationSharing(); setGpsError(geolocationErrorMessage(err)); setGpsState(GPS_STATE.ERROR); }
      else setSignalWeak(true);
    };
    watchIdRef.current = navigator.geolocation.watchPosition(onPosition, onGeoError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    heartbeatRef.current = setInterval(() => {
      const last = lastFixRef.current; const now = Date.now();
      if (last) {
        const age = now - last.timestamp; setSignalWeak(age > WEAK_SIGNAL_MS);
        if (age <= STALE_FIX_MS && now - lastSentAtRef.current >= HEARTBEAT_MS) sendFix({ ...last, speed: age > 10000 ? 0 : last.speed, timestamp: now });
      }
      if (bufferRef.current.length && navigator.onLine !== false) flushBuffer();
    }, 2500);
  }, [sendFix, flushBuffer, stopLocationSharing]);

  const applyTripUpdate = useCallback((updated) => {
    if (!updated?.id) return;
    if (updated.status === 'COMPLETED' || updated.status === 'CANCELLED') {
      const id = updated.id;
      clearTimeout(seatTimersRef.current[id]); delete seatTimersRef.current[id];
      setTrips((previous) => previous.filter((trip) => trip.id !== id));
      setSelectedId((current) => current === id ? tripsRef.current.find((trip) => trip.id !== id)?.id ?? null : current);
      setFleetTrips((previous) => previous.filter((trip) => trip.id !== id));
      setFleetLiveData((previous) => { const next = { ...previous }; delete next[id]; return next; });
      setTripMeta((previous) => { const next = { ...previous }; delete next[id]; return next; });
      setSeatMap((previous) => { const next = { ...previous }; delete next[id]; return next; });
      delete lastEtaRef.current[id]; setStatusError(''); return;
    }
    const oldTrip = tripsRef.current.find((trip) => trip.id === updated.id);
    const directionChanged = oldTrip && updated.direction && oldTrip.direction !== updated.direction;
    if (directionChanged) {
      clearTimeout(seatTimersRef.current[updated.id]); delete seatTimersRef.current[updated.id];
      patchMeta(updated.id, { dep: null, delay: 0 });
      const total = typeof updated.totalSeats === 'number' ? updated.totalSeats : typeof updated.van?.capacity === 'number' ? updated.van.capacity : null;
      const available = typeof updated.availableSeats === 'number' ? updated.availableSeats : total;
      setSeatMap((previous) => {
        const next = { ...previous };
        if (typeof total === 'number' && typeof available === 'number') next[updated.id] = { total, available };
        else delete next[updated.id];
        return next;
      });
    }
    if (oldTrip && oldTrip.status !== 'DEPARTED' && updated.status === 'DEPARTED' && updated.direction === 'RETURN') patchMeta(updated.id, { dep: Date.now(), delay: 0 });
    setTrips((previous) => previous.some((trip) => trip.id === updated.id) ? previous.map((trip) => trip.id === updated.id ? mergeTrip(trip, updated) : trip) : sortTrips([...previous, updated]));
    if (!oldTrip) fetchMyTrips(undefined, { silent: true });
  }, [patchMeta, fetchMyTrips]);

  const handleAdvanceStatus = useCallback(async (trip, newStatus) => {
    if (!trip || !newStatus || busyTripId) return;
    setBusyTripId(trip.id); setStatusError('');
    try {
      const response = await apiClient.patch(`/trips/${trip.id}/status`, { newStatus });
      const updated = response.data?.trip ?? response.data;
      if (newStatus === 'DEPARTING' || newStatus === 'DEPARTED') patchMeta(trip.id, { dep: Date.now(), delay: 0 });
      if (updated?.id) applyTripUpdate(updated);
      else setTrips((previous) => previous.map((item) => item.id === trip.id ? { ...item, status: newStatus } : item));
      const effectiveTrip = updated?.id ? updated : trip;
      if (newStatus === 'DEPARTING' && getDirection(effectiveTrip) === 'RETURN') setQrOpen(true);
      if (newStatus === 'DEPARTED' && getDirection(effectiveTrip) === 'OUTBOUND') setQrOpen(true);
    } catch (err) {
      console.error('[DriverDashboard] status update error:', err);
      setStatusError(err?.response?.data?.error ?? err?.response?.data?.message ?? 'Could not update trip status. Try again.');
    } finally { setBusyTripId(null); }
  }, [busyTripId, applyTripUpdate, patchMeta]);

  const handleTripStarted = useCallback((newTrip) => {
    setTrips((previous) => previous.some((trip) => trip.id === newTrip.id) ? previous : sortTrips([...previous, newTrip]));
    setSelectedId(newTrip.id); setStartOpen(false); setTab('trip'); setStatusError('');
    setFleetTrips((previous) => previous.some((trip) => trip.id === newTrip.id) ? previous : [...previous, newTrip]);
    setPendingAutoStart(newTrip.id);
  }, []);

  const handleAddDelay = useCallback((tripId, minutes) => {
    setTripMeta((previous) => { const current = previous[tripId] ?? { dep: null, delay: 0 }; return { ...previous, [tripId]: { ...current, delay: (current.delay ?? 0) + minutes } }; });
    setDelayOpen(false);
  }, []);
  const handleResetDelay = useCallback((tripId) => { patchMeta(tripId, { delay: 0 }); setDelayOpen(false); }, [patchMeta]);

  const handleLogout = useCallback(async () => {
    stopLocationSharing(); socket.disconnect();
    try { await apiClient.post('/auth/logout'); } catch (err) { console.warn('[DriverDashboard] logout failed:', err); }
    try { localStorage.removeItem('token'); localStorage.removeItem('user'); localStorage.removeItem(META_KEY); } catch { /* ignore */ }
    window.location.replace('/login');
  }, [stopLocationSharing]);

  // Load own trips and contact numbers. Restore GPS sharing after refresh if permission remains granted.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      const list = await fetchMyTrips(controller.signal);
      if (!list?.length || autoResumeTriedRef.current) return;
      autoResumeTriedRef.current = true;
      try {
        const permission = await navigator.permissions?.query({ name: 'geolocation' });
        if (permission?.state === 'granted') setPendingAutoStart(list[0].id);
      } catch { /* Permissions API unavailable */ }
    })();
    fetchContactNumbers(controller.signal);
    return () => { controller.abort(); stopLocationSharing(); socket.disconnect(); };
  }, [fetchMyTrips, fetchContactNumbers, stopLocationSharing]);

  useEffect(() => {
    const controller = new AbortController(); fetchFleetTrips(controller.signal);
    const id = setInterval(() => fetchFleetTrips(new AbortController().signal), FLEET_REFETCH_INTERVAL_MS);
    return () => { controller.abort(); clearInterval(id); };
  }, [fetchFleetTrips]);

  useEffect(() => {
    if (!pendingAutoStart || !trips.some((trip) => trip.id === pendingAutoStart)) return;
    setPendingAutoStart(null);
    if (watchIdRef.current === null) startLocationSharing();
  }, [pendingAutoStart, trips, startLocationSharing]);

  useEffect(() => {
    if (!activeTripIds.length && watchIdRef.current !== null) stopLocationSharing();
  }, [activeTripIds, stopLocationSharing]);

  // Authenticate the driver socket. The server derives the driver identity from this token.
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (token) socket.auth = { ...(socket.auth ?? {}), token };
    if (socket.connected) socket.disconnect();
    const onConnect = () => { socket.emit('subscribe_to_map'); socket.emit('register_driver'); flushBuffer(); };
    const onInitialLocations = (payload = []) => {
      if (!Array.isArray(payload)) return;
      try { setFleetLiveData(Object.fromEntries(payload.map(([id, data]) => [id, toLive(data)]).filter(([, live]) => live))); } catch { /* malformed */ }
    };
    const onVanMoved = (data) => { const live = data?.tripId ? toLive(data) : null; if (live) setFleetLiveData((previous) => ({ ...previous, [data.tripId]: live })); };
    const onSeatUpdate = ({ tripId, availableSeats, totalSeats } = {}) => {
      if (!tripId || typeof availableSeats !== 'number' || typeof totalSeats !== 'number') return;
      const own = tripsRef.current.find((trip) => trip.id === tripId); if (!own) return;
      clearTimeout(seatTimersRef.current[tripId]); delete seatTimersRef.current[tripId];
      const registeredCapacity = Number(own.van?.capacity ?? totalSeats);
      const safeTotal = Math.max(1, Math.min(registeredCapacity, totalSeats));
      const available = Math.min(safeTotal, Math.max(0, availableSeats));
      setSeatMap((previous) => ({ ...previous, [tripId]: { total: safeTotal, available } }));
      setTrips((previous) => previous.map((trip) => trip.id === tripId ? { ...trip, totalSeats: safeTotal, availableSeats: available } : trip));
    };
    const onTripDispatched = ({ trip } = {}) => {
      if (!trip?.id) return;
      setFleetTrips((previous) => previous.some((item) => item.id === trip.id) ? previous : [...previous, trip]);
      if (trip.driverId && trip.driverId === (userIdRef.current ?? getStoredUserId())) fetchMyTrips(undefined, { silent: true });
    };
    const onTripStatusChanged = ({ tripId, trip: updated } = {}) => {
      if (!tripId) return;
      setFleetTrips((previous) => {
        if (updated?.status === 'COMPLETED' || updated?.status === 'CANCELLED') return previous.filter((trip) => trip.id !== tripId);
        if (previous.some((trip) => trip.id === tripId)) return previous.map((trip) => trip.id === tripId ? { ...trip, ...updated } : trip);
        return updated ? [...previous, updated] : previous;
      });
      if (updated?.status === 'COMPLETED' || updated?.status === 'CANCELLED') setFleetLiveData((previous) => { const next = { ...previous }; delete next[tripId]; return next; });
      if (updated && tripsRef.current.some((trip) => trip.id === tripId)) applyTripUpdate(updated);
    };
    const onStartTracking = ({ tripId } = {}) => { if (tripId) setPendingAutoStart(tripId); };
    const onStopTracking = ({ tripId } = {}) => { if (tripId) setPendingAutoStart((current) => current === tripId ? null : current); };
    socket.on('connect', onConnect);
    socket.on('initial_locations', onInitialLocations);
    socket.on('van_moved', onVanMoved);
    socket.on('seat_update_broadcast', onSeatUpdate);
    socket.on('trip_dispatched', onTripDispatched);
    socket.on('trip_status_changed', onTripStatusChanged);
    socket.on('start_tracking', onStartTracking);
    socket.on('stop_tracking', onStopTracking);
    socket.connect();
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect); socket.off('initial_locations', onInitialLocations); socket.off('van_moved', onVanMoved);
      socket.off('seat_update_broadcast', onSeatUpdate); socket.off('trip_dispatched', onTripDispatched); socket.off('trip_status_changed', onTripStatusChanged);
      socket.off('start_tracking', onStartTracking); socket.off('stop_tracking', onStopTracking);
    };
  }, [applyTripUpdate, fetchMyTrips, flushBuffer]);

  useEffect(() => { setStatusError(''); setQrOpen(false); setDelayOpen(false); }, [selectedId]);
  useEffect(() => {
    for (const trip of trips) {
      const meta = tripMeta[trip.id]; const eta = getEta(trip, meta); if (!eta) continue;
      const signature = `${eta.getTime()}|${meta?.delay ?? 0}`; if (lastEtaRef.current[trip.id] === signature) continue;
      lastEtaRef.current[trip.id] = signature;
      socket.emit('eta_update', { tripId: trip.id, eta: eta.toISOString(), departureTime: getDeparture(trip, meta)?.toISOString() ?? null, delayMinutes: meta?.delay ?? 0 });
    }
  }, [trips, tripMeta]);

  const markerGroups = useMemo(() => {
    const now = Date.now(); const groups = new Map();
    for (const trip of fleetTrips) {
      if (!MAP_VISIBLE_STATUSES.includes(trip.status)) continue;
      const live = fleetLiveData[trip.id];
      if (!live || now - (live.lastSeen ?? 0) > FLEET_GPS_STALE_THRESHOLD_MS) continue;
      const vanKey = trip.van?.id ?? trip.vanId ?? trip.id;
      if (!groups.has(vanKey)) groups.set(vanKey, { key: vanKey, position: [live.lat, live.lng], live, trips: [] });
      groups.get(vanKey).trips.push(trip);
    }
    return Array.from(groups.values()).map((group) => ({
      ...group,
      isOwn: group.trips.some((trip) => ownTripIds.has(trip.id)),
      primary: [...group.trips].sort((a, b) => STATUS_PRIORITY.indexOf(a.status) - STATUS_PRIORITY.indexOf(b.status))[0],
    }));
  }, [fleetTrips, fleetLiveData, ownTripIds]);

  const vanInfoTrip = fleetTrips.find((trip) => trip.id === vanInfoId) ?? null;
  const driverName = selectedTrip?.driver?.name ?? trips[0]?.driver?.name ?? getStoredUserName();
  const selectedSeats = selectedTrip ? getSeats(selectedTrip, seatMap) : null;
  const summaryTrip = selectedTrip && selectedSeats ? { ...selectedTrip, availableSeats: selectedSeats.available, totalSeats: selectedSeats.total } : selectedTrip;
  const qrSheetTrip = qrOpen && selectedTrip && needsQr(selectedTrip) ? selectedTrip : null;
  const shell = (children) => <div className="ui-root" data-theme={theme}><style>{THEME_CSS}</style>{children}</div>;

  if (loading) return shell(<div className="flex min-h-screen items-center justify-center p-6"><Card className="flex items-center gap-3 px-5 py-4"><Spinner className="c-primary h-5 w-5" /><span className="font-bold">Loading your trips…</span></Card></div>);
  if (error) return shell(<div className="flex min-h-screen items-center justify-center p-6"><Card className="w-full max-w-md space-y-4 p-6 text-center"><h1 className="text-xl font-extrabold">Driver portal</h1><Notice>{error}</Notice><Btn variant="primary" size="lg" className="w-full" onClick={() => fetchMyTrips()}>Try again</Btn></Card></div>);

  return shell(<>
    <header className="ui-header sticky top-0 z-30"><div className="ui-pad mx-auto flex h-14 max-w-lg items-center gap-3"><span className="b-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"><Icon name="van" /></span><div className="min-w-0 flex-1"><p className="truncate text-base font-extrabold leading-tight">Terminalink</p><p className="c-muted truncate text-xs font-semibold">{driverName ? `Driver · ${driverName}` : 'Driver'}</p></div><Btn variant="ghost" size="icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></Btn><Btn onClick={handleLogout}><Icon name="logout" className="h-[18px] w-[18px]" />Logout</Btn></div></header>
    <main className="ui-pad mx-auto max-w-lg space-y-4 pb-28 pt-4">
      {tab === 'trip' && <>
        {activeTripIds.length > 0 && <LiveLocationCard gpsState={gpsState} gpsError={gpsError} lastCoords={lastCoords} maxSpeedKmh={maxSpeedKmh} signalWeak={signalWeak} tripCount={activeTripIds.length} onStart={startLocationSharing} onStop={stopLocationSharing} />}
        {trips.length > 0 && <TripStrip trips={trips} selectedId={selectedTrip?.id} onSelect={setSelectedId} />}
        {!selectedTrip ? <Card><EmptyState icon="van" title="Ready to roll?" actions={<Btn variant="primary" size="lg" onClick={() => setStartOpen(true)}><Icon name="plus" />Start a trip</Btn>}>Start a trip when you are ready. Your departure municipality will be taken from your assigned cooperative's registered base.</EmptyState></Card> : <>
          <TripSummaryCard trip={summaryTrip} eta={selectedEta} delayMinutes={selectedMeta?.delay ?? 0} />
          <ProgressCard trip={selectedTrip} busy={busyTripId === selectedTrip.id} error={statusError} delayMinutes={selectedMeta?.delay ?? 0} onAdvance={(next) => handleAdvanceStatus(selectedTrip, next)} onShowQr={() => setQrOpen(true)} onFinish={() => handleAdvanceStatus(selectedTrip, 'COMPLETED')} onOpenDelay={() => setDelayOpen(true)} />
          {SEAT_EDITABLE_STATUSES.includes(selectedTrip.status) && selectedSeats && <SeatCard seats={selectedSeats} saving={seatSaving} onChange={(updater) => changeSeats(selectedTrip, updater)} />}
        </>}
      </>}
      {tab === 'map' && <FleetMapTab markerGroups={markerGroups} onOpen={setVanInfoId} />}
      {tab === 'account' && <div className="space-y-4"><div className="flex items-end justify-between gap-3"><div><h1 className="text-2xl font-extrabold tracking-tight">Contact numbers</h1><p className="c-muted text-sm font-medium">{contactNumbers.length} of {MAX_CONTACT_NUMBERS} shown to passengers</p></div></div>{contactsError && <Notice>{contactsError}</Notice>}<Card className="overflow-hidden">{contactNumbers.length === 0 ? <EmptyState icon="phone" title="No numbers yet">Your registration phone number will appear here automatically. Passengers can see listed numbers on the public tracking page.</EmptyState> : <ul className="ui-divide">{contactNumbers.map((number) => { const isRegisteredNumber = number === registeredContactNumber; return <li key={number} className="flex min-h-[68px] items-center gap-3 px-4 py-3"><span className="chip-primary flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><Icon name="phone" /></span><span className="min-w-0 flex-1"><span className="num block truncate text-lg">{number}</span>{isRegisteredNumber && <span className="c-muted text-xs font-semibold">Primary number from registration</span>}</span>{isRegisteredNumber ? <span className="c-muted text-xs font-bold">Primary</span> : <Btn variant="danger" size="sm" onClick={() => handleRemoveContact(number)} disabled={contactsSaving} aria-label={`Remove ${number}`}><Icon name="trash" className="h-4 w-4" /></Btn>}</li>; })}</ul>}</Card><Card className="space-y-3 p-4"><h2 className="font-extrabold">Add another contact number</h2><input type="tel" inputMode="tel" placeholder="09XXXXXXXXX" value={newContactNumber} maxLength={15} onChange={(event) => { setNewContactNumber(event.target.value); setContactsError(''); }} className="ui-input h-12 w-full rounded-xl px-3.5 font-bold tabular-nums" /><Btn variant="primary" size="lg" className="w-full" onClick={handleAddContact} disabled={contactsSaving || contactNumbers.length >= MAX_CONTACT_NUMBERS}>{contactsSaving ? <><Spinner />Saving…</> : 'Add number'}</Btn></Card></div>}
    </main>
    <BottomNav tab={tab} onChange={setTab} />
    <StartTripSheet open={startOpen} onStarted={handleTripStarted} onClose={() => setStartOpen(false)} />
    <QrSheet trip={qrSheetTrip} onClose={() => setQrOpen(false)} onRefresh={() => fetchMyTrips(undefined, { silent: true })} />
    <Sheet open={delayOpen && Boolean(selectedTrip)} onClose={() => setDelayOpen(false)} title="Report a delay" subtitle="Passengers and the dispatcher see the updated estimated arrival time." footer={selectedMeta?.delay > 0 ? <Btn size="lg" className="w-full" onClick={() => handleResetDelay(selectedTrip.id)}>Clear delay ({selectedMeta.delay} min)</Btn> : null}><div className="space-y-3">{selectedMeta?.delay > 0 && <Notice tone="warn">{selectedMeta.delay} minutes of delay already added.</Notice>}<div className="grid grid-cols-2 gap-3">{DELAY_OPTIONS.map((minutes) => <Btn key={minutes} size="lg" onClick={() => handleAddDelay(selectedTrip.id, minutes)}>+ {minutes} min</Btn>)}</div></div></Sheet>
    <VanInfoSheet trip={vanInfoTrip} live={vanInfoTrip ? fleetLiveData[vanInfoTrip.id] : null} onClose={() => setVanInfoId(null)} />
  </>);
}
