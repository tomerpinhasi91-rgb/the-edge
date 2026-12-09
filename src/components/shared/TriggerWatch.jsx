// ⚡ Trigger watch — companies in your territory showing events that usually come before an
// equipment purchase: new plant/expansion, capex, grants, new retail listings, hiring, acquisitions,
// regulation changes. Shows last night's scan automatically; "Scan now" runs a fresh one.
import { useState, useEffect } from 'react'
import { useApp } from '../../lib/context'
import { sb, uid } from '../../lib/supabase'
import { scanTriggers, readArticleSignals } from '../../lib/ai'
import { loadProfile } from '../../lib/helpers'
import { isDemoUser, delay } from '../../lib/demo'
import Spinner from '../ui/Spinner'

const TRIGGER_STYLE = {
  approval:    { bg: '#FCEBEB', color: '#A32D2D', icon: '📐' },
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

// Signals from links shared into the app (Android share sheet) or pasted
export const SHARE_KEY = 'te_share'
const firstUrl = (s) => (String(s || '').match(/https?:\/\/[^\s"'<>]+/) || [''])[0]
const sourceIcon = (n = '') => n === 'LinkedIn' ? '💼' : /gov|planning/i.test(n) ? '🏛️' : '📰'
const DEMO_ARTICLE = [
  { company: 'Tip Top (George Weston Foods)', trigger: 'expansion', trigger_label: 'New plant / expansion', title: '$130M Canning Vale bakery rebuild with a new bread line', body: 'Tip Top is rebuilding its Canning Vale bakery and adding a new high-speed bread line.', why_it_matters: 'A new bread line needs bagging, flow-wrap and end-of-line packing.', action: 'Find the project engineer on LinkedIn and ask where they are up to with end-of-line packaging.', location: 'Canning Vale WA', in_territory: true, source_name: 'Packaging News', source_url: '', date: 'Dec 2026' },
  { company: 'Safcol', trigger: 'expansion', trigger_label: 'New plant / expansion', title: '$80M seafood facility at Edinburgh SA', body: 'Safcol is building a new Edinburgh facility to replace its Elizabeth site.', why_it_matters: 'A new building means a new line layout — weighing, sealing and case packing get specced together.', action: 'Call the operations manager and ask who owns the packaging scope for the move.', location: 'Edinburgh SA', in_territory: true, source_name: 'Packaging News', source_url: '', date: 'Dec 2026' },
  { company: 'Mars Petcare', trigger: 'investment', trigger_label: 'Capex / automation investment', title: '$112.6M wet cat food pouch facility', body: 'New pouch facility with automation at Wodonga.', why_it_matters: 'Outside your territory.', action: 'Pass to the VIC rep.', location: 'Wodonga VIC', in_territory: false, source_name: 'Packaging News', source_url: '', date: 'Dec 2026' },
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
  const [link, setLink] = useState('')
  const [pasted, setPasted] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const [reading, setReading] = useState(false)
  const [found, setFound] = useState(null) // { title, items } from the last article read
  const [showOutside, setShowOutside] = useState(false)
  const profile = user ? (loadProfile(user.id) || {}) : {}
  const all = [...(leads || []), ...(dealAccounts || [])]
  const known = new Set(all.map(a => (a.name || '').toLowerCase()))
  // Loose match so "Tip Top (George Weston Foods)" finds your "Tip Top Bakeries" account
  const norm = (n) => String(n || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/\b(pty|ltd|limited|group|australia|foods?|the|co)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
  const matchAccount = (name) => {
    const n = norm(name); if (!n) return null
    return all.find(a => { const m = norm(a.name); return m && (m === n || (m.length > 3 && n.includes(m)) || (n.length > 3 && m.includes(n))) }) || null
  }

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
      // Also kept on your account so it shows on your phone and laptop
      if ((res.items || []).length) persist(res.items)
      if (!(res.items || []).length) showToast('No strong buying triggers this month — try again in a few days', 'error')
    } catch (e) { showToast(e.message, 'error') }
    setLoading(false)
  }

  const persist = async (list) => {
    const saved = { date: new Date().toLocaleDateString('en-CA'), at: new Date().toISOString(), items: list }
    writeLocal(user.id, saved)
    try {
      const meta = (await sb.auth.getUser()).data?.user?.user_metadata || {}
      await sb.auth.updateUser({ data: { ...meta, te_triggers: saved } })
    } catch (e) {}
  }

  // Read one article or post: link, pasted text, or something shared from another app
  const readArticle = async (opts) => {
    const url = (opts?.url ?? link).trim(), text = (opts?.text ?? pasted).trim()
    if (!url && !text) { showToast('Paste a link or the post text first', 'error'); return }
    setReading(true); setFound(null); setShowOutside(false)
    try {
      if (isDemoUser(user)) { await delay(1500); setFound({ title: 'More than $1 billion: the year in plant investment', items: DEMO_ARTICLE }); setReading(false); return }
      const res = await readArticleSignals(profile, { url, text }, [...known])
      if (res.error) { showToast(res.error, 'error'); if (/linkedin|paste/i.test(res.error)) setShowPaste(true) }
      const got = res.items || []
      setFound({ title: res.title || '', items: got })
      if (!got.length && !res.error) showToast('No buying signals found in that one', 'error')
      // Keep the territory ones with your trigger list so they are still here next time
      const keep = got.filter(t => t.in_territory !== false)
      if (keep.length) {
        const key = (t) => (t.company + '|' + t.title).toLowerCase()
        const have = new Set(keep.map(key))
        const merged = [...keep, ...items.filter(t => !have.has(key(t)))].slice(0, 40)
        setItems(merged); setAsOf('just now'); persist(merged)
      }
      if (got.length) { setLink(''); setPasted('') }
    } catch (e) { showToast(e.message, 'error') }
    setReading(false)
  }

  // Shared from LinkedIn / a magazine app on your phone → read it straight away
  // (on open, or when something is shared while this tab is already showing)
  useEffect(() => {
    if (!user) return
    const take = () => {
      let shared = null
      try { shared = JSON.parse(sessionStorage.getItem(SHARE_KEY) || 'null'); sessionStorage.removeItem(SHARE_KEY) } catch (e) {}
      if (!shared) return
      const url = shared.url || firstUrl(shared.text)
      const text = (shared.text || '').replace(url, '').trim()
      setLink(url); if (text.length > 120) { setPasted(text); setShowPaste(true) }
      readArticle({ url, text: text.length > 120 ? text : '' })
    }
    take()
    const onShared = () => setTimeout(take, 30)
    window.addEventListener('edge:shared', onShared)
    return () => window.removeEventListener('edge:shared', onShared)
  }, [user])

  // Add the signal to an account or lead you already have
  const addToAccount = async (t, acc) => {
    setSaving(t.company + t.title)
    try {
      const today = new Date().toISOString().split('T')[0]
      const sig = { id: uid(), priority: ['approval', 'expansion', 'investment'].includes(t.trigger) ? 'urgent' : 'watch', title: t.title, body: t.body, action: t.action, source: t.source_name || 'Trigger watch', source_url: t.source_url || '', date: today, signal_date: t.date || '' }
      await saveAccount({ ...acc, signals: [sig, ...(acc.signals || [])] })
      showToast('Added to ' + acc.name, 'success')
    } catch (e) { showToast(e.message, 'error') }
    setSaving(null)
  }

  const saveLead = async (t) => {
    setSaving(t.company)
    try {
      const today = new Date().toISOString().split('T')[0]
      const lead = {
        id: uid(), _type: 'lead', name: t.company, savedAt: today, why: t.why_it_matters || t.title,
        location: t.location || (profile.territory || ''), industry: profile.targetMarket || '',
        signals: [{ id: uid(), priority: ['approval', 'expansion', 'investment'].includes(t.trigger) ? 'urgent' : 'watch', title: t.title, body: t.body, action: t.action, source: t.source_name || 'Trigger watch', source_url: t.source_url || '', date: today, signal_date: t.date || '' }],
        contacts: [], activities: [], checklist: [], coach_sessions: []
      }
      await saveAccount(lead)
      showToast(t.company + ' saved as lead', 'success')
      setActiveId(lead.id); setView('lead')
    } catch (e) { showToast(e.message, 'error') }
    setSaving(null)
  }

  const renderCard = (t, key) => {
    const st = TRIGGER_STYLE[t.trigger] || TRIGGER_STYLE.regulation
    const acc = t.company !== 'Industry-wide' ? matchAccount(t.company) : null
    const busy = saving === t.company + t.title || saving === t.company
    return (
      <div key={key} className="card" style={{ marginBottom: 10, borderLeft: '3px solid ' + st.color, opacity: t.in_territory === false ? 0.75 : 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
              <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: st.bg, color: st.color, textTransform: 'uppercase' }}>{st.icon} {t.trigger_label}</span>
              {t.source_name && <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 20, background: '#F1EFE8', color: '#444441' }}>{sourceIcon(t.source_name)} {t.source_name}</span>}
              {t.date && <span style={{ fontSize: 11, color: '#9ca3af' }}>{t.date}</span>}
              {acc && <span style={{ fontSize: 10, color: '#0F6E56', fontWeight: 600 }}>In your pipeline</span>}
              {t.in_territory === false && <span style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600 }}>Outside territory</span>}
            </div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{t.company}{t.location && <span style={{ fontSize: 12, fontWeight: 400, color: '#6b7280' }}> · {t.location}</span>}</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#374151', marginTop: 2 }}>{t.title}</div>
            <div style={{ fontSize: 12, color: '#374151', marginTop: 4, lineHeight: 1.5 }}>{t.body}</div>
            {t.why_it_matters && <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4, fontStyle: 'italic' }}>{t.why_it_matters}</div>}
            {t.action && <div style={{ fontSize: 12, color: '#0F6E56', fontWeight: 600, marginTop: 4 }}>→ {t.action}</div>}
            {t.source_url && <a href={t.source_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#185FA5' }}>Source</a>}
          </div>
          {t.company !== 'Industry-wide' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
              <button className="btn btn-primary btn-sm" onClick={() => goToResearch(t.company)}>🔍 Research</button>
              {acc
                ? <button className="btn btn-secondary btn-sm" onClick={() => addToAccount(t, acc)} disabled={busy}>{busy ? 'Adding…' : '+ Add to ' + (acc.name.length > 18 ? acc.name.slice(0, 16) + '…' : acc.name)}</button>
                : <button className="btn btn-secondary btn-sm" onClick={() => saveLead(t)} disabled={busy}>{busy ? 'Saving…' : '+ Save as lead'}</button>}
            </div>
          )}
        </div>
      </div>
    )
  }

  const missingProfile = !profile.territory || !profile.targetMarket

  return (
    <div>
      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>Buying triggers in your territory</div>
            <div style={{ fontSize: 12, color: '#6b7280' }}>
              New plants, capex, planning approvals, grants, retail listings, hiring and acquisitions — from news, trade magazines (Packaging News, Food & Drink Business, Inside FMCG…) and LinkedIn posts.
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

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>📰 Read an article or LinkedIn post</div>
        <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>Paste a link from a trade magazine, news site or newsletter. Every project in it is pulled out and matched to your pipeline. On your phone you can also share straight from LinkedIn or a browser to The Edge.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 220 }} placeholder="https://www.packagingnews.com.au/…" value={link} onChange={e => setLink(e.target.value)} onKeyDown={e => e.key === 'Enter' && readArticle()} aria-label="Article link" />
          <button className="btn btn-primary" onClick={() => readArticle()} disabled={reading}>{reading ? <><Spinner /> Reading…</> : 'Find signals'}</button>
        </div>
        {!showPaste
          ? <button className="btn btn-ghost btn-sm" style={{ marginTop: 6, padding: 0, fontSize: 12, color: '#185FA5' }} onClick={() => setShowPaste(true)}>LinkedIn post or paywalled article? Paste the text instead</button>
          : <textarea className="form-input" style={{ marginTop: 8, width: '100%', minHeight: 90, fontSize: 13 }} placeholder="Paste the post or article text here (LinkedIn hides posts from outside readers, so copy the text)" value={pasted} onChange={e => setPasted(e.target.value)} aria-label="Article text" />}
        {reading && <div style={{ display: 'flex', gap: 10, alignItems: 'center', color: '#6b7280', fontSize: 13, paddingTop: 12 }}><Spinner dark /> Reading the article and pulling out every project…</div>}
        {found && !reading && (() => {
          const inT = found.items.filter(t => t.in_territory !== false), out = found.items.filter(t => t.in_territory === false)
          return (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 12, color: '#374151', marginBottom: 8 }}>
                {found.title && <b>{found.title} · </b>}✅ {inT.length} in your territory{out.length ? ', ' + out.length + ' elsewhere' : ''}{inT.length ? ' — added to the top of your trigger list below' : ''}
              </div>
              {out.length > 0 && <button className="btn btn-ghost btn-sm" style={{ fontSize: 12 }} onClick={() => setShowOutside(v => !v)}>{showOutside ? 'Hide' : 'Show'} {out.length} outside your territory</button>}
              {showOutside && out.map((t, i) => renderCard(t, 'out' + i))}
            </div>
          )
        })()}
      </div>

      {loading && <div style={{ display: 'flex', gap: 10, alignItems: 'center', color: '#6b7280', fontSize: 13, padding: '20px 4px' }}><Spinner dark /> Checking news, trade magazines, LinkedIn, planning approvals, grants and job ads…</div>}

      {!loading && items.length === 0 && (
        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#9ca3af', fontSize: 13 }}>No triggers yet — click Scan now. The nightly scan will also fill this in each morning.</div>
      )}

      {items.map((t, i) => renderCard(t, 'scan' + i))}
    </div>
  )
}
