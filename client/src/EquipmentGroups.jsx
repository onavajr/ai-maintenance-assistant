import { useState } from 'react'
import { flattenEquipmentGroups, machineBelongsToGroup } from './equipmentGroupUtils'
import './EquipmentGroups.css'

export default function EquipmentGroups({
  token,
  groups,
  machines,
  canManage,
  selectedGroup,
  onSelect,
  onAreasChanged,
  onSessionExpired,
}) {
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState('line')
  const [parentId, setParentId] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const flatGroups = flattenEquipmentGroups(groups)
  const lookup = Object.fromEntries(groups.map((group) => [String(group._id), group]))
  const unassignedCount = machines.filter((machine) => !machine.groupId).length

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
    <section className="app-view-card machine-section equipment-groups">
      <h3>Production Lines & Areas</h3>
      <p>Organize different machines by line, cage, or another work area. Existing machines remain unassigned until you choose an area.</p>
      <div className="equipment-group-list" aria-label="Filter machines by area">
        <button type="button" aria-pressed={selectedGroup === 'all'} onClick={() => onSelect('all')}>
          All Machines ({machines.length})
        </button>
        <button type="button" aria-pressed={selectedGroup === 'unassigned'} onClick={() => onSelect('unassigned')}>
          Unassigned ({unassignedCount})
        </button>
        {flatGroups.map(({ group, depth }) => {
          const count = machines.filter((machine) =>
            machineBelongsToGroup(machine.groupId, String(group._id), lookup)
          ).length
          return (
            <button
              key={group._id}
              type="button"
              style={{ paddingLeft: `${12 + Math.min(depth, 12) * 18}px` }}
              aria-pressed={selectedGroup === String(group._id)}
              onClick={() => onSelect(String(group._id))}
            >
              <span aria-hidden="true">{depth ? '↳' : '▸'}</span>
              {group.name} <span className="equipment-group-kind">({group.kind})</span> — {count}
            </button>
          )
        })}
      </div>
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
