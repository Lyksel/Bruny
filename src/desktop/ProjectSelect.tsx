import { useState } from 'react'

// `auto` offers the project's own tabs, which undefined stands for.
export default function ProjectSelect({ value, groups, onChange, auto }: { value: string | null | undefined; groups: string[]; onChange: (group: string | null | undefined) => void; auto?: string }) {
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const options = value && !groups.includes(value) ? [value, ...groups] : groups
  const commit = () => { const name = draft.trim(); if (!name) return; onChange(name); setCreating(false); setDraft('') }
  return <div className="group-picker">
    <select aria-label="Project tabs" value={creating ? '__new' : value === undefined ? '__auto' : value || ''} onChange={event => { if (event.target.value === '__new') { setCreating(true); setDraft('') } else { setCreating(false); onChange(event.target.value === '__auto' ? undefined : event.target.value || null) } }}>
      {auto && <option value="__auto">{auto}</option>}
      <option value="">No project</option>
      {options.map(name => <option key={name} value={name}>{name}</option>)}
      <option value="__new">New project…</option>
    </select>
    {creating && <div className="group-new"><input autoFocus placeholder="Project name · English" aria-label="New project name" value={draft} maxLength={60} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit() } if (event.key === 'Escape') { event.stopPropagation(); setCreating(false) } }} /><button type="button" onClick={commit} disabled={!draft.trim()}>Add</button></div>}
  </div>
}
