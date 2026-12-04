import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import apiClient from '../api/axios';

const EMPTY_FILTERS = {
  from: '',
  to: '',
  cooperativeId: '',
  source: 'ALL',
  search: '',
};

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function makeCsv(rows, columns) {
  const header = columns.map((column) => csvCell(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) => csvCell(column.value(row))).join(','));
  return [header, ...body].join('\r\n');
}

function downloadTextFile(filename, content, type = 'text/csv;charset=utf-8;') {
  const blob = new Blob(['\uFEFF', content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString([], {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

function sourceLabel(source) {
  if (source === 'CSV_IMPORT') return 'CSV import';
  if (source === 'QR_SCAN') return 'QR scan';
  return source || 'Unknown';
}

function attendanceCoopId(row) {
  return row.cooperativeId ?? row.cooperative?.id ?? '';
}

function attendanceCoopName(row) {
  return row.cooperativeName ?? row.cooperative?.name ?? 'Unassigned';
}

function attendancePlate(row) {
  return row.plateNumber ?? row.van?.plateNumber ?? row.vanPlate ?? '—';
}

function attendanceDriver(row) {
  return row.driverName ?? row.driver?.name ?? '—';
}

function Button({ children, variant = 'default', className = '', ...props }) {
  const styles = variant === 'primary'
    ? 'b-primary'
    : variant === 'danger'
      ? 'chip-bad'
      : 'b-default';
  return (
    <button
      type="button"
      className={`ui-btn ${styles} inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function SummaryCard({ label, value, hint }) {
  return (
    <div className="ui-card min-w-0 rounded-2xl p-4">
      <p className="c-muted text-xs font-bold">{label}</p>
      <p className="num mt-1 text-2xl">{value}</p>
      {hint && <p className="c-muted mt-1 text-xs">{hint}</p>}
    </div>
  );
}

export default function AttendanceManager() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [records, setRecords] = useState([]);
  const [cooperatives, setCooperatives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef(null);

  const fetchRecords = useCallback(async (signal) => {
    setLoading(true);
    try {
      const params = {
        from: filters.from || undefined,
        to: filters.to || undefined,
        cooperativeId: filters.cooperativeId || undefined,
        source: filters.source === 'ALL' ? undefined : filters.source,
        search: filters.search.trim() || undefined,
      };
      const response = await apiClient.get('/attendance', { params, signal });
      const data = response.data;
      const nextRecords = Array.isArray(data) ? data : data?.records;
      setRecords(Array.isArray(nextRecords) ? nextRecords : []);
      if (Array.isArray(data?.cooperatives)) setCooperatives(data.cooperatives);
      setError('');
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
      setError(err.response?.data?.error || 'Could not load attendance records.');
      console.error('[AttendanceManager] fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => fetchRecords(controller.signal), filters.search ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchRecords, filters.search]);

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const clearFilters = () => setFilters(EMPTY_FILTERS);

  const visibleSummary = useMemo(() => ({
    total: records.length,
    checkedOut: records.filter((row) => Boolean(row.checkOutAt)).length,
    stillAtTerminal: records.filter((row) => !row.checkOutAt).length,
    imported: records.filter((row) => row.source === 'CSV_IMPORT').length,
  }), [records]);

  const exportCsv = () => {
    const columns = [
      { label: 'Source', value: (row) => sourceLabel(row.source) },
      { label: 'Van plate', value: attendancePlate },
      { label: 'Driver', value: attendanceDriver },
      { label: 'Cooperative', value: attendanceCoopName },
      { label: 'Check-in', value: (row) => row.checkInAt ?? '' },
      { label: 'Check-out', value: (row) => row.checkOutAt ?? '' },
      { label: 'Recorded by', value: (row) => row.scannedBy?.name ?? row.importedBy?.name ?? '' },
      { label: 'Notes', value: (row) => row.notes ?? '' },
    ];
    const datePart = new Date().toISOString().slice(0, 10);
    downloadTextFile(`terminalink-attendance-${datePart}.csv`, makeCsv(records, columns));
  };

  const downloadImportTemplate = () => {
    const columns = [
      { label: 'vanPlate', value: (row) => row.vanPlate },
      { label: 'driverName', value: (row) => row.driverName },
      { label: 'cooperativeName', value: (row) => row.cooperativeName },
      { label: 'checkInAt', value: (row) => row.checkInAt },
      { label: 'checkOutAt', value: (row) => row.checkOutAt },
      { label: 'notes', value: (row) => row.notes },
    ];
    const example = [{
      vanPlate: 'ABC-1234',
      driverName: 'Juan Dela Cruz',
      cooperativeName: 'Example Cooperative',
      checkInAt: '2026-12-05T08:30:00+08:00',
      checkOutAt: '2026-12-05T09:15:00+08:00',
      notes: 'Historical attendance record',
    }];
    downloadTextFile('terminalink-attendance-import-template.csv', makeCsv(example, columns));
  };

  const importCsv = async () => {
    if (!file || importing) return;
    setImporting(true);
    setImportError('');
    setImportMessage('');
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await apiClient.post('/attendance/import', body, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const result = response.data ?? {};
      const imported = Number(result.importedCount ?? 0);
      const skipped = Number(result.skippedCount ?? 0);
      setImportMessage(
        result.message || `Imported ${imported} record(s).${skipped ? ` Skipped ${skipped} row(s).` : ''}`,
      );
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await fetchRecords();
    } catch (err) {
      setImportError(err.response?.data?.error || 'CSV import failed. Check the file format and try again.');
      console.error('[AttendanceManager] import error:', err);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4 p-4 sm:p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Attendance records</h1>
          <p className="c-muted mt-1 max-w-2xl text-sm font-medium">
            Review terminal check-ins and departures, filter by date and cooperative, and import historical records from CSV.
          </p>
        </div>
        <Button onClick={exportCsv} disabled={records.length === 0}>Export filtered CSV</Button>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SummaryCard label="Filtered records" value={visibleSummary.total} />
        <SummaryCard label="Checked out" value={visibleSummary.checkedOut} />
        <SummaryCard label="Still checked in" value={visibleSummary.stillAtTerminal} />
        <SummaryCard label="CSV-imported" value={visibleSummary.imported} hint="Historical records in this filter" />
      </div>

      <section className="ui-card rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-extrabold">Filters</h2>
            <p className="c-muted text-xs">All filters are applied together.</p>
          </div>
          <Button onClick={clearFilters}>Clear filters</Button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <label className="block text-xs font-bold">
            <span className="c-muted mb-1 block">From date</span>
            <input type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} className="ui-input h-11 w-full rounded-xl px-3 text-sm" />
          </label>
          <label className="block text-xs font-bold">
            <span className="c-muted mb-1 block">To date</span>
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => updateFilter('to', event.target.value)} className="ui-input h-11 w-full rounded-xl px-3 text-sm" />
          </label>
          <label className="block text-xs font-bold">
            <span className="c-muted mb-1 block">Cooperative</span>
            <select value={filters.cooperativeId} onChange={(event) => updateFilter('cooperativeId', event.target.value)} className="ui-input h-11 w-full rounded-xl px-3 text-sm">
              <option value="">All cooperatives</option>
              {cooperatives.map((cooperative) => <option key={cooperative.id} value={cooperative.id}>{cooperative.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-bold">
            <span className="c-muted mb-1 block">Record source</span>
            <select value={filters.source} onChange={(event) => updateFilter('source', event.target.value)} className="ui-input h-11 w-full rounded-xl px-3 text-sm">
              <option value="ALL">All sources</option>
              <option value="QR_SCAN">QR scan</option>
              <option value="CSV_IMPORT">CSV import</option>
            </select>
          </label>
          <label className="block text-xs font-bold sm:col-span-2 xl:col-span-1">
            <span className="c-muted mb-1 block">Search</span>
            <input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Plate or driver name" className="ui-input h-11 w-full rounded-xl px-3 text-sm" />
          </label>
        </div>
      </section>

      <section className="ui-card rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold">Import historical attendance</h2>
            <p className="c-muted mt-1 text-xs">CSV imports are labeled separately and do not create QR scans or change dispatch queues.</p>
          </div>
          <Button onClick={downloadImportTemplate}>Download CSV template</Button>
        </div>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setImportError('');
              setImportMessage('');
            }}
            className="ui-input min-h-11 w-full rounded-xl px-3 py-2 text-sm sm:max-w-lg"
          />
          <Button variant="primary" onClick={importCsv} disabled={!file || importing}>
            {importing ? 'Importing…' : 'Import CSV'}
          </Button>
        </div>
        <p className="c-muted mt-2 text-xs">Required columns: vanPlate, cooperativeName, checkInAt. driverName, checkOutAt and notes are optional. Use ISO 8601 dates with timezone, for example +08:00.</p>
        {importMessage && <p role="status" className="chip-ok mt-3 rounded-xl px-3 py-2 text-sm font-semibold">{importMessage}</p>}
        {importError && <p role="alert" className="chip-bad mt-3 rounded-xl px-3 py-2 text-sm font-semibold">{importError}</p>}
      </section>

      <section className="ui-card overflow-hidden rounded-2xl">
        <div className="ui-line flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
          <div>
            <h2 className="font-extrabold">Attendance log</h2>
            <p className="c-muted text-xs">Newest check-ins first.</p>
          </div>
          <span className="chip-muted rounded-full px-3 py-1 text-xs font-bold">{records.length} shown</span>
        </div>
        {loading ? (
          <div className="c-muted flex items-center justify-center gap-2 py-12 text-sm font-semibold"><span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> Loading attendance…</div>
        ) : error ? (
          <div className="p-5"><p role="alert" className="chip-bad rounded-xl px-3 py-2 text-sm font-semibold">{error}</p><Button onClick={() => fetchRecords()} className="mt-3">Retry</Button></div>
        ) : records.length === 0 ? (
          <div className="c-muted px-5 py-12 text-center text-sm font-medium">No attendance records match these filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="ui-soft c-muted text-xs uppercase tracking-wide">
                <tr>
                  <th className="px-4 py-3 font-bold">Check-in</th>
                  <th className="px-4 py-3 font-bold">Van</th>
                  <th className="px-4 py-3 font-bold">Driver</th>
                  <th className="px-4 py-3 font-bold">Cooperative</th>
                  <th className="px-4 py-3 font-bold">Check-out</th>
                  <th className="px-4 py-3 font-bold">Source</th>
                  <th className="px-4 py-3 font-bold">Recorded by</th>
                </tr>
              </thead>
              <tbody className="ui-divide">
                {records.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="px-4 py-3 font-semibold">{formatDateTime(row.checkInAt)}</td>
                    <td className="px-4 py-3 font-extrabold">{attendancePlate(row)}</td>
                    <td className="px-4 py-3">{attendanceDriver(row)}</td>
                    <td className="px-4 py-3">{attendanceCoopName(row)}</td>
                    <td className="px-4 py-3">{formatDateTime(row.checkOutAt)}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${row.source === 'CSV_IMPORT' ? 'chip-warn' : 'chip-info'}`}>{sourceLabel(row.source)}</span></td>
                    <td className="px-4 py-3">{row.scannedBy?.name ?? row.importedBy?.name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
