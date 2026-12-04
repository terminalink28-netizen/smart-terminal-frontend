
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient from '../api/axios';

const DASHBOARD_PATH = '/admin';
const MUNICIPALITY_ENDPOINTS = [
  '/admin/municipalities',
  '/municipalities',
];

const THEME_KEY = 'terminalink_admin_theme';
const NAME_MAX = 150;
const ACRONYM_MAX = 40;
const BASE_MAX = 150;

const EMPTY_FORM = {
  name: '',
  acronym: '',
  registeredBase: '',
  municipalityIds: [],
};

const THEME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

.ui-root{
  --bg:#F2F4F7;--surface:#FFFFFF;--surface-2:#F6F8FA;--text:#0B1220;--muted:#475467;--line:#E4E7EC;
  --primary:#00873D;--on-primary:#FFFFFF;--primary-bg:#E3F5EA;
  --ok:#067647;--ok-bg:#E3F5EA;--warn:#B54708;--warn-bg:#FFF1DB;--bad:#B42318;--bad-bg:#FEE9E7;
  --info:#175CD3;--info-bg:#E6EEFD;--neutral-bg:#EAECF0;
  --shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.08);
  --scrim:rgba(11,18,32,.5);
  font-family:'Plus Jakarta Sans',Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
  background:var(--bg);color:var(--text);color-scheme:light;
  min-height:100vh;min-height:100dvh;-webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased;
}
.ui-root[data-theme="dark"]{
  --bg:#0B0F14;--surface:#151B23;--surface-2:#1B232D;--text:#F4F6F8;--muted:#A9B3C1;--line:#2A3441;
  --primary:#3DD879;--on-primary:#04210F;--primary-bg:#11301E;
  --ok:#5EE09A;--ok-bg:#11301E;--warn:#FDB35C;--warn-bg:#3A2610;--bad:#FF8F85;--bad-bg:#3D1613;
  --info:#8DB8FF;--info-bg:#14264A;--neutral-bg:#222B37;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 4px 14px rgba(0,0,0,.35);--scrim:rgba(0,0,0,.65);color-scheme:dark;
}
.ui-root *:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.num{font-variant-numeric:tabular-nums;font-weight:800;letter-spacing:-.02em}
.ui-card{background:var(--surface);box-shadow:var(--shadow)}
.ui-soft{background:var(--surface-2)}
.ui-line{border-color:var(--line)}
.ui-divide>*+*{border-top:1px solid var(--line)}
.c-muted{color:var(--muted)}.c-bad{color:var(--bad)}.c-primary{color:var(--primary)}
.chip-ok{background:var(--ok-bg);color:var(--ok)}.chip-warn{background:var(--warn-bg);color:var(--warn)}
.chip-bad{background:var(--bad-bg);color:var(--bad)}.chip-info{background:var(--info-bg);color:var(--info)}
.chip-muted{background:var(--neutral-bg);color:var(--muted)}.chip-primary{background:var(--primary-bg);color:var(--primary)}
.ui-btn{border:1.5px solid transparent;transition:background .15s,filter .15s,transform .1s;touch-action:manipulation}
.ui-btn:active:not(:disabled){transform:scale(.98)}
.ui-btn:disabled{opacity:.5;cursor:not-allowed}
.b-default{background:var(--surface);color:var(--text);border-color:var(--line)}
.b-primary{background:var(--primary);color:var(--on-primary)}
.b-danger{background:var(--bad-bg);color:var(--bad)}
.b-ghost{background:transparent;color:var(--text)}
@media (hover:hover){
  .b-default:hover:not(:disabled),.b-ghost:hover:not(:disabled){background:var(--surface-2)}
  .b-primary:hover:not(:disabled){filter:brightness(.92)}
}
.ui-input{font-size:16px;background:var(--surface);color:var(--text);border:1.5px solid var(--line)}
.ui-input::placeholder{color:var(--muted);opacity:.85}
.ui-input:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-bg)}
.ui-input.invalid{border-color:var(--bad)}
.ui-header{background:var(--surface);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top)}
.ui-main{padding-left:max(1rem,env(safe-area-inset-left));padding-right:max(1rem,env(safe-area-inset-right))}
.ui-toast{background:var(--text);color:var(--surface);box-shadow:var(--shadow)}
.muni{border:1.5px solid var(--line);background:var(--surface);color:var(--text);transition:background .12s,border-color .12s}
.muni[aria-pressed="true"]{background:var(--primary-bg);border-color:var(--primary);color:var(--primary)}
@keyframes sheet-up{from{transform:translateY(100%)}to{transform:none}}
@keyframes pop-in{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}
.sheet-panel{background:var(--surface);max-height:92dvh;animation:sheet-up .26s cubic-bezier(.2,.8,.2,1);box-shadow:0 -10px 40px rgba(16,24,40,.22)}
@media (min-width:768px){.sheet-panel{max-height:88dvh;animation:pop-in .18s ease-out}}
@media (prefers-reduced-motion:reduce){.sheet-panel{animation:none}.ui-btn{transition:none}}
`;

const ICONS = {
  back: 'M15 6l-6 6 6 6',
  refresh: 'M20 11a8 8 0 00-14.9-3M4 5v4h4M4 13a8 8 0 0014.9 3M20 19v-4h-4',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 13l4 4L19 7',
  alert: 'M12 9v4M12 17h.01M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z',
  pin: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
};

function Icon({ name, className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={className} aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function describeApiError(err, fallback) {
  if (err?.code === 'ECONNABORTED') {
    return 'The request timed out. Check your connection and try again.';
  }

  if (err?.response) {
    const data = err.response.data;

    if (Array.isArray(data?.errors)) {
      return data.errors.map((e) => e.msg || e.message).join(', ');
    }

    return data?.error ?? data?.message ?? fallback;
  }

  if (err?.request) {
    return 'Network error. Could not reach the server.';
  }

  return err?.message ?? fallback;
}

const isCanceled = (err) =>
  err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED';

function handleAuthFailure(err) {
  if (err?.response?.status === 401 || err?.response?.status === 403) {
    localStorage.removeItem('user');
    window.location.replace('/login');
    return true;
  }

  return false;
}

function readTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore unavailable local storage.
  }

  return window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function validateForm(form) {
  const errors = {};

  const name = form.name.trim();
  const acronym = form.acronym.trim();
  const registeredBase = form.registeredBase.trim();

  if (name.length < 2) {
    errors.name = 'Cooperative name must be at least 2 characters.';
  } else if (name.length > NAME_MAX) {
    errors.name = `Name must be ${NAME_MAX} characters or fewer.`;
  }

  if (acronym.length > ACRONYM_MAX) {
    errors.acronym = `Acronym must be ${ACRONYM_MAX} characters or fewer.`;
  }

  if (registeredBase.length > BASE_MAX) {
    errors.registeredBase = `Registered base must be ${BASE_MAX} characters or fewer.`;
  }

  if (!Array.isArray(form.municipalityIds) || form.municipalityIds.length === 0) {
    errors.municipalityIds = 'Select at least one municipality.';
  }

  return errors;
}

const toPayload = (form) => ({
  name: form.name.trim(),
  acronym: form.acronym.trim(),
  registeredBase: form.registeredBase.trim(),
  municipalityIds: [...new Set(form.municipalityIds)],
});

const BTN_SIZES = {
  md: 'h-11 px-4 sm:h-10',
  sm: 'h-10 px-3 text-xs sm:h-9',
  lg: 'h-12 px-5 text-base',
  icon: 'h-11 w-11 sm:h-10 sm:w-10',
};

const BTN_VARIANTS = {
  default: 'b-default',
  primary: 'b-primary',
  danger: 'b-danger',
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
      className={`ui-btn inline-flex items-center justify-center gap-2 rounded-xl text-sm font-bold ${BTN_SIZES[size]} ${BTN_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

function Card({ className = '', children, ...rest }) {
  return (
    <section className={`ui-card rounded-2xl ${className}`} {...rest}>
      {children}
    </section>
  );
}

function Chip({ tone = 'muted', children }) {
  return (
    <span className={`chip-${tone} inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold`}>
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

function Notice({ tone = 'bad', children }) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : undefined}
      className={`chip-${tone} flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold`}
    >
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}

function Field({ label, htmlFor, required, error, hint, children }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-bold">
        {label}
        {required && <span className="c-bad ml-0.5" aria-hidden="true">*</span>}
      </label>

      {children}

      {hint && !error && (
        <p className="c-muted mt-1.5 text-xs font-medium">{hint}</p>
      )}

      {error && (
        <p role="alert" className="c-bad mt-1.5 text-xs font-semibold">
          {error}
        </p>
      )}
    </div>
  );
}

function MunicipalityPicker({
  municipalities,
  selected,
  onToggle,
  loading,
  error,
  invalidMessage,
}) {
  if (loading) {
    return (
      <p className="c-muted flex items-center gap-2 text-sm font-semibold">
        <Spinner /> Loading municipalities…
      </p>
    );
  }

  if (error) return <Notice>{error}</Notice>;

  if (municipalities.length === 0) {
    return (
      <Notice>
        No municipalities were returned by the server. Check that the municipality
        records exist and that the municipality endpoint is available.
      </Notice>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {municipalities.map((municipality) => {
          const isSelected = selected.includes(municipality.id);

          return (
            <button
              key={municipality.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onToggle(municipality.id)}
              className="muni inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold"
            >
              {isSelected && <Icon name="check" className="h-4 w-4" />}
              {municipality.name}
            </button>
          );
        })}
      </div>

      {invalidMessage && (
        <p role="alert" className="c-bad mt-1.5 text-xs font-semibold">
          {invalidMessage}
        </p>
      )}
    </div>
  );
}

function CooperativeFields({
  idPrefix,
  form,
  errors,
  onChange,
  onToggleMunicipality,
  municipalities,
  munisLoading,
  munisError,
}) {
  return (
    <div className="space-y-4">
      <Field
        label="Cooperative name"
        htmlFor={`${idPrefix}-name`}
        required
        error={errors.name}
      >
        <input
          id={`${idPrefix}-name`}
          value={form.name}
          maxLength={NAME_MAX}
          onChange={(e) => onChange('name', e.target.value)}
          placeholder="e.g. Caramoran–Pandan Transport Service Cooperative"
          className={`ui-input h-12 w-full rounded-xl px-3.5 font-medium ${errors.name ? 'invalid' : ''}`}
        />
      </Field>

      <Field
        label="Acronym"
        htmlFor={`${idPrefix}-acronym`}
        error={errors.acronym}
        hint="Short name shown to admins, e.g. CAPATRASCO. Optional."
      >
        <input
          id={`${idPrefix}-acronym`}
          value={form.acronym}
          maxLength={ACRONYM_MAX}
          onChange={(e) => onChange('acronym', e.target.value)}
          placeholder="e.g. CAPATRASCO"
          autoCapitalize="characters"
          className={`ui-input h-12 w-full rounded-xl px-3.5 font-medium ${errors.acronym ? 'invalid' : ''}`}
        />
      </Field>

      <Field
        label="Registered base"
        htmlFor={`${idPrefix}-base`}
        error={errors.registeredBase}
        hint="Barangay and municipality where the cooperative is registered. Optional."
      >
        <input
          id={`${idPrefix}-base`}
          value={form.registeredBase}
          maxLength={BASE_MAX}
          onChange={(e) => onChange('registeredBase', e.target.value)}
          placeholder="e.g. Brgy. Datag East, Caramoran"
          className={`ui-input h-12 w-full rounded-xl px-3.5 font-medium ${errors.registeredBase ? 'invalid' : ''}`}
        />
      </Field>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-sm font-bold">
            Municipalities served
            <span className="c-bad ml-0.5" aria-hidden="true">*</span>
          </span>

          <span className="c-muted text-xs font-semibold">
            <span className="num">{form.municipalityIds.length}</span> selected
          </span>
        </div>

        <MunicipalityPicker
          municipalities={municipalities}
          selected={form.municipalityIds}
          onToggle={onToggleMunicipality}
          loading={munisLoading}
          error={munisError}
          invalidMessage={errors.municipalityIds}
        />
      </div>
    </div>
  );
}

function EditSheet({
  cooperative,
  onClose,
  onSave,
  saving,
  serverError,
  municipalities,
  munisLoading,
  munisError,
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (!cooperative) return;

    setForm({
      name: cooperative.name ?? '',
      acronym: cooperative.acronym ?? '',
      registeredBase: cooperative.registeredBase ?? '',
      municipalityIds: (cooperative.municipalities ?? [])
        .map((municipality) => municipality.id)
        .filter(Boolean),
    });

    setErrors({});
  }, [cooperative]);

  useEffect(() => {
    if (!cooperative) return undefined;

    const onKey = (event) => {
      if (event.key === 'Escape' && !saving) onClose();
    };

    document.addEventListener('keydown', onKey);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [cooperative, saving, onClose]);

  if (!cooperative) return null;

  const change = (key, value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: '' }));
  };

  const toggle = (id) => {
    setForm((previous) => ({
      ...previous,
      municipalityIds: previous.municipalityIds.includes(id)
        ? previous.municipalityIds.filter((item) => item !== id)
        : [...previous.municipalityIds, id],
    }));

    setErrors((previous) => ({ ...previous, municipalityIds: '' }));
  };

  const submit = () => {
    const found = validateForm(form);

    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }

    onSave(cooperative.id, toPayload(form));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit cooperative"
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
      style={{ background: 'var(--scrim)' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="sheet-panel flex w-full min-w-0 flex-col rounded-t-2xl md:max-w-xl md:rounded-2xl">
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 md:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-extrabold tracking-tight">
              Edit cooperative
            </h2>
            <p className="c-muted truncate text-sm font-medium">
              {cooperative.acronym || cooperative.name}
            </p>
          </div>

          <Btn
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="-mr-2 shrink-0"
          >
            <Icon name="x" />
          </Btn>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 md:px-5">
          <div className="space-y-4">
            {serverError && <Notice>{serverError}</Notice>}

            <CooperativeFields
              idPrefix="edit"
              form={form}
              errors={errors}
              onChange={change}
              onToggleMunicipality={toggle}
              municipalities={municipalities}
              munisLoading={munisLoading}
              munisError={munisError}
            />
          </div>
        </div>

        <div
          className="ui-line grid grid-cols-2 gap-3 border-t px-4 pt-3 md:px-5"
          style={{ paddingBottom: 'calc(.75rem + env(safe-area-inset-bottom))' }}
        >
          <Btn size="lg" onClick={onClose} disabled={saving}>
            Cancel
          </Btn>

          <Btn
            variant="primary"
            size="lg"
            onClick={submit}
            disabled={saving || munisLoading || Boolean(munisError)}
          >
            {saving ? (
              <>
                <Spinner /> Saving…
              </>
            ) : (
              'Save changes'
            )}
          </Btn>
        </div>
      </div>
    </div>
  );
}

export default function CooperativeManagement() {
  const navigate = useNavigate();
  const [theme] = useState(readTheme);

  const [cooperatives, setCooperatives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  const [municipalities, setMunicipalities] = useState([]);
  const [munisLoading, setMunisLoading] = useState(true);
  const [munisError, setMunisError] = useState('');

  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [togglingId, setTogglingId] = useState(null);

  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((type, message) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);

    setToast({ type, message });

    toastTimer.current = setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const reload = useCallback(() => {
    setReloadToken((previous) => previous + 1);
  }, []);

  // Load cooperative records.
  useEffect(() => {
    const controller = new AbortController();

    async function loadCooperatives() {
      setLoading(true);
      setLoadError('');

      try {
        const { data } = await apiClient.get('/admin/cooperatives', {
          signal: controller.signal,
        });

        const rows = Array.isArray(data?.cooperatives)
          ? data.cooperatives
          : Array.isArray(data)
            ? data
            : [];

        setCooperatives(rows);
      } catch (err) {
        if (isCanceled(err)) return;
        if (handleAuthFailure(err)) return;

        setLoadError(
          describeApiError(err, 'Failed to load cooperatives.')
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    loadCooperatives();

    return () => controller.abort();
  }, [reloadToken]);

  // Load municipalities. The first working endpoint is used.
  useEffect(() => {
    const controller = new AbortController();

    async function loadMunicipalities() {
      setMunisLoading(true);
      setMunisError('');

      let lastError = null;

      for (const endpoint of MUNICIPALITY_ENDPOINTS) {
        if (controller.signal.aborted) return;

        try {
          const { data } = await apiClient.get(endpoint, {
            signal: controller.signal,
          });

          const rows = Array.isArray(data?.municipalities)
            ? data.municipalities
            : Array.isArray(data)
              ? data
              : null;

          if (rows) {
            setMunicipalities(
              [...rows].sort((a, b) =>
                String(a.name).localeCompare(String(b.name))
              )
            );

            setMunisError('');
            setMunisLoading(false);
            return;
          }

          lastError = new Error(
            `Unexpected response from ${endpoint}.`
          );
        } catch (err) {
          if (isCanceled(err)) return;
          if (handleAuthFailure(err)) return;

          lastError = err;
        }
      }

      if (!controller.signal.aborted) {
        setMunisError(
          describeApiError(
            lastError,
            'Failed to load municipalities. Check the API endpoint.'
          )
        );

        setMunisLoading(false);
      }
    }

    loadMunicipalities();

    return () => controller.abort();
  }, []);

  // Add form handlers.
  const changeForm = useCallback((key, value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setFormErrors((previous) => ({ ...previous, [key]: '' }));
    setCreateError('');
  }, []);

  const toggleFormMunicipality = useCallback((id) => {
    setForm((previous) => ({
      ...previous,
      municipalityIds: previous.municipalityIds.includes(id)
        ? previous.municipalityIds.filter((item) => item !== id)
        : [...previous.municipalityIds, id],
    }));

    setFormErrors((previous) => ({
      ...previous,
      municipalityIds: '',
    }));

    setCreateError('');
  }, []);

  const handleCreate = async (event) => {
    event.preventDefault();

    const found = validateForm(form);

    if (Object.keys(found).length > 0) {
      setFormErrors(found);
      return;
    }

    if (munisLoading || munisError) {
      setCreateError('Municipality data is not ready. Please refresh and try again.');
      return;
    }

    setCreating(true);
    setCreateError('');

    try {
      const { data } = await apiClient.post(
        '/admin/cooperatives',
        toPayload(form)
      );

      const created = data?.cooperative;

      showToast(
        'success',
        data?.message ?? 'Cooperative created successfully.'
      );

      setForm(EMPTY_FORM);
      setFormErrors({});

      if (created?.id) {
        setCooperatives((previous) => {
          const withoutDuplicate = previous.filter(
            (item) => item.id !== created.id
          );

          return [...withoutDuplicate, created].sort((a, b) =>
            String(a.name).localeCompare(String(b.name))
          );
        });
      } else {
        reload();
      }
    } catch (err) {
      if (handleAuthFailure(err)) return;

      setCreateError(
        describeApiError(err, 'Failed to create the cooperative.')
      );
    } finally {
      setCreating(false);
    }
  };

  // Replace an updated cooperative in local state.
  const replaceCooperative = useCallback((updated) => {
    setCooperatives((previous) =>
      previous
        .map((cooperative) =>
          cooperative.id === updated.id ? updated : cooperative
        )
        .sort((a, b) =>
          String(a.name).localeCompare(String(b.name))
        )
    );
  }, []);

  const openEdit = useCallback((id) => {
    setSaveError('');
    setEditingId(id);
  }, []);

  const closeEdit = useCallback(() => {
    if (!saving) {
      setEditingId(null);
      setSaveError('');
    }
  }, [saving]);

  const handleSave = useCallback(async (id, payload) => {
    setSaving(true);
    setSaveError('');

    try {
      const { data } = await apiClient.patch(
        `/admin/cooperatives/${id}`,
        payload
      );

      if (data?.cooperative) {
        replaceCooperative(data.cooperative);
      } else {
        reload();
      }

      showToast(
        'success',
        data?.message ?? 'Cooperative updated successfully.'
      );

      setEditingId(null);
    } catch (err) {
      if (handleAuthFailure(err)) return;

      setSaveError(
        describeApiError(err, 'Failed to update the cooperative.')
      );
    } finally {
      setSaving(false);
    }
  }, [replaceCooperative, reload, showToast]);

  const handleToggleActive = useCallback(async (cooperative) => {
    if (togglingId !== null) return;

    const nextActive = cooperative.isActive === false;

    setTogglingId(cooperative.id);

    try {
      const { data } = await apiClient.patch(
        `/admin/cooperatives/${cooperative.id}`,
        { isActive: nextActive }
      );

      if (data?.cooperative) {
        replaceCooperative(data.cooperative);
      } else {
        reload();
      }

      showToast(
        'success',
        `${cooperative.acronym || cooperative.name} was ${nextActive ? 'activated' : 'deactivated'}.`
      );
    } catch (err) {
      if (handleAuthFailure(err)) return;

      showToast(
        'error',
        describeApiError(err, 'Could not change the cooperative status.')
      );
    } finally {
      setTogglingId(null);
    }
  }, [togglingId, replaceCooperative, reload, showToast]);

  const activeCount = useMemo(
    () => cooperatives.filter((cooperative) => cooperative.isActive !== false).length,
    [cooperatives]
  );

  const editing = cooperatives.find(
    (cooperative) => cooperative.id === editingId
  ) ?? null;

  return (
    <div className="ui-root" data-theme={theme}>
      <style>{THEME_CSS}</style>

      <header className="ui-header sticky top-0 z-30">
        <div className="ui-main mx-auto flex h-14 max-w-5xl items-center gap-3 md:h-16">
          <Btn
            variant="ghost"
            size="icon"
            onClick={() => navigate(DASHBOARD_PATH)}
            aria-label="Back to dashboard"
            className="-ml-2"
          >
            <Icon name="back" />
          </Btn>

          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-extrabold leading-tight tracking-tight">
              Cooperatives
            </p>
            <p className="c-muted text-xs font-semibold leading-tight">
              Terminalink command center
            </p>
          </div>
        </div>
      </header>

      <main className="ui-main mx-auto max-w-5xl space-y-4 pb-16 pt-5">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            Cooperatives
          </h1>

          <p className="c-muted text-sm font-medium">
            Register transport cooperatives and select the municipalities they serve.
          </p>
        </div>

        <Card className="p-4 md:p-5">
          <h2 className="text-lg font-extrabold">Add cooperative</h2>

          <p className="c-muted mb-4 text-sm font-medium">
            A cooperative may serve more than one municipality. A municipality
            may also be served by multiple cooperatives.
          </p>

          <form onSubmit={handleCreate} noValidate className="space-y-4">
            {createError && <Notice>{createError}</Notice>}

            <CooperativeFields
              idPrefix="add"
              form={form}
              errors={formErrors}
              onChange={changeForm}
              onToggleMunicipality={toggleFormMunicipality}
              municipalities={municipalities}
              munisLoading={munisLoading}
              munisError={munisError}
            />

            <Btn
              type="submit"
              variant="primary"
              size="lg"
              className="w-full sm:w-auto"
              disabled={creating || munisLoading || Boolean(munisError)}
            >
              {creating ? (
                <>
                  <Spinner /> Creating…
                </>
              ) : (
                <>
                  <Icon name="plus" /> Create cooperative
                </>
              )}
            </Btn>
          </form>
        </Card>

        <div className="grid grid-cols-2 gap-3">
          <Card className="p-4">
            <p className="num text-4xl leading-none">
              {cooperatives.length}
            </p>
            <p className="c-muted mt-1.5 text-sm font-semibold">
              Total cooperatives
            </p>
          </Card>

          <Card className="p-4">
            <p className="num c-primary text-4xl leading-none">
              {activeCount}
            </p>
            <p className="c-muted mt-1.5 text-sm font-semibold">
              Active cooperatives
            </p>
          </Card>
        </div>

        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold">
              Registered cooperatives
            </h2>

            <p className="c-muted text-sm font-medium">
              {cooperatives.length} shown
            </p>
          </div>

          <Btn
            onClick={reload}
            disabled={loading}
            aria-label="Refresh cooperatives"
          >
            {loading ? <Spinner /> : <Icon name="refresh" />}
            Refresh
          </Btn>
        </div>

        <Card className="overflow-hidden">
          {loading && cooperatives.length === 0 ? (
            <p className="c-muted flex items-center justify-center gap-2 py-12 text-sm font-semibold">
              <Spinner /> Loading cooperatives…
            </p>
          ) : loadError ? (
            <div className="space-y-3 p-4">
              <Notice>{loadError}</Notice>
              <Btn onClick={reload}>
                <Icon name="refresh" /> Try again
              </Btn>
            </div>
          ) : cooperatives.length === 0 ? (
            <p className="c-muted py-12 text-center text-sm font-semibold">
              No cooperatives registered yet.
            </p>
          ) : (
            <ul className="ui-divide">
              {cooperatives.map((cooperative) => {
                const active = cooperative.isActive !== false;
                const municipalities = cooperative.municipalities ?? [];

                return (
                  <li key={cooperative.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {cooperative.acronym && (
                            <Chip tone="info">
                              {cooperative.acronym}
                            </Chip>
                          )}

                          <Chip tone={active ? 'ok' : 'muted'}>
                            {active ? 'Active' : 'Inactive'}
                          </Chip>
                        </div>

                        <p className="mt-1.5 break-words font-extrabold">
                          {cooperative.name}
                        </p>

                        {cooperative.registeredBase && (
                          <p className="c-muted mt-1 flex items-start gap-1 text-sm font-medium">
                            <Icon
                              name="pin"
                              className="mt-0.5 h-4 w-4 shrink-0"
                            />

                            <span className="min-w-0 break-words">
                              Registered base: {cooperative.registeredBase}
                            </span>
                          </p>
                        )}

                        <p className="c-muted mt-1 text-sm font-medium">
                          <span className="num">
                            {municipalities.length}
                          </span>{' '}
                          {municipalities.length === 1
                            ? 'municipality'
                            : 'municipalities'}{' '}
                          served
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <Btn
                          size="sm"
                          onClick={() => openEdit(cooperative.id)}
                        >
                          <Icon name="edit" className="h-4 w-4" />
                          Edit
                        </Btn>

                        <Btn
                          size="sm"
                          variant={active ? 'danger' : 'primary'}
                          onClick={() => handleToggleActive(cooperative)}
                          disabled={togglingId !== null}
                        >
                          {togglingId === cooperative.id && <Spinner />}
                          {active ? 'Deactivate' : 'Activate'}
                        </Btn>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {municipalities.map((municipality) => (
                        <Chip key={municipality.id} tone="muted">
                          {municipality.name}
                        </Chip>
                      ))}

                      {municipalities.length === 0 && (
                        <span className="c-muted text-xs font-medium">
                          No municipalities assigned.
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4"
          style={{
            bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.5rem)',
          }}
        >
          <div className="ui-toast pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold">
            <Icon
              name={toast.type === 'success' ? 'check' : 'alert'}
              className="h-5 w-5 shrink-0"
            />

            <span className="min-w-0 flex-1 break-words">
              {toast.message}
            </span>

            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg opacity-80"
            >
              <Icon name="x" className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <EditSheet
        cooperative={editing}
        onClose={closeEdit}
        onSave={handleSave}
        saving={saving}
        serverError={saveError}
        municipalities={municipalities}
        munisLoading={munisLoading}
        munisError={munisError}
      />
    </div>
  );
}
