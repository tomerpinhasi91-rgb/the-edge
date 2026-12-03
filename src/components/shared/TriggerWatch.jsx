// ⚡ Trigger watch — companies in your territory showing events that usually come before an
// equipment purchase: new plant/expansion, capex, grants, new retail listings, hiring, acquisitions,
// regulation changes. Shows last night's scan automatically; "Scan now" runs a fresh one.
import { useState, useEffect } from 'react'
import { useApp } from '../../lib/context'
import { sb, uid } from '../../lib/supabase'
import { scanTriggers } from '../../lib/ai'
import { loadProfile } from '../../lib/helpers'
import { isDemoUser, delay } from '../../lib/demo'
import Spinner from '../ui/Spinner'

const TRIGGER_STYLE = {
  expansion:   { bg: '#FCEBEB', color: '#A32D2D', icon: '🏭' },
  investment:  { bg: '#FCEBEB', color: '#A32D2D', icon: '💰' },
  grant:       { bg: '#E1F5EE', color: '#0F6E56', icon: '🎁' },
  retail:      { bg: '#FAEEDA', color: '#BA7517', icon: '🛒' },
  hiring:      { bg: '#FAEEDA', color: '#BA7517', icon: '👷' },
  acquisition: { bg: '#E6F1FB', color: '#185FA5', icon: '🤝' },
  regulation:  { bg: '#E6F1FB', color: '#185FA5', icon: '📜' },
}

const DEMO_TRIGGERS = [
  { company: 'Golden West Smallgoods', trigger: 'expansion', trigger_label: 'New plant / expansion', title: '$6.5M Canning Vale facility upgrade announced', body: 'Golden West is adding two new production lines at its Canning Vale site to meet a new national supermarket contract. Construction starts in February.', why_it_matters: 'New lines need new tray-sealing and case-packing capacity — the equipment spec is being written now.', action: 'Call the operations manager this week and ask who is writing the line specification.', source_url: '', date: 'Nov 2026' },
  { company: 'Barossa Fresh Meals', trigger: 'grant', trigger_label: 'Grant / funding', title: 'Awarded $250K SA manufacturing growth grant', body: 'Barossa Fresh Meals received a state grant to automate its ready-meal packing line, matched by company investment.', why_it_matters: 'Grant money for automation has a spend deadline — they need a supplier fast.', action: 'Email the GM congratulating them and offer a line assessment before Christmas.', source_url: '', date: 'Oct 2026' },
  { company: 'Swan Valley Bakehouse', trigger: 'retail', trigger_label: 'New retail listing / product launch', title: 'New range ranged in 120 Woolworths stores', body: 'A new sourdough range has been ranged in Woolworths across WA and SA from January.', why_it_matters: 'Retail volumes usually outgrow manual bagging and flow-wrapping within months.', action: 'Ask how they plan to pack the new volume and offer a flow-wrap trial.', source_url: '', date: 'Nov 2026' },
]

const LS_KEY = (id) => 'te_triggers_' + id
const readLocal = (id) => { try { const v = JSON.parse(localStorage.getItem(LS_KEY(id)) || 'null'); return v && Array.isArray(v.items) ? v : null } catch (e) { return null } }
const writeLocal = (id, v) => { try { localStorage.setItem(LS_KEY(id), JSON.stringify(v)) } catch (e) {} }
const stamp = (t) => t.at || (t.date ? t.date + 'T04:00:00' : '') // nightly scans store a date only (~4am)
const label = (t) => {
  if (!t.at) return t.date === new Date().toLocaleDateString('en-CA') ? 'last night' : t.date
  const d = new Date(t.at)
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })
}

export default function TriggerWatch({ goToResearch, setActiveId, setView }) {
  const { user, leads, dealAccounts, saveAccount, showToast } = useApp()
  const [items, setItems] = useState([])
  const [asOf, setAsOf] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(null)
  const profile = user ? (loadProfile(user.id) || {}) : {}
  const known = new Set([...(leads || []), ...(dealAccounts || [])].map(a => (a.name || '').toLowerCase()))

  // Show the most recent results: your last manual scan (kept on this device and on your account)
  // or last night's scan — whichever is newer
  useEffect(() => {
    if (!user) return
    if (isDemoUser(user)) { setItems(DEMO_TRIGGERS); setAsOf('last night'); return }
    const local = readLocal(user.id)
    if (local) { setItems(local.items); setAsOf(label(local)) }
    sb.auth.getUser().then(({ data }) => {
      const t = data?.user?.user_metadata?.te_triggers
      if (t && Array.isArray(t.items) && (!local || stamp(t) > stamp(local))) {
        setItems(t.items); setAsOf(label(t)); writeLocal(user.id, t)
      }
    }).catch(() => {})
  }, [user])

  const scan = async () => {
    setLoading(true)
    try {
      if (isDemoUser(user)) { await delay(1800); setItems(DEMO_TRIGGERS); setAsOf('just now'); setLoading(false); return }
      const res = await scanTriggers(profile, [...known])
      setItems(res.items || []); setAsOf('just now')
      if ((res.items || []).length) {
        const saved = { date: new Date().toLocaleDateString('en-CA'), at: new Date().toISOString(), items: res.items }
        writeLocal(user.id, saved)
        // Also keep it on your account so it shows on your phone and laptop
        const meta = (await sb.auth.getUser()).data?.user?.user_metadata || {}
        sb.auth.updateUser({ data: { ...meta, te_triggers: saved } }).catch(() => {})
      }
      if (!(res.items || []).length) showToast('No strong buying triggers this month — try again in a few days', 'error')
    } catch (e) { showToast(e.message, 'error') }
    setLoading(false)
  }

  const saveLead = async (t) => {
    setSaving(t.company)
    try {
      const today = new Date().toISOString().split('T')[0]
      const lead = {
        id: uid(), _type: 'lead', name: t.company, savedAt: today, why: t.why_it_matters || t.title,
        location: (profile.territory || ''), industry: profile.targetMarket || '',
        signals: [{ id: uid(), priority: ['expansion', 'investment'].includes(t.trigger) ? 'urgent' : 'watch', title: t.title, body: t.body, action: t.action, source: 'Trigger watch', source_url: t.source_url || '', date: today, signal_date: t.date || '' }],
        contacts: [], activities: [], checklist: [], coach_sessions: []
      }
      await saveAccount(lead)
      showToast(t.company + ' saved as lead', 'success')
      setActiveId(lead.id); setView('lead')
    } catch (e) { showToast(e.message, 'error') }
    setSaving(null)
  }

  const missingProfile = !profile.territory || !profile.targetMarket

  return (
    <div>
      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>Buying triggers in your territory</div>
            <div style={{ fontSize: 12, color: '#6b7280' }}>
              New plants, capex, grants, new retail listings, hiring and acquisitions — events that usually come before an equipment purchase.
              {asOf && <> Showing results from <b>{asOf}</b>.</>}
            </div>
          </div>
          <button className="btn btn-primary" onClick={scan} disabled={loading}>{loading ? <><Spinner /> Scanning…</> : '⚡ Scan now'}</button>
        </div>
        {missingProfile && (
          <div style={{ fontSize: 12, color: '#BA7517', marginTop: 8 }}>
            Using defaults (food manufacturers in WA and SA). Set your territory and target market in Profile to tune the scan — saving your profile also turns on the nightly scan.
          </div>
        )}
      </div>

      {loading && <div style={{ display: 'flex', gap: 10, alignItems: 'center', color: '#6b7280', fontSize: 13, padding: '20px 4px' }}><Spinner dark /> Checking news, grants, retail launches and job ads…</div>}

      {!loading && items.length === 0 && (
        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#9ca3af', fontSize: 13 }}>No triggers yet — click Scan now. The nightly scan will also fill this in each morning.</div>
      )}

      {items.map((t, i) => {
        const st = TRIGGER_STYLE[t.trigger] || TRIGGER_STYLE.regulation
        const inPipeline = known.has((t.company || '').toLowerCase())
        return (
          <div key={i} className="card" style={{ marginBottom: 10, borderLeft: '3px solid ' + st.color }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: st.bg, color: st.color, textTransform: 'uppercase' }}>{st.icon} {t.trigger_label}</span>
                  {t.date && <span style={{ fontSize: 11, color: '#9ca3af' }}>{t.date}</span>}
                  {inPipeline && <span style={{ fontSize: 10, color: '#0F6E56', fontWeight: 600 }}>In your pipeline</span>}
                </div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{t.company}</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#374151', marginTop: 2 }}>{t.title}</div>
                <div style={{ fontSize: 12, color: '#374151', marginTop: 4, lineHeight: 1.5 }}>{t.body}</div>
                {t.why_it_matters && <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4, fontStyle: 'italic' }}>{t.why_it_matters}</div>}
                <div style={{ fontSize: 12, color: '#0F6E56', fontWeight: 600, marginTop: 4 }}>→ {t.action}</div>
                {t.source_url && <a href={t.source_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#185FA5' }}>Source</a>}
              </div>
              {t.company !== 'Industry-wide' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => goToResearch(t.company)}>🔍 Research</button>
                  {!inPipeline && <button className="btn btn-secondary btn-sm" onClick={() => saveLead(t)} disabled={saving === t.company}>{saving === t.company ? 'Saving…' : '+ Save as lead'}</button>}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
