
import { useEffect, useState } from 'react'
import './Login.css'

function App() {
  // Employee login state
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Appearance preference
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

  // Apply theme and remember preference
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

  // Employee login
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

      // Keep JWT in memory rather than localStorage.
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

  return (
    <main className="login-layout">
      <section className="login-card">

        {/* Logo left, appearance controls right */}
        <div className="login-topbar">

          <div className="brand-icon" aria-hidden="true">
            ⚙
          </div>

          <div
            className="theme-switcher"
            role="group"
            aria-label="Appearance"
          >
            <button
              type="button"
              className={`theme-button ${theme === 'light' ? 'active' : ''}`}
              onClick={() => setTheme('light')}
              aria-label="Light mode"
              aria-pressed={theme === 'light'}
              title="Light mode"
            >
              ☀
            </button>

            <button
              type="button"
              className={`theme-button ${theme === 'dark' ? 'active' : ''}`}
              onClick={() => setTheme('dark')}
              aria-label="Dark mode"
              aria-pressed={theme === 'dark'}
              title="Dark mode"
            >
              ☾
            </button>

            <button
              type="button"
              className={`theme-button ${theme === 'system' ? 'active' : ''}`}
              onClick={() => setTheme('system')}
              aria-label="System appearance"
              aria-pressed={theme === 'system'}
              title="Follow system appearance"
            >
              ▣
            </button>
          </div>

        </div>

        {/* Product name */}
        <h1>Maintenance Assistant</h1>

        <p className="subtitle">
          Smarter Maintenance. Less Downtime.
        </p>

        {token ? (
          <div className="signed-in">
            <h2>Login Successful</h2>

            <p>
              You are signed in to Maintenance Assistant.
            </p>

            <p>
              Your maintenance dashboard is coming next.
            </p>

            <button
              type="button"
              className="login-button"
              onClick={handleLogout}
            >
              Log Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleLogin}>
            <h2>Employee Sign In</h2>

            <label htmlFor="email">
              Work Email
            </label>

            <input
              id="email"
              type="email"
              autoComplete="username"
              placeholder="employee@company.com"
              value={email}
              maxLength={254}
              onChange={(event) =>
                setEmail(event.target.value)
              }
              required
            />

            <label htmlFor="password">
              Password
            </label>

            <input
              id="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              maxLength={1024}
              onChange={(event) =>
                setPassword(event.target.value)
              }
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
        )}

        <p className="login-footer">
          Maintenance Assistant
        </p>

      </section>
    </main>
  )
}

export default App
