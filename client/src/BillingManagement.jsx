import { useEffect, useState } from 'react'
import { apiRequest } from './releaseHooks'
import './Platform.css'
export default function BillingManagement({ token, onSessionExpired }) {
  const [result,setResult] = useState(null)
  const [revision,setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const options = { signal:controller.signal,onSessionExpired }
        const [session,status] = await Promise.all([apiRequest(token,'/api/session',options),apiRequest(token,'/api/billing/status',options)])
        const ledger = session.role === 'admin' ? await apiRequest(token,'/api/billing/ledger',options) : []
        if (!controller.signal.aborted) setResult({token,revision,status,ledger,admin:session.role==='admin'})
      } catch(err) { if (!controller.signal.aborted) setResult({token,revision,error:err.message}) }
    }
    load(); return () => controller.abort()
  },[token,revision,onSessionExpired])
  const data = result?.token===token && result?.revision===revision ? result : null
  const status=data?.status
  return <section className="platform-page"><div className="platform-row"><h3>Subscription & AI credits</h3><button onClick={() => setRevision(n=>n+1)}>Refresh balance</button></div>
    {!data && <p>Loading billing…</p>}{data?.error && <p role="alert">{data.error}</p>}
    {status && <><div className="platform-grid">{[['Plan',status.plan],['Credit balance',status.balance],['Monthly usage',`${status.periodUsed} / ${status.monthlyLimit}`],['Paid AI',status.available?'Available':'Unavailable']].map(([label,value])=><div className="platform-card" key={label}><p>{label}</p><strong>{value}</strong></div>)}</div><div className="platform-card"><p>Access expiry: {status.activeUntil?new Date(status.activeUntil).toLocaleDateString():'No paid subscription recorded'}</p><p>Paid request price: {status.requestCredits ?? 'Not configured'} credits. Local assistance is free. Paid calls require explicit confirmation, a funded account and spending limits.</p><p>Online checkout is not enabled. An authorized operator can record verified external payments; this page does not collect money. Credits are not a dollar balance.</p></div></>}
    {data?.admin && <div className="platform-card"><h4>Recent credit ledger</h4><p>Reserved or uncertain requests require operator reconciliation. Do not retry a paid request automatically.</p><div className="platform-scroll"><table><thead><tr><th>Date</th><th>Type</th><th>Credits</th><th>Status</th><th>Tokens reported</th></tr></thead><tbody>{data.ledger.map(row=><tr key={row._id}><td>{new Date(row.createdAt).toLocaleString()}</td><td>{row.kind}</td><td>{row.credits}</td><td>{row.state}</td><td>{row.usage?.totalTokens??'—'}</td></tr>)}</tbody></table></div>{!data.ledger.length&&<p>No credit activity.</p>}</div>}
  </section>
}
