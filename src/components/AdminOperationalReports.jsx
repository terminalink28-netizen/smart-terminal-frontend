import { useCallback, useEffect, useMemo, useState } from 'react';
import apiClient from '../api/axios';

const TIME_ZONE = 'Asia/Manila';
const MAX_VISIBLE_ROWS = 50;

function manilaDate(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
}

function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T12:00:00+08:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return manilaDate(date);
}

function fmtNumber(value) {
  return new Intl.NumberFormat('en-PH').format(Number(value) || 0);
}

function fmtDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-PH', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtDuration(minutes) {
  if (minutes == null || !Number.isFinite(Number(minutes))) return '—';
  const rounded = Math.round(Number(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

function csvField(value) {
  let text = String(value ?? '');
  // Prevent spreadsheet formula execution in exported user-controlled fields.
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(report) {
  const rows = [];
  const push = (...cells) => rows.push(cells);
  const summary = report.summary ?? {};
  const period = report.period ?? {};

  push(['TERMINALINK OPERATIONAL REPORT']);
  push(['Start date', period.startDate ?? '', 'End date', period.endDate ?? '', 'Timezone', period.timeZone ?? TIME_ZONE]);
  push([]);
  push(['SUMMARY METRIC', 'VALUE']);
  const summaryFields = [
    ['Trips', summary.totalTrips],
    ['Completed trips', summary.completedTrips],
    ['Active trips', summary.activeTrips],
    ['Cancelled trips', summary.cancelledTrips],
    ['Delayed trips', summary.delayedTrips],
    ['Outbound trips', summary.outboundTrips],
    ['Return trips', summary.returnTrips],
    ['Registered vans', summary.registeredVans],
    ['Idle vans', summary.idleVans],
    ['Vans on trip', summary.onTripVans],
    ['Vans under maintenance', summary.maintenanceVans],
    ['Registered drivers', summary.totalDrivers],
    ['Active approved drivers', summary.activeDrivers],
    ['Pending drivers', summary.pendingDrivers],
    ['Rejected drivers', summary.rejectedDrivers],
    ['Seat capacity across trips', summary.totalSeats],
    ['Available seat slots', summary.availableSeats],
    ['Used seat slots (trip counters)', summary.usedSeatSlots],
    ['Attendance records', summary.totalAttendance],
    ['QR attendance', summary.qrAttendance],
    ['Imported attendance', summary.importedAttendance],
    ['Checked-out attendance', summary.checkedOut],
    ['Pending check-outs', summary.pendingCheckouts],
    ['Average terminal turnaround (minutes)', summary.averageTerminalMinutes == null ? '' : Math.round(summary.averageTerminalMinutes)],
  ];
  summaryFields.forEach((row) => push(row));

  push([]);
  push(['COOPERATIVE PERFORMANCE']);
  push(['Cooperative', 'Vans', 'Drivers', 'Trips', 'Completed', 'Active', 'Cancelled', 'Outbound', 'Return', 'QR attendance', 'Imported attendance', 'Checked out', 'Pending check-outs', 'Seat capacity', 'Available seats']);
  (report.cooperativeBreakdown ?? []).forEach((item) => push([
    item.cooperativeName, item.vans, item.drivers, item.trips,
    item.completedTrips, item.activeTrips, item.cancelledTrips,
    item.outboundTrips, item.returnTrips, item.qrAttendance,
    item.importedAttendance, item.checkedOut, item.pendingCheckouts,
    item.totalSeats, item.availableSeats,
  ]));

  push([]);
  push(['DAILY ACTIVITY']);
  push(['Date', 'Trips', 'Completed', 'Cancelled', 'Attendance']);
  (report.daily ?? []).forEach((item) => push([
    item.date, item.trips, item.completed, item.cancelled, item.attendance,
  ]));

  push([]);
  push(['TRIP DETAILS']);
  push(['Trip ID', 'Scheduled', 'Direction', 'Status', 'Origin', 'Destination', 'Van plate', 'Driver', 'Cooperative', 'Available seats', 'Total seats', 'Actual departure', 'Actual arrival']);
  (report.trips ?? []).forEach((trip) => push([
    trip.id,
    fmtDateTime(trip.scheduledTime),
    trip.direction,
    trip.status,
    trip.route?.origin,
    trip.route?.destination,
    trip.van?.plateNumber,
    trip.driver?.name,
    trip.van?.cooperative?.name ?? trip.queueCooperative?.name,
    trip.availableSeats,
    trip.totalSeats,
    fmtDateTime(trip.actualDeparture),
    fmtDateTime(trip.actualArrival),
  ]));

  push([]);
  push(['ATTENDANCE DETAILS']);
  push(['Source', 'Van plate', 'Driver', 'Cooperative', 'Check-in', 'Check-out', 'Status', 'Recorded by', 'Notes']);
  (report.attendance ?? []).forEach((item) => push([
    item.source,
    item.vanPlate,
    item.driverName,
    item.cooperativeName,
    fmtDateTime(item.checkInAt),
    fmtDateTime(item.checkOutAt),
    item.checkOutAt ? 'Checked out' : 'Pending check-out',
    item.recordedBy,
    item.notes,
  ]));

  const csv = '\uFEFF' + rows.map((row) => row.map(csvField).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `terminalink-operational-report-${period.startDate ?? 'start'}-to-${period.endDate ?? 'end'}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function Icon({ name, className = 'h-5 w-5' }) {
  const paths = {
    refresh: 'M20 11a8 8 0 00-14.9-3M4 5v4h4M4 13a8 8 0 0014.9 3M20 19v-4h-4',
    download: 'M12 4v11M8 11l4 4 4-4M5 20h14',
    chart: 'M4 19V5M4 19h17M8 15v-4M13 15V7M18 15v-7',
    alert: 'M12 9v4M12 17h.01M10.3 4l-8 14a2 2 0 001.7 3h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z',
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d={paths[name]} /></svg>;
}

function Metric({ label, value, note }) {
  return (
    <section className="ui-card min-w-0 rounded-2xl p-4">
      <p className="c-muted text-xs font-bold">{label}</p>
      <p className="num mt-2 text-3xl leading-none">{fmtNumber(value)}</p>
      {note && <p className="c-muted mt-2 text-xs font-medium">{note}</p>}
    </section>
  );
}

function SectionTitle({ title, detail }) {
  return (
    <div className="mb-2 mt-1">
      <h2 className="text-base font-extrabold">{title}</h2>
      {detail && <p className="c-muted text-xs font-medium">{detail}</p>}
    </div>
  );
}

function StatusChip({ status }) {
  const tone = status === 'COMPLETED' ? 'ok'
    : status === 'CANCELLED' ? 'bad'
      : status === 'DELAYED' ? 'warn'
        : status === 'BOARDING' ? 'ok'
          : 'info';
  return <span className={`chip-${tone} inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold`}>{String(status ?? 'UNKNOWN').replace(/_/g, ' ')}</span>;
}

export default function AdminOperationalReports() {
  const today = useMemo(() => manilaDate(), []);
  const [filters, setFilters] = useState(() => ({
    startDate: shiftDate(manilaDate(), -29),
    endDate: manilaDate(),
    cooperativeId: '',
  }));
  const [applied, setApplied] = useState(filters);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const loadReport = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const params = {
        startDate: applied.startDate,
        endDate: applied.endDate,
      };
      if (applied.cooperativeId) params.cooperativeId = applied.cooperativeId;

      const { data } = await apiClient.get('/admin/reports/operations', {
        params,
        signal,
      });
      setReport(data);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
      if (err?.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.replace('/login');
        return;
      }
      setError(err?.response?.data?.error ?? 'Could not load operational reports.');
      setReport(null);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [applied]);

  useEffect(() => {
    const controller = new AbortController();
    loadReport(controller.signal);
    return () => controller.abort();
  }, [loadReport]);

  const setFilter = (key, value) => setFilters((previous) => ({ ...previous, [key]: value }));
  const applyFilters = () => {
    if (!filters.startDate || !filters.endDate || filters.startDate > filters.endDate) {
      setError('Choose a valid date range. The start date must not be after the end date.');
      return;
    }
    setApplied({ ...filters });
  };

  const summary = report?.summary ?? {};
  const cooperatives = report?.cooperatives ?? [];
  const daily = report?.daily ?? [];
  const maxDailyTrips = Math.max(1, ...daily.map((item) => item.trips));
  const latestTrips = (report?.trips ?? []).slice(0, MAX_VISIBLE_ROWS);
  const latestAttendance = (report?.attendance ?? []).slice(0, MAX_VISIBLE_ROWS);
  const truncated = report?.limits?.tripsTruncated || report?.limits?.qrAttendanceTruncated || report?.limits?.importedAttendanceTruncated;

  const exportReport = () => {
    if (!report) return;
    setExporting(true);
    try {
      downloadCsv(report);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Operational reports</h1>
          <p className="c-muted text-sm font-medium">Historical trips, fleet, drivers and terminal attendance.</p>
          <p className="c-muted mt-1 text-xs font-semibold">Reporting timezone: {TIME_ZONE}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => loadReport()} disabled={loading} className="ui-btn b-default inline-flex h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold">
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon name="refresh" className="h-4 w-4" />}
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button type="button" onClick={exportReport} disabled={!report || loading || exporting} className="ui-btn b-primary inline-flex h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold">
            <Icon name="download" className="h-4 w-4" />
            {exporting ? 'Preparing…' : 'Download CSV'}
          </button>
        </div>
      </div>

      <section className="ui-card grid gap-3 rounded-2xl p-4 md:grid-cols-[1fr_1fr_1.3fr_auto] md:items-end">
        <label className="block text-sm font-bold">
          Start date
          <input type="date" value={filters.startDate} max={filters.endDate || today} onChange={(event) => setFilter('startDate', event.target.value)} className="ui-input mt-1.5 h-11 w-full rounded-xl px-3 font-medium" />
        </label>
        <label className="block text-sm font-bold">
          End date
          <input type="date" value={filters.endDate} min={filters.startDate || undefined} max={today} onChange={(event) => setFilter('endDate', event.target.value)} className="ui-input mt-1.5 h-11 w-full rounded-xl px-3 font-medium" />
        </label>
        <label className="block text-sm font-bold">
          Cooperative
          <select value={filters.cooperativeId} onChange={(event) => setFilter('cooperativeId', event.target.value)} className="ui-input mt-1.5 h-11 w-full rounded-xl px-3 font-medium">
            <option value="">All cooperatives</option>
            {cooperatives.map((cooperative) => <option key={cooperative.id} value={cooperative.id}>{cooperative.name}{cooperative.isActive ? '' : ' (inactive)'}</option>)}
          </select>
        </label>
        <button type="button" onClick={applyFilters} disabled={loading} className="ui-btn b-primary h-11 rounded-xl px-5 text-sm font-bold">Apply filters</button>
      </section>

      {error && <div role="alert" className="chip-bad flex items-start gap-2 rounded-xl p-3 text-sm font-semibold"><Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}

      {loading && !report ? (
        <section className="ui-card flex items-center justify-center gap-3 rounded-2xl p-12 text-sm font-bold"><span className="c-primary h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />Loading historical report…</section>
      ) : report ? (
        <>
          {truncated && <div className="chip-warn rounded-xl p-3 text-sm font-semibold">Some detail rows exceed the 10,000-row per-source export cap. Narrow the date range for complete detail exports. Database-wide trip totals remain counted separately.</div>}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric label="Trips in period" value={summary.totalTrips} />
            <Metric label="Completed trips" value={summary.completedTrips} />
            <Metric label="Active trips" value={summary.activeTrips} />
            <Metric label="Cancelled trips" value={summary.cancelledTrips} />
            <Metric label="Delayed trips" value={summary.delayedTrips} />
            <Metric label="Outbound trips" value={summary.outboundTrips} />
            <Metric label="Return trips" value={summary.returnTrips} />
            <Metric label="Registered vans" value={summary.registeredVans} note={`${fmtNumber(summary.idleVans)} idle · ${fmtNumber(summary.onTripVans)} on trip · ${fmtNumber(summary.maintenanceVans)} maintenance`} />
            <Metric label="Registered drivers" value={summary.totalDrivers} note={`${fmtNumber(summary.activeDrivers)} active · ${fmtNumber(summary.pendingDrivers)} pending · ${fmtNumber(summary.rejectedDrivers)} rejected`} />
            <Metric label="Attendance records" value={summary.totalAttendance} note={`${fmtNumber(summary.qrAttendance)} QR · ${fmtNumber(summary.importedAttendance)} imported`} />
            <Metric label="Recorded exits" value={summary.checkedOut} />
            <Metric label="Pending check-outs" value={summary.pendingCheckouts} />
          </div>

          <section className="ui-card rounded-2xl p-4">
            <SectionTitle title="Seat availability across trips" detail="Aggregated from the seat counters stored on each trip. This is not a passenger manifest or verified passenger count." />
            <div className="grid grid-cols-3 gap-3">
              <div className="ui-soft rounded-xl p-3"><p className="num text-2xl">{fmtNumber(summary.totalSeats)}</p><p className="c-muted mt-1 text-xs font-bold">Seat capacity</p></div>
              <div className="ui-soft rounded-xl p-3"><p className="num text-2xl">{fmtNumber(summary.availableSeats)}</p><p className="c-muted mt-1 text-xs font-bold">Available seats</p></div>
              <div className="ui-soft rounded-xl p-3"><p className="num text-2xl">{fmtNumber(summary.usedSeatSlots)}</p><p className="c-muted mt-1 text-xs font-bold">Used seat slots*</p></div>
            </div>
            <p className="c-muted mt-2 text-xs">*Calculated as trip capacity minus available seats; it should not be interpreted as a unique passenger count.</p>
          </section>

          <section className="ui-card rounded-2xl p-4">
            <SectionTitle title="Terminal turnaround" detail="Average time from attendance check-in to recorded check-out. Historical CSV and QR records are included." />
            <p className="num text-4xl">{fmtDuration(summary.averageTerminalMinutes)}</p>
            <p className="c-muted mt-1 text-xs font-medium">Based on attendance records with both timestamps.</p>
          </section>

          <section>
            <SectionTitle title="Daily activity" detail="Trip volume, completed and cancelled trips, and attendance by Philippine calendar date." />
            <div className="ui-card space-y-3 rounded-2xl p-4">
              {daily.length === 0 ? <p className="c-muted py-5 text-center text-sm">No daily activity in this date range.</p> : daily.map((item) => (
                <div key={item.date} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3">
                  <span className="c-muted text-xs font-semibold">{item.date}</span>
                  <div className="ui-soft h-3 overflow-hidden rounded-full">
                    <div className="h-full rounded-full" style={{ width: `${(item.trips / maxDailyTrips) * 100}%`, background: 'var(--primary)' }} />
                  </div>
                  <span className="num text-right text-sm">{fmtNumber(item.trips)}</span>
                </div>
              ))}
              <div className="c-muted flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs font-semibold">
                <span>Completed: {fmtNumber(daily.reduce((sum, row) => sum + row.completed, 0))}</span>
                <span>Cancelled: {fmtNumber(daily.reduce((sum, row) => sum + row.cancelled, 0))}</span>
                <span>Attendance: {fmtNumber(daily.reduce((sum, row) => sum + row.attendance, 0))}</span>
              </div>
            </div>
          </section>

          <section>
            <SectionTitle title="Cooperative performance" detail="Fleet and driver totals are current registrations; trip and attendance totals follow the selected reporting period." />
            <div className="ui-card overflow-x-auto rounded-2xl">
              <table className="w-full min-w-[850px] border-collapse text-left text-xs">
                <thead className="ui-soft c-muted">
                  <tr>{['Cooperative', 'Vans', 'Drivers', 'Trips', 'Completed', 'Active', 'Cancelled', 'Attendance', 'Pending exits'].map((label) => <th key={label} className="px-3 py-3 font-extrabold">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {(report.cooperativeBreakdown ?? []).map((item) => (
                    <tr key={item.cooperativeId ?? item.cooperativeName} className="ui-line border-t">
                      <td className="px-3 py-3 font-bold">{item.cooperativeName}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.vans)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.drivers)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.trips)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.completedTrips)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.activeTrips)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.cancelledTrips)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.qrAttendance + item.importedAttendance)}</td>
                      <td className="px-3 py-3 num">{fmtNumber(item.pendingCheckouts)}</td>
                    </tr>
                  ))}
                  {(!report.cooperativeBreakdown || report.cooperativeBreakdown.length === 0) && <tr><td colSpan="9" className="c-muted px-3 py-8 text-center">No cooperative data for this selection.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionTitle title="Trip records" detail={`Showing up to ${MAX_VISIBLE_ROWS} of ${fmtNumber(report.trips?.length ?? 0)} returned trip records. The CSV export includes all returned rows.`} />
            <div className="ui-card overflow-x-auto rounded-2xl">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <thead className="ui-soft c-muted"><tr>{['Scheduled', 'Van', 'Driver', 'Route', 'Direction', 'Status', 'Seats'].map((label) => <th key={label} className="px-3 py-3 font-extrabold">{label}</th>)}</tr></thead>
                <tbody>
                  {latestTrips.map((trip) => <tr key={trip.id} className="ui-line border-t">
                    <td className="px-3 py-3">{fmtDateTime(trip.scheduledTime)}</td>
                    <td className="px-3 py-3 font-bold">{trip.van?.plateNumber ?? '—'}</td>
                    <td className="px-3 py-3">{trip.driver?.name ?? '—'}</td>
                    <td className="px-3 py-3">{trip.route?.origin ?? '—'} → {trip.route?.destination ?? '—'}</td>
                    <td className="px-3 py-3">{trip.direction}</td>
                    <td className="px-3 py-3"><StatusChip status={trip.status} /></td>
                    <td className="px-3 py-3 num">{trip.availableSeats ?? '—'}/{trip.totalSeats ?? '—'}</td>
                  </tr>)}
                  {latestTrips.length === 0 && <tr><td colSpan="7" className="c-muted px-3 py-8 text-center">No trip records in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionTitle title="Terminal attendance" detail={`Showing up to ${MAX_VISIBLE_ROWS} of ${fmtNumber(report.attendance?.length ?? 0)} returned attendance records. QR and imported history are both included.`} />
            <div className="ui-card overflow-x-auto rounded-2xl">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <thead className="ui-soft c-muted"><tr>{['Source', 'Van', 'Driver', 'Cooperative', 'Check-in', 'Check-out', 'Status'].map((label) => <th key={label} className="px-3 py-3 font-extrabold">{label}</th>)}</tr></thead>
                <tbody>
                  {latestAttendance.map((row) => <tr key={`${row.source}-${row.id}`} className="ui-line border-t">
                    <td className="px-3 py-3"><span className="chip-muted rounded-full px-2 py-1 font-bold">{row.source}</span></td>
                    <td className="px-3 py-3 font-bold">{row.vanPlate}</td>
                    <td className="px-3 py-3">{row.driverName || '—'}</td>
                    <td className="px-3 py-3">{row.cooperativeName}</td>
                    <td className="px-3 py-3">{fmtDateTime(row.checkInAt)}</td>
                    <td className="px-3 py-3">{fmtDateTime(row.checkOutAt)}</td>
                    <td className="px-3 py-3">{row.checkOutAt ? <span className="chip-ok rounded-full px-2 py-1 font-bold">Checked out</span> : <span className="chip-warn rounded-full px-2 py-1 font-bold">Pending</span>}</td>
                  </tr>)}
                  {latestAttendance.length === 0 && <tr><td colSpan="7" className="c-muted px-3 py-8 text-center">No attendance records in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
