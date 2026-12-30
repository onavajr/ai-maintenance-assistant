import { useState } from 'react'

export default function CompanyRegistration({ verificationToken, onBack, onCreated }) {
  const [companyName, setCompanyName] = useState('')
  const [adminName, setAdminName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const completing = Boolean(verificationToken)

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setError('')
    setMessage('')
    if (completing && (password !== confirmPassword || password.trim().length === 0)) {
      setError('Passwords must match and cannot be only whitespace.')
      return
    }
    setBusy(true)
    try {
      const response = await fetch('/api/auth/registration/' + (completing ? 'complete' : 'request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(completing
          ? { token: verificationToken, password, confirmPassword }
          : { companyName: companyName.trim(), adminName: adminName.trim(), email: email.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || response.status !== (completing ? 201 : 202)) {
        throw new Error(data.message || 'Registration could not be processed.')
      }
      if (completing) {
        setPassword('')
        setConfirmPassword('')
        onCreated(data.message)
      } else {
        setMessage(data.message)
      }
    } catch (err) {
      setError(err instanceof Error && err.name !== 'TimeoutError'
        ? err.message : 'The request timed out. Check your email before retrying.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form onSubmit={submit}>
        <h2>{completing ? 'Set your administrator password' : 'Register your company'}</h2>
        <p className="registration-help">
          {completing
            ? 'Use a password of at least 12 characters. Only continue if you requested the verification email and its company details are correct.'
            : 'Create a new company workspace. Verify your email to become its first administrator.'}
        </p>
        {completing ? (
          <>
            <label htmlFor="reg-password">New password</label>
            <input id="reg-password" type="password" autoComplete="new-password" required minLength={12} maxLength={128}
              value={password} onChange={event => setPassword(event.target.value)} disabled={busy} />
            <label htmlFor="reg-confirm">Confirm password</label>
            <input id="reg-confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128}
              value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} disabled={busy} />
          </>
        ) : (
          <>
            <label htmlFor="reg-company">Company name</label>
            <input id="reg-company" autoComplete="organization" required maxLength={120}
              value={companyName} onChange={event => setCompanyName(event.target.value)} disabled={busy} />
            <label htmlFor="reg-name">Administrator name</label>
            <input id="reg-name" autoComplete="name" required maxLength={120}
              value={adminName} onChange={event => setAdminName(event.target.value)} disabled={busy} />
            <label htmlFor="reg-email">Work email</label>
            <input id="reg-email" type="email" autoComplete="email" required maxLength={254}
              value={email} onChange={event => setEmail(event.target.value)} disabled={busy} />
          </>
        )}
        {error && <p className="login-error" role="alert">{error}</p>}
        {message && <p className="registration-notice" role="status">{message}</p>}
        <button className="login-button" type="submit" disabled={busy || Boolean(message)}>
          {busy ? 'Please wait…' : completing ? 'Create account' : message ? 'Request submitted' : 'Send verification email'}
        </button>
      </form>
      <button type="button" className="registration-link" disabled={busy} onClick={onBack}>Back to sign in</button>
    </>
  )
}
