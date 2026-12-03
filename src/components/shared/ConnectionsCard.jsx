// Profile → Connections: Outlook and phone alerts for this user.
import { useEffect, useState } from 'react'
import { useApp } from '../../lib/context'
import { useOutlookStatus, connectOutlook, disconnectOutlook } from '../../lib/outlook'
import { pushSupported, currentPushSubscription, enablePush, disablePush, testPush, isIOSNotInstalled } from '../../lib/push'
import Spinner from '../ui/Spinner'

const Row = ({ icon, title, desc, children }) => (
  <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '12px 0', borderTop: '0.5px solid #f3f3f3', flexWrap: 'wrap' }}>
    <div style={{ fontSize: 22, width: 28, textAlign: 'center' }}>{icon}</div>
    <div style={{ flex: 1, minWidth: 200 }}>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>{desc}</div>
    </div>
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>{children}</div>
  </div>
)

export default function ConnectionsCard() {
  const { showToast } = useApp()
  const outlook = useOutlookStatus()
  const [busy, setBusy] = useState('')
  const [pushOn, setPushOn] = useState(false)

  useEffect(() => { currentPushSubscription().then(s => setPushOn(!!s)).catch(() => {}) }, [])

  const run = async (key, fn, okMsg) => {
    setBusy(key)
    try { await fn(); if (okMsg) showToast(okMsg, 'success') } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-title">Connections</div>

      <Row icon="📧" title="Microsoft 365 / Outlook"
        desc={outlook.connected
          ? <>Connected as <b>{outlook.email}</b>. Send AI-drafted emails from your own mailbox, customer replies are logged to the right account overnight, and today's meetings appear in your morning briefing.</>
          : outlook.configured
            ? 'Send emails from your own mailbox, log customer replies to the right account automatically, and get call prep for today\'s meetings.'
            : 'Not set up yet — your admin needs to add the Microsoft app keys in Vercel (see setup guide).'}>
        {outlook.configured && !outlook.connected && <button className="btn btn-primary btn-sm" disabled={busy === 'ol'} onClick={() => run('ol', connectOutlook)}>{busy === 'ol' ? <Spinner /> : 'Connect Outlook'}</button>}
        {outlook.connected && <button className="btn btn-secondary btn-sm" disabled={busy === 'ol'} onClick={() => run('ol', disconnectOutlook, 'Outlook disconnected')}>Disconnect</button>}
      </Row>

      <Row icon="📱" title="Phone alerts"
        desc={!pushSupported() && isIOSNotInstalled()
          ? 'On iPhone: add the edge to your Home Screen first (Share → Add to Home Screen), open it from there, then turn this on.'
          : pushOn ? 'On for this device. You\'ll get a notification for urgent signals and hot buying triggers each morning.' : 'Get a notification on this device for urgent signals and hot buying triggers (new plants, approvals, capex).'}>
        {pushSupported() && !pushOn && <button className="btn btn-primary btn-sm" disabled={busy === 'push'} onClick={() => run('push', async () => { await enablePush(); setPushOn(true) }, 'Phone alerts on')}>{busy === 'push' ? <Spinner /> : 'Turn on'}</button>}
        {pushOn && <>
          <button className="btn btn-secondary btn-sm" disabled={busy === 'test'} onClick={() => run('test', async () => {
            showToast('Sending in 5 seconds — go to your home screen or lock your phone', 'success')
            const r = await testPush(5)
            if (r.sent) return
            if (r.skipped) throw new Error(r.skipped)
            if (!r.devices) throw new Error('This device is not registered yet — tap Turn off, then Turn on again')
            throw new Error('Could not send: ' + (r.errors || []).join(' | '))
          }, 'Test sent ✅ — you should see it now')}>{busy === 'test' ? 'Sending…' : 'Send test'}</button>
          <button className="btn btn-secondary btn-sm" disabled={busy === 'push'} onClick={() => run('push', async () => { await disablePush(); setPushOn(false) }, 'Phone alerts off')}>Turn off</button>
        </>}
      </Row>
    </div>
  )
}
