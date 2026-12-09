import { useEffect, useState } from 'react'

const statuses = {
  open: 'Open',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  completed: 'Completed',
}

const priorities = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
}

function readableDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleString()
}

export default function WorkOrderManagement({
  token,
  machines,
  workOrders,
  onDataChanged,
  onSessionExpired,
}) {
  const [selection, setSelection] = useState(null)

  const selectedMachine =
    selection?.token === token
      ? selection.machine
      : null
  const machineId = selectedMachine ? String(selectedMachine._id) : ''
  const [machineRequest, setMachineRequest] = useState({
    query: '',
    cursor: null,
    generation: 0,
  })
  const [machinePage, setMachinePage] = useState(null)
  const [machineSearch, setMachineSearch] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState('medium')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [completionId, setCompletionId] = useState(null)
  const [resolution, setResolution] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const machineNames = new Map(
    machines.map((machine) => [String(machine._id), machine.name])
  )

  const searchEnabled = machines.length > 20
  const hasMachines = machines.length > 0

  const matchingPage =
    machinePage?.token === token &&
    machinePage?.request.query === machineRequest.query &&
    machinePage?.request.generation === machineRequest.generation
      ? machinePage
      : null

  const machineMatches = matchingPage?.items || []
  const machineLoading =
    hasMachines && matchingPage?.request !== machineRequest

  const machinePageError =
    machineLoading ? '' : matchingPage?.error || ''

  const machineOptions = selectedMachine &&
    !machineMatches.some(
      machine => String(machine._id) === machineId
    )
    ? [selectedMachine, ...machineMatches]
    : machineMatches

  function updateMachineSearch(value) {
    setMachineSearch(value)

    const query = value.trim()

    setMachineRequest(previous =>
      previous.query === query
        ? previous
        : {
            query,
            cursor: null,
            generation: previous.generation + 1,
          }
    )
  }

  const [machineGroups, setMachineGroups] = useState(null)

  const groupLookup = new Map(
    (machineGroups?.token === token
      ? machineGroups.items
      : []
    ).map(group => [String(group._id), group.name])
  )

  function machineLabel(machine) {
    const group = machine.groupId
      ? groupLookup.get(String(machine.groupId)) ||
        'Area ID: ' + String(machine.groupId)
      : 'Unassigned'

    return machine.name +
      ' — ' + group +
      ' — ID: ' + String(machine._id)
  }

  useEffect(() => {
    const controller = new AbortController()

    async function loadGroups() {
      try {
        const response = await fetch(
          '/api/equipment-groups',
          {
            headers: {
              Authorization: 'Bearer ' + token,
            },
            signal: controller.signal,
          }
        )

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onSessionExpired()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load equipment groups')
        }

        const data = await response.json()

        if (!Array.isArray(data)) {
          throw new Error('Invalid equipment group response')
        }

        if (controller.signal.aborted) return

        setMachineGroups({
          token,
          items: data,
        })
      } catch {
        if (controller.signal.aborted) return

        setMachineGroups({
          token,
          items: [],
        })
      }
    }

    loadGroups()

    return () => controller.abort()
  }, [token, onSessionExpired])

  useEffect(() => {
    if (!hasMachines) return

    const controller = new AbortController()

    async function loadMachines() {
      try {
        const params = new URLSearchParams({
          q: machineRequest.query,
          limit: '25',
        })

        if (machineRequest.cursor) {
          params.set('cursor', machineRequest.cursor)
        }

        const response = await fetch(
          '/api/machines/search?' + params.toString(),
          {
            headers: {
              Authorization: 'Bearer ' + token,
            },
            signal: controller.signal,
          }
        )

        const data = await response.json().catch(() => null)

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onSessionExpired()
          return
        }

        if (!response.ok) {
          throw new Error(
            data?.message || 'Unable to search machines'
          )
        }

        if (
          !Array.isArray(data?.items) ||
          typeof data.hasMore !== 'boolean' ||
          (data.hasMore && typeof data.nextCursor !== 'string')
        ) {
          throw new Error('Invalid machine search response')
        }

        setMachinePage(previous => {
          const append =
            machineRequest.cursor &&
            previous?.token === token &&
            previous?.request.query === machineRequest.query &&
            previous?.request.generation === machineRequest.generation

          const items = append
            ? [...previous.items, ...data.items]
            : data.items

          return {
            token,
            request: machineRequest,
            items: [...new Map(
              items.map(machine => [
                String(machine._id), machine
              ])
            ).values()],
            nextCursor: data.hasMore ? data.nextCursor : null,
            error: '',
          }
        })
      } catch (error) {
        if (controller.signal.aborted) return

        setMachinePage(previous => {
          const preserve =
            machineRequest.cursor &&
            previous?.token === token &&
            previous?.request.query === machineRequest.query &&
            previous?.request.generation === machineRequest.generation

          return {
            token,
            request: machineRequest,
            items: preserve ? previous.items : [],
            nextCursor: preserve ? previous.nextCursor : null,
            error: error.message || 'Machine search failed',
          }
        })
      }
    }

    const timer = setTimeout(
      loadMachines,
      machineRequest.cursor ? 0 : 300
    )

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [machineRequest, token, hasMachines, onSessionExpired])

  const visibleOrders = [...workOrders]
    .filter((order) => {
      const linkedId = typeof order.machine === 'string'
        ? order.machine
        : order.machine?._id
      const haystack = `${order.title || ''} ${order.description || ''} ${machineNames.get(String(linkedId)) || ''}`.toLowerCase()
      return (
        (statusFilter === 'all' || order.status === statusFilter) &&
        (priorityFilter === 'all' || order.priority === priorityFilter) &&
        haystack.includes(search.trim().toLowerCase())
      )
    })
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))

  async function submitRequest(path, method, payload) {
    const response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
    const data = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session has expired. Sign in again.')
    }
    if (!response.ok) {
      throw new Error(data.message || `Work order request failed (${response.status})`)
    }
    return data
  }

  async function handleCreate(event) {
    event.preventDefault()
    setError('')
    setSuccess('')

    if (!machineId || title.trim().length < 3 || !description.trim()) {
      setError('Choose a machine and enter a title and description.')
      return
    }

    setBusy(true)
    try {
      await submitRequest('/api/work-orders', 'POST', {
        machine: machineId,
        title: title.trim(),
        description: description.trim(),
        priority,
      })
      setTitle('')
      setDescription('')
      setSuccess('Work order created. Your dashboard is refreshing.')
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create work order.')
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(orderId, nextStatus, notes) {
    setError('')
    setSuccess('')
    setBusy(true)
    try {
      const payload = { status: nextStatus }
      if (nextStatus === 'completed') {
        if (!notes?.trim()) {
          throw new Error('A resolution note is required to complete a work order.')
        }
        payload.resolution = notes.trim()
      }
      await submitRequest(`/api/work-orders/${encodeURIComponent(orderId)}`, 'PATCH', payload)
      setCompletionId(null)
      setResolution('')
      setSuccess('Work order updated. Your dashboard is refreshing.')
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update work order.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="wo-page">
      <section className="wo-panel">
        <h3>Create a work order</h3>
        <p className="wo-hint">Report a maintenance issue for an existing company machine. All changes are saved to MongoDB.</p>
        {machines.length === 0 ? (
          <p className="wo-empty">Create a machine in the Machines section before reporting maintenance.</p>
        ) : (
          <form className="wo-form" onSubmit={handleCreate}>
            {searchEnabled && (
              <div>
                <label htmlFor="wo-machine-search">Search machines</label>
                <input
                  id="wo-machine-search"
                  type="search"
                  value={machineSearch}
                  onChange={(event) => updateMachineSearch(event.target.value)}
                  placeholder="Name prefix or complete machine ID"
                  maxLength={80}
                  autoComplete="off"
                />
                {machineSearch && (
                  <button type="button" onClick={() => updateMachineSearch('')}>
                    Clear search
                  </button>
                )}
                <p className="wo-hint" role="status">
                  Showing {machineMatches.length} matching machines loaded.
                  {matchingPage?.nextCursor ? ' More available.' : ''}
                </p>
              </div>
            )}
            <label htmlFor="wo-machine">Machine</label>
            <select id="wo-machine" value={machineId} onChange={(event) => {
              const machine = machineOptions.find(
                item => String(item._id) === event.target.value
              )

              setSelection(
                machine ? { token, machine } : null
              )
            }} required>
              <option value="">Select a machine</option>
              {machineOptions.map((machine) => (
                <option key={machine._id} value={machine._id}>{machineLabel(machine)}</option>
              ))}
            </select>

            {machineLoading && (
              <p className="wo-hint" role="status">
                Loading machines...
              </p>
            )}

            {!machineLoading && machinePageError && (
              <div>
                <p className="wo-error" role="alert">
                  {machinePageError}
                </p>
                <button type="button" onClick={() =>
                  setMachineRequest(previous => ({ ...previous }))
                }>
                  Retry search
                </button>
              </div>
            )}

            {!machineLoading && !machinePageError &&
              machineMatches.length === 0 && (
                <p className="wo-hint">No matching machines found.</p>
              )}

            {matchingPage?.nextCursor && !machinePageError && (
              <button
                type="button"
                disabled={machineLoading}
                onClick={() => setMachineRequest({
                  query: machineRequest.query,
                  cursor: matchingPage.nextCursor,
                  generation: machineRequest.generation,
                })}
              >
                Load More Machines
              </button>
            )}

            <label htmlFor="wo-title">Problem / work order title</label>
            <input id="wo-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} minLength={3} placeholder="Example: Conveyor belt tracking issue" required />

            <label htmlFor="wo-description">Description</label>
            <textarea id="wo-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={3} placeholder="Describe observed symptoms and relevant conditions. Do not include sensitive workplace data." required />

            <label htmlFor="wo-priority">Priority</label>
            <select id="wo-priority" value={priority} onChange={(event) => setPriority(event.target.value)}>
              {Object.entries(priorities).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <button className="wo-primary" type="submit" disabled={busy}>
              {busy ? 'Saving...' : 'Create Work Order'}
            </button>
          </form>
        )}
      </section>

      <section className="wo-panel">
        <div className="wo-header">
          <h3>Company work orders ({workOrders.length})</h3>
          <span className="wo-hint">Use Refresh above to reload</span>
        </div>
        {error && <p className="wo-error" role="alert">{error}</p>}
        {success && <p className="wo-success" role="status">{success}</p>}

        <div className="wo-filters">
          <div>
            <label htmlFor="wo-search">Search</label>
            <input id="wo-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Title, description, or machine" />
          </div>
          <div>
            <label htmlFor="wo-status-filter">Status</label>
            <select id="wo-status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              {Object.entries(statuses).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="wo-priority-filter">Priority</label>
            <select id="wo-priority-filter" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
              <option value="all">All priorities</option>
              {Object.entries(priorities).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {visibleOrders.length === 0 ? (
          <p className="wo-empty">No work orders match these filters.</p>
        ) : (
          <ul className="wo-orders">
            {visibleOrders.map((order) => {
              const linkedId = typeof order.machine === 'string' ? order.machine : order.machine?._id
              const isCompleted = order.status === 'completed'
              return (
                <li className="wo-order" key={order._id}>
                  <div className="wo-order-heading">
                    <strong>{order.title}</strong>
                    <span className={`wo-status wo-status-${order.status}`}>
                      {statuses[order.status] || order.status}
                    </span>
                  </div>
                  <p className="wo-meta">
                    {machineNames.get(String(linkedId)) || 'Machine unavailable'}
                    {' · '}{readableDate(order.createdAt)}
                    {' · '}Priority: {priorities[order.priority] || order.priority}
                  </p>
                  <p className="wo-description">{order.description}</p>
                  {isCompleted && (
                    <div className="wo-resolution">
                      <strong>Resolution:</strong> {order.resolution || 'No resolution recorded'}
                      <p className="wo-meta">Completed: {readableDate(order.completedAt)}</p>
                    </div>
                  )}
                  {!isCompleted && (
                    <div className="wo-actions">
                      {['open', 'on_hold'].includes(order.status) && (
                        <button type="button" disabled={busy} onClick={() => changeStatus(order._id, 'in_progress')}>
                          Start / Resume
                        </button>
                      )}
                      {['open', 'in_progress'].includes(order.status) && (
                        <button type="button" disabled={busy} onClick={() => changeStatus(order._id, 'on_hold')}>
                          Put On Hold
                        </button>
                      )}
                      <button type="button" disabled={busy} onClick={() => {
                        setCompletionId(order._id)
                        setResolution('')
                        setError('')
                      }}>
                        Complete
                      </button>
                    </div>
                  )}
                  {!isCompleted && completionId === order._id && (
                    <form className="wo-complete-form" onSubmit={(event) => {
                      event.preventDefault()
                      changeStatus(order._id, 'completed', resolution)
                    }}>
                      <label htmlFor={`resolution-${order._id}`}>Resolution / repair notes (required)</label>
                      <textarea id={`resolution-${order._id}`} value={resolution} onChange={(event) => setResolution(event.target.value)} rows={3} maxLength={2000} required placeholder="Describe work performed and verification. Do not enter confidential details." />
                      <div className="wo-actions">
                        <button className="wo-primary" type="submit" disabled={busy || !resolution.trim()}>Confirm Completion</button>
                        <button type="button" disabled={busy} onClick={() => { setCompletionId(null); setResolution('') }}>Cancel</button>
                      </div>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
