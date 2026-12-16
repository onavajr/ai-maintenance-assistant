import { useEffect, useState } from 'react'
import './EquipmentNodes.css'

export function EquipmentIcon({ type }) {
  const paths = {
    line: ['M3 7h18l-3-4H6L3 7Z', 'M3 11h18', 'M3 15h18', 'M6 19h12'],
    cage: ['M4 4h16v16H4z', 'M9 4v16', 'M15 4v16'],
    area: ['M3 7h7l2 2h9v11H3z'],
    machine: ['M3 21V7h4v8l6-4v4l8-4v10H3Z', 'M7 18h2', 'M13 18h2', 'M17 18h2'],
    station: ['M4 4h16v16H4z', 'M8 8h8v8H8z', 'M2 8h2', 'M2 16h2', 'M20 8h2', 'M20 16h2'],
    component: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'm5 5 2 2', 'm17 17 2 2', 'm19 5-2 2', 'm7 17-2 2'],
    subcomponent: ['M12 3 21 8v8l-9 5-9-5V8l9-5Z', 'm3 8 9 5 9-5', 'M12 13v8'],
    right: ['m9 5 7 7-7 7'],
    down: ['m5 9 7 7 7-7'],
  }
  return (
    <svg className={'en-icon en-icon-' + type} viewBox="0 0 24 24"
      width="18" height="18" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {(paths[type] || paths.area).map(d => <path key={d} d={d} />)}
    </svg>
  )
}


const types = {
  station: 'Station',
  component: 'Component',
  subcomponent: 'Subcomponent',
}

const allowedParents = {
  station: ['machine'],
  component: ['machine', 'station'],
  subcomponent: ['component', 'subcomponent'],
}

function NodeManager({ machine, token, onSessionExpired, initialAdd = false, machineActions }) {
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const [name, setName] = useState('')
  const [kind, setKind] = useState('station')
  const [parentId, setParentId] = useState(initialAdd ? '' : null)
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [editKind, setEditKind] = useState('station')
  const [editParent, setEditParent] = useState('')
  const [expandedNodeIds, setExpandedNodeIds] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const endpoint = '/api/machines/' +
    encodeURIComponent(machine._id) + '/equipment-nodes'

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(endpoint, {
          headers: {
            Authorization: 'Bearer ' + token,
          },
          signal: controller.signal,
        })

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onSessionExpired()
          return
        }

        const data = await response.json()

        if (!response.ok || !Array.isArray(data.nodes)) {
          throw new Error(data.message || 'Unable to load equipment')
        }

        if (!controller.signal.aborted) {
          setResult({ revision, data, error: '' })
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setResult({ revision, data: null, error: err.message })
        }
      }
    }

    load()
    return () => controller.abort()
  }, [endpoint, token, revision, onSessionExpired])

  const ready = result?.revision === revision
  const data = ready ? result.data : null
  const nodes = data?.nodes || []
  const archived = Boolean(machine.archivedAt || data?.archived)
  const canManage = Boolean(data?.canManage && !archived)
  const canDelete = Boolean(data?.canDelete && canManage)

  const rows = []
  const children = new Map()
  const visited = new Set()

  for (const node of nodes) {
    const key = String(node.parentId || '')
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(node)
  }

  const stack = [...(children.get('') || [])]
    .reverse()
    .map(node => ({
      node, depth: 0, visible: true,
      active: !archived, path: '',
    }))

  while (stack.length) {
    const row = stack.pop()
    const id = String(row.node._id)

    if (visited.has(id)) continue
    visited.add(id)

    const nested = children.get(id) || []
    const expanded = expandedNodeIds.includes(id)
    const active = row.active && !row.node.archivedAt
    const label = row.path + row.node.name

    rows.push({
      ...row, active, label, expanded,
      ancestorsActive: row.active,
      hasChildren: nested.length > 0,
    })

    for (const node of [...nested].reverse()) {
      stack.push({
        node,
        depth: row.depth + 1,
        visible: row.visible && expanded,
        active,
        path: label + ' / ',
      })
    }
  }

  const parentRow = rows.find(row =>
    String(row.node._id) === parentId
  )

  const parentType = parentId === ''
    ? 'machine'
    : parentRow?.node.kind

  const allowedKinds = Object.keys(allowedParents)
    .filter(type => allowedParents[type].includes(parentType))

  const parentValid =
    parentId !== null &&
    allowedKinds.includes(kind) &&
    (parentId === '' || Boolean(parentRow?.active))

  function openAddEquipment(parent) {
    if (!canManage || busy) return

    const type = parent ? parent.kind : 'machine'

    const choices = Object.keys(allowedParents)
      .filter(value => allowedParents[value].includes(type))

    if (!choices.length) return

    setEditingId(null)
    setParentId(parent ? String(parent._id) : '')
    setKind(choices[0])
    setName('')
    setError('')
    setMessage('')
  }

  function cancelAddEquipment() {
    if (busy) return

    setParentId(null)
    setName('')
    setError('')
  }

  async function createNode(event) {
    event.preventDefault()

    if (busy || !canManage || !parentValid || !name.trim()) return

    setBusy(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: name.trim(),
          kind,
          parentId: parentId || null,
        }),
      })

      if (response.status === 401) {
        onSessionExpired()
        return
      }

      const created = await response.json()

      if (!response.ok) {
        throw new Error(created.message || 'Unable to add equipment')
      }

      if (parentId) {
        setExpandedNodeIds(previous =>
          previous.includes(parentId)
            ? previous
            : [...previous, parentId]
        )
      }

      setParentId(null)
      setName('')
      setMessage(created.name + ' added successfully.')
      setRevision(previous => previous + 1)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function startEditingNode(row) {
    if (!canManage || busy || !row.active) return

    setParentId(null)
    setEditingId(String(row.node._id))
    setEditName(row.node.name)
    setEditKind(row.node.kind)
    setEditParent(String(row.node.parentId || ''))
    setError('')
    setMessage('')
  }

  async function mutateNode(row, action) {
    if (!canManage || busy) return
    if (action === 'delete' && !canDelete) return
    if (action === 'rename' && !editName.trim()) return

    if (action === 'delete' && !window.confirm(
      'Permanently delete "' + row.node.name +
      '"? This cannot be undone.'
    )) return

    if (action === 'archive' && !window.confirm(
      'Archive "' + row.node.name +
      '" and make its descendants inactive?'
    )) return

    setBusy(true)
    setError('')
    setMessage('')
    setParentId(null)

    const method = action === 'delete'
      ? 'DELETE'
      : 'PATCH'

    const classification = action === 'rename' && canDelete
    const body = classification
      ? { name: editName.trim(), kind: editKind, parentId: editParent || null }
      : action === 'rename'
      ? { name: editName.trim() }
      : { archived: action === 'archive' }

    try {
      const response = await fetch(
        endpoint + '/' + encodeURIComponent(row.node._id) + (classification ? '/classification' : ''),
        {
          method,
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          ...(method === 'PATCH'
            ? { body: JSON.stringify(body) }
            : {}),
        }
      )

      if (response.status === 401) {
        onSessionExpired()
        return
      }

      const updated = await response.json()

      if (!response.ok) {
        throw new Error(
          updated.message || 'Unable to update equipment'
        )
      }

      setEditingId(null)
      setEditName('')
      setMessage('Equipment updated successfully.')
      setRevision(previous => previous + 1)

    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function renderAddForm() {
    if (!canManage || parentId === null) return null

    return (
      <form className="en-form en-inline-add"
        onSubmit={createNode}>

        <h4>
          Add to {parentRow?.node.name || machine.name}
        </h4>

        <label>
          Equipment name
          <input
            value={name}
            maxLength={100}
            placeholder="Enter equipment name"
            required
            disabled={busy}
            onChange={event => setName(event.target.value)}
          />
        </label>

        <label>
          Equipment type
          <select
            value={kind}
            disabled={busy}
            onChange={event => setKind(event.target.value)}
          >
            {allowedKinds.map(value => (
              <option key={value} value={value}>
                {types[value]}
              </option>
            ))}
          </select>
        </label>

        {error && (
          <p className="machine-error" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !parentValid || !name.trim()}
        >
          {busy ? 'Saving...' : 'Add ' + types[kind]}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={cancelAddEquipment}
        >
          Cancel
        </button>

      </form>
    )
  }

  return (
    <div className="en-tree">
      <div className="en-heading-actions en-clean-actions">
        <h4>{machine.name}</h4>

        {canManage && (
          <button
            type="button"
            className="en-quick-add"
            disabled={busy}
            aria-label={'Add equipment to ' + machine.name}
            onClick={() => openAddEquipment(null)}
          >
            + Add
          </button>
        )}
        {machineActions}
      </div>

      {parentId === '' && renderAddForm()}

      {archived && <p>Archived machine — read only.</p>}

      {!ready && <p role="status">Loading equipment...</p>}

      {ready && result?.error && (
        <>
          <p role="alert">{result.error}</p>
          <button type="button"
            onClick={() => setRevision(n => n + 1)}>
            Retry
          </button>
        </>
      )}

      {data && (
        <>
          <p>
            Stations: {rows.filter(r => r.active && r.node.kind === 'station').length}
            {' | '}
            Components: {rows.filter(r => r.active && r.node.kind === 'component').length}
            {' | '}
            Subcomponents: {rows.filter(r => r.active && r.node.kind === 'subcomponent').length}
          </p>

          {nodes.length === 0 && <p>No equipment added yet.</p>}

          <div className="en-list">
            {rows.filter(row => row.visible).map(row => {
              const id = String(row.node._id)

              return (
                <div key={id} className="en-row"
                  style={{ '--en-depth': Math.min(row.depth, 5) }}>
                  {row.hasChildren ? (
                    <button type="button"
                      className="en-toggle"
                      aria-expanded={row.expanded}
                      aria-label={(row.expanded ? 'Collapse ' : 'Expand ') + row.node.name}
                      onClick={() => setExpandedNodeIds(old =>
                        old.includes(id)
                          ? old.filter(value => value !== id)
                          : [...old, id]
                      )}>
                      <EquipmentIcon type={row.expanded ? 'down' : 'right'} />
                    </button>
                  ) : <span />}

                  <div className="en-node-heading">
                    <EquipmentIcon type={row.node.kind} />
                    <span className="en-clean-label">
                    <strong>{row.node.name}</strong>
                    <small>
                      {types[row.node.kind]}
                      {row.node.archivedAt
        ? ' — Archived'
        : !row.active ? ' — Inactive' : ''}
                    </small>
                    </span>
                  </div>

                  {canManage && (
                    <div className="en-row-actions">

                      {row.active && (
                        <>
                          <button type="button"
                            disabled={busy}
                            onClick={() => openAddEquipment(row.node)}>
                            + Add
                          </button>

                          <button type="button"
                            disabled={busy}
                            onClick={() => startEditingNode(row)}>
                            Edit
                          </button>

                          <button type="button"
                            disabled={busy}
                            onClick={() => mutateNode(row, 'archive')}>
                            Archive
                          </button>
                        </>
                      )}

                      {row.node.archivedAt &&
                        row.ancestorsActive && (
                          <button type="button"
                            disabled={busy}
                            onClick={() => mutateNode(row, 'restore')}>
                            Restore
                          </button>
                        )}

                      {canDelete && (
                        <button type="button"
                          className="en-delete-button"
                          disabled={busy || row.hasChildren}
                          title={row.hasChildren
                            ? 'Equipment contains children'
                            : 'Permanently delete equipment'}
                          onClick={() => mutateNode(row, 'delete')}>
                          Delete
                        </button>
                      )}

                      {canDelete && row.hasChildren && (
                        <small>Delete blocked: contains children.</small>
                      )}

                    </div>
                  )}

                  {editingId === id && canManage && row.active && (
                    <form
                      className="en-form en-inline-add"
                      onSubmit={event => {
                        event.preventDefault()
                        mutateNode(row, 'rename')
                      }}
                    >
                      <h4>Edit {row.node.name}</h4>

                      <label>
                        Equipment name
                        <input
                          value={editName}
                          maxLength={100}
                          required
                          disabled={busy}
                          onChange={event =>
                            setEditName(event.target.value)
                          }
                        />
                      </label>

                      {canDelete && <>
                        <label>Equipment type
                          <select value={editKind} onChange={event => setEditKind(event.target.value)} disabled={busy}>
                            {Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                          </select>
                        </label>
                        <label>Parent equipment (same tool)
                          <select value={editParent} onChange={event => setEditParent(event.target.value)} disabled={busy}>
                            <option value="">{machine.name}</option>
                            {rows.filter(candidate => candidate.active && String(candidate.node._id) !== id).map(candidate => <option key={candidate.node._id} value={candidate.node._id}>{candidate.label}</option>)}
                          </select>
                        </label>
                        <small>Changes are permanent. Invalid relationships and cycles are rejected. Existing work-order target snapshots are preserved.</small>
                      </>}
                      <button type="submit"
                        disabled={busy || !editName.trim()}>
                        Save Changes
                      </button>

                      <button type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(null)
                          setError('')
                        }}>
                        Cancel
                      </button>
                    </form>
                  )}

                  {parentId === id && renderAddForm()}
                </div>
              )
            })}
          </div>

          {visited.size !== nodes.length && (
            <p role="alert">Some equipment has invalid parent relationships.</p>
          )}


        </>
      )}


      {error && parentId === null && (
        <p className="machine-error" role="alert">{error}</p>
      )}

      {message && <p className="equipment-group-success" role="status">{message}</p>}
    </div>
  )
}

export default function EquipmentNodes({
  machines, token, onSessionExpired,
}) {
  const [machineId, setMachineId] = useState('')

  const selected = machines.find(
    machine => String(machine._id) === machineId
  )

  return (
    <div className="equipment-nodes">
      <h3>Machine Equipment Structure</h3>
      <p>Manage stations, components and subcomponents.</p>

      <label>
        Tool / Machine
        <select value={selected ? machineId : ''}
          onChange={event => setMachineId(event.target.value)}>
          <option value="">Select a registered machine</option>
          {[...machines].sort((a, b) =>
            a.name.localeCompare(b.name)
          ).map(machine => (
            <option key={machine._id} value={machine._id}>
              {machine.name}
              {machine.archivedAt ? ' (Archived)' : ''}
              {' — '}{String(machine._id).slice(-8)}
            </option>
          ))}
        </select>
      </label>

      {!machines.length && <p>No registered machines in this area.</p>}

      {selected && (
        <NodeManager
          key={token + ':' + selected._id}
          machine={selected}
          token={token}
          onSessionExpired={onSessionExpired}
        />
      )}
    </div>
  )
}


function MachineBranch({ machine, token, onSessionExpired, machineControls }) {
  const [expanded, setExpanded] = useState(false)
  const [initialAdd, setInitialAdd] = useState(false)
  const actions = machineControls ? (
    <>
      {machineControls.canManage && !machine.archivedAt && (
        <button type="button" disabled={machineControls.busy}
          onClick={() => {
            setInitialAdd(false)
            setExpanded(true)
            machineControls.onEdit(machine)
          }}>Edit</button>
      )}
      {machineControls.canDelete && (
        <>
          <button type="button" disabled={machineControls.busy}
            onClick={() => { setInitialAdd(false); machineControls.onArchive(machine, !machine.archivedAt) }}>
            {machine.archivedAt ? 'Restore' : 'Archive'}
          </button>
          <button type="button" className="en-delete-button" disabled={machineControls.busy}
            onClick={() => machineControls.onDelete(machine)}>Delete</button>
        </>
      )}
    </>
  ) : null

  return (
    <div className="equipment-nodes en-machine-branch">
      <button type="button" className="en-machine-heading" aria-expanded={expanded}
        onClick={() => { setInitialAdd(false); setExpanded(value => !value) }}>
        <EquipmentIcon type={expanded ? 'down' : 'right'} />
        <EquipmentIcon type="machine" />
        <span className="en-machine-title en-clean-label">
          <strong>{machine.name}</strong>
          <small>Tool / Machine{machine.archivedAt ? ' — Archived' : ''}</small>
        </span>
      </button>

      {!expanded && machineControls && (
        <div className="en-clean-actions">
          {machineControls.canManage && !machine.archivedAt && (
            <button type="button" disabled={machineControls.busy}
              onClick={() => { setInitialAdd(true); setExpanded(true) }}>+ Add</button>
          )}
          {actions}
        </div>
      )}

      {expanded && machineControls?.canManage && !machine.archivedAt &&
        machineControls.editingId === machine._id && (
          <form className="en-form en-inline-add"
            onSubmit={event => machineControls.onSave(event, machine)}>
            <h4>Edit {machine.name}</h4>
            <label>Machine name
              <input value={machineControls.editName} maxLength={120} required
                disabled={machineControls.busy}
                onChange={event => machineControls.onEditName(event.target.value)} />
            </label>
            <button type="submit" disabled={machineControls.busy || !machineControls.editName.trim()}>Save Changes</button>
            <button type="button" disabled={machineControls.busy} onClick={machineControls.onCancel}>Cancel</button>
          </form>
        )}

      {expanded && (
        <NodeManager key={token + ':' + machine._id + ':' + Boolean(machine.archivedAt)}
          machine={machine} token={token} onSessionExpired={onSessionExpired}
          initialAdd={initialAdd} machineActions={actions} />
      )}
    </div>
  )
}

export function MachineBranches({
  machines, token, onSessionExpired, machineControls,
}) {
  const sorted = [...machines].sort(
    (a, b) => a.name.localeCompare(b.name)
  )

  return (
    <div className="en-machine-branches">
      {sorted.length === 0 && (
        <p>No registered machines.</p>
      )}

      {sorted.map(machine => (
        <MachineBranch
          machineControls={machineControls}
          key={token + ':' + machine._id}
          machine={machine}
          token={token}
          onSessionExpired={onSessionExpired}
        />
      ))}
    </div>
  )
}
