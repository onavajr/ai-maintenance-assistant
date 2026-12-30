import Assistant from './Assistant'
import CompanyRegistration from './CompanyRegistration'
import CompanyManagement from './CompanyManagement'
import BillingManagement from './BillingManagement'

import { useCallback, useEffect, useState } from 'react'
import Analytics from './Analytics'
import InventoryManagement from './InventoryManagement'
import Navigation from './Navigation'
import './Navigation.css'
import MachineManagement from './MachineManagement'
import './MachineManagement.css'
import WorkOrderManagement from './WorkOrderManagement'
import './WorkOrderManagement.css'
import './Login.css'
import './Dashboard.css'
import './IndustrialBackground.css'

const appearanceOptions = [
  { value: 'light', symbol: '☀', label: 'Light mode' },
  { value: 'dark', symbol: '☾', label: 'Dark mode' },
  { value: 'system', symbol: '▣', label: 'System appearance' },
]

// Shared appearance controls for login and dashboard
function ThemeControls({ theme, onChange }) {
  return (
    <div
      className="theme-switcher"
      role="group"
      aria-label="Appearance"
    >
      {appearanceOptions.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`theme-button ${
            theme === option.value ? 'active' : ''
          }`}
          onClick={() => onChange(option.value)}
          aria-label={option.label}
          aria-pressed={theme === option.value}
          title={option.label}
        >
          {option.symbol}
        </button>
      ))}
    </div>
  )
}

function formatDate(value) {
  if (!value) return 'Date unavailable'

  const date = new Date(value)

  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString()
}

const statusNames = {
  open: 'Open',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  completed: 'Completed',
}

const navigationSections = [
  { id: 'dashboard', label: 'Dashboard', icon: '▦', description: "Overview of your company's maintenance activity" },
  { id: 'machines', label: 'Machines', icon: '⚙', description: 'Registered equipment' },
  { id: 'workOrders', label: 'Work Orders', icon: '☷', description: 'Maintenance jobs and their statuses' },
  { id: 'inventory', label: 'Inventory', icon: '▤', description: 'Spare parts management' },
  { id: 'analytics', label: 'Analytics', icon: '▥', description: 'Daily, weekly, monthly, and yearly trends' },
  { id: 'assistant', label: 'AI Assistant', icon: '✦', description: 'Troubleshooting assistance' },
  { id: 'company', label: 'Company & Account', icon: '▣', description: 'Employee access and company settings' },
  { id: 'billing', label: 'Subscription & Credits', icon: '◈', description: 'Plan and AI usage' },
]

// Authenticated dashboard
function Dashboard({
  token,
  theme,
  onThemeChange,
  onLogout,
  onSessionExpired,
}) {
  const [machines, setMachines] = useState([])
  const [workOrders, setWorkOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [activePage, setActivePage] = useState('dashboard')

  useEffect(() => {
    const controller = new AbortController()

    async function fetchList(path) {
      const response = await fetch(path, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
      })

      const data = await response.json().catch(() => null)

      if (!response.ok) {
        const error = new Error(
          data?.message || `Request failed (${response.status})`
        )
        error.status = response.status
        throw error
      }

      if (!Array.isArray(data)) {
        throw new Error('Unexpected response from ' + path)
      }

      return data
    }

    async function loadDashboard() {
      setLoading(true)
      setLoadError('')

      try {
        const [machineData, workOrderData] = await Promise.all([
          fetchList('/api/machines'),
          fetchList('/api/work-orders'),
        ])

        if (controller.signal.aborted) return

        setMachines(machineData)
        setWorkOrders(workOrderData)
      } catch (error) {
        if (controller.signal.aborted) return

        if (error.status === 401) {
          onSessionExpired()
          return
        }

        setLoadError(
          error instanceof Error
            ? error.message
            : 'Unable to load dashboard'
        )
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadDashboard()

    return () => controller.abort()
  }, [token, refreshKey, onSessionExpired])

  const countStatus = (status) =>
    workOrders.filter((order) => order.status === status).length

  const machineNames = Object.fromEntries(
    machines.map((machine) => [String(machine._id), machine.name])
  )
  const page = navigationSections.find((item) => item.id === activePage) || navigationSections[0]

  return (
    <div className="dashboard-layout">
      <header className="dashboard-header">
        <div className="dashboard-brand">
          <span className="dashboard-gear" aria-hidden="true">
            ⚙
          </span>

          <div>
            <h1>Maintenance Assistant</h1>
            <p>Smarter Maintenance. Less Downtime.</p>
          </div>
        </div>

        <div className="dashboard-toolbar">
          <ThemeControls
            theme={theme}
            onChange={onThemeChange}
          />

          <button
            className="dashboard-logout"
            type="button"
            onClick={onLogout}
          >
            Log Out
          </button>
        </div>
      </header>
      <div className="app-shell">
        <Navigation sections={navigationSections} activePage={activePage} onSelect={setActivePage} />
        <main className="dashboard-content">
        <div className="dashboard-heading">
          <div>
            <h2>{page.label}</h2>
            <p>{page.description}</p>
          </div>

          <button
            className="dashboard-refresh"
            type="button"
            onClick={() => setRefreshKey((value) => value + 1)}
            disabled={loading}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
        </div>

        {loadError && (
          <div className="dashboard-error" role="alert">
            Unable to load maintenance data: {loadError}
          </div>
        )}

        {loading ? (
          <p className="dashboard-message">
            Loading maintenance information...
          </p>
        ) : loadError ? (
          <p className="dashboard-message">
            Select Refresh to try again.
          </p>
        ) : (
          <>
            {activePage === 'dashboard' && (
              <>
            <section className="dashboard-stats"
              aria-label="Maintenance statistics"
            >
              <article className="dashboard-stat">
                <span>Machines</span>
                <strong>{machines.length}</strong>
                <small>Registered equipment</small>
              </article>

              <article className="dashboard-stat">
                <span>Open Work Orders</span>
                <strong>{countStatus('open')}</strong>
                <small>Awaiting work</small>
              </article>

              <article className="dashboard-stat">
                <span>In Progress</span>
                <strong>{countStatus('in_progress')}</strong>
                <small>Active maintenance</small>
              </article>

              <article className="dashboard-stat">
                <span>On Hold</span>
                <strong>{countStatus('on_hold')}</strong>
                <small>Paused repairs</small>
              </article>

              <article className="dashboard-stat">
                <span>Completed</span>
                <strong>{countStatus('completed')}</strong>
                <small>Finished work orders</small>
              </article>
            </section>

            <Analytics machines={machines} workOrders={workOrders} />
            <div className="dashboard-panels">
              <section className="dashboard-panel">
                <h3>Machines</h3>
                <p className="dashboard-panel-description">
                  Your company's registered equipment
                </p>

                {machines.length === 0 ? (
                  <p className="dashboard-empty">
                    No machines have been registered yet.
                  </p>
                ) : (
                  <ul className="dashboard-list">
                    {machines.slice(0, 8).map((machine) => (
                      <li key={machine._id}>
                        <span className="dashboard-machine-icon">
                          ⚙
                        </span>
                        <span>{machine.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="dashboard-panel">
                <h3>Recent Work Orders</h3>
                <p className="dashboard-panel-description">
                  Latest maintenance requests
                </p>

                {workOrders.length === 0 ? (
                  <p className="dashboard-empty">
                    No work orders have been created yet.
                  </p>
                ) : (
                  <ul className="dashboard-list work-order-list">
                    {workOrders.slice(0, 6).map((order) => {
                      const machineId =
                        typeof order.machine === 'string'
                          ? order.machine
                          : order.machine?._id

                      return (
                        <li key={order._id}>
                          <div className="dashboard-work-order">
                            <strong>{order.title}</strong>

                            <span className="dashboard-order-detail">
                              {machineNames[machineId] ||
                                'Machine unavailable'}
                              {' • '}
                              {formatDate(order.createdAt)}
                            </span>
                          </div>

                          <span
                            className={`dashboard-status status-${order.status}`}
                          >
                            {statusNames[order.status] ||
                              order.status}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </div>
              </>
            )}
            {activePage === 'analytics' && (
              <Analytics machines={machines} workOrders={workOrders} />
            )}
            {activePage === 'machines' && (
              <MachineManagement
                token={token}
                machines={machines}
                onDataChanged={() => setRefreshKey((value) => value + 1)}
                onSessionExpired={onSessionExpired}
              />
            )}
            {activePage === 'workOrders' && (
              <WorkOrderManagement
                token={token}
                machines={machines}
                workOrders={workOrders}
                onDataChanged={() => setRefreshKey((value) => value + 1)}
                onSessionExpired={onSessionExpired}
              />
            )}
            {activePage === 'inventory' && (
              <InventoryManagement token={token} onSessionExpired={onSessionExpired} workOrders={workOrders} />
            )}
            {activePage === 'assistant' && <Assistant token={token} machines={machines} onSessionExpired={onSessionExpired} />}
            {activePage === 'company' && <CompanyManagement token={token} onSessionExpired={onSessionExpired} />}
            {activePage === 'billing' && <BillingManagement token={token} onSessionExpired={onSessionExpired} />}
          </>
        )}
        </main>
      </div>
    </div>
  )
}

function App() {
  // Login
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [registrationAvailable, setRegistrationAvailable] = useState(false)
  const [verificationToken, setVerificationToken] = useState(() => {
    const match = window.location.hash.match(/^#verify-registration=([a-f0-9]{64})$/)
    return match ? match[1] : ''
  })
  const [registering, setRegistering] = useState(false)
  const [registrationNotice, setRegistrationNotice] = useState('')

  useEffect(() => {
    // Do not store the verification secret or leave it in browser history.
    if (window.location.hash.startsWith('#verify-registration=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    const controller = new AbortController()
    fetch('/api/auth/registration/status', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) setRegistrationAvailable(data?.available === true)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  function backToLogin() {
    setRegistering(false)
    setVerificationToken('')
    setError('')
    setPassword('')
  }

  // Global appearance preference
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(
        'maintenance-assistant-theme'
      )

      return ['light', 'dark', 'system'].includes(saved)
        ? saved
        : 'system'
    } catch {
      return 'system'
    }
  })

  useEffect(() => {
    const root = document.documentElement

    if (theme === 'system') {
      root.removeAttribute('data-theme')
    } else {
      root.setAttribute('data-theme', theme)
    }

    try {
      localStorage.setItem(
        'maintenance-assistant-theme',
        theme
      )
    } catch {
      // Theme still works without browser storage.
    }
  }, [theme])

  // Handle expired authentication
  const expireSession = useCallback(() => {
    setToken(null)
    setPassword('')
    setError('Your session has expired. Please sign in again.')
  }, [])

  // The backend issues 15-minute tokens.
  useEffect(() => {
    if (!token) return

    const timer = setTimeout(() => {
      expireSession()
    }, 15 * 60 * 1000)

    return () => clearTimeout(timer)
  }, [token, expireSession])

  async function handleLogin(event) {
    event.preventDefault()

    setError('')
    setLoading(true)

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.message || 'Login failed')
      }

      if (!data.token || typeof data.token !== 'string') {
        throw new Error('No authentication token received')
      }

      setToken(data.token)
      setPassword('')
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the server'
      )
    } finally {
      setLoading(false)
    }
  }

  function handleLogout() {
    setToken(null)
    setPassword('')
    setError('')
  }

  if (token) {
    return (
      <Dashboard
        token={token}
        theme={theme}
        onThemeChange={setTheme}
        onLogout={handleLogout}
        onSessionExpired={expireSession}
      />
    )
  }

  return (
    <main className="login-layout">
      <section className="login-card">
        <div className="login-topbar">
          <div className="brand-icon" aria-hidden="true">
            ⚙
          </div>

          <ThemeControls
            theme={theme}
            onChange={setTheme}
          />
        </div>

        <h1>Maintenance Assistant</h1>

        <p className="subtitle">
          Smarter Maintenance. Less Downtime.
        </p>

        {(registering || verificationToken) ? (
          <CompanyRegistration
            verificationToken={verificationToken}
            onBack={backToLogin}
            onCreated={(message) => {
              backToLogin()
              setRegistrationNotice(message)
            }}
          />
        ) : (
          <>
            {registrationNotice && <p className="registration-notice" role="status">{registrationNotice}</p>}
        <form onSubmit={handleLogin}>
          <h2>Employee Sign In</h2>

          <label htmlFor="email">Work Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            placeholder="employee@company.com"
            value={email}
            maxLength={254}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            maxLength={1024}
            onChange={(event) => setPassword(event.target.value)}
            required
          />

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loading}
          >
            {loading ? 'Signing In...' : 'Sign In'}
          </button>
        </form>
            {registrationAvailable && (
              <button type="button" className="registration-link" disabled={loading} onClick={() => {
                setRegistering(true)
                setError('')
                setPassword('')
                setRegistrationNotice('')
              }}>Register your company</button>
            )}
          </>
        )}

        <p className="login-footer">
          Maintenance Assistant
        </p>
      </section>
    </main>
  )
}

export default App
