import { useEffect, useState } from 'react'
import { api, onServiceEvent, useDesktop } from './client'

export interface MobileState {
  enabled: boolean; origin: string; error: string
  devices: { id: string; name: string; connected: boolean; lastSeen: string | null }[]
  pending: { id: string; name: string; code: string; expires: number }[]
}

/** The phones that may open these chats. */
export function useMobileAccess() {
  const { connected } = useDesktop()
  const [state, setState] = useState<MobileState | null>(null)
  useEffect(() => {
    if (!connected) return
    const load = () => api<MobileState>('/mobile').then(setState).catch(() => {})
    void load()
    return onServiceEvent(event => { if (event.type === 'mobile-state') void load() })
  }, [connected])
  return [state, setState] as const
}
