import { useEffect, useState } from 'react'
import { api, useDesktop } from './client'
import type { ComputersInfo } from './types'

/** Every computer with its state, and how this folder's chats start. Null while it is being checked. */
export function useComputers(folder?: string) {
  const { settings } = useDesktop(), list = JSON.stringify([settings.computers || [], folder ? settings.projects || {} : null])
  const [info, setInfo] = useState<{ folder?: string; value: ComputersInfo } | null>(null)
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => readComputers(folder).then(value => { if (current) setInfo({ folder, value }) }, () => { if (current) setInfo({ folder, value: { computers: [], defaultPlace: 'local' } }) }), 150)
    return () => { current = false; clearTimeout(timer) }
  }, [list, folder])
  return info && info.folder === folder ? info.value : null
}
export const readComputers = (folder?: string) => api<ComputersInfo>(`/computers${folder ? `?path=${encodeURIComponent(folder)}` : ''}`)
