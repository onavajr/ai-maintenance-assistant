import { MachineBranches, EquipmentIcon } from './EquipmentNodes'
import { useState } from 'react'
import { flattenEquipmentGroups, machineBelongsToGroup } from './equipmentGroupUtils'
import './EquipmentGroups.css'

export default function EquipmentGroups({
  token,
  groups,
  machines,
  canManage,
  canDelete = false,
  machineControls,
  selectedGroup,
  onSelect,
  onAreasChanged,
  onSessionExpired,
}) {
  const [newName, setNewName] = useState('')
  const [stationDisplayIds, setStationDisplayIds] = useState(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem('maintenance-station-display') || '[]'
      )
      return Array.isArray(saved)
        ? saved.filter(id => typeof id === 'string')
        : []
    } catch {
      return []
    }
  })

  function toggleStationDisplay(group) {
    if (!canManage || saving) return

    const id = String(group._id)

    const next = stationDisplayIds.includes(id)
      ? stationDisplayIds.filter(value => value !== id)
      : [...stationDisplayIds, id]

    try {
      localStorage.setItem(
        'maintenance-station-display',
        JSON.stringify(next)
      )
      setStationDisplayIds(next)
      setMessage('Equipment display type updated.')
      setError('')
    } catch {
      setError('Unable to save display preference.')
    }
  }
  const [toolGroup, setToolGroup] = useState(null)
  const [toolName, setToolName] = useState('')
  const [toolError, setToolError] = useState('')
  const [toolBusy, setToolBusy] = useState(false)
  const [editingGroup, setEditingGroup] = useState(null)
  const [deletingGroup, setDeletingGroup] = useState(null)
  const [deleteMode, setDeleteMode] = useState('empty')
  const [destinationId, setDestinationId] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [editName, setEditName] = useState('')
  const [newKind, setNewKind] = useState('line')
  const [parentId, setParentId] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [expandedIds, setExpandedIds] = useState([])
  const flatGroups = flattenEquipmentGroups(groups)
  const visibleGroups = flattenEquipmentGroups(groups, new Set(
        groups
          .map(group => String(group._id))
          .filter(id => !expandedIds.includes(id))
      ))
  const parentIds = new Set(groups.filter(group => group.parentId).map(group => String(group.parentId)))

  function toggleGroup(id) {
    setExpandedIds(previous => previous.includes(id)
      ? previous.filter(value => value !== id)
      : [...previous, id])
  }
  const lookup = Object.fromEntries(groups.map((group) => [String(group._id), group]))
  const unassignedCount = machines.filter((machine) => !machine.groupId).length

  async function createTool(event, group) {
    event.preventDefault()

    if (!machineControls?.canManage ||
      toolBusy || saving || machineControls.busy) return

    setToolBusy(true)
    setToolError('')

    try {
      const id = String(group._id)
      const created = await machineControls.onAdd(toolName, id)

      setExpandedIds(previous =>
        previous.includes(id) ? previous : [...previous, id]
      )

      setToolGroup(null)
      setToolName('')
      setMessage(created.name + ' added under ' + group.name)
    } catch (error) {
      setToolError(error.message || 'Unable to add tool')
    } finally {
      setToolBusy(false)
    }
  }

  function startEditing(group) {
    setEditingGroup(group)
    setEditName(group.name)
    setError('')
    setMessage('')
  }

  async function renameGroup(event) {
    event.preventDefault()

    if (!canManage || saving || !editingGroup) return

    const name = editName.trim()

    if (!name || name.length > 100) {
      setError('Enter a name of 1–100 characters.')
      return
    }

    setSaving(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch(
        '/api/equipment-groups/' + editingGroup._id + '/name',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
          },
          body: JSON.stringify({ name }),
        }
      )

      const data = await response.json().catch(() => ({}))

      if (response.status === 401) {
        onSessionExpired()
        return
      }

      if (!response.ok) {
        throw new Error(data.message || 'Unable to rename area')
      }

      setMessage(editingGroup.name + ' renamed to ' + data.name)
      setEditingGroup(null)
      setEditName('')
      onAreasChanged()

    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  function openDelete(group) {
    if (!canDelete || saving) return

    setDeletingGroup(String(group._id))
    setDeleteMode('empty')
    setDestinationId('')
    setDeleteError('')
    setEditingGroup(null)
    setError('')
    setMessage('')
  }

  async function deleteGroup(event, group) {
    event.preventDefault()

    if (!canDelete || saving) return

    if (deleteMode === 'move' && !destinationId) {
      setDeleteError('Select a destination area.')
      return
    }

    if (!window.confirm(
      'Confirm deletion of "' + group.name +
      '"? Existing machines and work orders will be preserved.'
    )) return

    setSaving(true)
    setDeleteError('')
    setError('')
    setMessage('')

    try {
      const response = await fetch(
        '/api/equipment-groups/' + group._id,
        {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
          },
          body: JSON.stringify({
            mode: deleteMode,
            destinationId: deleteMode === 'move'
              ? destinationId
              : null,
          }),
        }
      )

      const data = await response.json().catch(() => ({}))

      if (response.status === 401) {
        onSessionExpired()
        return
      }

      if (!response.ok) {
        throw new Error(data.message || 'Unable to delete area')
      }

      if (selectedGroup === String(group._id)) {
        onSelect('all')
      }

      if (parentId === String(group._id)) {
        setParentId('')
      }

      setDeletingGroup(null)
      setDestinationId('')

      setMessage(
        group.name + ' deleted. ' +
        (data.movedMachines ?? 0) + ' machines reassigned, ' +
        (data.movedAreas ?? 0) + ' child areas relocated.'
      )

      onAreasChanged(true)

    } catch (err) {
      setDeleteError(err.message || 'Unable to delete area')
    } finally {
      setSaving(false)
    }
  }

  async function createGroup(event) {
    event.preventDefault()
    const name = newName.trim()
    setError('')
    setMessage('')
    if (!name || name.length > 100) {
      setError('Enter an area name (1–100 characters).')
      return
    }
    setSaving(true)
    try {
      const response = await fetch('/api/equipment-groups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name, kind: newKind, parentId: parentId || null }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        return
      }
      if (!response.ok) throw new Error(data.message || 'Unable to create area')
      setNewName('')
      setMessage(`${data.name} created. Assign machines to it using the area selector.`)
      onAreasChanged()
    } catch (err) {
      setError(err.message || 'Unable to create area')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="app-view-card machine-section equipment-groups en-clean-tree">
      <h3>Equipment Hierarchy</h3>
      <p>Organize different machines by line, cage, or another work area. Existing machines remain unassigned until you choose an area.</p>
      <div className="equipment-group-list" aria-label="Filter machines by area">
        <button type="button" aria-pressed={selectedGroup === 'all'} onClick={() => onSelect('all')}>
          All Machines ({machines.filter(
            machine => !machine.archivedAt
          ).length} active, {machines.filter(
            machine => machine.archivedAt
          ).length} archived)
        </button>
        <button type="button" aria-pressed={selectedGroup === 'unassigned'} onClick={() => onSelect('unassigned')}>
          Unassigned ({unassignedCount})
        </button>
        <details className="en-unassigned">
          <summary>
            Expand unassigned tools ({unassignedCount})
          </summary>

          <MachineBranches machineControls={machineControls}
            machines={machines.filter(machine => !machine.groupId)}
            token={token}
            onSessionExpired={onSessionExpired}
          />
        </details>

        {visibleGroups.map(({ group, depth }) => {
          const id = String(group._id)
          const displayKind = stationDisplayIds.includes(id)
            ? 'station'
            : group.kind

          const directMachines = machines.filter(machine =>
            String(machine.groupId || '') === id
          )

          const hasChildren =
            parentIds.has(id) || directMachines.length > 0
          const expanded = expandedIds.includes(id)

          const areaMachines = machines.filter(machine =>
            machineBelongsToGroup(machine.groupId, id, lookup)
          )

          const count = areaMachines.filter(
            machine => !machine.archivedAt
          ).length

          const archivedCount = areaMachines.length - count

          return (
            <div key={id} className="en-group-row" style={{
              display: 'grid',
              gridTemplateColumns: '28px minmax(0, 1fr)',
              gap: 4,
              '--en-depth': Math.min(depth, 5),
            }}>
              {hasChildren ? (
                <button type="button"
                  className="en-clean-toggle"
                  aria-expanded={expanded}
                  aria-label={(expanded ? 'Collapse ' : 'Expand ') + group.name}
                  onClick={() => toggleGroup(id)}>
                  <EquipmentIcon type={expanded ? 'down' : 'right'} />
                </button>
              ) : <span aria-hidden="true" />}

              <button type="button"
                className="en-area-heading"
                aria-pressed={selectedGroup === id}
                onClick={() => onSelect(id)}>
                 <EquipmentIcon type={displayKind} />
                 <span className="en-clean-label">
                   <strong>{group.name}</strong>
                   <small>
                     {({ line: 'Production line', cage: 'Cage', area: 'Area', station: 'Station' })[displayKind] || 'Area'}
                     {' · '}{count} active {count === 1 ? 'tool' : 'tools'}
                     {archivedCount > 0 && ' · ' + archivedCount + ' archived'}
                   </small>
                 </span>
              </button>

              <div className="en-clean-actions">
                {machineControls?.canManage && (
                  <button type="button" disabled={toolBusy || saving || machineControls.busy}
                    onClick={() => {
                      setToolGroup(id)
                      setToolName('')
                      setToolError('')
                      setEditingGroup(null)
                      setDeletingGroup(null)
                    }}>+ Add Tool</button>
                )}
                {canManage && (
                  <button type="button" disabled={saving || toolBusy || machineControls?.busy}
                    onClick={() => { setToolGroup(null); startEditing(group) }}>Edit</button>
                )}
                {canDelete && (
                  <button type="button" className="en-delete-button"
                    disabled={saving || toolBusy || machineControls?.busy}
                    onClick={() => { setToolGroup(null); openDelete(group) }}>Delete</button>
                )}
              </div>

              {machineControls?.canManage && toolGroup === id && (
                <form className="equipment-group-form"
                  style={{ gridColumn: '1 / -1', minWidth: 0 }}
                  onSubmit={event => createTool(event, group)}>

                  <h4>Add Tool to {group.name}</h4>

                  <label>
                    Tool name
                    <input
                      value={toolName}
                      maxLength={120}
                      required
                      disabled={toolBusy}
                      onChange={event =>
                        setToolName(event.target.value)
                      }
                    />
                  </label>

                  {toolError && (
                    <p className="machine-error" role="alert">
                      {toolError}
                    </p>
                  )}

                  <button type="submit"
                    disabled={toolBusy ||
                      machineControls.busy || !toolName.trim()}>
                    {toolBusy ? 'Saving...' : 'Add Tool'}
                  </button>

                  <button type="button"
                    disabled={toolBusy}
                    onClick={() => setToolGroup(null)}>
                    Cancel
                  </button>
                </form>
              )}

              {canDelete && deletingGroup === id && (
                <form
                  className="equipment-group-form"
                  style={{
                    gridColumn: '1 / -1',
                    padding: 12,
                    border: '1px solid currentColor',
                    borderRadius: 8,
                  }}
                  onSubmit={event => deleteGroup(event, group)}
                >
                  <h4>Delete {group.name}</h4>

                  <p>
                    Direct machines: {machines.filter(
                      machine => String(machine.groupId) === id
                    ).length}
                    {' | '}
                    Child areas: {groups.filter(
                      item => String(item.parentId) === id
                    ).length}
                  </p>

                  <label>
                    What happens to the contents?
                    <select
                      value={deleteMode}
                      disabled={saving}
                      onChange={event => {
                        setDeleteMode(event.target.value)
                        setDeleteError('')
                      }}
                    >
                      <option value="empty">
                        Delete only if empty
                      </option>
                      <option value="detach">
                        Unassign machines and promote child areas
                      </option>
                      <option value="move">
                        Move contents to another area
                      </option>
                    </select>
                  </label>

                  {deleteMode === 'move' && (
                    <label>
                      Destination area
                      <select
                        value={destinationId}
                        disabled={saving}
                        required
                        onChange={event =>
                          setDestinationId(event.target.value)
                        }
                      >
                        <option value="">
                          Select destination
                        </option>

                        {flatGroups.filter(({ group: candidate }) =>
                          !machineBelongsToGroup(
                            String(candidate._id),
                            id,
                            lookup
                          )
                        ).map(({ group: candidate, depth }) => (
                          <option
                            key={candidate._id}
                            value={candidate._id}
                          >
                            {'— '.repeat(Math.min(depth, 12))}
                            {candidate.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <p>
                    No machines or work orders will be deleted.
                    Nested child-area contents remain together.
                  </p>

                  {deleteError && (
                    <p className="machine-error" role="alert">
                      {deleteError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={
                      saving ||
                      (deleteMode === 'move' && !destinationId)
                    }
                  >
                    {saving ? 'Processing...' : 'Confirm Delete'}
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDeletingGroup(null)}
                  >
                    Cancel
                  </button>
                </form>
              )}

              {expanded && directMachines.length > 0 && (
                <div className="en-direct-machines">
                  <MachineBranches machineControls={machineControls}
                    machines={directMachines}
                    token={token}
                    onSessionExpired={onSessionExpired}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {canManage && editingGroup && (
        <form className="equipment-group-form" onSubmit={renameGroup}>
          <h4>Edit {editingGroup.name}</h4>

          <label>
            Display type
            <strong>
              {stationDisplayIds.includes(String(editingGroup._id))
                ? 'Station'
                : 'Original equipment type'}
            </strong>
          </label>

          <button
            type="button"
            disabled={saving}
            onClick={() => toggleStationDisplay(editingGroup)}
          >
            {stationDisplayIds.includes(String(editingGroup._id))
              ? 'Use Original Type'
              : 'Display as Station'}
          </button>

          <small>
            Changes the display label and icon only.
            Existing equipment relationships are preserved.
          </small>
          <label>
            Equipment name
            <input
              value={editName}
              onChange={event => setEditName(event.target.value)}
              maxLength={100}
              disabled={saving}
              required
            />
          </label>
          <button type="submit" disabled={saving || !editName.trim()}>
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => setEditingGroup(null)}
          >
            Cancel
          </button>
        </form>
      )}
      {groups.length === 0 && <p>No areas yet. Add Line 1, Line 2, or Cage 1 below.</p>}
      {canManage && (
        <form className="equipment-group-form" onSubmit={createGroup}>
          <h4>Create production line or area</h4>
          <label>
            Name
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="e.g. Line 1"
              maxLength={100}
              required
            />
          </label>
          <label>
            Type
            <select value={newKind} onChange={(event) => setNewKind(event.target.value)}>
              <option value="line">Production line</option>
              <option value="cage">Cage</option>
              <option value="area">Other area</option>
            </select>
          </label>
          <label>
            Inside (optional)
            <select value={parentId} onChange={(event) => setParentId(event.target.value)}>
              <option value="">Top level</option>
              {flatGroups.map(({ group, depth }) => (
                <option key={group._id} value={group._id}>
                  {'— '.repeat(Math.min(depth, 12))}{group.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={saving}>
            {saving ? 'Creating...' : 'Add Area'}
          </button>
        </form>
      )}


      {message && <p role="status" className="equipment-group-success">{message}</p>}
      {error && <p role="alert" className="machine-error">{error}</p>}
    </section>
  )
}
