import { useEffect, useState } from 'react'
import { apiRequest } from './releaseHooks'
import './Platform.css'

const newEmployee = { name: '', email: '', role: 'technician', password: '', isActive: true }
export default function CompanyManagement({ token, onSessionExpired }) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [editor, setEditor] = useState(null)
  const [companyName, setCompanyName] = useState(null)
  const [reset, setReset] = useState(null)
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const options = { signal: controller.signal, onSessionExpired }
        const [session, company] = await Promise.all([apiRequest(token, '/api/session', options), apiRequest(token, '/api/company/profile', options)])
        const [employees, audit] = session.role === 'admin' ? await Promise.all([apiRequest(token, '/api/company/employees', options), apiRequest(token, '/api/company/audit', options)]) : [[], []]
        if (!controller.signal.aborted) setResult({ token, revision, session, company, employees, audit, error: '' })
      } catch (err) { if (!controller.signal.aborted) setResult({ token, revision, error: err.message }) }
    }
    load(); return () => controller.abort()
  }, [token, revision, onSessionExpired])
  const data = result?.token === token && result?.revision === revision ? result : null
  const admin = data?.session?.role === 'admin'
  async function mutate(path, method, body, message) {
    if (busy) return false
    setBusy(true); setError(''); setNotice('')
    try {
      await apiRequest(token, path, { method, body, onSessionExpired }); setNotice(message); setRevision(n => n + 1); return true
    } catch (err) { setError(err.message); return false } finally { setBusy(false) }
  }
  async function saveEmployee(event) {
    event.preventDefault()
    const { id, ...body } = editor
    if (id) delete body.password
    if (await mutate('/api/company/employees' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', body, 'Employee saved.')) setEditor(null)
  }
  async function changePassword(event) {
    event.preventDefault()
    if (await mutate('/api/account/password', 'POST', passwords, 'Password changed. Sign in again.')) { setPasswords({ currentPassword: '', newPassword: '' }); onSessionExpired() }
  }
  return <section className="platform-page">
    <h3>Company & account</h3>
    {error && <p role="alert" className="platform-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!data && <p>Loading account…</p>}{data?.error && <p role="alert">{data.error}</p>}
    {data?.company && <div className="platform-card"><h4>{data.company.name}</h4><p>Signed in as {data.session.role}</p>
      {admin && <form className="platform-form" onSubmit={async event => { event.preventDefault(); if (await mutate('/api/company/profile','PATCH',{ name: companyName ?? data.company.name },'Company saved.')) setCompanyName(null) }}>
        <label>Company name<input required maxLength={120} value={companyName ?? data.company.name} onChange={e => setCompanyName(e.target.value)} /></label><button disabled={busy}>Save company</button>
      </form>}
    </div>}
    {admin && <div className="platform-card"><div className="platform-row"><h4>Employees</h4><button type="button" disabled={busy} onClick={() => { setReset(null); setEditor({ ...newEmployee }) }}>+ Add employee</button></div>
      {editor && <form className="platform-form" onSubmit={saveEmployee}><h5>{editor.id ? 'Edit employee' : 'New employee'}</h5>
        <label>Name<input required maxLength={120} value={editor.name} onChange={e => setEditor({ ...editor, name:e.target.value })} /></label>
        <label>Work email<input required type="email" maxLength={254} value={editor.email} onChange={e => setEditor({ ...editor, email:e.target.value })} /></label>
        <label>Role<select value={editor.role} onChange={e => setEditor({ ...editor, role:e.target.value })}><option value="technician">Technician</option><option value="manager">Manager</option><option value="admin">Administrator</option></select></label>
        {!editor.id && <label>Initial password<input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={editor.password} onChange={e => setEditor({ ...editor, password:e.target.value })} /></label>}
        <div className="platform-row"><button disabled={busy}>Save employee</button><button type="button" onClick={() => setEditor(null)}>Cancel</button></div>
      </form>}
      {reset && <form className="platform-form" onSubmit={async e => { e.preventDefault(); if (await mutate(`/api/company/employees/${reset.id}/reset-password`,'POST',{ password:reset.password },'Password reset; sessions revoked.')) setReset(null) }}><h5>Reset password for {reset.name}</h5><label>New password<input type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={reset.password} onChange={e => setReset({ ...reset,password:e.target.value })} /></label><div className="platform-row"><button disabled={busy}>Reset password</button><button type="button" onClick={() => setReset(null)}>Cancel</button></div></form>}
      <div className="platform-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>{data.employees.map(user => <tr key={user._id}><td>{user.name}</td><td>{user.email}</td><td>{user.role}</td><td>{user.isActive ? 'Active' : 'Archived'}</td><td><div className="platform-row"><button type="button" disabled={busy} onClick={() => { setReset(null); setEditor({ id:user._id,name:user.name,email:user.email,role:user.role,isActive:user.isActive }) }}>Edit</button>{user._id !== data.session.id && <><button type="button" disabled={busy} onClick={() => { setEditor(null); setReset({id:user._id,name:user.name,password:''}) }}>Reset password</button><button type="button" disabled={busy} onClick={() => { if (window.confirm(`${user.isActive ? 'Archive' : 'Restore'} ${user.name}? History is preserved.`)) mutate(`/api/company/employees/${user._id}`,'PATCH',{name:user.name,email:user.email,role:user.role,isActive:!user.isActive},'Employee status updated.') }}>{user.isActive ? 'Archive' : 'Restore'}</button></>}</div></td></tr>)}</tbody></table></div>
      <p>Employee deletion is replaced by archive to preserve maintenance and stock history. Reassign unfinished jobs before archiving.</p>
    </div>}
    <div className="platform-card"><h4>Change my password</h4><form className="platform-form" onSubmit={changePassword}><label>Current password<input type="password" autoComplete="current-password" required maxLength={1024} value={passwords.currentPassword} onChange={e => setPasswords({...passwords,currentPassword:e.target.value})}/></label><label>New password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={passwords.newPassword} onChange={e => setPasswords({...passwords,newPassword:e.target.value})}/></label><button disabled={busy}>Change password & sign out</button></form></div>
    {admin && <div className="platform-card"><h4>Recent account audit events</h4><div className="platform-scroll"><table><thead><tr><th>Time</th><th>Action</th><th>Target ID</th><th>Detail</th></tr></thead><tbody>{data.audit.map(event => <tr key={event._id}><td>{new Date(event.createdAt).toLocaleString()}</td><td>{event.action}</td><td>{event.targetId}</td><td>{event.detail}</td></tr>)}</tbody></table></div>{!data.audit.length && <p>No account changes recorded yet.</p>}</div>}
  </section>
}
