import { useEffect, useState } from 'react'
import { api, useDesktop } from './client'
import { useMobileAccess, type MobileState } from './useMobileAccess'
import { Icon } from './Icons'
import './mobile-access.css'

interface Pairing { url: string; code: string; expires: number; qr: string }

export default function PhoneSettings() {
  const desktop = useDesktop()
  const [state, setState] = useMobileAccess()
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [probe, setProbe] = useState<{ ready: boolean; message: string } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  async function action(route: string, data = {}) {
    setBusy(true); setError('')
    try { setState(await api<MobileState>(`/mobile/${route}`, data)); if (route === 'disable' || route === 'approve') setPairing(null) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  async function pair() {
    setBusy(true); setError('')
    try {
      if (!state?.enabled) setState(await api<MobileState>('/mobile/enable', {}))
      setPairing(await api<Pairing>('/mobile/pair', {})); setNow(Date.now())
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const connected = state?.devices.filter(device => device.connected).length || 0
  const waiting = (state?.pending || []).filter(item => item.expires > now)
  return <div className="mobile-access">
      <div className="mobile-access-status"><span className={state?.enabled ? 'online' : ''} />{connected ? `${connected} phone${connected === 1 ? '' : 's'} connected` : state?.enabled ? 'Ready for your phone' : 'Mobile access is off'}</div>
      {waiting.map(item => <div className="mobile-pair-request" key={item.id}><strong>{item.name} wants to connect</strong><p>Check that this code matches the one on your phone.</p><code>{item.code}</code><div><button className="desk-primary" disabled={busy} onClick={() => action('approve', { id: item.id })}>Connect phone</button><button disabled={busy} onClick={() => action('revoke', { id: item.id })}>Decline</button></div></div>)}
      {pairing && pairing.expires > now && !waiting.length && <div className="mobile-qr"><img src={pairing.qr} alt="Scan to connect this phone to Bruny" width="224" height="224" /><strong>Scan with your phone camera</strong><span>Or enter code <b>{pairing.code}</b> in the mobile app</span><p>Expires in {Math.ceil((pairing.expires - now) / 60000)} min. Confirm the connection here after scanning.</p><button onClick={() => navigator.clipboard.writeText(pairing.url).catch(() => setError('Could not copy the link. Scan the QR code instead.'))}>Copy connection link</button></div>}
      {!waiting.length && <button className="desk-primary" onClick={pair} disabled={busy || !desktop.connected}><Icon name="phone" size={17} />{busy ? 'Preparing connection…' : pairing && pairing.expires <= now ? 'Create a new QR code' : state?.enabled ? 'Connect another phone' : 'Enable & show QR code'}</button>}
      {(error || state?.error) && <div className="desk-error-inline" role="alert">{error || state?.error}<button aria-label="Dismiss mobile error" onClick={() => { setError(''); setState(current => current && { ...current, error: '' }) }}><Icon name="close" size={14} /></button></div>}
      {!!state?.devices.length && <div className="mobile-device-list"><h3>Your devices</h3>{state.devices.map(device => <div key={device.id}><Icon name="phone" /><span><strong>{device.name}</strong><small>{device.connected ? 'Connected now' : device.lastSeen ? `Last connected ${new Date(device.lastSeen).toLocaleString()}` : 'Paired · waiting for phone'}</small></span><button disabled={busy} onClick={() => action('revoke', { id: device.id })}>Disconnect</button></div>)}</div>}
      <details className="mobile-setup" open={!state?.enabled}><summary>First connection</summary><ol><li>Install <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> on this computer and your phone.</li><li>Sign in to the same Tailscale account on both devices. Keep it connected.</li><li>Enable mobile access here, scan the QR code, then confirm the matching code.</li><li>On your phone, add Bruny to your Home Screen from the browser menu.</li></ol><p>If HTTPS needs enabling, follow the <a href="https://tailscale.com/docs/features/tailscale-serve" target="_blank" rel="noreferrer">Tailscale Serve setup</a>.</p><button disabled={busy} onClick={async () => { setBusy(true); try { setProbe(await api('/mobile/check')) } catch { setError('Could not check Tailscale.') } finally { setBusy(false) } }}>Check Tailscale</button>{probe && <p role="status">{probe.ready ? 'Tailscale is ready. Enable mobile access above.' : probe.message}</p>}</details>
      <footer className="mobile-access-footer"><span>Keep this computer awake and Bruny running. A phone can send tasks with the chat's existing permissions.</span>{state?.enabled && <button disabled={busy} onClick={() => action('disable')}>Turn off mobile access</button>}</footer>
  </div>
}
