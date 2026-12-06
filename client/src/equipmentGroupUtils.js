// Create-only nesting prevents circular parent relationships.
export function flattenEquipmentGroups(groups) {
  function visit(parentId, depth) {
    return groups
      .filter((group) => String(group.parentId || '') === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((group) => [
        { group, depth },
        ...visit(String(group._id), depth + 1),
      ])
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
