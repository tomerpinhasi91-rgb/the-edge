import { useState, useEffect } from 'react'
import { useApp } from '../lib/context'
import { uid } from '../lib/supabase'
import { callAI, serperSearch, serperMapsSearch, tavilySearch, hunterSearch, hunterPersonEmail, scoreLead, extractJSON, extractSignals, buildSearchQuery, buildAIContext, getResearchCache, setResearchCache, findDecisionMakers, authedPost } from '../lib/ai'
import { ev } from '../lib/analytics'
import { isDemoUser, getDemoKey, DEMO_RESEARCH, DEMO_EMAILS, DEMO_PROSPECTS, delay } from '../lib/demo'
import { initials, cleanDomain, loadProfile, buildRepContext } from '../lib/helpers'
import { loadICP, scoreProspectICP, linkedInSearchStrings, buildICPContext } from '../lib/icp'
import MarketIntelPanel from '../components/shared/MarketIntelPanel'
import RFQReader from '../components/shared/RFQReader'
import Spinner from '../components/ui/Spinner'
import TriggerWatch from '../components/shared/TriggerWatch'
import { buildWinProfile, scoreLookalike, lookalikeStyle } from '../lib/lookalike'
import { findProspects } from '../lib/prospectSearch'
import { guessRole, STATUS_LABEL } from '../components/shared/ContactWaterfall'

// ── PWA Install Banner ───────────────────────────────────────────
function PWABanner() {
  const [prompt, setPrompt] = useState(null)
  const [dismissed, setDismissed] = useState(false)
  const [isIOS, setIsIOS] = useState(false)
  const [showIOSGuide, setShowIOSGuide] = useState(false)

  useEffect(() => {
    const ios = /iphone|ipad|ipod/.test(navigator.userAgent.toLowerCase()) && !window.MSStream
    const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches
    if (standalone) return // already installed
    if (ios) { setIsIOS(true); return }
    const handler = (e) => { e.preventDefault(); setPrompt(e) }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  if (dismissed) return null
  if (!prompt && !isIOS) return null

  const install = async () => {
    if (!prompt) return
    prompt.prompt()
    const { outcome } = await prompt.userChoice
    if (outcome === 'accepted') setDismissed(true)
    setPrompt(null)
  }

  return (
    <div style={{ background: '#0d2b1e', color: 'white', padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <div style={{ width: 32, height: 32, borderRadius: 8, background: '#0F6E56', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13, flexShrink: 0 }}>te</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>Install the edge</div>
        <div style={{ fontSize: 11, color: '#9FE1CB' }}>
          {isIOS ? 'Tap Share then "Add to Home Screen"' : 'Add to your home screen for quick access'}
        </div>
      </div>
      {isIOS ? (
        <button style={{ background: '#1D9E75', border: 'none', color: 'white', borderRadius: 8, padding: '6px 12px', fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
          onClick={() => setShowIOSGuide(!showIOSGuide)}>
          How?
        </button>
      ) : (
        <button style={{ background: '#1D9E75', border: 'none', color: 'white', borderRadius: 8, padding: '6px 12px', fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
          onClick={install}>
          Install
        </button>
      )}
      <button style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '0 4px' }}
        onClick={() => setDismissed(true)}>×</button>
      {showIOSGuide && (
        <div style={{ width: '100%', fontSize: 12, color: '#9FE1CB', paddingTop: 8, borderTop: '0.5px solid #1D4A34', lineHeight: 1.8 }}>
          1. Tap the <strong style={{ color: 'white' }}>Share</strong> button (box with arrow) in Safari<br />
          2. Scroll down and tap <strong style={{ color: 'white' }}>"Add to Home Screen"</strong><br />
          3. Tap <strong style={{ color: 'white' }}>Add</strong> — done! 🎉
        </div>
      )}
    </div>
  )
}

export default function LeadRoomView({ setView, setActiveId }) {
  const { user, leads, saveAccount, deleteAccount, showToast } = useApp()
  const [tab, setTab] = useState(() => { try { const t = sessionStorage.getItem('te_leadroom_tab'); sessionStorage.removeItem('te_leadroom_tab'); return t || 'prospect' } catch (e) { return 'prospect' } })
  // Something shared into the app while Lead Room is already open
  useEffect(() => {
    const go = () => { try { sessionStorage.removeItem('te_leadroom_tab') } catch (e) {} setTab('x'); setTimeout(() => setTab('triggers'), 0) }
    window.addEventListener('edge:shared', go)
    return () => window.removeEventListener('edge:shared', go)
  }, [])
  const [researchQuery, setResearchQuery] = useState('')
  const [emailQuery, setEmailQuery] = useState('')

  const TABS = [
    { key: 'triggers', label: '⚡ Triggers' },
    { key: 'prospect', label: '🎯 Prospects' },
    { key: 'research', label: '🔍 Research' },
    { key: 'email', label: '✉ Emails' },
    { key: 'saved', label: 'Saved (' + leads.length + ')' },
    { key: 'rfq', label: '📄 RFQ' },
  ]

  const goToEmail = (domain) => { setEmailQuery(domain); setTab('email') }
  const goToResearch = (name) => { setResearchQuery(name); setTab('research') }
  const [prospectQuery, setProspectQuery] = useState({ query: '', location: '' })
  const goToProspect = (query, location) => { setProspectQuery({ query, location }); setTab('prospect') }

  return (
    <>
      <PWABanner />
      <div className="topbar">
        <div style={{ fontSize: 17, fontWeight: 600 }}>Lead Room</div>
        <button className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setTab('saved')}>
          Saved leads ({leads.length})
        </button>
      </div>
      <div className="tabs">
        {TABS.map(t => <button key={t.key} className={'tab-btn' + (tab === t.key ? ' active' : '')} onClick={() => setTab(t.key)}>{t.label}</button>)}
      </div>
      <div className="main-content">
        {tab === 'prospect' && <ProspectFinder user={user} showToast={showToast} goToResearch={goToResearch} goToEmail={goToEmail} setView={setView} initialProspect={prospectQuery} />}
        {tab === 'research' && <CompanyResearch user={user} saveAccount={saveAccount} showToast={showToast} setActiveId={setActiveId} setView={setView} goToEmail={goToEmail} initialQuery={researchQuery} goToProspect={goToProspect} />}
        {tab === 'email' && <EmailFinder user={user} saveAccount={saveAccount} showToast={showToast} leads={leads} initialQuery={emailQuery} />}
        {tab === 'saved' && <SavedLeads leads={leads} deleteAccount={deleteAccount} setActiveId={setActiveId} setView={setView} showToast={showToast} saveAccount={saveAccount} user={user} />}
        {tab === 'rfq' && <RFQReader user={user} showToast={showToast} />}
        {tab === 'triggers' && <TriggerWatch goToResearch={goToResearch} setActiveId={setActiveId} setView={setView} />}
      </div>
    </>
  )
}

// #12 Simple sweep prompt for "sweep all" — lightweight, 3 signals max
const SWEEP_PROMPT_SIMPLE = (ctx) =>
  `B2B sales analyst. Return ONLY a JSON array — no markdown.
Schema: [{"priority":"urgent"|"watch"|"intel","title":"one line","body":"2 sentences","action":"one next step","source_url":"https://...","signal_date":"Month YYYY"}]
Rules: max 3 signals. Only NEW recent developments. Real facts only.
Context: ${ctx}`

// ICP fit badge colours
const ICP_BADGE = {
  strong:   { bg: '#E1F5EE', color: '#0F6E56', label: '✓ Strong ICP' },
  possible: { bg: '#FAEEDA', color: '#BA7517', label: '~ Possible fit' },
  low:      { bg: '#F3F4F6', color: '#9ca3af', label: 'Low fit' },
}

// ── Prospect feedback helpers (localStorage, zero tokens) ─────────
const PREFS_KEY = (uid) => `te_prospect_prefs_${uid}`
const loadPrefs = (uid) => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY(uid))) || { liked: [], blocked: [] } }
  catch { return { liked: [], blocked: [] } }
}
const savePrefs = (uid, p) => { try { localStorage.setItem(PREFS_KEY(uid), JSON.stringify(p)) } catch {} }

// ── Prospect Finder ──────────────────────────────────────────────
function ProspectFinder({ user, showToast, goToResearch, goToEmail, setView, initialProspect }) {
  const { accounts: allAccounts } = useApp()
  const winProfile = buildWinProfile(allAccounts || [])
  const [category, setCategory] = useState(initialProspect?.query || '')
  const [location, setLocation] = useState(initialProspect?.location || 'Australia')
  const [loading, setLoading] = useState(false)
  const [prospects, setProspects] = useState(() => lsGet(LS_PROSPECTS)?.results || [])
  const [status, setStatus] = useState(() => lsGet(LS_PROSPECTS) ? 'Showing last search — search again to refresh' : '')
  const [prefs, setPrefs] = useState(() => loadPrefs(user?.id))
  const [filterText, setFilterText] = useState('') // #3 result filter
  const [mapsOnly, setMapsOnly] = useState(false)  // #3 Maps-only toggle

  const icp = loadICP(user?.id)
  const hasICP = icp && icp.personas && icp.personas.some(p => p.industries || p.name)

  // Score + sort: ICP first, then boost liked categories to top
  const applyICP = (list) => {
    let result = hasICP
      ? list.map(p => ({ ...p, icpFit: scoreProspectICP(p, icp) }))
            .sort((a, b) => (b.icpFit?.score || 0) - (a.icpFit?.score || 0))
      : list
    // Boost liked categories — sort them above non-liked with same ICP score
    const likedCats = (prefs.liked || []).map(l => l.category.toLowerCase())
    if (likedCats.length) {
      result = result.sort((a, b) => {
        const aScore = (a.icpFit?.score || 0)
        const bScore = (b.icpFit?.score || 0)
        const aLiked = likedCats.some(c => (a.type || '').toLowerCase().includes(c.split(' ')[0]))
        const bLiked = likedCats.some(c => (b.type || '').toLowerCase().includes(c.split(' ')[0]))
        if (aLiked && !bLiked && Math.abs(aScore - bScore) < 20) return -1
        if (bLiked && !aLiked && Math.abs(aScore - bScore) < 20) return 1
        return bScore - aScore
      })
    }
    return result
  }

  const handleLike = (p) => {
    const cat = p.type || p.category || ''
    if (!cat) return
    const updated = { ...prefs }
    const existing = (updated.liked || []).find(l => l.category === cat)
    if (existing) existing.count = (existing.count || 1) + 1
    else updated.liked = [...(updated.liked || []), { category: cat, count: 1 }]
    savePrefs(user?.id, updated)
    setPrefs(updated)
    // Re-sort current results with new preference
    setProspects(prev => applyICP([...prev]))
    showToast('Got it — more like this will rank higher', 'success')
  }

  const handleBlock = (p) => {
    const updated = { ...prefs }
    updated.blocked = [...new Set([...(updated.blocked || []), p.name])]
    savePrefs(user?.id, updated)
    setPrefs(updated)
    setProspects(prev => prev.filter(x => x.name !== p.name))
  }

  // Top 2 liked categories become dynamic search chips
  const topLiked = [...(prefs.liked || [])].sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 2)
  const dynamicChips = topLiked.map(l => l.category.toLowerCase() + (location && location !== 'Australia' ? ' ' + location : ''))
  const staticChips = ['ready meals manufacturers Victoria', 'meat processors NSW', 'poultry processors Australia', 'frozen food manufacturers Melbourne', 'food manufacturers Queensland']
  const CHIPS = [...new Set([...dynamicChips, ...staticChips])].slice(0, 5)

  const blockedCount = (prefs.blocked || []).length
  const likedCount   = (prefs.liked   || []).reduce((s, l) => s + (l.count || 1), 0)

  // 🚀 Onboarding kickstart — auto-run the user's first prospect search
  useEffect(() => {
    const consume = () => {
      let k = null
      try { k = JSON.parse(localStorage.getItem('te_kickstart')) } catch (e) {}
      if (!k || !k.query) return
      try { localStorage.removeItem('te_kickstart') } catch (e) {}
      setCategory(k.query)
      setLocation(k.location || 'Australia')
      run(k.query, k.location || 'Australia')
    }
    consume()
    window.addEventListener('te-kickstart', consume)
    return () => window.removeEventListener('te-kickstart', consume)
  }, [])

  const [hiddenResults, setHiddenResults] = useState([])
  const [showHidden, setShowHidden] = useState(false)
  const run = async (catOverride, locOverride) => {
    const cat = (typeof catOverride === 'string' ? catOverride : category).trim()
    const loc = ((typeof locOverride === 'string' && locOverride) ? locOverride : location).trim() || 'Australia'
    if (!cat) return showToast('Enter what you are looking for', 'error')
    setLoading(true); setProspects([]); setHiddenResults([]); setShowHidden(false); setStatus('Searching Google...')

    if (isDemoUser(user)) {
      await delay(1500)
      const scored = applyICP(DEMO_PROSPECTS)
      setProspects(scored)
      lsSet(LS_PROSPECTS, { results: scored })
      setStatus('Found ' + scored.length + ' companies matching "' + cat + '" in ' + loc + (hasICP ? ' — sorted by ICP fit' : ''))
      setLoading(false); return
    }

    try {
      const profile = loadProfile(user?.id)
      const { results: found, hidden } = await findProspects(cat, loc, { profile, onStatus: setStatus })
      setHiddenResults(hidden)
      // Filter blocked companies then score + sort
      const blocked = prefs.blocked || []
      const filtered = found.filter(p => !blocked.some(b => b.toLowerCase() === p.name.toLowerCase()))
      const scored = applyICP(filtered)
      setProspects(scored)
      lsSet(LS_PROSPECTS, { results: scored })
      ev.prospectSearch(cat + ' ' + loc, scored.length)
      const hiddenCount = found.length - filtered.length
      setStatus(scored.length > 0
        ? `Found ${scored.length} companies matching "${cat}" in ${loc}${hiddenCount > 0 ? ` · ${hiddenCount} hidden by your feedback` : ''}${hidden.length ? ` · ${hidden.length} non-company results filtered out` : ''}${hasICP ? ' — sorted by ICP fit' : ''}`
        : 'No companies found — try different keywords, or a wider location')
    } catch (e) { setStatus('Search failed: ' + e.message); showToast(e.message, 'error') }
    setLoading(false)
  }

  return (
    <div>
      {/* Learning indicator — shown once feedback exists */}
      {(likedCount > 0 || blockedCount > 0) && (
        <div style={{ background: '#F0FDF4', border: '0.5px solid #86EFAC', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12, color: '#15803d', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <span>🧠 Learning from your feedback — {likedCount > 0 ? `${likedCount} 👍 ranking similar companies higher` : ''}  {likedCount > 0 && blockedCount > 0 ? '·' : ''} {blockedCount > 0 ? `${blockedCount} hidden` : ''}</span>
          <button style={{ background: 'none', border: 'none', color: '#15803d', cursor: 'pointer', fontSize: 11, textDecoration: 'underline', padding: 0 }}
            onClick={() => { const reset = { liked: [], blocked: [] }; savePrefs(user?.id, reset); setPrefs(reset); showToast('Feedback reset', 'success') }}>
            Reset
          </button>
        </div>
      )}

      {/* ICP notice if configured */}
      {hasICP && (
        <div style={{ background: '#E6F1FB', border: '0.5px solid #B5D4F4', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12, color: '#185FA5', display: 'flex', gap: 8, alignItems: 'center' }}>
          <span>🎯</span>
          <span>ICP scoring active — results are sorted by fit with your Ideal Customer Profile</span>
        </div>
      )}

      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 10 }}>Find companies by industry, product or service — get a list you can research and add to your pipeline</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 2, minWidth: 160 }} placeholder="e.g. potato chip manufacturers, cold storage logistics..." value={category} onChange={e => setCategory(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()} autoFocus />
          <input className="form-input" style={{ width: 160 }} placeholder="Location e.g. Adelaide SA" value={location} onChange={e => setLocation(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()} />
          <button className="btn btn-primary" onClick={run} disabled={loading}>{loading ? <><Spinner /> Searching…</> : 'Find companies'}</button>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {CHIPS.map((s, i) => <button key={i} className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => setCategory(s)}>{s}</button>)}
        </div>
        {status && <div style={{ fontSize: 12, marginTop: 8, color: prospects.length > 0 ? '#0F6E56' : '#9ca3af' }}>{status}</div>}
        {hiddenResults.length > 0 && !loading && (
          <div style={{ marginTop: 6 }}>
            <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => setShowHidden(v => !v)}>{showHidden ? 'Hide' : 'Show'} {hiddenResults.length} filtered out</button>
            {showHidden && (
              <div style={{ marginTop: 6, maxHeight: 220, overflowY: 'auto', background: 'white', border: '0.5px solid #e5e5e5', borderRadius: 8, padding: '4px 10px' }}>
                {hiddenResults.map((h, i) => (
                  <div key={i} style={{ fontSize: 12, padding: '5px 0', borderTop: i ? '0.5px solid #f3f3f3' : 'none', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 500, color: '#374151' }}>{h.name}</span>
                    <span style={{ color: '#9ca3af' }}>{h.reason}</span>
                    <button className="btn btn-secondary btn-sm" style={{ fontSize: 10, padding: '1px 7px', marginLeft: 'auto' }} onClick={() => { setProspects(prev => [...prev, { ...h, restored: true }]); setHiddenResults(prev => prev.filter((_, k) => k !== i)) }}>+ Add back</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* #3 Filter bar — only shown when there are results */}
      {prospects.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 160, fontSize: 12 }}
            placeholder="Filter results by name or type…"
            value={filterText} onChange={e => setFilterText(e.target.value)} />
          <button className="btn btn-sm" style={{ fontSize: 11, flexShrink: 0, background: mapsOnly ? '#0F6E56' : 'white', color: mapsOnly ? 'white' : '#374151', border: '0.5px solid ' + (mapsOnly ? '#0F6E56' : '#d4d4d4') }}
            onClick={() => setMapsOnly(m => !m)}>
            📍 Maps only
          </button>
          {(filterText || mapsOnly) && (
            <button className="btn btn-secondary btn-sm" style={{ fontSize: 11, flexShrink: 0 }}
              onClick={() => { setFilterText(''); setMapsOnly(false) }}>Clear filter</button>
          )}
        </div>
      )}

      {(() => {
        // Apply text + Maps filter
        let visible = prospects
        if (mapsOnly) visible = visible.filter(p => p.fromMaps)
        if (filterText.trim()) {
          const f = filterText.toLowerCase()
          visible = visible.filter(p =>
            (p.name || '').toLowerCase().includes(f) ||
            (p.type || '').toLowerCase().includes(f) ||
            (p.description || '').toLowerCase().includes(f)
          )
        }
        return visible
      })().map((p, i) => {
        const domain = p.website ? p.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] : ''
        const badge = p.icpFit && p.icpFit.fit !== 'none' ? ICP_BADGE[p.icpFit.fit] : null
        return (
          <div key={i} style={{ background: 'white', border: '0.5px solid #e5e5e5', borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
            <div style={{ width: 36, height: 36, borderRadius: 8, background: '#E6F1FB', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#0078D4', flexShrink: 0 }}>{initials(p.name)}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{p.name}</span>
                {p.fromMaps && <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 20, background: '#F0FDF4', color: '#16a34a', fontWeight: 500 }}>📍 Maps</span>}
                {badge && (
                  <span style={{ fontSize: 10, fontWeight: 600, padding: '1px 7px', borderRadius: 20, background: badge.bg, color: badge.color }}>
                    {badge.label}
                  </span>
                )}
                {(() => { const la = scoreLookalike(p, winProfile); if (!la || la.score < 25) return null; const st = lookalikeStyle(la.score); return (
                  <span title={'Similar to your ' + winProfile.basis + (la.matched.length ? ': ' + la.matched.join(', ') : '')} style={{ fontSize: 10, fontWeight: 600, padding: '1px 7px', borderRadius: 20, background: st.bg, color: st.color }}>🎯 {la.score}% like wins</span>) })()}
                <button title="More like this" onClick={() => handleLike(p)}
                  style={{ background: '#F0FDF4', border: '0.5px solid #86EFAC', borderRadius: 6, padding: '1px 7px', fontSize: 11, cursor: 'pointer', color: '#16a34a', lineHeight: 1.4 }}>👍</button>
                <button title="Not relevant — hide" onClick={() => handleBlock(p)}
                  style={{ background: '#FEF2F2', border: '0.5px solid #FECACA', borderRadius: 6, padding: '1px 7px', fontSize: 11, cursor: 'pointer', color: '#dc2626', lineHeight: 1.4 }}>✕</button>
              </div>
              {p.type && <div style={{ fontSize: 11, color: '#0078D4', marginBottom: 2 }}>{p.type}</div>}
              {p.what && <div style={{ fontSize: 12, color: '#0F6E56', fontWeight: 500, marginBottom: 2 }}>✓ {p.what}</div>}
              {p.description && <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>{p.description.slice(0, 160)}{p.description.length > 160 ? '…' : ''}</div>}
              {p.website && <a href={p.website} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#185FA5' }}>{p.website.replace('https://', '')}</a>}
              {badge && p.icpFit.reasons.length > 0 && (
                <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 3 }}>{p.icpFit.reasons.join(' · ')}</div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexDirection: 'column', alignItems: 'flex-end' }}>
              <button className="btn btn-primary btn-sm" onClick={() => { handleLike(p); goToResearch(p.name) }} style={{ fontSize: 11 }}>🔍 Research</button>
              {domain && <button className="btn btn-secondary btn-sm" onClick={() => goToEmail(domain)} style={{ fontSize: 11 }}>✉ Emails</button>}
            </div>
          </div>
        )
      })}

      {!hasICP && (
        <div style={{ background: '#FAEEDA', border: '0.5px solid #FAC775', borderRadius: 10, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#BA7517', marginBottom: 2 }}>🎯 ICP not configured — prospects are not being scored</div>
            <div style={{ fontSize: 12, color: '#BA7517', opacity: 0.85 }}>Set up your Ideal Customer Profile to see fit badges (Strong / Possible / Low) and get results sorted by match</div>
          </div>
          <button className="btn btn-sm" style={{ background: '#BA7517', color: 'white', flexShrink: 0 }} onClick={() => setView('profile')}>Set up ICP →</button>
        </div>
      )}
    </div>
  )
}

// ── localStorage helpers ─────────────────────────────────────────
// Pick the company's own website from Google results (knowledge panel first, then a matching domain)
const DIRECTORY_SITES = ['linkedin.', 'facebook.', 'instagram.', 'yellowpages', 'truelocal', 'seek.com', 'indeed.', 'wikipedia', 'youtube.', 'abr.business', 'dnb.com', 'zoominfo', 'crunchbase', 'glassdoor', 'yelp.', 'startlocal', 'hotfrog', 'news.', 'abc.net', 'gov.au']
function guessCompanySite(name, serperData) {
  if (!serperData) return ''
  const kg = serperData.knowledgeGraph
  if (kg && kg.website) return kg.website
  const key = String(name || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(w => w.length > 2 && !['the', 'and', 'pty', 'ltd'].includes(w))[0] || ''
  for (const r of (serperData.organic || []).slice(0, 6)) {
    try {
      const host = new URL(r.link).hostname.replace(/^www\./, '')
      if (DIRECTORY_SITES.some(d => host.includes(d))) continue
      if (key && host.replace(/[^a-z0-9]/g, '').includes(key)) return 'https://' + host
    } catch (e) {}
  }
  return ''
}

const LS_RESEARCH = 'te_last_research'
const LS_PROSPECTS = 'te_last_prospects'
const LS_RESEARCH_HISTORY = 'te_research_history'

const lsGet = (key) => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null } catch (e) { return null } }
const lsSet = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)) } catch (e) {} }

const addToHistory = (name) => {
  if (!name || name.length < 2) return
  const history = lsGet(LS_RESEARCH_HISTORY) || []
  const updated = [name, ...history.filter(h => h.toLowerCase() !== name.toLowerCase())].slice(0, 6)
  lsSet(LS_RESEARCH_HISTORY, updated)
}

// ── Cold Email Panel ─────────────────────────────────────────────
const HOOK_TYPES = [
  { value: 'REFERRAL', label: '🤝 Referral' },
  { value: 'NEW_ROLE', label: '🧑‍💼 New role' },
  { value: 'EXPANSION', label: '📈 Expansion' },
  { value: 'DEAL', label: '🤝 Live deal' },
  { value: 'MANDATE', label: '📋 New mandate' },
  { value: 'SERVICE_PAIN', label: '⚠ Service pain' },
]

function ColdEmailPanel({ profile, user, showToast }) {
  const [hookType, setHookType] = useState('SERVICE_PAIN')
  const [referralName, setReferralName] = useState('')
  const [seniority, setSeniority] = useState('ops') // 'csuite' | 'ops'
  const [loading, setLoading] = useState(false)
  const [email, setEmail] = useState(null)
  const [subCopied, setSubCopied] = useState(false)
  const [bodyCopied, setBodyCopied] = useState(false)
  const [open, setOpen] = useState(false)

  const copy = (text, setSt) => { navigator.clipboard.writeText(text); setSt(true); setTimeout(() => setSt(false), 1600) }

  const draft = async () => {
    setLoading(true); setEmail(null)
    try {
      const repProfile = loadProfile(user?.id)
      const { repName, repCtx } = buildRepContext(repProfile)
      const signOff = repProfile ? [
        'REP PROFILE:',
        repName ? 'Name: ' + repName : '',
        repProfile.jobTitle ? 'Title: ' + repProfile.jobTitle : '',
        repProfile.territory ? 'Territory: ' + repProfile.territory : '',
        repProfile.company ? 'Company: ' + repProfile.company : '',
        repProfile.mobile ? 'Mobile: ' + repProfile.mobile : '',
      ].filter(Boolean).join('\n') : ''

      const hookDesc = {
        REFERRAL: 'referral from ' + (referralName || 'a mutual contact'),
        NEW_ROLE: 'recent appointment to their new role',
        EXPANSION: 'their announced expansion or new facility',
        DEAL: 'a live deal or contract in their market',
        MANDATE: 'a new mandate or tender they have issued',
        SERVICE_PAIN: 'known challenges with their current packaging or production line',
      }

      const templateRule = seniority === 'csuite'
        ? 'Template A (C-suite): Under 60 words total. Every word earns its place. No pleasantries.'
        : 'Template B (Ops/GM): Under 125 words. Conversational, operational focus.'

      const system = `You are an expert B2B sales email writer for ${repName || 'a sales rep'} at Select Equip, an Australian packaging automation company selling tray sealers, flow wrap, VFFS, weighing and case packing equipment to food manufacturers across WA and SA.

HOOK: ${hookDesc[hookType]}
TARGET AUDIENCE: ${seniority === 'csuite' ? 'C-suite executive (CEO, MD, Owner)' : 'Operations Manager, GM, Production Manager'}

FORMULA — follow this 5-part structure:
1. Hook: Open with the specific intel (${hookDesc[hookType]}). Never generic.
2. Understanding: One sentence showing you understand their world — vertical, scale, challenge.
3. Permission question: Soft ask — "is this something you're reviewing?" not a pitch.
4. Low-commitment reason to meet: in-person date, 15-min call, floor walk.
5. One specific CTA: "Worth a call?" or "Would you be open to..." — easy yes/no.

${templateRule}

RULES:
- Never start with "I"
- One CTA only — never multiple asks
- No jargon (VFFS, throughput, ROI) in cold emails
- Subject line: under 7 words, about THEM, conversational question
- No hook = ask for intel first, do not draft

${signOff}${repCtx ? '\n\nAdditional rep context: ' + repCtx : ''}

Output format:
SUBJECT: [subject line]
---
[email body]`

      const result = await callAI(system, [{
        role: 'user',
        content: `Company: ${profile.name}
Industry: ${profile.industry || ''}
Location: ${profile.location || ''}
Size: ${profile.size || ''}
Description: ${profile.description || ''}
Key signals: ${(profile.signals || []).slice(0, 2).map(s => s.title + ': ' + s.body).join(' | ')}
${hookType === 'REFERRAL' && referralName ? 'Referred by: ' + referralName : ''}`
      }], 450)

      const sub = (result.match(/SUBJECT:\s*(.+?)(?:\n|$)/) || [])[1]?.trim() || ''
      const body = (result.match(/---\s*\n([\s\S]+)/) || [])[1]?.trim() || result
      setEmail({ sub, body })
    } catch (e) { showToast(e.message || 'Draft failed', 'error') }
    setLoading(false)
  }

  return (
    <div className="card" style={{ marginTop: 12, border: '0.5px solid #e5e5e5' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>✉️ Draft cold email</div>
        <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => setOpen(o => !o)}>
          {open ? 'Collapse' : 'Open'}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 12 }}>
          {/* Hook type */}
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 500, marginBottom: 6 }}>Hook — what's your in?</div>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {HOOK_TYPES.map(h => (
                <button key={h.value} className="btn btn-sm" style={{ fontSize: 11, background: hookType === h.value ? '#1f2937' : 'white', color: hookType === h.value ? 'white' : '#374151', border: '0.5px solid ' + (hookType === h.value ? '#1f2937' : '#d4d4d4') }} onClick={() => setHookType(h.value)}>{h.label}</button>
              ))}
            </div>
          </div>

          {/* Referral name */}
          {hookType === 'REFERRAL' && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 500, marginBottom: 4 }}>Referral name</div>
              <input className="form-input" style={{ fontSize: 13 }} placeholder="Who referred you?" value={referralName} onChange={e => setReferralName(e.target.value)} />
            </div>
          )}

          {/* Seniority toggle */}
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 500, marginBottom: 6 }}>Contact seniority</div>
            <div style={{ display: 'flex', gap: 5 }}>
              <button className="btn btn-sm" style={{ fontSize: 11, background: seniority === 'csuite' ? '#1f2937' : 'white', color: seniority === 'csuite' ? 'white' : '#374151', border: '0.5px solid ' + (seniority === 'csuite' ? '#1f2937' : '#d4d4d4') }} onClick={() => setSeniority('csuite')}>C-suite (Template A — 60 words)</button>
              <button className="btn btn-sm" style={{ fontSize: 11, background: seniority === 'ops' ? '#1f2937' : 'white', color: seniority === 'ops' ? 'white' : '#374151', border: '0.5px solid ' + (seniority === 'ops' ? '#1f2937' : '#d4d4d4') }} onClick={() => setSeniority('ops')}>Ops / GM (Template B — 125 words)</button>
            </div>
          </div>

          <button className="btn btn-primary" onClick={draft} disabled={loading}>
            {loading ? <><Spinner /> Drafting…</> : '✉️ Draft cold email'}
          </button>

          {email && (
            <div style={{ marginTop: 14 }}>
              {email.sub && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <div style={{ fontSize: 10, fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase' }}>Subject</div>
                    <button className="btn btn-secondary btn-sm" style={{ fontSize: 10 }} onClick={() => copy(email.sub, setSubCopied)}>{subCopied ? '✓ Copied' : 'Copy subject'}</button>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 600, background: '#f9fafb', padding: '8px 10px', borderRadius: 6, border: '0.5px solid #e5e5e5' }}>{email.sub}</div>
                </div>
              )}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase' }}>Body</div>
                  <button className="btn btn-primary btn-sm" style={{ fontSize: 10 }} onClick={() => copy(email.body, setBodyCopied)}>{bodyCopied ? '✓ Copied!' : '📋 Copy email'}</button>
                </div>
                <div className="ai-output" style={{ fontSize: 13, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>{email.body}</div>
              </div>
              <button className="btn btn-secondary btn-sm" style={{ fontSize: 10, marginTop: 8 }} onClick={() => setEmail(null)}>Clear</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Company Research ─────────────────────────────────────────────
function CompanyResearch({ user, saveAccount, showToast, setActiveId, setView, goToEmail, goToProspect, initialQuery }) {
  const { accounts: allAccounts } = useApp()
  const winProfile = buildWinProfile(allAccounts || [])
  const [query, setQuery] = useState(initialQuery || '')
  const [location, setLocation] = useState('')
  const [loading, setLoading] = useState(false)
  const [profile, setProfile] = useState(() => lsGet(LS_RESEARCH))
  const [status, setStatus] = useState(lsGet(LS_RESEARCH) ? 'Showing last search — type a new company to refresh' : '')
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState(() => lsGet(LS_RESEARCH_HISTORY) || [])

  useEffect(() => {
    if (initialQuery) { setQuery(initialQuery); run(initialQuery, '') }
  }, [initialQuery])

  const run = async (q, loc) => {
    const name = (q !== undefined ? q : query).trim()
    const place = (loc !== undefined ? loc : location).trim()
    if (!name) return showToast('Enter a company name', 'error')
    setLoading(true); setProfile(null); setStatus('Searching...')

    if (isDemoUser(user)) {
      await delay(1200)
      const key = getDemoKey(name)
      const match = Object.keys(DEMO_RESEARCH).find(k => key.includes(k) || k.includes(key))
      if (match) {
        const raw = DEMO_RESEARCH[match]
        const inferRole = (c) => {
          if (c.why_relevant && /champion/i.test(c.why_relevant)) return 'Champion'
          if (c.why_relevant && /blocker/i.test(c.why_relevant)) return 'Blocker'
          if (/ceo|md|managing director|founder/i.test(c.title || '')) return 'Economic Buyer'
          if (/cfo|coo|director|head of/i.test(c.title || '')) return 'Economic Buyer'
          if (/counsel|legal|gc/i.test(c.title || '')) return 'Blocker'
          return 'Influencer'
        }
        // Auto-match demo emails by first name
        const demoEmailKey = Object.keys(DEMO_EMAILS).find(k => key.includes(k) || k.includes(key))
        const demoEmails = demoEmailKey ? (DEMO_EMAILS[demoEmailKey].emails || []) : []
        const stakeholders = (raw.contacts || []).map(c => {
          const firstName = c.name.trim().split(' ')[0].toLowerCase()
          const matched = demoEmails.find(e => e.first_name && e.first_name.toLowerCase() === firstName)
          return { name: c.name, position: c.title, role_type: inferRole(c), why_relevant: c.why_relevant, linkedin_url: c.linkedin || '', email: matched ? matched.value : '', emailConfidence: matched ? matched.confidence : 0 }
        })
        const p = { ...raw, stakeholders }
        setProfile(p); lsSet(LS_RESEARCH, p)
        setStatus('Found: ' + p.name)
        addToHistory(p.name)
        setHistory(lsGet(LS_RESEARCH_HISTORY) || [])
      } else {
        setStatus('No demo profile for "' + name + '" — try Apex Protein Co, BlueCrest Logistics, Summit Packaging or Harvest Ridge Foods')
      }
      setLoading(false); return
    }

    // #8 Check company research cache before hitting APIs
    const cacheKey = name.toLowerCase().trim().replace(/\s+/g, '_') + (place ? '_' + place.toLowerCase() : '')
    const cachedProfile = getResearchCache(cacheKey)
    if (cachedProfile) {
      ev.companyResearched(name, true)
      setProfile(cachedProfile)
      // Saved before ABN Lookup was switched on? Fetch it now and update the saved copy.
      if (cachedProfile.abnV !== 2 && !isDemoUser(user)) {
        authedPost('/api/abn', { name: cachedProfile.name, state: cachedProfile.location || place || '' }).then(r => {
          if (!r || r.configured === false) return
          const base = { ...cachedProfile, abn: undefined, legalName: undefined, abnStatus: undefined, abnNote: undefined, abnState: undefined, abnPostcode: undefined, entityType: undefined, abnV: 2 }
          const upd = r.result
            ? { ...base, abn: r.result.abn, abnStatus: r.result.status, legalName: r.result.entityName, abnState: r.result.state, abnPostcode: r.result.postcode, entityType: r.result.entityType }
            : { ...base, abnNote: r.message || 'No ABN match' }
          setProfile(upd); lsSet(LS_RESEARCH, upd); setResearchCache(cacheKey, upd)
        }).catch(() => {})
      }
      lsSet(LS_RESEARCH, cachedProfile)
      setStatus('Found: ' + cachedProfile.name + ' (cached — refresh to update)')
      addToHistory(cachedProfile.name)
      setHistory(lsGet(LS_RESEARCH_HISTORY) || [])
      setLoading(false); return
    }

    try {
      // #1 #6 Build enhanced search query with year + location
      const userProfile = loadProfile(user?.id)
      const searchQuery = buildSearchQuery(name + ' ' + place + ' company', userProfile, null)
      const liQuery = '"' + name + '" site:linkedin.com/in'

      // Run searches in parallel — full result counts for quality
      const [serper, tavily, liSerper] = await Promise.allSettled([
        serperSearch(searchQuery),
        tavilySearch(searchQuery, 5),
        serperSearch(liQuery, false) // no date restrict for LinkedIn
      ])

      // Build rich deduplicated context — include URLs so AI can cite real sources in signals
      let context = buildAIContext(
        serper.status === 'fulfilled' ? serper.value : null,
        tavily.status === 'fulfilled' ? tavily.value : null,
        { maxSnippet: 300, maxNews: 5, maxOrganic: 5, maxTavily: 4, includeUrls: true }
      )

      // Read the company's own website (products, sites, capacity) and look up its ABN, in parallel
      const siteUrl = guessCompanySite(name, serper.status === 'fulfilled' ? serper.value : null)
      if (siteUrl) {
        setStatus('Reading ' + siteUrl.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] + '...')
        const site = await Promise.race([authedPost('/api/read-site', { url: siteUrl, maxChars: 3500 }).catch(() => null), new Promise(r => setTimeout(() => r(null), 16000))])
        if (site && site.text) context += `\n\nCOMPANY WEBSITE (${siteUrl}) — what the company says about itself:\n${site.text}`
      }

      // Parse LinkedIn results independently for stakeholder fallback
      let liStakeholders = []
      if (liSerper.status === 'fulfilled') {
        liStakeholders = (liSerper.value.organic || [])
          .filter(r => r.link && r.link.includes('linkedin.com/in'))
          .slice(0, 4)
          .map(r => {
            const slug = r.link.replace(/https?:\/\/(www\.)?linkedin\.com\/in\//, '').split('?')[0]
            const slugName = slug.replace(/-\w{1,4}$/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
            const titleMatch = r.title.match(/^([^-|–]+)/)
            const personName = titleMatch ? titleMatch[1].trim() : slugName
            const position = r.title.replace(personName, '').replace(/^[\s\-–|]+/, '').split('·')[0].trim()
            if (!personName || personName.length < 3) return null
            return { name: personName, position: position || '', role_type: 'Influencer', why_relevant: (r.snippet || '').slice(0, 120), linkedin_url: r.link }
          })
          .filter(Boolean)
      }

      // Build competitor detection context from profile
      const competitorList = userProfile?.competitors ? userProfile.competitors : ''
      const referenceList = userProfile?.referenceCustomers ? userProfile.referenceCustomers : ''
      const competitorRule = competitorList
        ? `\nCompetitor alert: If search data mentions any of these competitors being used or evaluated by the company: [${competitorList}] — create an URGENT signal titled "Competitor already in play: [name]" with specific details and a counter-strategy action.`
        : ''

      // #4 #5 #6 #7 Structured prompt — dates required, real source URLs, strict stakeholder rules, competitor detection
      const prompt = `B2B sales intelligence researcher. Build a company profile for "${name}". Return ONLY valid JSON — no markdown, no extra text.

Schema: {"name":string,"industry":string,"location":string,"size":string,"revenue":string,"website":string,"description":string,"signals":[{"priority":"urgent"|"watch"|"intel"|"grant","title":string,"body":string,"action":string,"source_url":string,"signal_date":string}],"talking_points":[string,string,string],"stakeholders":[{"name":string,"position":string,"role_type":"Champion"|"Economic Buyer"|"Influencer"|"Blocker"|"Technical Buyer","why_relevant":string,"linkedin_url":string}]}

Signal rules:
- 3-5 signals with SPECIFIC facts (numbers, dates, names — not vague generalities)
- signal_date: the actual date or year this news occurred (e.g. "March 2025", "Q1 2026") — required
- source_url: copy the [url:…] tag that appears next to the article this signal came from. Use ONLY URLs that appear in the search data as [url:…] tags — never invent or guess a URL. If no [url:…] matches, use ""
- priority "urgent" = happening NOW or within 90 days; "watch" = 3-12 months; "intel" = background context; "grant" = funding available${competitorRule}

Talking point rules:
- 3 conversation-opening questions that reference specific facts found in the search data
- Each must name a specific signal, event, or challenge you found — never generic questions
${referenceList ? `- Where relevant, naturally reference how ${referenceList} (existing customers) solved similar challenges` : ''}

Stakeholder rules:
- ONLY include people whose FULL NAME appears explicitly in the search data
- If no named individuals found, return stakeholders: []
- Up to 3 stakeholders maximum`

      const result = await callAI(prompt, [{ role: 'user', content: 'Search data:\n\n' + context }], 3000, false)
      const parsed = extractJSON(result)
      if (parsed && parsed.name) {
        // Merge: use AI stakeholders if found, otherwise use LinkedIn fallback
        if ((!parsed.stakeholders || parsed.stakeholders.length === 0) && liStakeholders.length > 0) {
          parsed.stakeholders = liStakeholders
        }
        // Official business record (ABN Lookup) — matched on the company's own name and location
        setStatus('Found: ' + parsed.name + ' — checking ABN...')
        const abn = await authedPost('/api/abn', { name: parsed.name || name, state: parsed.location || place || '' }).catch(() => null)
        if (abn && abn.result) {
          parsed.abn = abn.result.abn; parsed.abnStatus = abn.result.status; parsed.legalName = abn.result.entityName
          parsed.abnState = abn.result.state; parsed.abnPostcode = abn.result.postcode; parsed.entityType = abn.result.entityType
        } else if (abn && abn.configured !== false) {
          parsed.abnNote = abn.message || 'No ABN match'
        }
        if (abn && abn.configured !== false) parsed.abnV = 2
        if (!parsed.website && siteUrl) parsed.website = siteUrl
        // Contact waterfall: match/find each stakeholder's email and verify it (Hunter credits are capped)
        const domain = (parsed.website || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
        try {
          setStatus('Found: ' + parsed.name + ' — finding & verifying emails...')
          const known = (parsed.stakeholders || []).map(s => ({ name: s.name, title: s.position, linkedin: s.linkedin_url }))
          const wf = await findDecisionMakers(parsed.name, domain, known, known.length < 2, { maxFinder: 2, maxVerify: 3 })
          if (!parsed.website && wf.domain) parsed.website = 'https://' + wf.domain
          parsed.emailPattern = wf.pattern || ''
          parsed.stakeholders = (wf.people || []).filter(p => p.verification !== 'invalid').slice(0, 5).map(p => {
            const orig = (parsed.stakeholders || []).find(s => s.name.toLowerCase() === p.name.toLowerCase()) || {}
            return {
              ...orig, name: p.name, position: orig.position || p.title || '',
              role_type: orig.role_type || guessRole(p.title), why_relevant: orig.why_relevant || (p.source ? 'Found via ' + p.source : ''),
              linkedin_url: orig.linkedin_url || p.linkedin || '',
              email: p.email || '', emailConfidence: p.confidence || 0, emailStatus: p.verification || ''
            }
          })
        } catch (e) {} // email enrichment is best-effort
        setResearchCache(cacheKey, parsed) // #8 cache for 24h
        ev.companyResearched(parsed.name, false)
        setProfile(parsed)
        lsSet(LS_RESEARCH, parsed)
        setStatus('Found: ' + parsed.name)
        addToHistory(parsed.name)
        setHistory(lsGet(LS_RESEARCH_HISTORY) || [])
      } else {
        setStatus('Could not build profile — try a more specific company name')
      }
    } catch (e) { showToast(e.message, 'error'); setStatus('Search failed') }
    setLoading(false)
  }

  // Called by StakeholderCard when user clicks "Find email" — persists email back into profile state so saveLead() includes it
  const updateStakeholderEmail = (index, email, confidence) => {
    setProfile(prev => {
      const stakeholders = [...(prev.stakeholders || [])]
      if (stakeholders[index]) {
        stakeholders[index] = { ...stakeholders[index], email, emailConfidence: confidence }
      }
      const updated = { ...prev, stakeholders }
      lsSet(LS_RESEARCH, updated) // also persist to local cache
      return updated
    })
  }

  const saveLead = async () => {
    if (!profile || !saveAccount) return
    // Stop duplicates: same ABN or same name already in the pipeline
    const dup = (allAccounts || []).find(a => (profile.abn && a.abn && a.abn.replace(/\s/g, '') === profile.abn.replace(/\s/g, '')) || (a.name || '').toLowerCase() === (profile.name || '').toLowerCase())
    if (dup && !window.confirm(`${dup.name} is already in your pipeline as a ${dup._type === 'lead' ? 'lead' : 'deal'}${profile.abn && dup.abn ? ' (same ABN)' : ''}. Save another copy anyway?`)) return
    setSaving(true)
    try {
      const leadId = uid()
      const today = new Date().toISOString().split('T')[0]
      // Convert stakeholders to contacts format for the lead (preserve auto-matched emails)
      const stakeholderContacts = (profile.stakeholders || []).map(s => ({
        id: uid(), name: s.name, title: s.position, role: s.role_type || 'Influencer',
        email: s.email || '', emailConfidence: s.emailConfidence || 0, emailStatus: s.emailStatus || '',
        phone: '', linkedin: s.linkedin_url || '', notes: s.why_relevant || ''
      }))
      const lead = {
        ...profile, id: leadId, _type: 'lead', savedAt: today,
        signals: (profile.signals || []).map(s => ({ ...s, id: uid(), date: today })),
        contacts: stakeholderContacts,
        activities: [], checklist: [], coach_sessions: []
      }

      // For demo: use pre-set score; for real users: call AI scorer
      let score = 0, scoreReason = ''
      if (isDemoUser(user)) {
        const key = getDemoKey(profile.name)
        const match = Object.keys(DEMO_RESEARCH).find(k => key.includes(k) || k.includes(key))
        score = match && DEMO_RESEARCH[match].score ? DEMO_RESEARCH[match].score : 75
        scoreReason = 'Strong market signals and identified decision makers indicate high opportunity quality.'
      } else {
        const result = await scoreLead(profile)
        score = result.score; scoreReason = result.reasoning
      }
      lead.score = score; lead.scoreReason = scoreReason

      await saveAccount(lead)
      ev.leadSaved(profile.name, profile.industry)
      showToast(profile.name + ' saved — score: ' + score + '/100', 'success')
      if (setActiveId) setActiveId(lead.id)
      if (setView) setView('lead')
    } catch (e) { showToast(e.message, 'error') }
    setSaving(false)
  }

  const profileDomain = profile?.website ? profile.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] : ''

  return (
    <div>
      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 140 }} placeholder="Company name..." value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()} autoFocus />
          <input className="form-input" style={{ width: 130 }} placeholder="Location e.g. SA, WA" value={location} onChange={e => setLocation(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()} />
          <button className="btn btn-primary" onClick={() => run()} disabled={loading}>{loading ? <><Spinner /> Researching…</> : 'Research'}</button>
        </div>
        {/* ✅ Real search history chips — updates after every search */}
        {history.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {history.map((h, i) => (
              <button key={i} className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => { setQuery(h); run(h) }}>{h}</button>
            ))}
          </div>
        )}
        {status && <div style={{ fontSize: 12, marginTop: 8, color: profile ? '#0F6E56' : '#9ca3af' }}>{status}</div>}
      </div>

      {loading && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '40px 20px', color: '#6b7280', fontSize: 13 }}>
          <Spinner /> Researching {query || initialQuery}...
        </div>
      )}

      {!loading && profile && (
        <div>
          {/* Profile header */}
          <div className="card" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{profile.name}</div>
                <div style={{ fontSize: 13, color: '#6b7280' }}>{[profile.industry, profile.location, profile.size].filter(Boolean).join(' · ')}</div>
                {profile.website && <a href={profile.website} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: '#185FA5', display: 'block', marginTop: 4 }}>{profile.website}</a>}
                {profile.abn && (
                  <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4 }}>
                    ABN {profile.abn} · <span style={{ color: /active/i.test(profile.abnStatus || '') ? '#0F6E56' : '#A32D2D', fontWeight: 600 }}>{profile.abnStatus || 'unknown'}</span>
                    {profile.legalName && profile.legalName.toLowerCase() !== (profile.name || '').toLowerCase() && <> · {profile.legalName}</>}
                    {profile.abnState && <> · {profile.abnState} {profile.abnPostcode}</>}
                  </div>
                )}
                {!profile.abn && profile.abnNote && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>ABN: {profile.abnNote}</div>}
                {(() => { const la = scoreLookalike(profile, winProfile); if (!la) return null; const st = lookalikeStyle(la.score); return (
                  <div title={'Compared with your ' + winProfile.basis + ': ' + winProfile.names.join(', ') + (la.matched.length ? '. Shared: ' + la.matched.join(', ') : '')}
                    style={{ display: 'inline-block', marginTop: 6, fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 20, background: st.bg, color: st.color }}>
                    🎯 {la.score}% like your wins{la.matched.length ? ' · ' + la.matched.slice(0, 3).join(', ') : ''}
                  </div>) })()}
              </div>
              <div style={{ display: 'flex', gap: 6, flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 }}>
                {saveAccount && (
                  <button className="btn btn-primary btn-sm" onClick={saveLead} disabled={saving}>{saving ? 'Saving...' : '+ Save as lead'}</button>
                )}
                {profileDomain && (
                  <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => goToEmail(profileDomain)}>✉ Find emails</button>
                )}
                {/* #2 Find similar companies — jumps to Prospect Finder pre-filled with industry + location */}
                {goToProspect && (profile.industry || profile.location) && (
                  <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }}
                    onClick={() => {
                      const q = [profile.industry, profile.size ? profile.size.split(' ')[0] + ' company' : ''].filter(Boolean).join(' ')
                      goToProspect(q, profile.location || 'Australia')
                    }}>
                    🔍 Find similar
                  </button>
                )}
              </div>
            </div>
            {profile.description && <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.6, marginTop: 12, paddingTop: 12, borderTop: '0.5px solid #f3f3f3' }}>{profile.description}</div>}
          </div>

          {/* Signals */}
          {(profile.signals || []).length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">Key signals</div>
              {(profile.signals || []).map((s, i) => (
                <div key={i} className={'signal-card ' + s.priority} style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: s.priority === 'urgent' ? '#A32D2D' : s.priority === 'watch' ? '#BA7517' : s.priority === 'grant' ? '#0F6E56' : '#185FA5' }}>{s.title}</div>
                  <div style={{ fontSize: 12, color: '#374151', margin: '4px 0' }}>{s.body}</div>
                  <div style={{ fontSize: 12, color: '#0F6E56', fontWeight: 500 }}>→ {s.action}</div>
                  {s.source_url && <a href={s.source_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, display: 'block' }}>↗ {s.source || 'Source'}</a>}
                </div>
              ))}
            </div>
          )}

          {/* Talking points */}
          {(profile.talking_points || []).length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">Talking points</div>
              {(profile.talking_points || []).map((t, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, padding: '8px 0', borderBottom: i < profile.talking_points.length - 1 ? '0.5px solid #f3f3f3' : 'none', fontSize: 12, color: '#374151', lineHeight: 1.5 }}>
                  <span style={{ color: '#1D9E75', fontWeight: 700, flexShrink: 0, fontSize: 10 }}>{String(i + 1).padStart(2, '0')}</span>
                  <span>{t}</span>
                </div>
              ))}
            </div>
          )}

          {/* ── Market Intel (inline — Stages 1+2) ── */}
          {profile.industry && (
            <InlineMarketIntel industry={profile.industry} user={user} showToast={showToast} />
          )}

          {/* Key Stakeholders */}
          {(profile.stakeholders || []).length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">Key stakeholders</div>
              {(profile.stakeholders || []).map((s, i) => (
                <StakeholderCard key={i} stakeholder={s} profileDomain={profileDomain} profileName={profile.name} user={user} showToast={showToast} onEmailFound={(email, conf) => updateStakeholderEmail(i, email, conf)} />
              ))}
            </div>
          )}

          {/* Secondary: LinkedIn / manual contact search */}
          <ContactFinder profile={profile} profileDomain={profileDomain} goToEmail={goToEmail} user={user} showToast={showToast} />

          {/* Stage 5 — LinkedIn contact sourcing strings */}
          {(() => {
            const icp = loadICP(user?.id)
            const icpStrings = linkedInSearchStrings(profile.name, icp)
            // Fallback generic strings when no ICP configured
            const GENERIC_TITLES = ['CEO', 'Managing Director', 'Sales Director', 'Operations Manager', 'Procurement Manager']
            const genericStrings = GENERIC_TITLES.slice(0, 3).map(title => ({
              label: title,
              query: '"' + title + '" "' + profile.name + '" site:linkedin.com/in',
              googleUrl: 'https://www.google.com/search?q=' + encodeURIComponent('"' + title + '" "' + profile.name + '" site:linkedin.com/in'),
            }))
            const strings = icpStrings.length > 0 ? icpStrings : genericStrings
            const isICP = icpStrings.length > 0
            return (
              <div className="card" style={{ marginTop: 12, border: '0.5px solid #B5D4F4', background: '#F8FBFF' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <div className="card-title" style={{ color: '#185FA5', margin: 0 }}>🔗 LinkedIn contact sourcing</div>
                  {!isICP && <span style={{ fontSize: 10, color: '#BA7517', background: '#FAEEDA', padding: '2px 6px', borderRadius: 4 }}>Generic — set up ICP for targeted strings</span>}
                  {isICP && <span style={{ fontSize: 10, color: '#0F6E56', background: '#E1F5EE', padding: '2px 6px', borderRadius: 4 }}>🎯 ICP targeted</span>}
                </div>
                <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 10 }}>Click to open Google and find decision-makers at {profile.name}</div>
                {strings.map((s, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: i < strings.length - 1 ? '0.5px solid #e5e5e5' : 'none' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 1 }}>{s.label}</div>
                      <div style={{ fontSize: 10, color: '#9ca3af', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.query}</div>
                    </div>
                    <a href={s.googleUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm" style={{ fontSize: 10, flexShrink: 0 }}>Search →</a>
                    <button className="btn btn-secondary btn-sm" style={{ fontSize: 10, flexShrink: 0 }} onClick={() => navigator.clipboard.writeText(s.query).then(() => showToast('Copied', 'success'))}>Copy</button>
                  </div>
                ))}
              </div>
            )
          })()}

          {/* Cold Email Panel */}
          <ColdEmailPanel profile={profile} user={user} showToast={showToast} />
        </div>
      )}
    </div>
  )
}

// ── Stakeholder Card — AI-extracted person with email lookup ─────
const ROLE_COLORS = { Champion: '#0F6E56', 'Economic Buyer': '#185FA5', Influencer: '#BA7517', Blocker: '#A32D2D', User: '#6b7280', 'Technical Buyer': '#533AB7' }
const ROLE_BG = { Champion: '#e1f5ee', 'Economic Buyer': '#E6F1FB', Influencer: '#FAEEDA', Blocker: '#FCEBEB', User: '#f3f4f6', 'Technical Buyer': '#ede9fe' }

function StakeholderCard({ stakeholder: s, profileDomain, profileName, user, showToast, onEmailFound }) {
  const [emailLoading, setEmailLoading] = useState(false)
  const [emailResult, setEmailResult] = useState(s.email ? { email: s.email, score: s.emailConfidence || 0 } : null)
  const roleColor = ROLE_COLORS[s.role_type] || '#6b7280'
  const roleBg = ROLE_BG[s.role_type] || '#f3f4f6'

  const findEmail = async () => {
    if (!profileDomain) return showToast('No company domain available', 'error')
    setEmailLoading(true); setEmailResult(null)

    if (isDemoUser(user)) {
      await delay(800)
      const key = getDemoKey(profileName || '')
      const companyKey = Object.keys(DEMO_EMAILS).find(k => key.includes(k) || k.includes(key))
      if (companyKey) {
        const firstName = s.name.trim().split(' ')[0].toLowerCase()
        const match = DEMO_EMAILS[companyKey].emails.find(e => e.first_name.toLowerCase() === firstName)
        if (match) {
          setEmailResult({ email: match.value, score: match.confidence })
          onEmailFound?.(match.value, match.confidence) // ← persist back to parent
          setEmailLoading(false); return
        }
      }
      setEmailResult({ email: null, score: 0 })
      setEmailLoading(false); return
    }

    try {
      const parts = s.name.trim().split(' ')
      const data = await hunterPersonEmail(parts[0], parts.slice(1).join(' ') || parts[0], profileDomain)
      setEmailResult(data)
      if (data?.email) onEmailFound?.(data.email, data.score || 0) // ← persist back to parent
    } catch (e) { showToast('Email lookup failed', 'error') }
    setEmailLoading(false)
  }

  const confColor = (n) => n >= 90 ? '#0F6E56' : n >= 70 ? '#BA7517' : '#A32D2D'

  return (
    <div style={{ padding: '12px 0', borderBottom: '0.5px solid #f3f3f3' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ width: 34, height: 34, borderRadius: 8, background: roleBg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: roleColor, flexShrink: 0 }}>
          {initials(s.name)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>{s.name}</span>
            <span style={{ fontSize: 10, fontWeight: 600, color: roleColor, background: roleBg, borderRadius: 4, padding: '1px 6px' }}>{s.role_type}</span>
          </div>
          {s.position && <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 3 }}>{s.position}</div>}
          {s.why_relevant && <div style={{ fontSize: 11, color: '#374151', lineHeight: 1.4 }}>{s.why_relevant}</div>}

          {/* Email result */}
          {emailResult && emailResult.email && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, padding: '5px 8px', background: '#f0fdf8', borderRadius: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: '#185FA5', fontWeight: 500 }}>{emailResult.email}</span>
              <span style={{ fontSize: 11, fontWeight: 600, color: confColor(emailResult.score || 0) }}>{emailResult.score}%</span>
              {s.emailStatus && STATUS_LABEL[s.emailStatus] && <span style={{ fontSize: 10, fontWeight: 600, color: STATUS_LABEL[s.emailStatus].color }}>{STATUS_LABEL[s.emailStatus].text}</span>}
              <button className="btn btn-secondary btn-sm" style={{ fontSize: 10 }} onClick={() => navigator.clipboard.writeText(emailResult.email).then(() => showToast('Copied', 'success'))}>Copy</button>
              <a href={'mailto:' + emailResult.email} className="btn btn-secondary btn-sm" style={{ fontSize: 10 }}>✉ Email</a>
            </div>
          )}
          {emailResult && !emailResult.email && (
            <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>No email found in Hunter.io database</div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5, flexShrink: 0, flexDirection: 'column', alignItems: 'flex-end' }}>
          {s.linkedin_url && (
            <a href={s.linkedin_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm" style={{ fontSize: 10 }}>🔗 LinkedIn</a>
          )}
          {!emailResult && (
            <button className="btn btn-primary btn-sm" style={{ fontSize: 10 }} onClick={findEmail} disabled={emailLoading}>
              {emailLoading ? <Spinner /> : '📧 Find email'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Contact Finder — LinkedIn search via Serper + manual add ─────
function ContactFinder({ profile, profileDomain, goToEmail, user, showToast }) {
  const [liResults, setLiResults] = useState([])
  const [liLoading, setLiLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ name: '', title: '', linkedin: '', notes: '' })

  const searchLinkedIn = async () => {
    setLiLoading(true); setLiResults([]); setSearched(false)

    if (isDemoUser(user)) {
      await delay(900)
      setLiResults([
        { name: 'Sarah Mitchell', title: 'Head of Operations', url: 'https://linkedin.com/in/sarah-mitchell-au', snippet: 'Head of Operations at ' + profile.name + ' · Brisbane QLD' },
        { name: 'James Chen', title: 'CEO & Co-Founder', url: 'https://linkedin.com/in/james-chen-founder', snippet: 'CEO at ' + profile.name + ' · Sydney NSW' },
        { name: 'Priya Sharma', title: 'Sales Director', url: 'https://linkedin.com/in/priya-sharma-sales', snippet: 'Sales Director at ' + profile.name + ' · Melbourne VIC' },
      ])
      setSearched(true); setLiLoading(false); return
    }

    try {
      // Search Google for LinkedIn profiles at this company via Serper
      const q = '"' + profile.name + '" site:linkedin.com/in'
      const data = await serperSearch(q)
      const organic = data.organic || []
      const results = organic
        .filter(r => r.link && r.link.includes('linkedin.com/in'))
        .slice(0, 6)
        .map(r => {
          // Extract name from LinkedIn URL or title
          const urlParts = r.link.replace('https://www.linkedin.com/in/', '').replace('https://linkedin.com/in/', '').split('?')[0].split('/')
          const slugName = urlParts[0].replace(/-\w{1,4}$/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
          const titleMatch = r.title.match(/^([^-|–]+)/)
          const name = titleMatch ? titleMatch[1].trim() : slugName
          const titleSnippet = r.title.replace(name, '').replace(/^[\s\-–|]+/, '').trim()
          return { name, title: titleSnippet || r.snippet?.slice(0, 60) || '', url: r.link, snippet: r.snippet || '' }
        })
        .filter(r => r.name && r.name.length > 2)
      setLiResults(results)
      setSearched(true)
    } catch (e) {
      showToast('LinkedIn search failed', 'error')
    }
    setLiLoading(false)
  }

  const setF = (k, v) => setAddForm(p => ({ ...p, [k]: v }))

  const prefillFromLI = (r) => {
    setAddForm({ name: r.name, title: r.title, linkedin: r.url, notes: r.snippet })
    setShowAdd(true)
  }

  return (
    <div className="card" style={{ background: '#f9fffe', border: '0.5px solid #9FE1CB' }}>
      <div className="card-title">Find real contacts</div>

      {/* Three action buttons */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button
          className="btn btn-primary btn-sm"
          onClick={searchLinkedIn}
          disabled={liLoading}
          style={{ fontSize: 11 }}
        >
          {liLoading ? <><Spinner /> Searching…</> : '🔗 Search LinkedIn profiles'}
        </button>
        {profileDomain && (
          <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => goToEmail(profileDomain)}>
            ✉ Hunter.io emails
          </button>
        )}
        <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => { setShowAdd(true); setAddForm({ name: '', title: '', linkedin: '', notes: '' }) }}>
          + Add manually
        </button>
      </div>

      {/* LinkedIn results */}
      {liLoading && (
        <div style={{ fontSize: 12, color: '#6b7280', padding: '8px 0' }}>Searching Google for {profile.name} LinkedIn profiles...</div>
      )}

      {searched && liResults.length === 0 && (
        <div style={{ fontSize: 12, color: '#9ca3af', padding: '8px 0' }}>
          No LinkedIn profiles found via Google. Try Hunter.io for emails or add contacts manually.
        </div>
      )}

      {liResults.length > 0 && (
        <div style={{ marginBottom: showAdd ? 12 : 0 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#0F6E56', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
            LinkedIn profiles found ({liResults.length})
          </div>
          {liResults.map((r, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: i < liResults.length - 1 ? '0.5px solid #e5e5e5' : 'none' }}>
              <div style={{ width: 30, height: 30, borderRadius: 8, background: '#e1f5ee', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, color: '#0F6E56', flexShrink: 0 }}>
                {r.name.split(' ').map(w => w[0]).slice(0, 2).join('')}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>{r.name}</div>
                {r.title && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 1 }}>{r.title.slice(0, 70)}</div>}
              </div>
              <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: 10 }}
                >
                  View →
                </a>
                <button
                  className="btn btn-primary btn-sm"
                  style={{ fontSize: 10 }}
                  onClick={() => prefillFromLI(r)}
                >
                  + Add
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Manual add / pre-filled from LinkedIn */}
      {showAdd && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '0.5px solid #9FE1CB' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#0F6E56', marginBottom: 10 }}>
            {addForm.linkedin ? 'Add from LinkedIn' : 'Add contact manually'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input className="form-input" style={{ fontSize: 12 }} placeholder="Full name *" value={addForm.name} onChange={e => setF('name', e.target.value)} />
            <input className="form-input" style={{ fontSize: 12 }} placeholder="Title / role" value={addForm.title} onChange={e => setF('title', e.target.value)} />
            <input className="form-input" style={{ fontSize: 12 }} placeholder="LinkedIn URL" value={addForm.linkedin} onChange={e => setF('linkedin', e.target.value)} />
            <input className="form-input" style={{ fontSize: 12 }} placeholder="Notes (why relevant, influence level...)" value={addForm.notes} onChange={e => setF('notes', e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => setShowAdd(false)}>Cancel</button>
            <div style={{ fontSize: 11, color: '#9ca3af', flex: 1, display: 'flex', alignItems: 'center' }}>
              Save this lead first — then add contacts inside the lead detail
            </div>
          </div>
          <div style={{ fontSize: 11, color: '#0F6E56', marginTop: 8, background: '#e1f5ee', borderRadius: 6, padding: '6px 10px' }}>
            💡 Save {profile.name} as a lead (button above) then go to <strong>Contacts</strong> tab to add this person permanently.
          </div>
        </div>
      )}
    </div>
  )
}

// ── Email Finder ─────────────────────────────────────────────────
function EmailFinder({ user, saveAccount, showToast, leads, initialQuery }) {
  const [query, setQuery] = useState(initialQuery || '')
  const [loading, setLoading] = useState(false)
  const [emails, setEmails] = useState([])
  const [org, setOrg] = useState('')
  const [pattern, setPattern] = useState('')
  const [status, setStatus] = useState('')
  const [selectedLeadId, setSelectedLeadId] = useState('')

  // Auto-run when pre-filled from Research or Prospect Finder
  useEffect(() => {
    if (initialQuery) { setQuery(initialQuery); run(initialQuery) }
  }, [initialQuery])

  const run = async (q) => {
    const searchQ = (q !== undefined ? q : query).trim()
    if (!searchQ) return showToast('Enter a company domain or name', 'error')
    setLoading(true); setEmails([]); setOrg(''); setPattern(''); setStatus('Searching Hunter.io...')

    if (isDemoUser(user)) {
      await delay(900)
      const key = getDemoKey(searchQ)
      const match = Object.keys(DEMO_EMAILS).find(k => key.includes(k) || k.includes(key) || searchQ.includes(k.split(' ')[0]))
      if (match) {
        const d = DEMO_EMAILS[match]
        setEmails(d.emails); setPattern(d.pattern); setOrg(d.org); setStatus(d.emails.length + ' verified emails found')
      } else setStatus('No demo emails for this company — try BlueCrest, Apex, Summit or Harvest Ridge')
      setLoading(false); return
    }

    try {
      const data = await hunterSearch(searchQ)
      setEmails(data.emails || []); setOrg(data.organization || ''); setPattern(data.pattern || '')
      ev.emailFinderRun(searchQ)
      setStatus(data.emails?.length > 0 ? data.emails.length + ' emails found for ' + (data.organization || searchQ) : 'No emails found — try the company domain (e.g. company.com.au)')
    } catch (e) { showToast(e.message, 'error'); setStatus('Search failed') }
    setLoading(false)
  }

  const addContact = async (email, leadId) => {
    const lead = leads.find(l => l.id === leadId)
    if (!lead) return showToast('Select a lead above first', 'error')
    const fullName = (email.first_name + ' ' + email.last_name).trim()
    const existing = lead.contacts || []
    const matchIdx = existing.findIndex(c => c.name.toLowerCase() === fullName.toLowerCase())
    let contacts
    if (matchIdx >= 0) {
      contacts = existing.map((c, i) => i === matchIdx ? { ...c, email: email.value, emailConfidence: email.confidence, linkedin: c.linkedin || email.linkedin_url || '' } : c)
      showToast(fullName + ' email updated', 'success')
    } else {
      contacts = [...existing, { id: uid(), name: fullName, title: email.position || '', role: 'Influencer', email: email.value, emailConfidence: email.confidence, linkedin: email.linkedin_url || '', notes: '' }]
      showToast(fullName + ' added to ' + lead.name, 'success')
    }
    await saveAccount({ ...lead, contacts })
  }

  const CONF_COLOR = (n) => n >= 90 ? '#0F6E56' : n >= 70 ? '#BA7517' : '#A32D2D'

  return (
    <div>
      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 10 }}>Hunter.io — verified business emails with confidence score</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="form-input" style={{ flex: 1 }} placeholder="Company domain e.g. maggiebeer.com.au or company name" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()} autoFocus />
          <button className="btn btn-primary" onClick={() => run()} disabled={loading}>{loading ? <><Spinner /> Searching…</> : 'Find emails'}</button>
        </div>
        {status && <div style={{ fontSize: 12, marginTop: 8, color: emails.length > 0 ? '#0F6E56' : '#9ca3af' }}>{status}</div>}
        {pattern && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Email pattern: {pattern}</div>}
      </div>

      {/* Lead selector — shown when there are results and leads exist */}
      {emails.length > 0 && leads.length > 0 && (
        <div style={{ background: '#f9fffe', border: '0.5px solid #9FE1CB', borderRadius: 10, padding: '10px 14px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: '#0F6E56', fontWeight: 600 }}>Add to lead:</span>
          <select className="form-input" style={{ fontSize: 12, padding: '4px 8px', flex: 1, minWidth: 160 }} value={selectedLeadId} onChange={e => setSelectedLeadId(e.target.value)}>
            <option value="">— select a lead —</option>
            {leads.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      )}

      {loading && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '40px 20px', color: '#6b7280', fontSize: 13 }}>
          <Spinner /> Searching Hunter.io for {query}...
        </div>
      )}

      {emails.map((e, i) => (
        <div key={i} style={{ background: 'white', border: '0.5px solid #e5e5e5', borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <div style={{ width: 36, height: 36, borderRadius: 8, background: '#e1f5ee', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#0F6E56', flexShrink: 0 }}>{initials(e.first_name + ' ' + e.last_name)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{e.first_name} {e.last_name}</div>
            {e.position && <div style={{ fontSize: 11, color: '#6b7280' }}>{e.position}</div>}
            <div style={{ fontSize: 12, color: '#185FA5', marginTop: 2 }}>{e.value}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: CONF_COLOR(e.confidence) }}>{e.confidence}%</span>
            <a href={'mailto:' + e.value} className="btn btn-secondary btn-sm" style={{ fontSize: 11 }}>✉ Email</a>
            {e.linkedin_url && <a href={e.linkedin_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm" style={{ fontSize: 11 }}>LinkedIn</a>}
            {leads.length > 0 && (
              <button className="btn btn-primary btn-sm" style={{ fontSize: 11 }} onClick={() => selectedLeadId ? addContact(e, selectedLeadId) : showToast('Select a lead above first', 'error')}>+ Add</button>
            )}
          </div>
        </div>
      ))}

      {!loading && emails.length === 0 && status && status.includes('No emails') && (
        <div style={{ textAlign: 'center', padding: '30px 20px', color: '#9ca3af', fontSize: 13 }}>
          <div style={{ fontSize: 24, marginBottom: 8 }}>📭</div>
          No emails found. Try the exact company domain (e.g. <strong>company.com.au</strong>)
        </div>
      )}
    </div>
  )
}

// ── Inline Market Intel — collapses into a card inside Research ──
function InlineMarketIntel({ industry, user, showToast }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card" style={{ marginBottom: 12, border: '0.5px solid #B5D4F4', background: '#F8FBFF' }}>
      <div role="button" onClick={() => setOpen(o => !o)} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="card-title" style={{ margin: 0, color: '#185FA5' }}>📊 Market intel — {industry}</div>
        <span style={{ fontSize: 11, color: '#185FA5', fontWeight: 600 }}>{open ? '▲ Collapse' : '▼ Expand'}</span>
      </div>
      {open && (
        <div style={{ marginTop: 14, borderTop: '0.5px solid #e5e5e5', paddingTop: 14 }}>
          <MarketIntelPanel initialIndustry={industry} user={user} showToast={showToast} compact={true} />
        </div>
      )}
    </div>
  )
}

// ── Market Intel Tab — full standalone tab ───────────────────────
function MarketIntelTab({ user, showToast }) {
  return (
    <div>
      <div className="ai-panel" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: '#6b7280' }}>
          Get market size, TAM estimate, growth trends, key players and buyer insights for any industry — in seconds
        </div>
      </div>
      <MarketIntelPanel user={user} showToast={showToast} />
    </div>
  )
}

// ── Strategy Tab — Stage 7 (GTM Summary) ────────────────────────
function StrategyTab({ user, leads, setTab, setView, setActiveId }) {
  const icp = loadICP(user?.id)
  const profile = loadProfile(user?.id)
  const hasICP = icp && icp.personas && icp.personas.some(p => p.name || p.industries)
  const topLeads = [...leads].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 5)
  const strongLeads = leads.filter(l => l.score >= 70).length
  const avgScore = leads.length > 0 ? Math.round(leads.reduce((sum, l) => sum + (l.score || 0), 0) / leads.length) : 0

  const STAGE_STATUS = [
    { stage: 1, label: 'Market research', desc: 'Analyse your target industry', done: false, action: () => setTab('market'), cta: 'Analyse market →' },
    { stage: 2, label: 'TAM mapping', desc: 'Understand total addressable market', done: false, action: () => setTab('market'), cta: 'See TAM →' },
    { stage: 3, label: 'ICP builder', desc: 'Define personas + 4 pain layers', done: hasICP, action: () => setView('profile'), cta: hasICP ? 'Edit ICP →' : 'Set up ICP →' },
    { stage: 4, label: 'Account scoring', desc: 'Prospects scored by ICP fit', done: hasICP && leads.length > 0, action: () => setTab('prospect'), cta: 'Find prospects →' },
    { stage: 5, label: 'Contact sourcing', desc: 'LinkedIn search strings + stakeholders', done: leads.length > 0, action: () => setTab('research'), cta: 'Research company →' },
    { stage: 6, label: 'Messaging framework', desc: 'Email variants per persona', done: !!(icp?.messagingFramework), action: () => setView('profile'), cta: 'Add messaging →' },
    { stage: 7, label: 'GTM summary', desc: 'You\'re here — full strategy view', done: true, action: null, cta: null },
  ]

  return (
    <div>
      {/* GTM Progress */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-title">🗺 GTM Strategy — 7 stages</div>
        <div style={{ display: 'grid', gap: 6 }}>
          {STAGE_STATUS.map(s => (
            <div key={s.stage} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: s.done ? '#E1F5EE' : '#F9FAFB', border: '0.5px solid ' + (s.done ? '#9FE1CB' : '#e5e5e5') }}>
              <div style={{ width: 22, height: 22, borderRadius: '50%', background: s.done ? '#0F6E56' : '#e5e5e5', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, color: s.done ? 'white' : '#9ca3af', flexShrink: 0 }}>
                {s.done ? '✓' : s.stage}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: s.done ? '#0F6E56' : '#374151' }}>{s.label}</div>
                <div style={{ fontSize: 11, color: '#9ca3af' }}>{s.desc}</div>
              </div>
              {s.action && (
                <button className="btn btn-secondary btn-sm" style={{ fontSize: 10, flexShrink: 0 }} onClick={s.action}>{s.cta}</button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Pipeline snapshot */}
      {leads.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-title">📊 Pipeline snapshot</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 14 }}>
            {[
              ['Saved leads', leads.length, '#0078D4'],
              ['Avg ICP score', avgScore || '—', avgScore >= 70 ? '#0F6E56' : avgScore >= 50 ? '#BA7517' : '#A32D2D'],
              ['Strong fit (70+)', strongLeads, '#0F6E56'],
            ].map(([label, val, color]) => (
              <div key={label} style={{ background: '#F3F4F6', borderRadius: 8, padding: '10px 14px', textAlign: 'center' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color }}>{val}</div>
              </div>
            ))}
          </div>

          {/* Top leads */}
          <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>Top leads by score</div>
          {topLeads.map((lead, i) => {
            const scoreColor = (lead.score || 0) >= 80 ? '#0F6E56' : (lead.score || 0) >= 60 ? '#BA7517' : '#9ca3af'
            return (
              <div key={lead.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: i < topLeads.length - 1 ? '0.5px solid #f3f3f3' : 'none', cursor: 'pointer' }}
                onClick={() => { setActiveId(lead.id); setView('lead') }}>
                <div style={{ width: 30, height: 30, borderRadius: '50%', background: '#F3F4F6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: scoreColor, flexShrink: 0 }}>
                  {lead.score || '?'}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{lead.name}</div>
                  <div style={{ fontSize: 11, color: '#9ca3af' }}>{lead.industry || ''}</div>
                </div>
                <span style={{ fontSize: 12, color: '#9ca3af' }}>→</span>
              </div>
            )
          })}
        </div>
      )}

      {/* ICP Summary */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div className="card-title" style={{ margin: 0 }}>🎯 ICP</div>
          <button className="btn btn-secondary btn-sm" style={{ fontSize: 10 }} onClick={() => setView('profile')}>
            {hasICP ? 'Edit' : 'Set up'}
          </button>
        </div>
        {hasICP ? (
          <div>
            {icp.targetGeography && <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 4 }}>📍 {icp.targetGeography}</div>}
            {icp.targetRevenue && <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>💰 {icp.targetRevenue}</div>}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {icp.personas.filter(p => p.name || p.industries).map((p, i) => (
                <div key={i} style={{ background: '#E6F1FB', borderRadius: 6, padding: '5px 10px', fontSize: 11, color: '#185FA5', fontWeight: 500 }}>
                  {p.name || p.industries?.split(',')[0] || 'Persona ' + (i + 1)}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: '#9ca3af' }}>No ICP configured. Define your target personas to unlock scoring, messaging and contact sourcing.</div>
        )}
      </div>

      {/* Messaging framework */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div className="card-title" style={{ margin: 0 }}>✉️ Messaging framework</div>
          <button className="btn btn-secondary btn-sm" style={{ fontSize: 10 }} onClick={() => setView('profile')}>Edit</button>
        </div>
        {icp?.messagingFramework ? (
          <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.6 }}>{icp.messagingFramework}</div>
        ) : (
          <div style={{ fontSize: 13, color: '#9ca3af' }}>Add your messaging framework in Profile → ICP to unlock 9-variant email generation in AI Coach.</div>
        )}
      </div>

      {/* Quick actions */}
      <div className="card">
        <div className="card-title">Next actions</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { label: '📊 Analyse a market', action: () => setTab('market') },
            { label: '🎯 Find prospects', action: () => setTab('prospect') },
            { label: '🔍 Research a company', action: () => setTab('research') },
            { label: '👤 Edit ICP', action: () => setView('profile') },
          ].map((item, i) => (
            <button key={i} className="btn btn-secondary btn-sm" style={{ fontSize: 12 }} onClick={item.action}>{item.label}</button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Saved Leads ──────────────────────────────────────────────────
function SavedLeads({ leads, deleteAccount, setActiveId, setView, showToast, saveAccount, user }) {
  const [sweepingAll, setSweepingAll] = useState(false)
  const [sweepProgress, setSweepProgress] = useState({ done: 0, total: 0, current: '' })

  const openLead = (lead) => { setActiveId(lead.id); setView('lead') }
  const removeLead = async (lead) => {
    if (!window.confirm('Remove ' + lead.name + '?')) return
    await deleteAccount(lead._dbId)
    showToast('Lead removed', 'success')
  }

  // #12 Sweep all leads — runs intelligence on every lead and appends new signals
  const sweepAll = async () => {
    if (isDemoUser(user)) return showToast('Sweep all is not available in demo mode', 'error')
    const toSweep = leads.filter(l => l.name)
    if (!toSweep.length) return
    setSweepingAll(true)
    setSweepProgress({ done: 0, total: toSweep.length, current: '' })
    const profile = loadProfile(user?.id)
    let newSignalsTotal = 0
    for (const lead of toSweep) {
      setSweepProgress(p => ({ ...p, current: lead.name }))
      try {
        const q = buildSearchQuery(lead.name + ' ' + (lead.industry || '') + ' news', profile, null)
        const [serper, tavily] = await Promise.allSettled([serperSearch(q), tavilySearch(q, 4)])
        const context = buildAIContext(
          serper.status === 'fulfilled' ? serper.value : null,
          tavily.status === 'fulfilled' ? tavily.value : null,
          { maxSnippet: 250, maxNews: 4, maxOrganic: 4, maxTavily: 3 }
        )
        if (context.length > 80) {
          const ctx = 'Company: ' + lead.name + ' | Industry: ' + (lead.industry || '')
          const raw = await callAI(SWEEP_PROMPT_SIMPLE(ctx), [{ role: 'user', content: 'Search data:\n\n' + context }], 700, false)
          const parsed = extractSignals(raw)
          if (parsed && parsed.length) {
            const existing = new Set((lead.signals || []).map(s => s.title.toLowerCase()))
            const newOnes = parsed.filter(s => !existing.has(s.title.toLowerCase()))
              .map(s => ({ id: uid(), date: new Date().toISOString().split('T')[0], ...s }))
            if (newOnes.length) {
              await saveAccount({ ...lead, signals: [...(lead.signals || []), ...newOnes] })
              newSignalsTotal += newOnes.length
            }
          }
        }
      } catch (e) {}
      setSweepProgress(p => ({ ...p, done: p.done + 1 }))
    }
    setSweepingAll(false)
    setSweepProgress({ done: 0, total: 0, current: '' })
    showToast(`Sweep complete — ${newSignalsTotal} new signal${newSignalsTotal !== 1 ? 's' : ''} added across ${toSweep.length} leads`, 'success')
  }

  if (leads.length === 0) return (
    <div style={{ textAlign: 'center', padding: '60px 20px', color: '#9ca3af', fontSize: 13 }}>
      No saved leads yet — use Company Research to find and save leads
    </div>
  )

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ fontSize: 12, color: '#6b7280' }}>{leads.length} saved lead{leads.length !== 1 ? 's' : ''}</div>
        {leads.length > 0 && (
          <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={sweepAll} disabled={sweepingAll}>
            {sweepingAll ? `⚡ Sweeping ${sweepProgress.current}… (${sweepProgress.done}/${sweepProgress.total})` : '⚡ Sweep all'}
          </button>
        )}
      </div>
      {[...leads].sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || '')).map(l => (
        <div key={l.id} style={{ background: 'white', border: '0.5px solid #e5e5e5', borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8, cursor: 'pointer' }} onClick={() => openLead(l)}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: '#FAEEDA', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: '#BA7517', flexShrink: 0 }}>{initials(l.name)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>{l.name}</div>
            <div style={{ fontSize: 12, color: '#6b7280' }}>{l.industry} · {l.location}</div>
            {l.why && <div style={{ fontSize: 12, color: '#374151', marginTop: 4 }}>{l.why.slice(0, 100)}{l.why.length > 100 ? '...' : ''}</div>}
            {(l.signals || []).length > 0 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                {(l.signals || []).slice(0, 3).map((s, i) => <span key={i} className={'badge badge-' + s.priority}>{(s.title || '').slice(0, 40)}</span>)}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 4, flexShrink: 0 }} onClick={e => e.stopPropagation()}>
            <button className="btn btn-primary btn-sm" onClick={() => openLead(l)} style={{ fontSize: 11 }}>Open</button>
            <button className="btn btn-danger btn-sm" onClick={() => removeLead(l)} style={{ fontSize: 11 }}>×</button>
          </div>
        </div>
      ))}
    </div>
  )
}
