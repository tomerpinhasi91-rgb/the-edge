// Shown after opening a "reset your password" email link: you're signed in, now choose a new password
import { useState, useEffect } from 'react'
import { sb, RECOVERY_LINK } from '../../lib/supabase'
import { useApp } from '../../lib/context'
import Spinner from './Spinner'

export default function NewPassword() {
  const { user, showToast } = useApp()
  const [open, setOpen] = useState(RECOVERY_LINK)
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState('')
  const [err, setErr] = useState(''), [saving, setSaving] = useState(false)
  useEffect(() => {
    const { data: { subscription } } = sb.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') setOpen(true) })
    return () => subscription.unsubscribe()
  }, [])
  if (!open || !user) return null
  const save = async () => {
    if (pw.length < 8) { setErr('Use at least 8 characters'); return }
    if (pw !== pw2) { setErr("The two passwords don't match"); return }
    setSaving(true); setErr('')
    const { error } = await sb.auth.updateUser({ password: pw })
    setSaving(false)
    if (error) { setErr(error.message); return }
    showToast('Password changed ✅', 'success'); setOpen(false)
  }
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 14, padding: 24, width: '100%', maxWidth: 380 }}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Choose a new password</div>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 16 }}>For {user.email}</div>
        <label className="form-label">New password</label>
        <input className="form-input" type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus aria-label="New password" />
        <label className="form-label" style={{ marginTop: 12 }}>Type it again</label>
        <input className="form-input" type="password" value={pw2} onChange={e => setPw2(e.target.value)} onKeyDown={e => e.key === 'Enter' && save()} aria-label="Repeat new password" />
        {err && <div style={{ color: '#A32D2D', fontSize: 13, marginTop: 10 }}>{err}</div>}
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} onClick={save} disabled={saving}>{saving ? <Spinner /> : 'Save new password'}</button>
      </div>
    </div>
  )
}
