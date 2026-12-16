import { useEffect, useState } from 'react'
import { apiRequest, useCompanyDirectory } from './releaseHooks'
import './InventoryManagement.css'

const definitions = {
  parts: [
    ['partNumber', 'Part number', 'text', true], ['name', 'Name', 'text', true],
    ['manufacturer', 'Manufacturer', 'text', true], ['category', 'Category', 'text', true],
    ['unitOfMeasure', 'Unit of measure', 'text', true], ['description', 'Description', 'text'],
    ['minimumStock', 'Minimum stock', 'number'], ['reorderPoint', 'Reorder point', 'number'],
  ],
  suppliers: [
    ['name', 'Supplier name', 'text', true], ['contactName', 'Contact name', 'text'],
    ['email', 'Email', 'email'], ['phone', 'Phone', 'text'], ['website', 'Website', 'text'],
  ],
  'supplier-parts': [
    ['supplier', 'Supplier', 'supplier', true], ['part', 'Part', 'part', true],
    ['supplierPartNumber', 'Supplier part number', 'text'], ['price', 'Price (company accounting currency)', 'decimal', true],
    ['leadTimeDays', 'Lead time (days)', 'number', true], ['preferred', 'Preferred supplier', 'checkbox'],
  ],
}
const labels = { parts: 'Parts', suppliers: 'Suppliers', 'supplier-parts': 'Supplier prices', transactions: 'Stock history' }
const date = value => value ? new Date(value).toLocaleString() : '—'
const refId = value => typeof value === 'object' ? value?._id : value
const active = record => record.active !== false

export default function InventoryManagement({ token, onSessionExpired, workOrders = [] }) {
  const directory = useCompanyDirectory(token, onSessionExpired)
  const canManage = ['admin', 'manager'].includes(directory.session?.role)
  const canArchive = directory.session?.role === 'admin'
  const [tab, setTab] = useState('parts')
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [editor, setEditor] = useState(null)
  const [stock, setStock] = useState(null)
  const [priceHistory, setPriceHistory] = useState(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const paths = ['parts', 'suppliers', 'supplier-parts', 'inventory-balances', 'inventory-transactions']
        const values = await Promise.all(paths.map(path => apiRequest(token, '/api/' + path, { signal: controller.signal, onSessionExpired })))
        if (values.some(value => !Array.isArray(value))) throw new Error('Invalid inventory response')
        if (!controller.signal.aborted) setResult({ token, revision, data: Object.fromEntries(paths.map((path, i) => [path, values[i]])), error: '' })
      } catch (err) {
        if (!controller.signal.aborted) setResult({ token, revision, data: null, error: err.message })
      }
    }
    load()
    return () => controller.abort()
  }, [token, revision, onSessionExpired])

  const ready = result?.token === token && result?.revision === revision
  const data = ready ? result.data : null
  const parts = data?.parts || []
  const suppliers = data?.suppliers || []
  const balances = new Map((data?.['inventory-balances'] || []).map(record => [String(refId(record.part)), record.quantityOnHand]))
  const names = new Map(parts.map(part => [String(part._id), part.name]))
  const rows = tab === 'transactions' ? data?.['inventory-transactions'] || [] : data?.[tab] || []
  const matches = rows.filter(row => JSON.stringify([row.name, row.partNumber, row.supplier?.name, row.part?.name, names.get(String(refId(row.part))), row.reason]).toLowerCase().includes(query.toLowerCase()))
  const refresh = () => setRevision(value => value + 1)
  function openEditor(record) {
    const values = Object.fromEntries(definitions[tab].map(([key, , type]) => [key, type === 'checkbox' ? Boolean(record?.[key]) : ['supplier', 'part'].includes(type) ? refId(record?.[key]) || '' : record?.[key] ?? (['number', 'decimal'].includes(type) ? '0' : '')]))
    setEditor({ resource: tab, id: record?._id || '', values })
    setStock(null)
    setError('')
  }
  async function mutate(path, method, body, message) {
    if (busy) return false
    setBusy(true); setError(''); setNotice('')
    try {
      await apiRequest(token, path, { method, body, onSessionExpired })
      setNotice(message); refresh(); return true
    } catch (err) { setError(err.message); return false }
    finally { setBusy(false) }
  }
  async function save(event) {
    event.preventDefault()
    const body = {}
    for (const [key, , type] of definitions[editor.resource]) {
      if (editor.id && editor.resource === 'supplier-parts' && !['price', 'leadTimeDays', 'preferred', 'supplierPartNumber'].includes(key)) continue
      const value = editor.values[key]
      body[key] = ['number', 'decimal'].includes(type) ? Number(value) : typeof value === 'string' ? value.trim() : value
    }
    const path = '/api/' + editor.resource + (editor.id ? '/' + encodeURIComponent(editor.id) : '')
    if (await mutate(path, editor.id ? 'PATCH' : 'POST', body, 'Record saved.')) setEditor(null)
  }
  async function archive(record) {
    const restoring = !active(record)
    if (!window.confirm(`${restoring ? 'Restore' : 'Archive'} this record? Its history will be retained.`)) return
    const path = '/api/' + tab + '/' + encodeURIComponent(record._id)
    const link = tab === 'supplier-parts'
    await mutate(path + (!link && restoring ? '/restore' : ''), link || restoring ? 'PATCH' : 'DELETE', link ? { active: restoring } : undefined, restoring ? 'Record restored.' : 'Record archived.')
  }
  async function saveStock(event) {
    event.preventDefault()
    const quantity = Number(stock.quantity)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) { setError('Enter a positive whole-number quantity.'); return }
    if (!window.confirm(`Record ${stock.type} movement of ${quantity} units? If the connection fails, check stock history before retrying.`)) return
    const requestId = stock.requestId || window.crypto.randomUUID()
    setStock(old => ({ ...old, requestId }))
    if (await mutate('/api/inventory-transactions', 'POST', { part: stock.part, type: stock.type, quantity, reason: stock.reason.trim(), notes: stock.notes.trim(), requestId, workOrder: stock.type === 'OUT' ? stock.workOrder || null : null }, 'Stock transaction recorded.')) setStock(null)
  }
  async function loadPrices(record) {
    setBusy(true); setError('')
    try {
      const entries = await apiRequest(token, `/api/supplier-parts/${encodeURIComponent(record._id)}/price-history`, { onSessionExpired })
      setPriceHistory({ id: record._id, entries })
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <div className="im-view">
    <section className="im-panel">
      <h3>Inventory & suppliers</h3>
      <p>Stock movements are retained as a permanent ledger. Archive records instead of deleting their history.</p>
      <div className="im-tabs">{Object.entries(labels).map(([key, label]) => <button type="button" key={key} disabled={busy} aria-pressed={tab === key} onClick={() => { setTab(key); setEditor(null); setStock(null); setPriceHistory(null); setQuery(''); setError('') }}>{label}</button>)}</div>
      <div className="im-actions">
        <label>Search <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search current records" /></label>
        {canManage && tab !== 'transactions' && <button type="button" disabled={busy || !data} onClick={() => openEditor(null)}>+ Add {tab === 'parts' ? 'part' : tab === 'suppliers' ? 'supplier' : 'supplier price'}</button>}
        <button type="button" disabled={busy} onClick={refresh}>Refresh inventory</button>
      </div>
      {directory.error && <p role="alert">{directory.error}</p>}
      {!ready && <p role="status">Loading inventory…</p>}
      {ready && result.error && <p role="alert">{result.error}</p>}
      {error && <p className="im-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
    {editor && canManage && <form className="im-panel im-form" onSubmit={save}>
      <h3>{editor.id ? 'Edit' : 'Add'} {labels[editor.resource]}</h3>
      {definitions[editor.resource].map(([key, label, type, required]) => {
        const value = editor.values[key]
        const update = event => setEditor(previous => ({ ...previous, values: { ...previous.values, [key]: type === 'checkbox' ? event.target.checked : event.target.value } }))
        return <label key={key}>{label}
          {['supplier', 'part'].includes(type) ? <select required value={value} onChange={update} disabled={busy || Boolean(editor.id)}><option value="">Select {type}</option>{(type === 'part' ? parts : suppliers).filter(record => active(record) || record._id === value).map(record => <option key={record._id} value={record._id}>{record.name}{record.partNumber ? ' — ' + record.partNumber : ''}</option>)}</select> : type === 'checkbox' ? <input type="checkbox" checked={value} onChange={update} disabled={busy} /> : <input type={type === 'decimal' ? 'number' : type} min={['number', 'decimal'].includes(type) ? 0 : undefined} step={type === 'decimal' ? '0.0001' : undefined} maxLength={key === 'supplierPartNumber' ? 200 : type === 'text' ? 500 : undefined} required={required} value={value} onChange={update} disabled={busy} />}
        </label>
      })}
      <div className="im-actions"><button type="submit" disabled={busy}>Save</button><button type="button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button></div>
    </form>}
    {stock && <form className="im-panel im-form" onSubmit={saveStock}>
      <h3>Stock movement — {names.get(stock.part)}</h3>
      <label>Movement<select disabled={busy || Boolean(stock.requestId)} value={stock.type} onChange={event => setStock({ ...stock, type: event.target.value })}><option value="IN">Receive stock</option><option value="OUT">Issue stock</option></select></label>
      <label>Quantity<input type="number" min="1" step="1" required disabled={busy || Boolean(stock.requestId)} value={stock.quantity} onChange={event => setStock({ ...stock, quantity: event.target.value })} /></label>
      <label>Reason<input required maxLength={200} disabled={busy || Boolean(stock.requestId)} value={stock.reason} onChange={event => setStock({ ...stock, reason: event.target.value })} /></label>
      {stock.type === 'OUT' && <label>Work order (optional)<select disabled={busy || Boolean(stock.requestId)} value={stock.workOrder || ''} onChange={event => setStock({ ...stock, workOrder: event.target.value })}><option value="">General stock issue</option>{workOrders.filter(order => order.status !== 'completed' && (canManage || String(order.assignedTo || '') === directory.session?.id || (!order.assignedTo && String(order.createdBy) === directory.session?.id))).map(order => <option key={order._id} value={order._id}>{order.title}</option>)}</select></label>}
      <label>Notes<textarea maxLength={1000} disabled={busy || Boolean(stock.requestId)} value={stock.notes} onChange={event => setStock({ ...stock, notes: event.target.value })} /></label>
      <div className="im-actions"><button type="submit" disabled={busy}>Record transaction</button><button type="button" disabled={busy} onClick={() => { if (!stock.requestId || window.confirm('Check stock history before creating a new transaction. Close this request?')) setStock(null) }}>Cancel</button></div>
    </form>}
    {priceHistory && <section className="im-panel"><h3>Supplier price history</h3><button type="button" onClick={() => setPriceHistory(null)}>Close</button>{priceHistory.entries.length === 0 ? <p>No recorded changes.</p> : <ul>{priceHistory.entries.map(entry => <li key={entry._id}>{date(entry.createdAt)}: {entry.oldPrice} → {entry.newPrice}</li>)}</ul>}</section>}
    {data && <section className="im-panel"><h3>{labels[tab]} ({matches.length})</h3>{matches.length === 0 && <p>No matching records.</p>}
      <div className="im-records">{matches.map(record => <article key={record._id} className="im-record">
        {tab === 'parts' && <><strong>{record.name} — {record.partNumber}</strong><p>{record.manufacturer} · {record.category}</p><p>On hand: {balances.get(String(record._id)) ?? 0} {record.unitOfMeasure} · Reorder at: {record.reorderPoint ?? 0}</p>{active(record) && (balances.get(String(record._id)) ?? 0) <= (record.reorderPoint ?? 0) && <p className="im-warning">At or below reorder point</p>}</>}
        {tab === 'suppliers' && <><strong>{record.name}</strong><p>{[record.contactName, record.email, record.phone, record.website].filter(Boolean).join(' · ') || 'No contact details'}</p></>}
        {tab === 'supplier-parts' && <><strong>{record.part?.name} — {record.supplier?.name}</strong><p>Price: {record.price} · Lead time: {record.leadTimeDays} days{record.preferred ? ' · Preferred' : ''}</p></>}
        {tab === 'transactions' && <><strong>{names.get(String(refId(record.part))) || 'Part unavailable'} · {record.type} {record.quantity}</strong><p>{record.reason} · {date(record.createdAt)}</p><p>{record.notes}</p>{record.workOrder && <p>Work order: {workOrders.find(order => order._id === refId(record.workOrder))?.title || refId(record.workOrder)}</p>}</>}
        {tab !== 'transactions' && <><p>{active(record) ? 'Active' : 'Archived'}</p><div className="im-actions">
          {canManage && active(record) && (tab !== 'supplier-parts' || (active(record.part) && active(record.supplier))) && <button type="button" disabled={busy} onClick={() => openEditor(record)}>Edit</button>}
          {(canArchive || (canManage && tab === 'supplier-parts')) && (tab !== 'supplier-parts' || (active(record.part) && active(record.supplier))) && <button type="button" disabled={busy} onClick={() => archive(record)}>{active(record) ? 'Archive' : 'Restore'}</button>}
          {tab === 'parts' && directory.session && active(record) && <button type="button" disabled={busy} onClick={() => { setEditor(null); setStock({ part: record._id, type: 'IN', quantity: '1', reason: '', notes: '' }); setError('') }}>Stock IN / OUT</button>}
          {tab === 'supplier-parts' && <button type="button" disabled={busy} onClick={() => loadPrices(record)}>Price history</button>}
        </div></>}
      </article>)}</div>
    </section>}
  </div>
}
