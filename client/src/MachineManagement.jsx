import { useEffect, useState } from 'react'
import EquipmentGroups from './EquipmentGroups'
import { flattenEquipmentGroups, machineBelongsToGroup } from './equipmentGroupUtils'

const statusLabel = {
  open: 'Open',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  completed: 'Completed',
}

function displayDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString()
}

export default function MachineManagement({
  token,
  machines,
  onDataChanged,
  onSessionExpired,
}) {
  const [search, setSearch] = useState('')
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [history, setHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [groups, setGroups] = useState([])
  const [canManageGroups, setCanManageGroups] = useState(false)
  const [groupRefresh, setGroupRefresh] = useState(0)
  const [selectedGroup, setSelectedGroup] = useState('all')
  const [groupError, setGroupError] = useState('')
  const [assignmentError, setAssignmentError] = useState('')
  const [assigningId, setAssigningId] = useState(null)
  const groupLookup = Object.fromEntries(groups.map((group) => [String(group._id), group]))
  const flatGroups = flattenEquipmentGroups(groups)

  const visibleMachines = [...machines]
    .filter((machine) =>
      machine.name.toLowerCase().includes(search.trim().toLowerCase()) &&
      (selectedGroup === 'all' ||
        (selectedGroup === 'unassigned' && !machine.groupId) ||
        machineBelongsToGroup(machine.groupId, selectedGroup, groupLookup))
    )
    .sort((a, b) => a.name.localeCompare(b.name))

  const selectedMachine = machines.find((machine) => machine._id === selectedId)

  useEffect(() => {
    const controller = new AbortController()
    async function loadGroups() {
      try {
        const response = await fetch('/api/equipment-groups', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        })
        const data = await response.json().catch(() => null)
        if (response.status === 401) {
          if (!controller.signal.aborted) onSessionExpired()
          return
        }
        if (!response.ok) throw new Error(data?.message || 'Unable to load equipment areas. Restart Express if you just installed the backend upgrade.')
        if (!Array.isArray(data?.groups)) throw new Error('Unexpected equipment areas response')
        if (!controller.signal.aborted) {
          setGroups(data.groups)
          setCanManageGroups(data.canManage === true)
          setGroupError('')
        }
      } catch (err) {
        if (!controller.signal.aborted) setGroupError(err.message || 'Unable to load equipment areas')
      }
    }
    loadGroups()
    return () => controller.abort()
  }, [token, groupRefresh, onSessionExpired])

  async function assignMachine(machine, nextGroupId) {
    setAssigningId(machine._id)
    setAssignmentError('')
    try {
      const response = await fetch(`/api/machines/${encodeURIComponent(machine._id)}/group`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ groupId: nextGroupId || null }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        return
      }
      if (!response.ok) throw new Error(data.message || 'Unable to assign machine')
      onDataChanged()
    } catch (err) {
      setAssignmentError(err.message || 'Unable to assign machine')
    } finally {
      setAssigningId(null)
    }
  }

  async function writeMachine(path, method, name, groupId) {
    const response = await fetch(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name, ...(groupId !== undefined ? { groupId } : {}) }),
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      if (response.status === 401) {
        onSessionExpired()
      }
      if (response.status === 403) {
        throw new Error('Only company administrators and managers can change machines.')
      }
      throw new Error(data.message || `Machine request failed (${response.status})`)
    }

    return data
  }

  async function handleAdd(event) {
    event.preventDefault()
    const name = newName.trim()
    setFormError('')

    if (!name || name.length > 120) {
      setFormError('Enter a machine name (1–120 characters).')
      return
    }
    if (machines.some((machine) => machine.name.toLowerCase() === name.toLowerCase())) {
      setFormError('A machine with that name is already displayed.')
      return
    }

    setSaving(true)
    try {
      await writeMachine('/api/machines', 'POST', name,
        !['all', 'unassigned'].includes(selectedGroup) ? selectedGroup : undefined)
      setNewName('')
      onDataChanged()
    } catch (error) {
      setFormError(error.message || 'Unable to add machine')
    } finally {
      setSaving(false)
    }
  }

  function startEditing(machine) {
    setEditingId(machine._id)
    setEditName(machine.name)
    setFormError('')
  }

  async function handleSave(event, machine) {
    event.preventDefault()
    const name = editName.trim()
    setFormError('')

    if (!name || name.length > 120) {
      setFormError('Enter a machine name (1–120 characters).')
      return
    }
    if (machines.some((item) =>
      item._id !== machine._id && item.name.toLowerCase() === name.toLowerCase()
    )) {
      setFormError('Another machine already uses that name.')
      return
    }
    if (name === machine.name) {
      setEditingId(null)
      return
    }

    setSaving(true)
    try {
      await writeMachine(`/api/machines/${encodeURIComponent(machine._id)}`, 'PATCH', name)
      setEditingId(null)
      onDataChanged()
    } catch (error) {
      setFormError(error.message || 'Unable to rename machine')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!selectedId) return

    const controller = new AbortController()

    async function loadHistory() {
      setHistoryLoading(true)
      setHistoryError('')
      setHistory([])

      try {
        const response = await fetch(
          `/api/work-orders/machine/${encodeURIComponent(selectedId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          }
        )
        const data = await response.json().catch(() => null)
        if (!response.ok) {
          if (response.status === 401) {
            onSessionExpired()
            return
          }
          throw new Error(data?.message || `History request failed (${response.status})`)
        }
        if (!Array.isArray(data)) {
          throw new Error('Unexpected maintenance history response')
        }
        if (!controller.signal.aborted) setHistory(data)
      } catch (error) {
        if (!controller.signal.aborted) {
          setHistoryError(error.message || 'Unable to load maintenance history')
        }
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false)
      }
    }

    loadHistory()
    return () => controller.abort()
  }, [selectedId, token, onSessionExpired])

  return (
    <div className="machine-management">
      <EquipmentGroups
        token={token}
        groups={groups}
        machines={machines}
        canManage={canManageGroups}
        selectedGroup={selectedGroup}
        onSelect={setSelectedGroup}
        onAreasChanged={() => setGroupRefresh((value) => value + 1)}
        onSessionExpired={onSessionExpired}
      />
      {groupError && <p className="machine-error" role="alert">{groupError}</p>}
      <section className="app-view-card machine-section">
        <div className="machine-section-head">
          <div>
            <h3>Registered Machines ({machines.length})</h3>
            <p>Search equipment and view its maintenance history.</p>
          </div>
          <label className="machine-search">
            Search equipment
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Machine name"
            />
          </label>
        </div>

        {assignmentError && <p className="machine-error" role="alert">{assignmentError}</p>}
        {visibleMachines.length === 0 ? (
          <p className="dashboard-empty">
            {machines.length === 0 ? 'No machines registered yet.' : 'No matching machines.'}
          </p>
        ) : (
          <ul className="machine-list">
            {visibleMachines.map((machine) => (
              <li key={machine._id} className="machine-row">
                {editingId === machine._id ? (
                  <form className="machine-inline-edit" onSubmit={(event) => handleSave(event, machine)}>
                    <label>
                      Machine name
                      <input
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        maxLength={120}
                        required
                      />
                    </label>
                    <button type="submit" disabled={saving}>Save</button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="dashboard-machine-icon" aria-hidden="true">⚙</span>
                    <strong className="machine-name">{machine.name}</strong>
                     {canManageGroups ? (
                       <label className="machine-area-picker">
                         Area
                         <select
                           aria-label={`Area for ${machine.name}`}
                           value={machine.groupId || ''}
                           disabled={assigningId !== null}
                           onChange={(event) => assignMachine(machine, event.target.value)}
                         >
                           <option value="">Unassigned</option>
                           {flatGroups.map(({ group, depth }) => (
                             <option key={group._id} value={group._id}>
                               {('— ').repeat(Math.min(depth, 12))}{group.name}
                             </option>
                           ))}
                         </select>
                       </label>
                     ) : (
                       <span className="equipment-group-kind">
                         {groupLookup[String(machine.groupId)]?.name || 'Unassigned'}
                       </span>
                     )}
                    <div className="machine-actions">
                      <button type="button" onClick={() => startEditing(machine)}>
                        Rename
                      </button>
                      <button
                        type="button"
                        aria-pressed={selectedId === machine._id}
                        onClick={() => setSelectedId(
                          selectedId === machine._id ? null : machine._id
                        )}
                      >
                        {selectedId === machine._id ? 'Hide history' : 'View history'}
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="app-view-card machine-section">
        <h3>Add Machine</h3>
        <p>Available to company administrators and managers. Permissions are enforced by the server.
          When filtering by an area above, new machines are created in that area.</p>
        <form className="machine-add-form" onSubmit={handleAdd}>
          <label>
            Machine name
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="e.g. Packaging Conveyor 2"
              maxLength={120}
              required
            />
          </label>
          <button type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Add Machine'}
          </button>
        </form>
        {formError && <p className="machine-error" role="alert">{formError}</p>}
      </section>

      {selectedMachine && (
        <section className="app-view-card machine-section" aria-live="polite">
          <h3>Maintenance History — {selectedMachine.name}</h3>
          {historyLoading ? (
            <p>Loading maintenance history...</p>
          ) : historyError ? (
            <p className="machine-error" role="alert">{historyError}</p>
          ) : history.length === 0 ? (
            <p className="dashboard-empty">No work orders recorded for this machine.</p>
          ) : (
            <ul className="machine-history">
              {history.map((order) => (
                <li key={order._id}>
                  <div>
                    <strong>{order.title}</strong>
                    <p>{displayDate(order.createdAt)} · {order.priority || 'medium'} priority</p>
                    {order.resolution && <p>Resolution: {order.resolution}</p>}
                  </div>
                  <span className={`machine-status machine-status-${order.status}`}>
                    {statusLabel[order.status] || order.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
