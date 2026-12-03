import { useState } from 'react'
import './Analytics.css'

const PERIODS = ['Daily', 'Weekly', 'Monthly', 'Yearly']

const STATUS_GROUPS = [
  { key: 'open', label: 'Open', color: '#e4a044' },
  { key: 'in_progress', label: 'In Progress', color: '#508fe0' },
  { key: 'on_hold', label: 'On Hold', color: '#dd5a5a' },
  { key: 'completed', label: 'Completed', color: '#27a46e' },
  { key: 'other', label: 'Other', color: '#8994a8' },
]

function validDate(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function normalizeStatus(value) {
  const normalized = String(value ?? '').toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '_')

  return STATUS_GROUPS.some((group) => group.key === normalized)
    ? normalized
    : 'other'
}

function localDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

// All buckets use the employee's browser-local calendar.
// The current partial day/week/month/year is included, but future buckets are not.
function makeBuckets(period, now) {
  const today = localDay(now)
  const year = now.getFullYear()
  const month = now.getMonth()
  const result = []

  if (period === 'Daily') {
    for (let hour = 0; hour <= now.getHours(); hour += 4) {
      result.push({
        label: `${String(hour).padStart(2, '0')}:00`,
        start: new Date(year, month, now.getDate(), hour),
        end: new Date(year, month, now.getDate(), hour + 4),
      })
    }
  } else if (period === 'Weekly') {
    for (let daysAgo = 6; daysAgo >= 0; daysAgo -= 1) {
      const start = addDays(today, -daysAgo)
      result.push({
        label: start.toLocaleDateString(undefined, { weekday: 'short' }),
        start,
        end: addDays(start, 1),
      })
    }
  } else if (period === 'Monthly') {
    const currentDay = now.getDate()
    const daysThisMonth = new Date(year, month + 1, 0).getDate()

    for (let day = 1; day <= currentDay; day += 7) {
      const lastDay = Math.min(day + 6, daysThisMonth)
      result.push({
        label: `${day}–${lastDay}`,
        start: new Date(year, month, day),
        end: new Date(year, month, lastDay + 1),
      })
    }
  } else {
    for (let currentMonth = 0; currentMonth <= month; currentMonth += 1) {
      const start = new Date(year, currentMonth, 1)
      result.push({
        label: start.toLocaleDateString(undefined, { month: 'short' }),
        start,
        end: new Date(year, currentMonth + 1, 1),
      })
    }
  }

  return result
}

function bucketContains(date, bucket, now) {
  if (!date) return false
  const time = date.getTime()
  return (
    time >= bucket.start.getTime() &&
    time < bucket.end.getTime() &&
    time <= now.getTime()
  )
}

function TrendChart({ buckets }) {
  const width = 760
  const height = 260
  const left = 45
  const right = 20
  const top = 16
  const bottom = 47
  const chartWidth = width - left - right
  const chartHeight = height - top - bottom
  const peak = Math.max(
    0,
    ...buckets.map((bucket) => Math.max(bucket.created, bucket.completed))
  )
  const maximum = Math.max(4, Math.ceil(peak / 4) * 4)
  const x = (index) =>
    buckets.length === 1
      ? left + chartWidth / 2
      : left + (index / (buckets.length - 1)) * chartWidth
  const y = (value) => top + chartHeight * (1 - value / maximum)
  const linePoints = (key) =>
    buckets.map((bucket, index) => `${x(index)},${y(bucket[key])}`).join(' ')

  return (
    <div className="analytics-chart-scroll">
      <svg
        className="analytics-line-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Line chart comparing newly created work orders in red with completed work orders in green, across the selected period"
      >
        {Array.from({ length: 5 }, (_, index) => {
          const value = (maximum / 4) * index
          const yPosition = y(value)
          return (
            <g key={value}>
              <line
                className="analytics-grid-line"
                x1={left}
                x2={width - right}
                y1={yPosition}
                y2={yPosition}
              />
              <text
                className="analytics-axis-label"
                x={left - 12}
                y={yPosition + 4}
                textAnchor="end"
              >
                {value}
              </text>
            </g>
          )
        })}

        {buckets.map((bucket, index) => (
          <text
            className="analytics-axis-label"
            key={`${bucket.label}-${index}`}
            x={x(index)}
            y={height - 16}
            textAnchor="middle"
          >
            {bucket.label}
          </text>
        ))}

        {buckets.length > 1 && (
          <>
            <polyline
              points={linePoints('created')}
              fill="none"
              stroke="#dd5757"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points={linePoints('completed')}
              fill="none"
              stroke="#27a46e"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}

        {buckets.map((bucket, index) => (
          <g key={`points-${index}`}>
            <circle cx={x(index)} cy={y(bucket.created)} r="4.5" fill="#dd5757">
              <title>{`${bucket.label}: ${bucket.created} created`}</title>
            </circle>
            <circle cx={x(index)} cy={y(bucket.completed)} r="4.5" fill="#27a46e">
              <title>{`${bucket.label}: ${bucket.completed} completed`}</title>
            </circle>
          </g>
        ))}
      </svg>
    </div>
  )
}

function StatusDonut({ orders }) {
  if (orders.length === 0) {
    return <p className="analytics-empty">No new work orders in this period.</p>
  }

  const counts = STATUS_GROUPS.map((group) => ({
    ...group,
    count: orders.filter((order) => normalizeStatus(order.status) === group.key).length,
  }))


const activeGroups = counts.filter((group) => group.count > 0)

const stops = activeGroups.map((group, index) => {
  const previousCount = activeGroups
    .slice(0, index)
    .reduce((total, item) => total + item.count, 0)

  const start = (previousCount / orders.length) * 100
  const end = ((previousCount + group.count) / orders.length) * 100

  return `${group.color} ${start}% ${end}%`
})

  return (
    <div className="analytics-donut-layout">
      <div
        className="analytics-donut"
        style={{ background: `conic-gradient(${stops.join(', ')})` }}
        role="img"
        aria-label={`Current status of ${orders.length} work orders created in the selected period`}
      >
        <div className="analytics-donut-hole">
          <strong>{orders.length}</strong>
          <span>Created</span>
        </div>
      </div>
      <ul className="analytics-status-list">
        {counts.map((group) => (
          <li key={group.key}>
            <span
              className="analytics-color-dot"
              style={{ backgroundColor: group.color }}
              aria-hidden="true"
            />
            <span>{group.label}</span>
            <strong>{group.count}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function MachineBreakdowns({ orders, machines }) {
  const machineNames = new Map(
    machines.map((machine) => [String(machine._id), machine.name || 'Unnamed machine'])
  )
  const counts = new Map()

  for (const order of orders) {
    const machine = order.machine
    const id = typeof machine === 'string' ? machine : machine?._id
    const key = id ? String(id) : 'missing-machine'
    const name =
      machineNames.get(key) ||
      (typeof machine === 'object' ? machine?.name : '') ||
      'Machine unavailable'
    const existing = counts.get(key)
    counts.set(key, { id: key, name, count: (existing?.count ?? 0) + 1 })
  }

  const topMachines = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 5)

  if (topMachines.length === 0) {
    return <p className="analytics-empty">No machine-related work orders created in this period.</p>
  }

  const highest = topMachines[0].count

  return (
    <div className="analytics-machine-list">
      {topMachines.map((machine) => (
        <div className="analytics-machine-row" key={machine.id}>
          <div className="analytics-machine-heading">
            <span>{machine.name}</span>
            <strong>{machine.count}</strong>
          </div>
          <div className="analytics-machine-track">
            <div
              className="analytics-machine-fill"
              style={{ width: `${(machine.count / highest) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

function calculateMetrics(period, workOrders, now) {
    const buckets = makeBuckets(period, now).map((bucket) => ({
      ...bucket,
      created: 0,
      completed: 0,
    }))
    const createdInPeriod = []
    let completedCount = 0
    let missingCompletionDates = false

    for (const order of workOrders) {
      const created = validDate(order.createdAt)
      const completed =
        normalizeStatus(order.status) === 'completed'
          ? validDate(order.completedAt)
          : null

      if (normalizeStatus(order.status) === 'completed' && !completed) {
        missingCompletionDates = true
      }

      for (const bucket of buckets) {
        if (bucketContains(created, bucket, now)) {
          bucket.created += 1
          createdInPeriod.push(order)
        }
        if (bucketContains(completed, bucket, now)) {
          bucket.completed += 1
          completedCount += 1
        }
      }
    }

    return {
      buckets,
      createdInPeriod,
      completedCount,
      missingCompletionDates,
      createdCount: createdInPeriod.length,
    }
}

export default function Analytics({ machines = [], workOrders = [] }) {
  const [period, setPeriod] = useState('Monthly')
  const metrics = calculateMetrics(period, workOrders, new Date())

  const net = metrics.completedCount - metrics.createdCount
  const hasEvents = metrics.createdCount > 0 || metrics.completedCount > 0

  return (
    <section className="analytics-section" aria-label="Maintenance analytics">
      <div className="analytics-heading">
        <div>
          <h3>Maintenance Analytics</h3>
          <p>Work-order activity based on your company's records</p>
        </div>
        <div className="analytics-periods" role="group" aria-label="Chart time range">
          {PERIODS.map((value) => (
            <button
              key={value}
              type="button"
              className={`analytics-period ${period === value ? 'selected' : ''}`}
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
            >
              {value}
            </button>
          ))}
        </div>
      </div>

      <div className="analytics-metrics">
        <div className="analytics-metric">
          <span>New work orders</span>
          <strong>{metrics.createdCount}</strong>
          <small>Created in this period</small>
        </div>
        <div className="analytics-metric">
          <span>Completed work orders</span>
          <strong className="analytics-positive">{metrics.completedCount}</strong>
          <small>Completed in this period</small>
        </div>
        <div className="analytics-metric">
          <span>Net work-order flow</span>
          <strong
            className={
              net > 0
                ? 'analytics-positive'
                : net < 0
                  ? 'analytics-negative'
                  : ''
            }
          >
            {net > 0 ? '↗ +' : net < 0 ? '↘ ' : ''}{net}
          </strong>
          <small>
            {net > 0
              ? 'More completed than created'
              : net < 0
                ? 'More created than completed'
                : 'Created and completed are equal'}
          </small>
        </div>
      </div>

      <div className="analytics-panels">
        <article className="analytics-panel analytics-trend-panel">
          <div className="analytics-panel-heading">
            <h4>Work Order Trends</h4>
            <div className="analytics-legend" aria-label="Chart legend">
              <span><i className="analytics-legend-red" /> New</span>
              <span><i className="analytics-legend-green" /> Completed</span>
            </div>
          </div>
          <p className="analytics-explanation">
            New work orders versus completed repairs over the selected time range.
          </p>
          {hasEvents ? (
            <TrendChart buckets={metrics.buckets} />
          ) : (
            <p className="analytics-empty analytics-empty-tall">
              No work-order activity recorded for this period.
            </p>
          )}
        </article>

        <article className="analytics-panel">
          <h4>Work Order Status</h4>
          <p className="analytics-explanation">
            Current statuses of work orders created in this period.
          </p>
          <StatusDonut orders={metrics.createdInPeriod} />
        </article>

        <article className="analytics-panel">
          <h4>Machine Breakdown Comparison</h4>
          <p className="analytics-explanation">
            Machines with the most reported work orders in this period.
          </p>
          <MachineBreakdowns
            orders={metrics.createdInPeriod}
            machines={machines}
          />
        </article>
      </div>

      {metrics.missingCompletionDates && (
        <p className="analytics-note" role="note">
          Some completed work orders have no recorded completion date.
          Completion trends may therefore be understated.
        </p>
      )}
      <p className="analytics-note">
        Times use your browser's local calendar. Graphs update when you select a
        period or refresh dashboard data. Colors indicate work-order activity,
        not a verified measurement of equipment downtime.
      </p>
    </section>
  )
}
