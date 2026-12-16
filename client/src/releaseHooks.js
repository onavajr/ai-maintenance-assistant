import { useEffect, useState } from 'react'

export async function apiRequest(token, path, { method = 'GET', body, signal, onSessionExpired } = {}) {
  const response = await fetch(path, {
    method, signal,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (response.status === 401) onSessionExpired?.()
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.message || `Request failed (${response.status})`)
  return data
}

export function useCompanyDirectory(token, onSessionExpired) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, onSessionExpired }
    async function load() {
      try {
        const session = await apiRequest(token, '/api/session', options)
        const employees = ['admin', 'manager'].includes(session.role) ? await apiRequest(token, '/api/employees/assignable', options) : []
        if (!controller.signal.aborted) setResult({ token, session, employees, error: '' })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ token, session: null, employees: [], error: error.message })
      }
    }
    load()
    return () => controller.abort()
  }, [token, onSessionExpired])
  return result?.token === token ? result : { session: null, employees: [], error: '' }
}

export function useEquipmentTargets(token, machineId, onSessionExpired) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!machineId) return
    const controller = new AbortController()
    async function load() {
      try {
        const data = await apiRequest(token, `/api/machines/${encodeURIComponent(machineId)}/equipment-nodes`, { signal: controller.signal, onSessionExpired })
        const nodes = new Map(data.nodes.map(node => [String(node._id), node]))
        const items = []
        for (const node of nodes.values()) {
          let current = node
          const path = []
          const seen = new Set()
          while (current) {
            const id = String(current._id)
            if (current.archivedAt || seen.has(id)) break
            seen.add(id)
            path.unshift(current.name)
            if (!current.parentId) {
              items.push({ id: String(node._id), label: path.join(' / ') })
              break
            }
            current = nodes.get(String(current.parentId))
          }
        }
        if (!controller.signal.aborted) setResult({ token, machineId, items: data.archived ? [] : items, error: '' })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ token, machineId, items: [], error: error.message })
      }
    }
    load()
    return () => controller.abort()
  }, [token, machineId, onSessionExpired])
  const ready = result?.token === token && result?.machineId === machineId
  return ready ? { ...result, loading: false } : { items: [], error: '', loading: Boolean(machineId) }
}
