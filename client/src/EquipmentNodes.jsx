import { useEffect, useState } from 'react'
import './EquipmentNodes.css'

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

function NodeManager({ machine, token, onSessionExpired }) {
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const [name, setName] = useState('')
  const [kind, setKind] = useState('station')
  const [parentId, setParentId] = useState('')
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
      active: true, path: '',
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

  const rootAllowed = allowedParents[kind].includes('machine')

  const parents = rows.filter(row =>
    row.active && allowedParents[kind].includes(row.node.kind)
  )

  const parentValid = parentId
    ? parents.some(row => String(row.node._id) === parentId)
    : rootAllowed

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

      setName('')
      setMessage(created.name + ' added successfully.')
      setRevision(previous => previous + 1)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="en-tree">
      <h4>{machine.name}</h4>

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
                  style={{ paddingInlineStart: Math.min(row.depth, 5) * 10 }}>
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
                      {row.expanded ? '▾' : '▸'}
                    </button>
                  ) : <span />}

                  <div>
                    <strong>{row.node.name}</strong>
                    <small>
                      {types[row.node.kind]}
                      {!row.active ? ' — Inactive' : ''}
                    </small>
                  </div>
                </div>
              )
            })}
          </div>

          {visited.size !== nodes.length && (
            <p role="alert">Some equipment has invalid parent relationships.</p>
          )}

          {canManage && (
            <form className="en-form" onSubmit={createNode}>
              <h4>Add Equipment</h4>

              <label>
                Equipment name
                <input value={name}
                  placeholder="e.g. Cobra"
                  maxLength={100}
                  required
                  disabled={busy}
                  onChange={event => setName(event.target.value)} />
              </label>

              <label>
                Equipment type
                <select value={kind} disabled={busy}
                  onChange={event => {
                    setKind(event.target.value)
                    setParentId('')
                  }}>
                  {Object.entries(types).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>

              <label>
                Parent equipment
                <select value={parentId}
                  disabled={busy}
                  required={!rootAllowed}
                  onChange={event => setParentId(event.target.value)}>
                  <option value="">
                    {rootAllowed ? 'Machine / Tool' : 'Select parent'}
                  </option>
                  {parents.map(row => (
                    <option key={row.node._id} value={row.node._id}>
                      {row.label}
                    </option>
                  ))}
                </select>
              </label>

              <button type="submit"
                disabled={busy || !parentValid || !name.trim()}>
                {busy ? 'Saving...' : '+ Add Equipment'}
              </button>
            </form>
          )}
        </>
      )}

      {error && <p className="machine-error" role="alert">{error}</p>}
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


function MachineBranch({
  machine, token, onSessionExpired,
}) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="equipment-nodes en-machine-branch">
      <button
        type="button"
        className="en-machine-heading"
        aria-expanded={expanded}
        onClick={() => setExpanded(previous => !previous)}
      >
        <span aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>

        <span className="en-machine-title">
          <strong>{machine.name}</strong>
          <small>
            Tool / Machine
            {machine.archivedAt ? ' — Archived' : ''}
          </small>
        </span>
      </button>

      {expanded && (
        <NodeManager
          key={token + ':' + machine._id}
          machine={machine}
          token={token}
          onSessionExpired={onSessionExpired}
        />
      )}
    </div>
  )
}

export function MachineBranches({
  machines, token, onSessionExpired,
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
          key={token + ':' + machine._id}
          machine={machine}
          token={token}
          onSessionExpired={onSessionExpired}
        />
      ))}
    </div>
  )
}
