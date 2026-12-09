import { useState, useEffect, useRef } from 'react'
import { useApp } from '../../lib/context'
import { gymHistory, gymMethods, launchGym, SCENARIOS, PERSONAS, CATEGORY_LABEL } from '../../lib/gym'
import { sb } from '../../lib/supabase'
import { isDemoUser, delay } from '../../lib/demo'
import { runAutoSweep, getAutoSweepResult } from '../../lib/autosweep'
import Spinner from './Spinner'
import { useOutlookStatus, outlookCalendar } from '../../lib/outlook'

// Today's Outlook meetings, matched to accounts so you can jump straight into prep
function TodaysMeetings({ setView, setActiveId }) {
  const status = useOutlookStatus()
  const [events, setEvents] = useState(null)
  useEffect(() => {
    if (!status.connected) return
    outlookCalendar(1).then(r => setEvents((r.events || []).filter(e => new Date(e.end || e.start) > new Date(Date.now() - 3600000)))).catch(() => setEvents([]))
  }, [status.connected])
  if (!status.connected || !events || !events.length) return null
  const time = (iso) => { try { return new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) } catch (e) { return '' } }
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>📅 Today's meetings</div>
      {events.slice(0, 5).map((e, i) => (
        <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', borderTop: i ? '0.5px solid #eef2ef' : 'none', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#0F6E56', minWidth: 58 }}>{time(e.start)}</span>
          <span style={{ fontSize: 13, color: '#1f2937', flex: 1, minWidth: 160 }}>{e.subject}{e.accountName && <span style={{ color: '#6b7280' }}> · {e.accountName}</span>}</span>
          {e.accountId && <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => { setActiveId(e.accountId); setView(e.accountType === 'lead' ? 'lead' : 'account') }}>Prep →</button>}
        </div>
      ))}
    </div>
  )
}

// ── Today's buying triggers (from the last scan / nightly sweep) ─────────────
function readTriggers(userId) {
  try { const v = JSON.parse(localStorage.getItem('te_triggers_' + userId) || 'null'); return v && Array.isArray(v.items) ? v : null } catch (e) { return null }
}
const TRIGGER_ICON = { approval: '📐', expansion: '🏭', investment: '💰', grant: '🎁', retail: '🛒', hiring: '👷', acquisition: '🤝', regulation: '📜' }

// ── Daily coaching line: one practical habit a day (or a line from your own coaching method) ──
export const DAILY_LINES = [
  'Ask about the cost of an hour of downtime before you mention a single machine.',
  'Every call ends with a date in both diaries — "Tuesday at 10?" beats "I\'ll follow up".',
  'When they say "too expensive", ask "compared to what?" and stay quiet.',
  'Find the second person. A deal with one contact is a deal waiting to stall.',
  'Lead with their line, their product, their bottleneck — the machine comes last.',
  'Put a number on labour: "How many people are on that packing line per shift?"',
  'A follow-up without new value is a reminder. Bring a case study, a number or a question.',
  'Ask what happens if they do nothing for another 12 months.',
  'Before the quote goes out, agree when you will walk them through it together.',
  'Silence after a price is a tool. Say the number, then stop talking.',
  'Ask who else signs off on capex — early, not at the end.',
  'Changeover time is money they can see. Ask how long it takes today.',
  'Repeat their words back before answering an objection — they feel heard, you buy time.',
  'Your best prospect today is the one with a new line, a new site or a new contract.',
  'Ask "What would have to be true for you to go ahead this quarter?"',
  'Service and spares win plant engineers. Lead with uptime, not features.',
  'If the buyer goes quiet, give them an easy reply: a yes/no question, not "any update?"',
  'Know your payback number before the meeting — and let them do the maths with you.',
  'One short, specific email beats three generic ones.',
  'End every meeting by asking: "What\'s the next step from your side?"',
]
const dayOfYear = () => Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / MS_PER_DAY)
// Drills rotate through the scenarios when there's no history to learn from yet
const ROTATION = [
  { scenario: 'objection', persona: 'procurement', difficulty: 'realistic', why: 'Price objections are the most common — keep them sharp.' },
  { scenario: 'cold_call', persona: 'ops', difficulty: 'realistic', why: 'Get past the first 30 seconds.' },
  { scenario: 'discovery', persona: 'plant', difficulty: 'realistic', why: 'Better questions, bigger deals.' },
  { scenario: 'follow_up', persona: 'owner', difficulty: 'tough', why: 'Revive a quote that went quiet.' },
  { scenario: 'closing', persona: 'cfo', difficulty: 'realistic', why: 'Practise asking for the order.' },
  { scenario: 'negotiation', persona: 'procurement', difficulty: 'tough', why: 'Hold your price without losing the deal.' },
]

function DailyCoach({ user }) {
  const [drill, setDrill] = useState(null)
  const [line, setLine] = useState(DAILY_LINES[dayOfYear() % DAILY_LINES.length])
  const [from, setFrom] = useState('')
  useEffect(() => {
    if (!user) return
    const fallback = ROTATION[dayOfYear() % ROTATION.length]
    if (isDemoUser(user)) { setDrill(fallback); return }
    gymHistory().then(sessions => {
      const last = [...sessions].reverse().find(x => x.card?.next_drill)
      // Weakest area across your last sessions
      const tot = {}, n = {}
      sessions.slice(-8).forEach(x => Object.entries(x.card?.scores || {}).forEach(([k, v]) => { tot[k] = (tot[k] || 0) + v; n[k] = (n[k] || 0) + 1 }))
      const weakest = Object.keys(tot).map(k => [k, tot[k] / n[k]]).sort((a, b) => a[1] - b[1])[0]
      if (last) setDrill({ ...last.card.next_drill, weakest: weakest && CATEGORY_LABEL[weakest[0]], streak: sessions.length })
      else setDrill(fallback)
    }).catch(() => setDrill(fallback))
    // A principle from your own coaching method, if you've added one (one per numbered/bulleted line)
    gymMethods().then(items => {
      const lines = items.flatMap(m => String(m.text).split('\n').map(l => l.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').trim()).filter(l => l.length > 25 && l.length < 220).map(l => ({ l, name: m.name })))
      if (lines.length) { const pick = lines[dayOfYear() % lines.length]; setLine(pick.l); setFrom(pick.name) }
    }).catch(() => {})
  }, [user])

  const sc = drill && SCENARIOS.find(x => x.key === drill.scenario)
  const pe = drill && PERSONAS.find(x => x.key === drill.persona)
  return (
    <div style={{ marginBottom: 12, background: '#FFF8EC', border: '1px solid #FAE1B5', borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#92400E', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>🥊 Today's edge</div>
      <div style={{ fontSize: 13, color: '#1f2937', lineHeight: 1.5, fontWeight: 500 }} dir="auto">"{line}"{from && <span style={{ fontSize: 11, color: '#92400E', fontWeight: 400 }}> — {from}</span>}</div>
      {drill && sc && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12, color: '#6b7280', flex: 1, minWidth: 180 }}>
            3-min drill: <b style={{ color: '#374151' }}>{sc.icon} {sc.label}</b>{pe ? ' with a ' + pe.label.toLowerCase() : ''}{drill.weakest ? ` · your weakest area is ${drill.weakest}` : drill.why ? ' · ' + drill.why : ''}
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => launchGym({ scenario: drill.scenario, persona: drill.persona, difficulty: drill.difficulty || 'realistic', autostart: true })}>Start drill →</button>
        </div>
      )}
    </div>
  )
}

const PROPOSAL_STAGES = ['proposal', 'negotiate', 'closing']
const MS_PER_DAY = 86400000

function daysSince(isoDateStr) {
  if (!isoDateStr) return 999
  return Math.floor((Date.now() - new Date(isoDateStr)) / MS_PER_DAY)
}

function getLastActivity(account) {
  const acts = account.activities || []
  if (!acts.length) return null
  return acts.reduce((latest, a) => (!latest || a.date > latest) ? a.date : latest, null)
}

function scanGoingCold(accounts) {
  const urgent = []
  const cold = []

  for (const acc of accounts) {
    const lastAct = getLastActivity(acc)
    const days = daysSince(lastAct)
    const isProposalStage = acc._type === 'account' && PROPOSAL_STAGES.includes(acc.stage)

    if (isProposalStage && days >= 5) {
      urgent.push({ name: acc.name, days, stage: acc.stage, type: 'urgent-cold' })
    } else if (days >= 10) {
      cold.push({ name: acc.name, days, type: 'cold' })
    }
  }

  // sort by days desc, top 3 combined
  const combined = [
    ...urgent.sort((a, b) => b.days - a.days),
    ...cold.sort((a, b) => b.days - a.days),
  ]
  return combined.slice(0, 3)
}

export default function MorningBriefing({ accounts, user, setView, setActiveId }) {
  const { saveAccount } = useApp()
  const today = new Date().toISOString().split('T')[0]
  const storageKey = `te_briefing_${today}_${user?.id}`

  const [dismissed, setDismissed] = useState(() => {
    try { return !!localStorage.getItem(storageKey) } catch (e) { return false }
  })
  const [triggers, setTriggers] = useState(() => readTriggers(user?.id))
  const [overnight, setOvernight] = useState(() => getAutoSweepResult(user?.id))
  const [sweeping, setSweeping] = useState(false)
  const coldItems = scanGoingCold(accounts)
  const sweepStarted = useRef(false)

  // ── Overnight auto-sweep — once per day, runs even if briefing dismissed ──
  useEffect(() => {
    if (!user || sweepStarted.current || isDemoUser(user)) return
    sweepStarted.current = true
    const leads = accounts.filter(a => a._type === 'lead')
    if (!leads.length) return
    if (getAutoSweepResult(user.id)) return // already ran today
    setSweeping(true)
    runAutoSweep(user, leads, saveAccount)
      .then(r => { if (r) setOvernight(r) })
      .finally(() => setSweeping(false))
  }, [user, accounts])

  const dismiss = () => {
    try { localStorage.setItem(storageKey, '1') } catch (e) {}
    setDismissed(true)
  }

  // Newer trigger results from the nightly scan (saved on your account)
  useEffect(() => {
    if (!user || dismissed || isDemoUser(user)) return
    sb.auth.getUser().then(({ data }) => {
      const t = data?.user?.user_metadata?.te_triggers
      const local = readTriggers(user.id)
      const ts = (v) => v ? (v.at || (v.date ? v.date + 'T04:00:00' : '')) : ''
      if (t && Array.isArray(t.items) && ts(t) > ts(local)) setTriggers(t)
    }).catch(() => {})
  }, [user, dismissed])

  const openTriggers = () => {
    try { sessionStorage.setItem('te_leadroom_tab', 'triggers') } catch (e) {}
    setView('leadroom'); window.dispatchEvent(new CustomEvent('edge:shared'))
  }
  const openAccount = (name) => {
    const acc = accounts.find(a => a.name === name)
    if (acc) { setActiveId(acc.id); setView(acc._type === 'lead' ? 'lead' : 'account') }
  }
  const topTriggers = (isDemoUser(user)
    ? [{ company: 'Golden West Smallgoods', trigger: 'expansion', title: '$6.5M Canning Vale facility upgrade' }, { company: 'Barossa Fresh Meals', trigger: 'grant', title: '$250K SA manufacturing grant for packing automation' }]
    : (triggers?.items || [])).filter(t => t.in_territory !== false && t.company !== 'Industry-wide').slice(0, 3)

  if (dismissed || !accounts.length) return null

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <div style={{
      borderLeft: '4px solid #0F6E56',
      background: 'linear-gradient(135deg, #f0fdf7 0%, #ffffff 100%)',
      borderRadius: '0 12px 12px 0',
      padding: '16px 20px',
      margin: '0 0 0 0',
      boxShadow: '0 2px 8px rgba(15,110,86,0.08)',
      position: 'relative',
    }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#0F6E56' }}>
          ☀️ {greeting} — here's your day
        </div>
        <button
          onClick={dismiss}
          style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '0 4px' }}
          title="Don't show again today"
        >
          ×
        </button>
      </div>

      <TodaysMeetings setView={setView} setActiveId={setActiveId} />

      {/* Today's buying triggers */}
      {topTriggers.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>⚡ Buying triggers in your territory</div>
            <button onClick={openTriggers} style={{ background: 'none', border: 'none', color: '#185FA5', fontSize: 12, cursor: 'pointer', padding: 0 }}>See all →</button>
          </div>
          {topTriggers.map((t, i) => (
            <div key={i} onClick={openTriggers} style={{ display: 'flex', gap: 8, padding: '6px 0', borderTop: i ? '0.5px solid #eef2ef' : 'none', cursor: 'pointer' }}>
              <span>{TRIGGER_ICON[t.trigger] || '⚡'}</span>
              <span style={{ fontSize: 13, color: '#1f2937' }}><b>{t.company}</b>{t.location ? <span style={{ color: '#6b7280' }}> · {t.location}</span> : ''} — {t.title}</span>
            </div>
          ))}
        </div>
      )}

      {/* Overnight signals */}
      {sweeping && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#6b7280', marginBottom: 12 }}>
          <Spinner /> <span>Sweeping your pipeline for overnight signals…</span>
        </div>
      )}
      {overnight && overnight.count > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
            🌙 New overnight — {overnight.count} signal{overnight.count > 1 ? 's' : ''}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {overnight.items.map((item, i) => (
              <div
                key={i}
                onClick={() => { if (setActiveId && setView) { setActiveId(item.leadId); setView('lead') } }}
                style={{
                  background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 10,
                  padding: '8px 12px', cursor: 'pointer', transition: 'border-color 0.15s',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: '#1D4ED8', marginBottom: 2 }}>
                  ⚡ {item.name} <span style={{ fontWeight: 400, color: '#6b7280' }}>— {item.count} new</span>
                </div>
                {item.titles.map((t, j) => (
                  <div key={j} style={{ fontSize: 12, color: '#374151', lineHeight: 1.5 }}>• {t}</div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {overnight && overnight.count === 0 && !sweeping && (
        <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 10 }}>🌙 Overnight sweep done — no new signals across your top leads</div>
      )}

      {/* Going cold chips */}
      {coldItems.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
            Going cold — tap to re-engage
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {coldItems.map((c, i) => (
              <div
                key={i}
                onClick={() => openAccount(c.name)}
                title="Open"
                style={{
                  background: c.type === 'urgent-cold' ? '#FEE2E2' : '#FEF3C7',
                  color: c.type === 'urgent-cold' ? '#B91C1C' : '#92400E',
                  border: `1px solid ${c.type === 'urgent-cold' ? '#FECACA' : '#FDE68A'}`,
                  borderRadius: 20,
                  padding: '3px 10px',
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {c.type === 'urgent-cold' ? '🔴' : '🟡'} {c.name} — {c.days >= 999 ? 'no contact yet' : c.days + 'd'}
              </div>
            ))}
          </div>
        </div>
      )}

      <DailyCoach user={user} />

      {/* Dismiss link */}
      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #e5e7eb' }}>
        <button
          onClick={dismiss}
          style={{ background: 'none', border: 'none', color: '#9ca3af', fontSize: 11, cursor: 'pointer', padding: 0 }}
        >
          Don't show again today
        </button>
      </div>
    </div>
  )
}
