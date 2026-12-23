import type { AccountInfo } from '../desktop/types'
import { accountNote } from '../lib/accounts'

/** Which account of the agent a chat uses, with what is used of its limits. The person decides. */
export default function AccountChoice({ accounts, value, onChange }: { accounts: AccountInfo[]; value?: string; onChange: (id: string) => void }) {
  return <div className="place-choice account-choice" role="radiogroup" aria-label="Which account the chat uses">{accounts.map(item => <button key={item.id} type="button" role="radio" aria-checked={value === item.id} onClick={() => onChange(item.id)}><strong>{item.name}</strong><small>{accountNote(item)}</small></button>)}</div>
}
