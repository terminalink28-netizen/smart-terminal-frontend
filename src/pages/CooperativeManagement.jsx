
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient from '../api/axios';

const THEME_KEY = 'terminalink_admin_theme';

const EMPTY_FORM = {
  name: '',
  municipalityIds: [],
};

const PAGE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

.coop-root {
  --bg:#F2F4F7;--surface:#FFFFFF;--surface-2:#F6F8FA;
  --text:#0B1220;--muted:#475467;--line:#E4E7EC;
  --primary:#00873D;--primary-bg:#E3F5EA;
  --ok:#067647;--ok-bg:#E3F5EA;
  --warn:#B54708;--warn-bg:#FFF1DB;
  --bad:#B42318;--bad-bg:#FEE9E7;
  --info:#175CD3;--info-bg:#E6EEFD;
  --shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.08);
  min-height:100vh;min-height:100dvh;
  background:var(--bg);color:var(--text);
  font-family:'Plus Jakarta Sans',Inter,system-ui,sans-serif;
  -webkit-font-smoothing:antialiased;
  -webkit-tap-highlight-color:transparent;
}
.coop-root[data-theme="dark"] {
  --bg:#0B0F14;--surface:#151B23;--surface-2:#1B232D;
  --text:#F4F6F8;--muted:#A9B3C1;--line:#2A3441;
  --primary:#3DD879;--primary-bg:#11301E;
  --ok:#5EE09A;--ok-bg:#11301E;
  --warn:#FDB35C;--warn-bg:#3A2610;
  --bad:#FF8F85;--bad-bg:#3D1613;
  --info:#8DB8FF;--info-bg:#14264A;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 4px 14px rgba(0,0,0,.35);
  color-scheme:dark;
}
.coop-card {background:var(--surface);box-shadow:var(--shadow)}
.coop-muted {color:var(--muted)}
.coop-input {
  width:100%;min-height:48px;padding:0 13px;
  background:var(--surface);color:var(--text);
  border:1.5px solid var(--line);border-radius:12px;
  font:inherit;font-size:16px;
}
.coop-input:focus {
  outline:none;border-color:var(--primary);
  box-shadow:0 0 0 3px var(--primary-bg);
}
.coop-button {
  min-height:42px;padding:0 15px;border-radius:12px;
  border:1.5px solid var(--line);background:var(--surface);
  color:var(--text);font-size:13px;font-weight:800;
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
}
.coop-button:disabled {opacity:.55;cursor:not-allowed}
.coop-primary {background:var(--primary);color:#fff;border-color:var(--primary)}
.coop-danger {background:var(--bad-bg);color:var(--bad);border-color:transparent}
.coop-chip {
  display:inline-flex;align-items:center;border-radius:999px;
  padding:5px 10px;font-size:11px;font-weight:800;
}
.coop-root *:focus-visible {outline:2px solid var(--primary);outline-offset:2px}
`;

function getApiError(err, fallback) {
  if (err?.code === 'ECONNABORTED') {
    return 'The request timed out. Check your connection and try again.';
  }

  if (Array.isArray(err?.response?.data?.errors)) {
    return err.response.data.errors
      .map((item) => item.msg || item.message)
      .join(', ');
  }

  return err?.response?.data?.error
    ?? err?.response?.data?.message
    ?? err?.message
    ?? fallback;
}

function handleAuthFailure(err) {
  const status = err?.response?.status;

  if (status === 401 || status === 403) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    window.location.replace('/login');
    return true;
  }

  return false;
}

function normalizeCooperative(item) {
  const links = Array.isArray(item?.municipalities)
    ? item.municipalities
    : [];

  const municipalityRows = links.map((link) => {
    const municipality = link?.municipality ?? link;

    return {
      id: municipality?.id ?? link?.municipalityId ?? null,
      name: municipality?.name ?? link?.municipalityName ?? '',
    };
  }).filter((item) => item.id || item.name);

  const municipalityIds = Array.isArray(item?.municipalityIds)
    ? item.municipalityIds
    : municipalityRows.map((item) => item.id).filter(Boolean);

  return {
    ...item,
    municipalityIds,
    municipalities: municipalityRows,
    isActive: item?.isActive !== false,
  };
}

export default function CooperativeManagement() {
  const navigate = useNavigate();

  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [cooperatives, setCooperatives] = useState([]);
  const [municipalities, setMunicipalities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [changingId, setChangingId] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Theme preference is optional.
    }
  }, [theme]);

  const loadData = useCallback(async (signal) => {
    const [cooperativeResponse, optionsResponse] = await Promise.all([
      apiClient.get('/admin/cooperatives', { signal }),
      apiClient.get('/drivers/registration-options', { signal }),
    ]);

    const cooperativeData = cooperativeResponse.data;
    const optionsData = optionsResponse.data;

    const cooperativeRows = Array.isArray(cooperativeData?.cooperatives)
      ? cooperativeData.cooperatives
      : Array.isArray(cooperativeData)
        ? cooperativeData
        : [];

    const municipalityRows = Array.isArray(optionsData?.municipalities)
      ? optionsData.municipalities
      : [];

    setCooperatives(cooperativeRows.map(normalizeCooperative));
    setMunicipalities(municipalityRows);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      setLoading(true);
      setPageError('');

      try {
        await loadData(controller.signal);
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return;
        }

        if (handleAuthFailure(err)) return;

        setPageError(getApiError(
          err,
          'Could not load cooperative information. Please try again.',
        ));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    run();
    return () => controller.abort();
  }, [loadData, reloadToken]);

  const municipalityMap = useMemo(
    () => new Map(municipalities.map((item) => [item.id, item.name])),
    [municipalities],
  );

  const filteredCooperatives = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return cooperatives;

    return cooperatives.filter((cooperative) => {
      const names = cooperative.municipalityIds
        .map((id) => municipalityMap.get(id))
        .filter(Boolean);

      const searchable = [
        cooperative.name,
        ...names,
        cooperative.isActive ? 'active' : 'inactive',
      ].join(' ').toLowerCase();

      return searchable.includes(query);
    });
  }, [cooperatives, municipalityMap, search]);

  const resetForm = useCallback(() => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setFormError('');
  }, []);

  const handleMunicipalityChange = (municipalityId, checked) => {
    setForm((previous) => ({
      ...previous,
      municipalityIds: checked
        ? [...previous.municipalityIds, municipalityId]
        : previous.municipalityIds.filter((id) => id !== municipalityId),
    }));
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const name = form.name.trim();
    const municipalityIds = [...new Set(form.municipalityIds)];

    if (name.length < 2) {
      setFormError('Enter a cooperative name with at least 2 characters.');
      return;
    }

    if (name.length > 100) {
      setFormError('The cooperative name must be 100 characters or fewer.');
      return;
    }

    if (municipalityIds.length === 0) {
      setFormError('Select at least one municipality served by this cooperative.');
      return;
    }

    setSaving(true);
    setFormError('');
    setNotice('');

    const payload = { name, municipalityIds };

    try {
      if (editingId) {
        await apiClient.patch(`/admin/cooperatives/${editingId}`, payload);
        setNotice(`${name} was updated successfully.`);
      } else {
        await apiClient.post('/admin/cooperatives', payload);
        setNotice(`${name} was created successfully.`);
      }

      resetForm();
      setReloadToken((value) => value + 1);
    } catch (err) {
      if (handleAuthFailure(err)) return;

      setFormError(getApiError(
        err,
        'Could not save this cooperative. Check the details and try again.',
      ));
    } finally {
      setSaving(false);
    }
  };

  const startEditing = (cooperative) => {
    setEditingId(cooperative.id);
    setForm({
      name: cooperative.name ?? '',
      municipalityIds: [...cooperative.municipalityIds],
    });
    setFormError('');
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleActive = async (cooperative) => {
    setChangingId(cooperative.id);
    setNotice('');
    setPageError('');

    try {
      await apiClient.patch(`/admin/cooperatives/${cooperative.id}`, {
        isActive: !cooperative.isActive,
      });

      setNotice(
        `${cooperative.name} was ${cooperative.isActive ? 'deactivated' : 'activated'}.`,
      );
      setReloadToken((value) => value + 1);
    } catch (err) {
      if (handleAuthFailure(err)) return;

      setPageError(getApiError(
        err,
        'Could not change the cooperative status.',
      ));
    } finally {
      setChangingId(null);
    }
  };

  const activeCount = cooperatives.filter((item) => item.isActive).length;

  return (
    <div className="coop-root" data-theme={theme}>
      <style>{PAGE_CSS}</style>

      <header
        className="sticky top-0 z-20 border-b"
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--line)',
        }}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'var(--primary)', color: '#fff' }}
          >
            <span className="text-lg font-extrabold">T</span>
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate font-extrabold">Terminalink</p>
            <p className="coop-muted text-xs font-semibold">
              Cooperative management
            </p>
          </div>

          <button
            type="button"
            className="coop-button"
            onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>

          <button
            type="button"
            className="coop-button"
            onClick={() => navigate('/admin')}
          >
            Dashboard
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 pb-12">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            Cooperatives
          </h1>
          <p className="coop-muted mt-1 text-sm font-medium">
            Register transport cooperatives and select the municipalities they serve.
          </p>
        </div>

        {notice && (
          <div
            role="status"
            className="rounded-xl px-4 py-3 text-sm font-bold"
            style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}
          >
            {notice}
          </div>
        )}

        {pageError && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-sm font-bold"
            style={{ background: 'var(--bad-bg)', color: 'var(--bad)' }}
          >
            {pageError}
          </div>
        )}

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <section className="coop-card rounded-2xl p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold">
                  {editingId ? 'Edit cooperative' : 'Add cooperative'}
                </h2>
                <p className="coop-muted mt-1 text-xs font-medium">
                  A cooperative may serve more than one municipality.
                </p>
              </div>

              {editingId && (
                <button
                  type="button"
                  className="coop-button"
                  onClick={resetForm}
                  disabled={saving}
                >
                  Cancel
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label
                  htmlFor="cooperative-name"
                  className="mb-1.5 block text-sm font-bold"
                >
                  Cooperative name
                </label>
                <input
                  id="cooperative-name"
                  className="coop-input"
                  value={form.name}
                  onChange={(event) => {
                    setForm((previous) => ({
                      ...previous,
                      name: event.target.value,
                    }));
                    setFormError('');
                  }}
                  placeholder="Enter registered cooperative name"
                  maxLength={100}
                  required
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-sm font-bold">Municipalities served</p>
                  <span className="coop-muted text-xs font-semibold">
                    {form.municipalityIds.length} selected
                  </span>
                </div>

                {municipalities.length === 0 ? (
                  <p className="coop-muted rounded-xl p-3 text-sm">
                    No municipality options were returned by the server.
                  </p>
                ) : (
                  <div
                    className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                    role="group"
                    aria-label="Select municipalities served"
                  >
                    {municipalities.map((municipality) => {
                      const checked = form.municipalityIds.includes(municipality.id);

                      return (
                        <label
                          key={municipality.id}
                          className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm font-semibold"
                          style={{
                            background: checked ? 'var(--primary-bg)' : 'var(--surface)',
                            borderColor: checked ? 'var(--primary)' : 'var(--line)',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => handleMunicipalityChange(
                              municipality.id,
                              event.target.checked,
                            )}
                            className="h-4 w-4 shrink-0 accent-green-700"
                          />
                          <span>{municipality.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {formError && (
                <p role="alert" className="text-sm font-semibold" style={{ color: 'var(--bad)' }}>
                  {formError}
                </p>
              )}

              <button
                type="submit"
                className="coop-button coop-primary w-full"
                disabled={saving || municipalities.length === 0}
              >
                {saving
                  ? 'Saving…'
                  : editingId
                    ? 'Save changes'
                    : 'Create cooperative'}
              </button>
            </form>
          </section>

          <section className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="coop-card rounded-2xl p-4">
                <p className="coop-muted text-xs font-bold">Total cooperatives</p>
                <p className="mt-1 text-3xl font-extrabold tabular-nums">
                  {cooperatives.length}
                </p>
              </div>
              <div className="coop-card rounded-2xl p-4">
                <p className="coop-muted text-xs font-bold">Active cooperatives</p>
                <p className="mt-1 text-3xl font-extrabold tabular-nums">
                  {activeCount}
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                className="coop-input min-w-0 flex-1"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search cooperative or municipality"
                aria-label="Search cooperatives"
              />
              <button
                type="button"
                className="coop-button"
                onClick={() => setReloadToken((value) => value + 1)}
                disabled={loading}
              >
                Refresh
              </button>
            </div>

            <div className="coop-card overflow-hidden rounded-2xl">
              <div
                className="flex items-center justify-between border-b px-4 py-3"
                style={{ borderColor: 'var(--line)' }}
              >
                <h2 className="font-extrabold">Registered cooperatives</h2>
                <span className="coop-muted text-xs font-bold">
                  {filteredCooperatives.length} shown
                </span>
              </div>

              {loading ? (
                <div className="coop-muted px-4 py-12 text-center text-sm font-semibold">
                  Loading cooperatives…
                </div>
              ) : filteredCooperatives.length === 0 ? (
                <div className="px-5 py-12 text-center">
                  <p className="font-extrabold">
                    {cooperatives.length === 0
                      ? 'No cooperatives registered yet'
                      : 'No matching cooperatives'}
                  </p>
                  <p className="coop-muted mt-1 text-sm">
                    {cooperatives.length === 0
                      ? 'Create the first cooperative using the form.'
                      : 'Try another search term.'}
                  </p>
                </div>
              ) : (
                <ul>
                  {filteredCooperatives.map((cooperative, index) => {
                    const municipalityNames = cooperative.municipalityIds
                      .map((id) => municipalityMap.get(id))
                      .filter(Boolean);

                    const fallbackNames = cooperative.municipalities
                      .map((item) => item.name)
                      .filter(Boolean);

                    const names = municipalityNames.length
                      ? municipalityNames
                      : fallbackNames;

                    return (
                      <li
                        key={cooperative.id}
                        className="px-4 py-4"
                        style={{
                          borderTop: index === 0 ? 'none' : '1px solid var(--line)',
                        }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="break-words font-extrabold">
                                {cooperative.name}
                              </h3>
                              <span
                                className="coop-chip"
                                style={{
                                  background: cooperative.isActive
                                    ? 'var(--ok-bg)'
                                    : 'var(--surface-2)',
                                  color: cooperative.isActive
                                    ? 'var(--ok)'
                                    : 'var(--muted)',
                                }}
                              >
                                {cooperative.isActive ? 'Active' : 'Inactive'}
                              </span>
                            </div>

                            <p className="coop-muted mt-1 text-xs font-semibold">
                              {names.length} {names.length === 1 ? 'municipality' : 'municipalities'} served
                            </p>
                          </div>

                          <div className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              className="coop-button"
                              onClick={() => startEditing(cooperative)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="coop-button"
                              onClick={() => handleToggleActive(cooperative)}
                              disabled={changingId === cooperative.id}
                            >
                              {changingId === cooperative.id
                                ? 'Saving…'
                                : cooperative.isActive
                                  ? 'Deactivate'
                                  : 'Activate'}
                            </button>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap gap-2">
                          {names.length > 0 ? names.map((name) => (
                            <span
                              key={`${cooperative.id}-${name}`}
                              className="coop-chip"
                              style={{
                                background: 'var(--surface-2)',
                                color: 'var(--muted)',
                              }}
                            >
                              {name}
                            </span>
                          )) : (
                            <span className="coop-muted text-xs">
                              No municipality links recorded.
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
