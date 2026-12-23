import type { CSSProperties } from 'react'
import type { AgentId } from './types'
import MakLogo from '../components/MakLogo'

export function AgentLogo({ agent, size = 18 }: { agent: AgentId; size?: number }) {
  if (agent === 'antigravity') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="agent-logo"><path d="m4 19 8-15 8 15M8 13h8" /><path d="M3 21c5-4 13-4 18 0" opacity=".6" /></svg>
  if (agent === 'opencode') return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="agent-logo"><path fillRule="evenodd" d="M4 2h16v20H4V2Zm4 4v14h8V6H8Z" /><path d="M8 6h8v8H8z" opacity=".3" /></svg>
  if (agent === 'claude') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="agent-logo">{Array.from({ length: 12 }, (_, index) => <path key={index} d={`M12 ${index % 2 ? 3 : 1.8}V9`} transform={`rotate(${index * 30} 12 12)`} />)}</svg>
  if (agent === 'codex') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" aria-hidden="true" className="agent-logo">{Array.from({ length: 6 }, (_, index) => <path key={index} d="M12 3.5c-3.7-2-7.7 1-6.5 5L12 12l5.5-3.2V5.9L12 3.5Z" transform={`rotate(${index * 60} 12 12)`} />)}</svg>
  if (agent === 'kimi') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true" className="agent-logo"><rect x="2" y="2" width="20" height="20" rx="6" fill="currentColor" fillOpacity=".12" strokeWidth="1" /><path d="M8 6v12M16 6l-7 6 7 6" /></svg>
  return <Icon name="terminal" size={size} />
}

export function Nose({ size = 30, tone = 'pink' }: { size?: number; tone?: 'pink' | 'black' }) {
  return <MakLogo size={size} tone={tone} />
}
/** King's crown, in its own colors on every theme. */
export function Crown({ size = 24 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="crown">
    <path d="M3 8.4 7.6 12 12 5l4.4 7L21 8.4 19.2 17H4.8Z" fill="#ffc53d" stroke="#d98a00" strokeWidth="1.1" strokeLinejoin="round" />
    <path d="M12 5v12H4.8L3 8.4 7.6 12Z" fill="#fff" opacity=".22" />
    <rect x="4.4" y="17.8" width="15.2" height="3.2" rx="1.3" fill="#f0a417" stroke="#d98a00" strokeWidth=".8" />
    <g stroke="#d98a00" strokeWidth=".7"><circle cx="3" cy="7.3" r="1.6" fill="#ff5fa2" /><circle cx="12" cy="3.7" r="1.9" fill="#9b6bff" /><circle cx="21" cy="7.3" r="1.6" fill="#ff5fa2" /></g>
    <path d="m12 11.4 1.9 2.4-1.9 2.4-1.9-2.4Z" fill="#ff5fa2" />
  </svg>
}
export function Icon({ name, size = 18, style }: { name: string; size?: number; style?: CSSProperties }) {
  const paths: Record<string, string> = {
    computer: 'M3 5h18v11H3ZM8 20h8M12 16v4',
    user: 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21a8 8 0 0 1 16 0',
    menu: 'M4 6h16M4 12h16M4 18h16',
    phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM10 5h4M11 19h2',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9.1 8a3 3 0 0 1 5.8 1c0 2-3 2-3 4M12 17h.01',
    mcp: 'M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4',
    skills: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2ZM19 3v4M17 5h4M5 17v4M3 19h4',
    settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM10.3 3h3.4l.5 2.5 2 1.1 2.4-.8 1.7 2.9-1.9 1.7v2.3l1.9 1.7-1.7 2.9-2.4-.8-2 1.1-.5 2.5h-3.4l-.5-2.5-2-1.1-2.4.8-1.7-2.9 1.9-1.7v-2.3L3.7 8.7l1.7-2.9 2.4.8 2-1.1Z',
    palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.6-2.2-.5-1.5.3-2.8 2-2.8H18a3 3 0 0 0 3-3.5C20.5 7 16.7 3 12 3ZM7.5 12h.1M9 7.8h.1M14 7h.1M17.3 10.3h.1',
    quit: 'M12 3v9M6.5 6.5a8 8 0 1 0 11 0', home: 'M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-6h4v6',
    plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M18 6 6 18', folder: 'M3 18V6a1 1 0 0 1 1-1h5l2 2.5h9a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z', files: 'M6 3h8l5 5v13H6ZM14 3v5h5',
    chats: 'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 16h-8l-5 4v-4H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 4ZM8 8.5h8M8 12h5', workspace: 'M3 4h18v15H3ZM3 8h18M8 8v11', search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    arrow: 'm9 5 7 7-7 7', back: 'm15 5-7 7 7 7', up: 'm5 15 7-7 7 7', external: 'M14 3h7v7M21 3 10 14M10 3H3v18h18v-7',
    speaker: 'M4 9h4l5-4v14l-5-4H4ZM17 8a6 6 0 0 1 0 8M20 5a10 10 0 0 1 0 14', pause: 'M8 5v14M16 5v14', play: 'm8 4 12 8-12 8Z',
    mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8', stop: 'M6 6h12v12H6Z',
    keyboard: 'M2 5h20v14H2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 13h.1M10 13h.1M14 13h.1M18 13h.1M7 16h10',
    send: 'm4 4 17 8-17 8 4-8ZM8 12h13', pin: 'm8 3 8 0-1 7 4 4H5l4-4ZM12 14v7', more: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
    terminal: 'm5 7 5 5-5 5M13 17h6', bell: 'M5 16h14l-2-3V8a5 5 0 0 0-10 0v5ZM10 20h4', 'bell-off': 'M5 16h14l-2-3V8a5 5 0 0 0-10 0v5ZM10 20h4M3 3l18 18', refresh: 'M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 2M18 18A8 8 0 0 1 5 16',
    down: 'm5 9 7 7 7-7', enter: 'M19 4v9H5m5-5-5 5 5 5', tab: 'M4 12h13m-5-5 5 5-5 5M20 5v14', escape: 'M14 4h6v16h-6M16 12H4m5-5-5 5 5 5', copy: 'M9 9h12v12H9ZM15 9V3H3v12h6', edit: 'M4 20h4L19 9l-4-4L4 16ZM13 7l4 4', trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
    history: 'M3 5v5h5M4 9a9 9 0 1 1 0 6M12 7v5l3 2', eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6', attach: 'm8 13 7-7a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L13 2M5 15l9-9', clean: 'm9 4 11 11M6 7l11 11-4 4L2 11ZM2 22h20',
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true"><path d={paths[name] || paths.files} /></svg>
}
