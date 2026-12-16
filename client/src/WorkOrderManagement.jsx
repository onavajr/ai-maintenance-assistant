import { useEffect, useState } from 'react'
import { useCompanyDirectory, useEquipmentTargets } from './releaseHooks'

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
  const directory = useCompanyDirectory(token, onSessionExpired)
  const canManage = ['admin', 'manager'].includes(directory.session?.role)
  const targets = useEquipmentTargets(token, machineId, onSessionExpired)
  const [targetSelection, setTargetSelection] = useState(null)
  const equipmentNode = targetSelection?.machineId === machineId ? targetSelection.id : ''
  const [assignee, setAssignee] = useState('')
  const [editOrder, setEditOrder] = useState(null)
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

  const [woAreaState, setWoAreaState] = useState({
    token: null,
    value: 'all',
  })

  const [woAreaQuery, setWoAreaQuery] = useState('')
  const [woAreaLimit, setWoAreaLimit] = useState(25)
  const [woExpandedAreaIds, setWoExpandedAreaIds] = useState({
    token: null,
    ids: [],
  })

  const woAreaScope = woAreaState.token === token
    ? woAreaState.value
    : 'all'

  const woAreaRecords = machineGroups?.token === token
    ? machineGroups.items
    : []

  const woAreaById = new Map(
    woAreaRecords.map(group => [String(group._id), group])
  )

  // Build the complete path of each area.

  function woAreaPath(id) {
    const names = []
    const visited = new Set()
    let currentId = id ? String(id) : ''

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId)

      const group = woAreaById.get(currentId)

      if (!group) {
        names.unshift('Unknown area')
        break
      }

      names.unshift(group.name)

      currentId = group.parentId
        ? String(group.parentId)
        : ''
    }

    return names.join(' / ')
  }

  const groupLookup = new Map(
    woAreaRecords.map(group => [
      String(group._id),
      woAreaPath(group._id),
    ])
  )

  const expandedAreas = new Set(
    woExpandedAreaIds.token === token
      ? woExpandedAreaIds.ids
      : []
  )

  const areaChildren = new Map()
  const areaRows = []
  const visitedAreas = new Set()

  for (const group of woAreaRecords) {
    const parent = String(group.parentId || '')
    const parentKey = woAreaById.has(parent) ? parent : ''

    if (!areaChildren.has(parentKey)) {
      areaChildren.set(parentKey, [])
    }

    areaChildren.get(parentKey).push(group)
  }

  for (const children of areaChildren.values()) {
    children.sort((a, b) => a.name.localeCompare(b.name))
  }

  function visitArea(group, depth, visible) {
    const id = String(group._id)

    if (visitedAreas.has(id)) return
    visitedAreas.add(id)

    const children = areaChildren.get(id) || []
    const expanded = expandedAreas.has(id)

    if (visible) {
      areaRows.push({
        group,
        id,
        depth,
        expanded,
        hasChildren: children.length > 0,
      })
    }

    for (const child of children) {
      visitArea(child, depth + 1, visible && expanded)
    }
  }

  for (const group of areaChildren.get('') || []) {
    visitArea(group, 0, true)
  }

  // Keep legacy disconnected records accessible.

  for (const group of woAreaRecords) {
    if (!visitedAreas.has(String(group._id))) {
      visitArea(group, 0, true)
    }
  }

  function toggleWorkOrderArea(id) {
    setWoExpandedAreaIds(previous => {
      const ids = new Set(
        previous.token === token ? previous.ids : []
      )

      if (ids.has(id)) {
        ids.delete(id)
      } else {
        ids.add(id)
      }

      return { token, ids: [...ids] }
    })
  }

  function chooseTreeArea(event, id) {
    const dropdown = event.currentTarget.closest('details')

    changeWorkOrderArea(id)

    if (dropdown) {
      dropdown.open = false
      dropdown.querySelector('summary')?.focus()
    }
  }

  const selectedAreaLabel =
    woAreaScope === 'all'
      ? 'All production lines and areas'
      : woAreaScope === 'unassigned'
        ? 'Unassigned tools'
        : woAreaPath(woAreaScope)

  // Include machines belonging to any descendant area.

  function woBelongsToArea(machine, areaId) {
    if (areaId === 'all') return true

    if (areaId === 'unassigned') {
      return !machine.groupId
    }

    if (!woAreaById.has(areaId)) return false

    let currentId = machine.groupId
      ? String(machine.groupId)
      : ''

    const visited = new Set()

    while (currentId && !visited.has(currentId)) {
      if (currentId === areaId) return true

      visited.add(currentId)

      const parentId = woAreaById.get(currentId)?.parentId

      currentId = parentId ? String(parentId) : ''
    }

    return false
  }

  // Preserve the complete machine list for historical work orders.
  // Only active machines are eligible for new work orders.

  const woActiveMachines = machines.filter(
    machine => !machine.archivedAt
  )

  const woActiveIds = new Set(
    woActiveMachines.map(machine => String(machine._id))
  )

  const woAvailableMachines = woActiveMachines.filter(
    machine => woBelongsToArea(machine, woAreaScope)
  )

  const woAllowedIds = new Set(
    woAvailableMachines.map(machine => String(machine._id))
  )

  const woSearchTerm = woAreaQuery.trim().toLowerCase()

  const woScopedMatches = woAvailableMachines
    .filter(machine =>
      !woSearchTerm ||
      machine.name.toLowerCase().startsWith(woSearchTerm) ||
      String(machine._id).toLowerCase() === woSearchTerm
    )
    .sort((a, b) => a.name.localeCompare(b.name))

  const woScopedOptions = woScopedMatches.slice(0, woAreaLimit)

  // Keep a selected tool visible during searches.

  const woSelectedTool = woAvailableMachines.find(
    machine => String(machine._id) === String(machineId)
  )

  if (
    woSelectedTool &&
    !woScopedOptions.some(
      machine => String(machine._id) === String(woSelectedTool._id)
    )
  ) {
    woScopedOptions.unshift(woSelectedTool)
  }

  function changeWorkOrderArea(value) {
    setWoAreaState({ token, value })
    setWoAreaQuery('')
    setWoAreaLimit(25)
    setSelection(null)
  }

  function machineLabel(machine) {
    const group = machine.groupId
      ? groupLookup.get(String(machine.groupId)) ||
        'Area ID: ' + String(machine.groupId)
      : 'Unassigned'

    return machine.name + ' — ' + group +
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

        if (!Array.isArray(data?.groups)) {
          throw new Error('Invalid equipment group response')
        }

        if (controller.signal.aborted) return

        setMachineGroups({
          token,
          items: data.groups,
        })
      } catch {
        if (controller.signal.aborted) return

        setMachineGroups({
          token,
          items: [],
          error: 'Unable to load production lines and areas.',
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

    if (!machineId || !woAllowedIds.has(String(machineId))) {
      setError('Select an active tool in the chosen equipment area.')
      return
    }

    if (!machineId || title.trim().length < 3 || !description.trim()) {
      setError('Choose a machine and enter a title and description.')
      return
    }

    if (equipmentNode && !targets.items.some(node => node.id === equipmentNode)) {
      setError('Select an available equipment target again.')
      return
    }
    setBusy(true)
    try {
      await submitRequest('/api/work-orders', 'POST', {
        machine: machineId,
        equipmentNode: equipmentNode || null,
        ...(canManage && assignee ? { assignedTo: assignee } : {}),
        title: title.trim(),
        description: description.trim(),
        priority,
      })
      setTitle('')
      setDescription('')
      setAssignee('')
      setTargetSelection(null)
      setSuccess('Work order created. Your dashboard is refreshing.')
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create work order.')
    } finally {
      setBusy(false)
    }
  }

  async function saveOrderDetails(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      const { id, ...details } = editOrder
      await submitRequest(`/api/work-orders/${encodeURIComponent(id)}/details`, 'PATCH', { ...details, assignedTo: details.assignedTo || null })
      setEditOrder(null)
      setSuccess('Work order details updated.')
      onDataChanged()
    } catch (err) {
      setError(err.message)
    } finally { setBusy(false) }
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
        {woActiveMachines.length === 0 ? (
          <p className="wo-empty">Create or restore an active machine before reporting maintenance.</p>
        ) : (
          <form className="wo-form" onSubmit={handleCreate}>
            <div
              id="wo-equipment-area-label"
              className="wo-tree-label"
            >
              Production Line / Area
            </div>

            <details
              className="wo-area-tree"
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.currentTarget.open = false
                  event.currentTarget.querySelector('summary')?.focus()
                }
              }}
            >
              <summary aria-labelledby="wo-equipment-area-label wo-selected-area">
                <span id="wo-selected-area">
                  {selectedAreaLabel}
                </span>
                <span className="wo-tree-chevron" aria-hidden="true">
                  ▾
                </span>
              </summary>

              <div className="wo-tree-options">

                <button
                  type="button"
                  className="wo-tree-choice"
                  aria-pressed={woAreaScope === 'all'}
                  disabled={busy}
                  onClick={event => chooseTreeArea(event, 'all')}
                >
                  All production lines and areas
                </button>

                <button
                  type="button"
                  className="wo-tree-choice"
                  aria-pressed={woAreaScope === 'unassigned'}
                  disabled={busy}
                  onClick={event => chooseTreeArea(event, 'unassigned')}
                >
                  Unassigned tools
                </button>

                <div className="wo-tree-divider" />

                {areaRows.map(({
                  group,
                  id,
                  depth,
                  expanded,
                  hasChildren,
                }) => (
                  <div
                    key={id}
                    className="wo-tree-row"
                    style={{
                      paddingInlineStart:
                        Math.min(depth, 5) * 12,
                    }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        className="wo-tree-toggle"
                        aria-expanded={expanded}
                        aria-label={
                          (expanded ? 'Collapse ' : 'Expand ') +
                          group.name
                        }
                        onClick={() => toggleWorkOrderArea(id)}
                      >
                        {expanded ? '▾' : '▸'}
                      </button>
                    ) : (
                      <span aria-hidden="true" />
                    )}

                    <button
                      type="button"
                      className="wo-tree-choice"
                      aria-pressed={woAreaScope === id}
                      disabled={busy}
                      onClick={event => chooseTreeArea(event, id)}
                    >
                      {group.name}
                    </button>
                  </div>
                ))}

                {woAreaRecords.length === 0 && (
                  <p className="wo-hint">
                    No production lines or areas available.
                  </p>
                )}

              </div>
            </details>

            {machineGroups?.token !== token && (
              <p className="wo-hint" role="status">
                Loading production lines and areas...
              </p>
            )}

            {machineGroups?.token === token &&
              machineGroups.error && (
                <p className="wo-error" role="alert">
                  {machineGroups.error}
                </p>
            )}

            {woAreaScope === 'all' ? (
              <>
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
            <label htmlFor="wo-machine">Tool / Machine</label>
            <select id="wo-machine" value={machineId} onChange={(event) => {
              const machine = machineOptions.find(
                item => String(item._id) === event.target.value
              )

              setSelection(
                machine ? { token, machine } : null
              )
            }} required>
              <option value="">Select a tool</option>
              {machineOptions.filter(machine =>
                woActiveIds.has(String(machine._id))
              ).map((machine) => (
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

              </>
            ) : (
              <>
                <label htmlFor="wo-area-tool-search">
                  Search tools in selected area
                </label>

                <input
                  id="wo-area-tool-search"
                  type="search"
                  value={woAreaQuery}
                  maxLength={160}
                  disabled={busy}
                  placeholder="Tool name or complete machine ID"
                  onChange={event => {
                    setWoAreaQuery(event.target.value)
                    setWoAreaLimit(25)
                  }}
                  style={{ width: '100%', minWidth: 0 }}
                />

                <label htmlFor="wo-area-tool">
                  Tool / Machine
                </label>

                <select
                  id="wo-area-tool"
                  value={machineId}
                  disabled={busy || woScopedOptions.length === 0}
                  required
                  onChange={event => {
                    const machine = woScopedOptions.find(
                      item => String(item._id) === event.target.value
                    )

                    setSelection(
                      machine ? { token, machine } : null
                    )
                  }}
                  style={{ width: '100%', minWidth: 0, maxWidth: '100%' }}
                >
                  <option value="">Select a tool</option>

                  {woScopedOptions.map(machine => (
                    <option key={machine._id} value={machine._id}>
                      {machineLabel(machine)}
                    </option>
                  ))}
                </select>

                <p className="wo-hint" role="status">
                  {woAvailableMachines.length} active tools in this area.
                  {' '}
                  Showing {Math.min(woAreaLimit, woScopedMatches.length)}
                  {' of '}{woScopedMatches.length} matching tools.
                </p>

                {woScopedMatches.length === 0 && (
                  <p className="wo-hint">
                    No matching active tools in this area.
                  </p>
                )}

                {woScopedMatches.length > woAreaLimit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setWoAreaLimit(previous => previous + 25)
                    }
                  >
                    Load More Tools
                  </button>
                )}
              </>
            )}

            {woSelectedTool && (
              <p
                className="wo-hint"
                style={{ overflowWrap: 'anywhere' }}
              >
                Equipment location: {' '}
                {woSelectedTool.groupId
                  ? woAreaPath(woSelectedTool.groupId)
                  : 'Unassigned'}
                {' / '}{woSelectedTool.name}
              </p>
            )}

            {machineId && <>
              <label htmlFor="wo-equipment-node">Exact equipment (optional)</label>
              <select id="wo-equipment-node" value={equipmentNode} disabled={busy || targets.loading || Boolean(targets.error)} onChange={event => setTargetSelection({ machineId, id: event.target.value })}>
                <option value="">Entire tool / machine</option>
                {targets.items.map(node => <option key={node.id} value={node.id}>{node.label}</option>)}
              </select>
              {targets.loading && <p className="wo-hint">Loading equipment hierarchy…</p>}
              {targets.error && <p className="wo-hint" role="alert">{targets.error} — machine-level work orders remain available.</p>}
            </>}
            {canManage && <>
              <label htmlFor="wo-assignee">Assign employee (optional)</label>
              <select id="wo-assignee" value={assignee} onChange={event => setAssignee(event.target.value)} disabled={busy || Boolean(directory.error)}>
                <option value="">Unassigned</option>
                {directory.employees.map(person => <option key={person._id} value={person._id}>{person.name} ({person.role})</option>)}
              </select>
            </>}
            {directory.error && <p role="alert" className="wo-hint">{directory.error}</p>}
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
            <button
              className="wo-primary"
              type="submit"
              disabled={busy || !woAllowedIds.has(String(machineId))}
            >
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
              const canUpdate = canManage || (directory.session && (String(order.assignedTo || '') === directory.session.id || (!order.assignedTo && String(order.createdBy) === directory.session.id)))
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
                  {order.equipmentPath?.length > 0 && <p className="wo-meta">Equipment at creation: {order.equipmentPath.join(' / ')}</p>}
                  {canManage && <p className="wo-meta">Assigned to: {order.assignedTo ? directory.employees.find(person => String(person._id) === String(order.assignedTo))?.name || 'Inactive or unavailable employee' : 'Unassigned'}</p>}
                  <p className="wo-description">{order.description}</p>
                  {!isCompleted && canManage && <div className="wo-actions"><button type="button" disabled={busy} onClick={() => setEditOrder({ id: order._id, title: order.title, description: order.description, priority: order.priority, assignedTo: order.assignedTo || '', expectedUpdatedAt: order.updatedAt })}>Edit details / assignment</button></div>}
                  {!isCompleted && canManage && editOrder?.id === order._id && <form className="wo-form" onSubmit={saveOrderDetails}>
                    <label>Title<input required minLength={3} maxLength={120} value={editOrder.title} onChange={event => setEditOrder({ ...editOrder, title: event.target.value })} /></label>
                    <label>Description<textarea required maxLength={2000} value={editOrder.description} onChange={event => setEditOrder({ ...editOrder, description: event.target.value })} /></label>
                    <label>Priority<select value={editOrder.priority} onChange={event => setEditOrder({ ...editOrder, priority: event.target.value })}>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    <label>Assigned employee<select value={editOrder.assignedTo} onChange={event => setEditOrder({ ...editOrder, assignedTo: event.target.value })}>
                      <option value="">Unassigned</option>
                      {editOrder.assignedTo && !directory.employees.some(person => person._id === editOrder.assignedTo) && <option value={editOrder.assignedTo}>Inactive employee — select a replacement</option>}
                      {directory.employees.map(person => <option key={person._id} value={person._id}>{person.name}</option>)}
                    </select></label>
                    <div className="wo-actions"><button type="submit" disabled={busy}>Save details</button><button type="button" disabled={busy} onClick={() => setEditOrder(null)}>Cancel</button></div>
                  </form>}

                  {isCompleted && (
                    <div className="wo-resolution">
                      <strong>Resolution:</strong> {order.resolution || 'No resolution recorded'}
                      <p className="wo-meta">Completed: {readableDate(order.completedAt)}</p>
                    </div>
                  )}
                  {!isCompleted && canUpdate && (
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
                  {!isCompleted && canUpdate && completionId === order._id && (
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
