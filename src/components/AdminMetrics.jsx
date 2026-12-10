import { useMemo } from 'react';

const number = (value) => new Intl.NumberFormat('en-PH').format(Number(value) || 0);


function csvField(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportMetricsCsv(metrics, range) {
  if (!metrics) return;

  const period = `${metrics.period?.startDate ?? ''} to ${metrics.period?.endDate ?? ''}`;
  const rows = [[
    'Section',
    'Label',
    'Count',
    'Completed',
    'Cancelled',
    'Period',
  ]];

  rows.push(['Summary', 'Scheduled trips', metrics.summary?.scheduledTrips ?? 0, '', '', period]);
  rows.push(['Summary', 'Completed trips', metrics.summary?.completedTrips ?? 0, '', '', period]);
  rows.push(['Summary', 'Cancelled trips', metrics.summary?.cancelledTrips ?? 0, '', '', period]);

  for (const item of metrics.tripsPerDay ?? []) {
    rows.push(['Daily trip outcomes', item.date, '', item.completed ?? 0, item.cancelled ?? 0, period]);
  }
  for (const item of metrics.byCooperative ?? []) {
    rows.push(['Trips by cooperative', item.name ?? item.label, item.count ?? 0, '', '', period]);
  }
  for (const item of metrics.topRoutes ?? []) {
    rows.push(['Top routes', item.name ?? item.label, item.count ?? 0, '', '', period]);
  }
  for (const item of metrics.fleetStatus ?? []) {
    rows.push(['Current fleet status', item.status, item.count ?? 0, '', '', 'Current snapshot']);
  }
  for (const item of metrics.driverApprovals ?? []) {
    rows.push(['Current driver approval status', item.status, item.count ?? 0, '', '', 'Current snapshot']);
  }

  const csv = rows.map((row) => row.map(csvField).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `terminalink-operational-metrics-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function Card({ children, className = '' }) {
  return <section className={`ui-card min-w-0 rounded-2xl p-4 ${className}`}>{children}</section>;
}

function EmptyChart({ message = 'No data for this period.' }) {
  return (
    <div className="ui-soft flex min-h-28 items-center justify-center rounded-xl px-4 py-7 text-center">
      <p className="c-muted text-sm font-semibold">{message}</p>
    </div>
  );
}

function ChartTitle({ title, subtitle }) {
  return (
    <div className="mb-4 min-w-0">
      <h3 className="text-sm font-extrabold">{title}</h3>
      {subtitle && <p className="c-muted mt-0.5 text-xs font-medium">{subtitle}</p>}
    </div>
  );
}

function RangeToggle({ value, onChange }) {
  return (
    <div className="ui-soft inline-flex rounded-xl p-1" role="group" aria-label="Metrics date range">
      {[
        { id: '7d', label: '7 days' },
        { id: '30d', label: '30 days' },
      ].map((item) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className={`rounded-lg px-3 py-2 text-xs font-extrabold transition ${active ? 'chip-primary shadow-sm' : 'c-muted'}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function SmallMetric({ label, value, hint, tone = 'primary' }) {
  return (
    <div className="ui-soft min-w-0 rounded-xl p-3">
      <p className={`num text-2xl leading-none c-${tone}`}>{number(value)}</p>
      <p className="mt-1 text-xs font-extrabold">{label}</p>
      {hint && <p className="c-muted mt-0.5 text-[11px] font-medium">{hint}</p>}
    </div>
  );
}

function formatDay(value, compact = false) {
  const date = new Date(`${value}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: compact ? 'numeric' : 'short',
    day: 'numeric',
  }).format(date);
}

function TripOutcomesChart({ rows = [] }) {
  const totals = useMemo(
    () => rows.reduce((acc, row) => ({
      completed: acc.completed + (Number(row.completed) || 0),
      cancelled: acc.cancelled + (Number(row.cancelled) || 0),
    }), { completed: 0, cancelled: 0 }),
    [rows],
  );

  const hasData = rows.some((row) => (Number(row.completed) || 0) + (Number(row.cancelled) || 0) > 0);

  if (!hasData) return <EmptyChart />;

  const width = 640;
  const height = 224;
  const left = 38;
  const right = 12;
  const top = 16;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const maxValue = Math.max(1, ...rows.flatMap((row) => [Number(row.completed) || 0, Number(row.cancelled) || 0]));
  const ceiling = Math.max(2, Math.ceil(maxValue / 2) * 2);
  const xAt = (index) => left + (rows.length <= 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const yAt = (value) => top + plotHeight - ((Number(value) || 0) / ceiling) * plotHeight;
  const completedPoints = rows.map((row, index) => `${xAt(index)},${yAt(row.completed)}`).join(' ');
  const cancelledPoints = rows.map((row, index) => `${xAt(index)},${yAt(row.cancelled)}`).join(' ');
  const labelEvery = Math.max(1, Math.ceil(rows.length / 6));
  const labelIndexes = rows.map((_, index) => index).filter((index) => index % labelEvery === 0 || index === rows.length - 1);
  const summary = `${number(totals.completed)} completed trips and ${number(totals.cancelled)} cancelled trips in the selected period.`;

  return (
    <div className="min-w-0">
      <p className="c-muted mb-2 text-xs font-medium" aria-live="polite">{summary}</p>
      <div className="min-w-0 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block h-auto w-full"
          role="img"
          aria-label={`Daily trip outcomes. ${summary} Solid line represents completed trips; dashed line represents cancelled trips.`}
        >
          <title>Daily completed and cancelled trips</title>
          <desc>{summary} The solid line shows completed trips and the dashed line shows cancelled trips.</desc>
          {[0, 0.5, 1].map((fraction) => {
            const y = top + plotHeight * fraction;
            const label = Math.round(ceiling * (1 - fraction));
            return (
              <g key={fraction}>
                <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" />
                <text x={left - 9} y={y + 4} textAnchor="end" fill="var(--muted)" fontSize="11">{label}</text>
              </g>
            );
          })}
          <polyline points={completedPoints} fill="none" stroke="var(--ok)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <polyline points={cancelledPoints} fill="none" stroke="var(--bad)" strokeWidth="3" strokeDasharray="7 5" strokeLinecap="round" strokeLinejoin="round" />
          {rows.map((row, index) => (
            <g key={row.date}>
              <circle cx={xAt(index)} cy={yAt(row.completed)} r="4" fill="var(--ok)" stroke="var(--surface)" strokeWidth="1.5" tabIndex="0" aria-label={`${formatDay(row.date)}: ${row.completed} completed trips`}>
                <title>{`${formatDay(row.date)} — ${number(row.completed)} completed`}</title>
              </circle>
              <circle cx={xAt(index)} cy={yAt(row.cancelled)} r="4" fill="var(--bad)" stroke="var(--surface)" strokeWidth="1.5" tabIndex="0" aria-label={`${formatDay(row.date)}: ${row.cancelled} cancelled trips`}>
                <title>{`${formatDay(row.date)} — ${number(row.cancelled)} cancelled`}</title>
              </circle>
            </g>
          ))}
          {labelIndexes.map((index) => (
            <text key={rows[index].date} x={xAt(index)} y={height - 9} textAnchor="middle" fill="var(--muted)" fontSize="11">
              {formatDay(rows[index].date, rows.length > 14)}
            </text>
          ))}
        </svg>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold">
        <span className="inline-flex items-center gap-2"><span className="h-0.5 w-6 rounded" style={{ background: 'var(--ok)' }} />Completed · {number(totals.completed)}</span>
        <span className="inline-flex items-center gap-2"><span className="w-6 border-t-2 border-dashed" style={{ borderColor: 'var(--bad)' }} />Cancelled · {number(totals.cancelled)}</span>
      </div>
    </div>
  );
}

function HorizontalBars({ rows = [], labelKey, valueKey = 'count', color = 'var(--primary)', emptyMessage }) {
  if (!rows.length || !rows.some((row) => Number(row[valueKey]) > 0)) {
    return <EmptyChart message={emptyMessage} />;
  }

  const max = Math.max(1, ...rows.map((row) => Number(row[valueKey]) || 0));

  return (
    <ol className="space-y-3">
      {rows.map((row, index) => {
        const value = Number(row[valueKey]) || 0;
        const label = row[labelKey] || 'Unlabelled';
        const fullName = row.name || row.fullName || label;
        return (
          <li key={row.id || `${label}-${index}`} title={fullName} aria-label={`${fullName}: ${number(value)} trips`}>
            <div className="mb-1 flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-xs font-bold" title={fullName}>{label}</span>
              <span className="num shrink-0 text-xs">{number(value)}</span>
            </div>
            <div className="ui-soft h-2.5 overflow-hidden rounded-full" aria-hidden="true">
              <div className="h-full rounded-full" style={{ width: `${Math.max(value > 0 ? 2 : 0, (value / max) * 100)}%`, background: color }} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function FleetDonut({ rows = [] }) {
  const order = [
    { status: 'IDLE', label: 'Idle', color: 'var(--warn)' },
    { status: 'ON_TRIP', label: 'On trip', color: 'var(--ok)' },
    { status: 'MAINTENANCE', label: 'Maintenance', color: 'var(--bad)' },
  ];
  const counts = Object.fromEntries(rows.map((item) => [item.status, Number(item.count) || 0]));
  const total = order.reduce((sum, item) => sum + (counts[item.status] || 0), 0);
  if (!total) return <EmptyChart message="No fleet records available." />;

  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-5 sm:justify-start">
      <svg viewBox="0 0 120 120" className="h-32 w-32 shrink-0" role="img" aria-label={`Fleet status: ${order.map((item) => `${item.label} ${counts[item.status] || 0}`).join(', ')}. Total ${total} vans.`}>
        <title>Current fleet status</title>
        <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--line)" strokeWidth="13" />
        {order.map((item) => {
          const value = counts[item.status] || 0;
          const length = (value / total) * circumference;
          const currentOffset = offset;
          offset += length;
          if (!value) return null;
          return (
            <circle
              key={item.status}
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke={item.color}
              strokeWidth="13"
              strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={-currentOffset}
              transform="rotate(-90 60 60)"
              tabIndex="0"
              aria-label={`${item.label}: ${value} vans`}
            >
              <title>{`${item.label}: ${value} vans`}</title>
            </circle>
          );
        })}
        <text x="60" y="57" textAnchor="middle" fill="var(--text)" fontSize="23" fontWeight="800">{total}</text>
        <text x="60" y="72" textAnchor="middle" fill="var(--muted)" fontSize="9" fontWeight="600">VANS</text>
      </svg>
      <ul className="min-w-0 space-y-2">
        {order.map((item) => (
          <li key={item.status} className="flex items-center gap-2 text-xs font-bold" title={`${item.label}: ${counts[item.status] || 0}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden="true" />
            <span>{item.label}</span>
            <span className="num ml-auto pl-3">{number(counts[item.status] || 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DriverApprovals({ rows = [] }) {
  const order = [
    { status: 'APPROVED', label: 'Approved', color: 'var(--ok)' },
    { status: 'PENDING', label: 'Pending', color: 'var(--warn)' },
    { status: 'REJECTED', label: 'Rejected', color: 'var(--bad)' },
  ];
  const counts = Object.fromEntries(rows.map((item) => [item.status, Number(item.count) || 0]));
  const total = order.reduce((sum, item) => sum + (counts[item.status] || 0), 0);
  if (!total) return <EmptyChart message="No driver records available." />;

  return (
    <div>
      <div className="ui-soft flex h-4 w-full overflow-hidden rounded-full" role="img" aria-label={`Current driver application status. ${order.map((item) => `${item.label} ${counts[item.status] || 0}`).join(', ')}.`}>
        {order.map((item) => {
          const value = counts[item.status] || 0;
          return value ? (
            <span key={item.status} title={`${item.label}: ${value}`} style={{ width: `${(value / total) * 100}%`, background: item.color }} />
          ) : null;
        })}
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {order.map((item) => (
          <li key={item.status} className="ui-soft flex items-center justify-between gap-2 rounded-xl p-3" title={`${item.label}: ${counts[item.status] || 0}`}>
            <span className="flex min-w-0 items-center gap-2 text-xs font-bold">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </span>
            <span className="num text-sm">{number(counts[item.status] || 0)}</span>
          </li>
        ))}
      </ul>
      <p className="c-muted mt-3 text-xs font-medium">Current account status snapshot. These counts are not limited to the selected date range.</p>
    </div>
  );
}

export default function AdminMetrics({ metrics, range, onRangeChange, loading, error, onRetry }) {
  const summary = metrics?.summary ?? {};
  const rangeLabel = range === '30d' ? 'last 30 days' : 'last 7 days';
  const hasAnyTripData = Boolean(
    (summary.completedTrips || 0) +
    (summary.cancelledTrips || 0) +
    (summary.scheduledTrips || 0),
  );

  return (
    <section className="space-y-3" aria-labelledby="admin-metrics-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="admin-metrics-title" className="text-lg font-extrabold tracking-tight">Operational metrics</h2>
          <p className="c-muted text-xs font-medium">A focused view of trip outcomes, service activity and current capacity.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RangeToggle value={range} onChange={onRangeChange} />
          <button
            type="button"
            disabled={!metrics || loading}
            onClick={() => exportMetricsCsv(metrics, range)}
            className="ui-btn b-default inline-flex h-10 items-center justify-center gap-2 rounded-xl px-3 text-xs font-extrabold"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v11m-4-4 4 4 4-4M5 20h14" />
            </svg>
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="chip-bad flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3 text-sm font-semibold" role="alert">
          <span>{error}</span>
          <button type="button" onClick={onRetry} className="ui-btn b-default rounded-lg px-3 py-2 text-xs font-extrabold">Retry</button>
        </div>
      )}

      {loading && !metrics ? (
        <Card>
          <div className="c-muted flex items-center justify-center gap-2 py-10 text-sm font-semibold">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            Loading operational metrics…
          </div>
        </Card>
      ) : metrics ? (
        <>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <SmallMetric label="Scheduled" value={summary.scheduledTrips} hint={rangeLabel} tone="info" />
            <SmallMetric label="Completed" value={summary.completedTrips} hint={rangeLabel} tone="ok" />
            <SmallMetric label="Cancelled" value={summary.cancelledTrips} hint={rangeLabel} tone="bad" />
          </div>

          {!hasAnyTripData && (
            <p className="c-muted text-xs font-medium">No trip activity was recorded for the selected period. Current fleet and driver snapshots are shown below.</p>
          )}

          <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
            <Card className="md:col-span-2">
              <ChartTitle title="Daily trip outcomes" subtitle="Completed and cancelled status changes by day · Philippine time" />
              <TripOutcomesChart rows={metrics.tripsPerDay ?? []} />
            </Card>

            <Card>
              <ChartTitle title="Trips by cooperative" subtitle="Trips scheduled during the selected period · full name appears on hover" />
              <HorizontalBars rows={metrics.byCooperative ?? []} labelKey="label" color="var(--primary)" emptyMessage="No cooperative trip data for this period." />
            </Card>

            <Card>
              <ChartTitle title="Top routes" subtitle="Most scheduled routes during the selected period" />
              <HorizontalBars rows={metrics.topRoutes ?? []} labelKey="label" color="var(--info)" emptyMessage="No route data for this period." />
            </Card>

            <Card>
              <ChartTitle title="Fleet availability" subtitle="Current registered van status" />
              <FleetDonut rows={metrics.fleetStatus ?? []} />
            </Card>

            <Card>
              <ChartTitle title="Driver applications" subtitle="Current approval status" />
              <DriverApprovals rows={metrics.driverApprovals ?? []} />
            </Card>
          </div>

          <p className="c-muted text-[11px] font-medium">
            Trip outcome dates use recorded status-history timestamps. Cooperative and route totals use each trip's scheduled date. Fleet and driver approval charts show current status, not historical status for the selected period.
          </p>
        </>
      ) : !loading && !error ? (
        <Card><EmptyChart message="No data for this period." /></Card>
      ) : null}
    </section>
  );
}
