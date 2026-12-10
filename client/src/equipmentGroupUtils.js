// Create-only nesting prevents circular parent relationships.
export function flattenEquipmentGroups(groups, collapsedIds = new Set()) {
  const visited = new Set()
  function visit(parentId, depth) {
    return groups
      .filter((group) => String(group.parentId || '') === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((group) => {
        const id = String(group._id)
        if (visited.has(id)) return []
        visited.add(id)
        return [
          { group, depth },
          ...(collapsedIds.has(id) ? [] : visit(id, depth + 1)),
        ]
      })
  }
  return visit('', 0)
}

export function machineBelongsToGroup(machineGroupId, selectedId, lookup, depth = 0) {
  if (!machineGroupId || depth > 500) return false
  if (String(machineGroupId) === selectedId) return true
  const parentId = lookup[String(machineGroupId)]?.parentId
  return parentId
    ? machineBelongsToGroup(String(parentId), selectedId, lookup, depth + 1)
    : false
}
