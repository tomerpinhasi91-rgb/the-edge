// 🥊 Sales Gym — practise real conversations with a realistic buyer, get coached, see your progress.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/context'
import { repContextFor, PRACTICE_SCENARIOS, voiceSupported, startListening, speak, stopSpeaking } from '../lib/chat'
import { gymTurn, gymModel, gymScore, gymHistory, gymSession, gymObjections, gymMethods, gymSaveMethods, PERSONAS, DIFFICULTIES, SCENARIOS, CATEGORY_LABEL, takeGymLaunch } from '../lib/gym'
import { isDemoUser, delay } from '../lib/demo'
import Spinner from '../components/ui/Spinner'

const DEFAULT_SETUP = { scenario: 'objection', objection: PRACTICE_SCENARIOS[0], persona: 'plant', difficulty: 'realistic', account: '', contact: '', coaching: 'each', methodId: '', voice: false }

// Demo account: canned replies so it costs nothing
const DEMO_LINES = ['Look, the machine looks fine, but the other quote came in 15% cheaper. Why would I pay more?', "Downtime matters, sure — but my CFO only sees the upfront number. What would you say to him?", "OK. If you can show me the numbers on paper, I'll look at it next week."]

const Chip = ({ active, onClick, children, title }) => (
  <button onClick={onClick} title={title} style={{ border: '1px solid ' + (active ? '#0F6E56' : '#e5e5e5'), background: active ? '#E1F5EE' : 'white', color: active ? '#085041' : '#374151', borderRadius: 20, padding: '6px 12px', fontSize: 12, cursor: 'pointer', fontWeight: active ? 600 : 400, lineHeight: 1.3 }}>{children}</button>
)
const Label = ({ children }) => <div style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '14px 0 6px' }}>{children}</div>

function ScoreBar({ label, value }) {
  const v = Math.max(0, Math.min(10, Number(value) || 0))
  const color = v >= 8 ? '#0F6E56' : v >= 6 ? '#1D9E75' : v >= 4 ? '#BA7517' : '#A32D2D'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, margin: '4px 0' }}>
      <span style={{ width: 120, color: '#374151' }}>{label}</span>
      <div style={{ flex: 1, height: 8, background: '#f3f4f6', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: v * 10 + '%', height: '100%', background: color }} /></div>
      <span style={{ width: 22, textAlign: 'right', fontWeight: 700, color }}>{v}</span>
    </div>
  )
}

function Scorecard({ card, onDrill, onAgain, label }) {
  if (!card) return null
  const nd = card.next_drill
  return (
    <div className="card">
      {label && <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 6 }}>{label}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 44, fontWeight: 800, color: '#0F6E56', lineHeight: 1 }}>{card.overall}<span style={{ fontSize: 18, color: '#9ca3af' }}>/10</span></div>
        <div style={{ flex: 1, minWidth: 200, fontSize: 14, color: '#374151' }}>{card.summary}</div>
      </div>
      <div style={{ marginTop: 12 }}>{Object.entries(card.scores || {}).map(([k, v]) => <ScoreBar key={k} label={CATEGORY_LABEL[k] || k} value={v} />)}</div>
      {card.best_moment && <div style={{ marginTop: 12, fontSize: 13, background: '#E1F5EE', borderRadius: 8, padding: '8px 12px', color: '#085041' }}>⭐ Best moment: “{card.best_moment}”</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 12 }}>
        <div><div style={{ fontWeight: 700, fontSize: 12, color: '#0F6E56', marginBottom: 4 }}>WHAT WORKED</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{(card.strengths || []).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
        <div><div style={{ fontWeight: 700, fontSize: 12, color: '#BA7517', marginBottom: 4 }}>TO IMPROVE</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{(card.improve || []).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        {nd && onDrill && <button className="btn btn-primary btn-sm" onClick={() => onDrill(nd)}>▶ Next drill: {SCENARIOS.find(s => s.key === nd.scenario)?.label || nd.scenario}{nd.objection ? ' — ' + nd.objection : ''}</button>}
        {onAgain && <button className="btn btn-secondary btn-sm" onClick={onAgain}>↺ Practise again</button>}
      </div>
      {nd?.why && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>{nd.why}</div>}
    </div>
  )
}

function ProgressChart({ sessions }) {
  const pts = sessions.filter(s => s.card && s.card.overall != null).slice(-20)
  if (pts.length < 2) return <div style={{ fontSize: 12, color: '#9ca3af' }}>Do two or more sessions to see your trend.</div>
  const W = 600, H = 160, P = 24
  const x = (i) => P + i * ((W - 2 * P) / (pts.length - 1))
  const y = (v) => H - P - (v / 10) * (H - 2 * P)
  const path = pts.map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.card.overall)).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Overall score trend">
      {[0, 5, 10].map(v => <g key={v}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} stroke="#eef0ef" /><text x={4} y={y(v) + 4} fontSize="10" fill="#9ca3af">{v}</text></g>)}
      <path d={path} fill="none" stroke="#0F6E56" strokeWidth="2.5" />
      {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.card.overall)} r="4" fill="#0F6E56"><title>{new Date(p.date).toLocaleDateString('en-AU')} · {p.label} · {p.card.overall}/10</title></circle>)}
    </svg>
  )
}

export default function SalesGymView() {
  const { user, accounts, showToast } = useApp()
  const demo = isDemoUser(user)
  const [tab, setTab] = useState('practice')
  const [setup, setSetup] = useState(() => { try { return { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem('te_gym_setup') || '{}') } } catch (e) { return DEFAULT_SETUP } })
  const [customObjection, setCustomObjection] = useState('')
  const [session, setSession] = useState(null) // { messages: [{role, content, coach, flag, model}], ended }
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState('')
  const [card, setCard] = useState(null)
  const [sessions, setSessions] = useState([])
  const [viewing, setViewing] = useState(null)
  const [objections, setObjections] = useState(null)
  const [methods, setMethods] = useState([])
  const [editMethod, setEditMethod] = useState(null)
  const [listening, setListening] = useState(false)
  const recRef = useRef(null)
  const endRef = useRef(null)
  const voiceOnRef = useRef(false)

  const set = (k, v) => setSetup(prev => { const n = { ...prev, [k]: v }; try { localStorage.setItem('te_gym_setup', JSON.stringify({ ...n, account: '', contact: '' })) } catch (e) {} return n })
  const acc = (accounts || []).find(a => a.name === setup.account)
  const method = methods.find(m => m.id === setup.methodId)
  const serverSetup = (s = setup) => ({ ...s, objection: s.scenario === 'objection' ? (s.objection === '__custom' ? customObjection : s.objection) : '', method: methods.find(m => m.id === s.methodId) || null })
  const repCtx = () => repContextFor(user?.id)

  useEffect(() => { if (!demo) gymMethods().then(setMethods).catch(() => {}) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [session])
  useEffect(() => { if (tab === 'progress' && !demo) gymHistory().then(setSessions).catch(() => {}) }, [tab])
  useEffect(() => { if (tab === 'objections' && !objections && !demo) gymObjections().then(setObjections).catch(e => setObjections({ items: [], error: e.message })) }, [tab])
  useEffect(() => () => { stopVoice() }, [])

  // Opened from the chat with a ready-made session
  useEffect(() => {
    const apply = (l) => {
      if (!l) return
      const { autostart, ...rest } = l
      const s = { ...setup, ...rest }
      if (s.scenario === 'objection' && s.objection && !PRACTICE_SCENARIOS.includes(s.objection)) { setCustomObjection(s.objection); s.objection = '__custom' }
      setSetup(s); setTab('practice'); setCard(null)
      if (autostart) setTimeout(() => start(s), 50)
    }
    apply(takeGymLaunch())
    const onOpen = () => apply(takeGymLaunch())
    window.addEventListener('edge:gym-launch', onOpen)
    return () => window.removeEventListener('edge:gym-launch', onOpen)
  }, [])

  // ── Voice: buyer speaks, then the mic opens for your answer ───────
  const stopVoice = () => { voiceOnRef.current = false; stopSpeaking(); try { recRef.current?.stop() } catch (e) {} setListening(false) }
  const listen = () => {
    if (!voiceSupported()) { showToast('Voice needs Chrome (Android/desktop) or Safari', 'error'); return }
    setListening(true)
    try {
      recRef.current = startListening({
        onText: (t) => setInput(t),
        onEnd: (t) => { setListening(false); recRef.current = null; if (t) answer(t) },
        onError: (e) => { setListening(false); if (e === 'not-allowed') showToast('Allow microphone access to talk', 'error') }
      })
    } catch (e) { setListening(false) }
  }
  const sayBuyer = (text) => {
    if (!setup.voice) return
    voiceOnRef.current = true
    speak(text, () => { if (voiceOnRef.current) listen() })
  }

  // ── Session flow ──────────────────────────────────────────────────
  const start = async (s = setup) => {
    if (s.scenario === 'objection' && s.objection === '__custom' && !customObjection.trim()) return showToast('Type the objection to practise', 'error')
    stopVoice(); setCard(null); setViewing(null)
    setSession({ messages: [], ended: false, setup: s })
    setBusy('Buyer is getting ready…')
    try {
      const r = demo ? (await delay(700), { buyer: DEMO_LINES[0] }) : await gymTurn(serverSetup(s), [], repCtx())
      setSession({ messages: [{ role: 'assistant', content: r.buyer }], ended: false, setup: s })
      sayBuyer(r.buyer)
    } catch (e) { showToast(e.message, 'error'); setSession(null) }
    setBusy('')
  }

  const answer = async (textArg) => {
    const text = (textArg ?? input).trim()
    if (!text || busy || !session) return
    setInput('')
    const msgs = [...session.messages, { role: 'user', content: text }]
    setSession(prev => ({ ...prev, messages: msgs }))
    setBusy('Buyer is thinking…')
    try {
      const n = msgs.filter(m => m.role === 'user').length
      const r = demo ? (await delay(700), { buyer: DEMO_LINES[Math.min(n, 2)], coach: n === 1 ? 'Good acknowledgement. Now put a number on the downtime saving.' : null, ended: n >= 2 })
        : await gymTurn(serverSetup(session.setup), msgs.map(m => ({ role: m.role, content: m.content })), repCtx())
      const withTip = msgs.map((m, i) => i === msgs.length - 1 ? { ...m, coach: r.coach, flag: r.flag } : m)
      setSession(prev => ({ ...prev, messages: [...withTip, { role: 'assistant', content: r.buyer }], ended: !!r.ended }))
      if (r.ended) { stopVoice(); showToast('The buyer wrapped up — tap End & score', 'success') } else sayBuyer(r.buyer)
    } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  const showModel = async () => {
    if (!session || busy) return
    stopVoice()
    setBusy('Writing a model answer…')
    try {
      const r = demo ? (await delay(500), { answer: "Totally fair to compare. Can I ask what the other quote includes for commissioning and spares? Most of our customers find the gap closes once you add downtime — happy to put both side by side on paper.", why: 'Acknowledge, clarify, reframe to total cost, propose a next step.' })
        : await gymModel(serverSetup(session.setup), session.messages.map(m => ({ role: m.role, content: m.content })), repCtx())
      setSession(prev => { const m = [...prev.messages]; const last = m.length - 1; m[last] = { ...m[last], model: r }; return { ...prev, messages: m } })
    } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  // Remove your last answer and the buyer's reply to it, so you can answer again
  const retry = () => {
    if (!session) return
    stopVoice()
    const m = [...session.messages]
    let lastUser = -1
    for (let i = m.length - 1; i >= 0; i--) if (m[i].role === 'user') { lastUser = i; break }
    if (lastUser < 0) return
    const kept = m.slice(0, lastUser)
    setSession(prev => ({ ...prev, messages: kept, ended: false }))
    setInput(m[lastUser].content)
  }

  const finish = async () => {
    if (!session) return
    stopVoice()
    if (!session.messages.some(m => m.role === 'user')) { setSession(null); return }
    setBusy('Scoring your session…')
    try {
      const r = demo ? (await delay(800), { card: { overall: 7, summary: 'Good composure on price; next time put a number on downtime and lock in a date.', scores: { listening: 8, questioning: 6, value: 7, objection_handling: 7, next_step: 5 }, strengths: ['Acknowledged the concern before answering', 'Kept it about their line, not the machine'], improve: ['Quantify: "one hour of downtime costs you about…"', 'Close on a date: "Can we review the numbers Tuesday at 10?"'], next_drill: { scenario: 'closing', persona: 'owner', difficulty: 'realistic', why: 'Your next-step score was lowest.' } }, label: 'Demo session' })
        : await gymScore(serverSetup(session.setup), session.messages.map(m => ({ role: m.role, content: m.content })), repCtx())
      setCard(r)
      setSession(null)
    } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  const runDrill = (nd) => {
    const s = { ...setup, scenario: nd.scenario || 'objection', persona: nd.persona || setup.persona, difficulty: nd.difficulty || setup.difficulty, objection: nd.objection || setup.objection }
    if (s.scenario === 'objection' && nd.objection && !PRACTICE_SCENARIOS.includes(nd.objection)) { setCustomObjection(nd.objection); s.objection = '__custom' }
    setSetup(s); setTab('practice'); start(s)
  }

  // ── Render ────────────────────────────────────────────────────────
  const TABS = [['practice', '🥊 Practice'], ['progress', '📈 Progress'], ['objections', '🗂️ Real objections'], ['methods', '📘 Coaching method']]
  const last = session?.messages[session.messages.length - 1]

  return (
    <>
      <div className="topbar">
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 17, fontWeight: 600, color: '#1f2937' }}>🥊 Sales Gym</div>
          <div style={{ fontSize: 12, color: '#9ca3af' }}>Practise real conversations. Get coached. Watch yourself improve.</div>
        </div>
      </div>
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={'tab-btn' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>{l}</button>)}</div>

      <div className="main-content" style={{ maxWidth: 860 }}>
        {/* ── PRACTICE ── */}
        {tab === 'practice' && !session && !card && (
          <div className="card">
            <Label>What do you want to practise?</Label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{SCENARIOS.map(s => <Chip key={s.key} active={setup.scenario === s.key} onClick={() => set('scenario', s.key)}>{s.icon} {s.label}</Chip>)}</div>
            {setup.scenario === 'objection' && (
              <>
                <Label>The objection</Label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {PRACTICE_SCENARIOS.map(o => <Chip key={o} active={setup.objection === o} onClick={() => set('objection', o)}>{o}</Chip>)}
                  <Chip active={setup.objection === '__custom'} onClick={() => set('objection', '__custom')}>✏️ My own…</Chip>
                </div>
                {setup.objection === '__custom' && <input className="form-input" style={{ marginTop: 8 }} placeholder="e.g. We had a bad experience with your service team" value={customObjection} onChange={e => setCustomObjection(e.target.value)} />}
              </>
            )}

            <Label>Who's the buyer?</Label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{PERSONAS.map(p => <Chip key={p.key} active={setup.persona === p.key} onClick={() => set('persona', p.key)} title={p.hint}>{p.icon} {p.label}</Chip>)}</div>

            <Label>Difficulty</Label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{DIFFICULTIES.map(d => <Chip key={d.key} active={setup.difficulty === d.key} onClick={() => set('difficulty', d.key)}>{d.label} <span style={{ color: '#9ca3af', fontWeight: 400 }}>· {d.hint}</span></Chip>)}</div>

            <Label>Rehearse a real meeting (optional)</Label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="form-input" style={{ flex: 1, minWidth: 200 }} value={setup.account} onChange={e => { set('account', e.target.value); set('contact', '') }}>
                <option value="">Made-up buyer</option>
                {(accounts || []).filter(a => a.name).map(a => <option key={a.id} value={a.name}>{a.name}{a._type === 'lead' ? ' (lead)' : ''}</option>)}
              </select>
              {acc && (acc.contacts || []).length > 0 && (
                <select className="form-input" style={{ flex: 1, minWidth: 200 }} value={setup.contact} onChange={e => set('contact', e.target.value)}>
                  <option value="">Any contact</option>
                  {acc.contacts.map(c => <option key={c.id || c.name} value={c.name}>{c.name}{c.title ? ' · ' + c.title : ''}</option>)}
                </select>
              )}
            </div>
            {acc && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4 }}>The buyer will use this account's real details: signals, recent calls, notes and competitors.</div>}

            <Label>Coaching</Label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <Chip active={setup.coaching === 'each'} onClick={() => set('coaching', 'each')}>Tip after each answer</Chip>
              <Chip active={setup.coaching === 'end'} onClick={() => set('coaching', 'end')}>Only at the end (more realistic)</Chip>
              <select className="form-input" style={{ width: 'auto', fontSize: 12, padding: '5px 8px' }} value={setup.methodId} onChange={e => set('methodId', e.target.value)}>
                <option value="">General coaching</option>
                {methods.map(m => <option key={m.id} value={m.id}>Method: {m.name}</option>)}
              </select>
            </div>

            <Label>Voice</Label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!setup.voice} onChange={e => set('voice', e.target.checked)} />
              🎙️ Hands-free: the buyer speaks, then the mic opens for your answer (great in the car)
            </label>

            <button className="btn btn-primary" style={{ marginTop: 18, width: '100%', justifyContent: 'center', padding: '12px 0' }} onClick={() => start()} disabled={!!busy}>{busy ? <><Spinner /> {busy}</> : '▶ Start practice'}</button>
          </div>
        )}

        {tab === 'practice' && session && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '10px 14px', background: '#7a2e2e', color: 'white', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 160, fontSize: 13, fontWeight: 600 }}>
                {SCENARIOS.find(s => s.key === session.setup.scenario)?.label}{session.setup.scenario === 'objection' ? ': ' + (session.setup.objection === '__custom' ? customObjection : session.setup.objection) : ''}
                <div style={{ fontSize: 11, opacity: 0.8, fontWeight: 400 }}>{PERSONAS.find(p => p.key === session.setup.persona)?.label} · {session.setup.difficulty}{session.setup.account ? ' · ' + session.setup.account : ''}{method ? ' · ' + method.name : ''}</div>
              </div>
              <button className="btn btn-sm" style={{ background: 'white', color: '#7a2e2e', fontWeight: 700 }} onClick={finish} disabled={!!busy}>End & score</button>
            </div>
            <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '58vh', overflowY: 'auto' }}>
              {session.messages.map((m, i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: m.role === 'user' ? 'flex-end' : 'flex-start', gap: 6 }}>
                  <div style={{ maxWidth: '85%', padding: '9px 12px', borderRadius: m.role === 'user' ? '14px 14px 4px 14px' : '14px 14px 14px 4px', background: m.role === 'user' ? '#0F6E56' : '#fdf2f2', color: m.role === 'user' ? 'white' : '#1f2937', fontSize: 14, lineHeight: 1.5, border: m.role === 'user' ? 'none' : '0.5px solid #f3caca' }}>
                    {m.role !== 'user' && <b style={{ color: '#A32D2D', fontSize: 11, display: 'block', marginBottom: 2 }}>BUYER</b>}{m.content}
                  </div>
                  {m.flag && <div style={{ maxWidth: '85%', fontSize: 12, background: '#FAEEDA', color: '#7a4a0b', borderRadius: 8, padding: '6px 10px' }}>⚠️ {m.flag}</div>}
                  {m.coach && <div style={{ maxWidth: '85%', fontSize: 12, background: '#E1F5EE', color: '#085041', borderRadius: 8, padding: '6px 10px' }}><b>Coach:</b> {m.coach}</div>}
                  {m.model && <div style={{ maxWidth: '85%', fontSize: 13, background: '#E6F1FB', color: '#123b63', borderRadius: 8, padding: '8px 10px' }}><b>💡 Model answer:</b> {m.model.answer}{m.model.why && <div style={{ fontSize: 11, marginTop: 4, color: '#3b5f85' }}>{m.model.why}</div>}</div>}
                </div>
              ))}
              {busy && <div style={{ fontSize: 12, color: '#9ca3af', display: 'flex', gap: 6, alignItems: 'center' }}><Spinner dark /> {busy}</div>}
              <div ref={endRef} />
            </div>
            <div style={{ padding: '10px 14px', borderTop: '0.5px solid #eee' }}>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
                {last?.role === 'assistant' && !last.model && <button className="btn btn-secondary btn-sm" onClick={showModel} disabled={!!busy}>💡 Show me a model answer</button>}
                {session.messages.some(m => m.role === 'user') && <button className="btn btn-secondary btn-sm" onClick={retry} disabled={!!busy}>↺ Try my last answer again</button>}
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                <button onClick={() => listening ? stopVoice() : listen()} title="Talk" style={{ width: 44, height: 44, borderRadius: 12, border: '1px solid ' + (listening ? '#ef4444' : '#e5e5e5'), background: listening ? '#ef4444' : 'white', fontSize: 18, cursor: 'pointer', flexShrink: 0 }}>🎙️</button>
                <textarea className="form-input" rows={2} value={input} onChange={e => setInput(e.target.value)} disabled={!!busy || session.ended}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); answer() } }}
                  placeholder={session.ended ? 'The buyer has wrapped up — tap End & score' : listening ? 'Listening… pause to send' : 'Your answer to the buyer…'} style={{ flex: 1, resize: 'none', fontSize: 14 }} />
                <button className="btn btn-primary" style={{ height: 44 }} onClick={() => answer()} disabled={!input.trim() || !!busy}>Send</button>
              </div>
            </div>
          </div>
        )}

        {tab === 'practice' && card && !session && (
          <Scorecard card={card.card} label={card.label} onDrill={runDrill} onAgain={() => { setCard(null); start() }} />
        )}

        {/* ── PROGRESS ── */}
        {tab === 'progress' && (
          demo ? <div className="card" style={{ fontSize: 13, color: '#6b7280' }}>Progress tracking works on your own account.</div> : viewing ? (
            <>
              <button className="btn btn-secondary btn-sm" style={{ marginBottom: 10 }} onClick={() => setViewing(null)}>← All sessions</button>
              <Scorecard card={viewing.card} label={new Date(viewing.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ' · ' + viewing.label} onDrill={runDrill} />
              {(viewing.transcript || []).length > 0 && (
                <div className="card" style={{ marginTop: 12 }}>
                  <div className="card-title">Transcript</div>
                  {viewing.transcript.map((m, i) => <div key={i} style={{ fontSize: 13, padding: '4px 0' }}><b style={{ color: m.role === 'user' ? '#0F6E56' : '#A32D2D' }}>{m.role === 'user' ? 'You' : 'Buyer'}:</b> {m.content}</div>)}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="card">
                <div className="card-title">Your trend</div>
                <ProgressChart sessions={sessions} />
              </div>
              {sessions.length > 0 && (() => {
                const recent = sessions.slice(-10)
                const avg = {}
                for (const s of recent) for (const [k, v] of Object.entries(s.card?.scores || {})) { avg[k] = avg[k] || []; avg[k].push(Number(v) || 0) }
                const means = Object.fromEntries(Object.entries(avg).map(([k, a]) => [k, Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10]))
                const weakest = Object.entries(means).sort((a, b) => a[1] - b[1])[0]
                const nd = [...sessions].reverse().find(s => s.card?.next_drill)?.card.next_drill
                return (
                  <div className="card" style={{ marginTop: 12 }}>
                    <div className="card-title">Last {recent.length} sessions</div>
                    {Object.entries(means).map(([k, v]) => <ScoreBar key={k} label={CATEGORY_LABEL[k] || k} value={v} />)}
                    {weakest && <div style={{ fontSize: 13, marginTop: 10 }}>Weakest area: <b>{CATEGORY_LABEL[weakest[0]] || weakest[0]}</b> ({weakest[1]}/10)</div>}
                    {nd && <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => runDrill(nd)}>▶ Recommended drill: {SCENARIOS.find(s => s.key === nd.scenario)?.label}{nd.objection ? ' — ' + nd.objection : ''}</button>}
                  </div>
                )
              })()}
              <div className="card" style={{ marginTop: 12 }}>
                <div className="card-title">Sessions</div>
                {sessions.length === 0 && <div style={{ fontSize: 13, color: '#9ca3af' }}>No sessions yet — finish a practice with “End & score”.</div>}
                {[...sessions].reverse().map(s => (
                  <div key={s.id} onClick={() => gymSession(s.id).then(setViewing).catch(() => setViewing(s))} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '0.5px solid #f3f3f3', cursor: 'pointer', fontSize: 13 }}>
                    <span style={{ fontWeight: 800, color: '#0F6E56', width: 36 }}>{s.card?.overall ?? '–'}</span>
                    <span style={{ flex: 1 }}>{s.label}<div style={{ fontSize: 11, color: '#9ca3af' }}>{new Date(s.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} · {s.setup?.difficulty}{s.setup?.method ? ' · ' + s.setup.method : ''}</div></span>
                    <span style={{ color: '#9ca3af' }}>›</span>
                  </div>
                ))}
              </div>
            </>
          )
        )}

        {/* ── REAL OBJECTIONS ── */}
        {tab === 'objections' && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="card-title" style={{ margin: 0 }}>Objections your customers actually raised</div>
              {!demo && <button className="btn btn-secondary btn-sm" onClick={() => { setObjections(null); gymObjections(true).then(setObjections).catch(e => setObjections({ items: [], error: e.message })) }}>↻ Refresh</button>}
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', margin: '6px 0 10px' }}>Pulled from the calls, notes and activities you've logged. The more you log, the better this gets.</div>
            {demo && <div style={{ fontSize: 13, color: '#9ca3af' }}>Works on your own account.</div>}
            {!demo && !objections && <div style={{ fontSize: 13, color: '#6b7280', display: 'flex', gap: 6, alignItems: 'center' }}><Spinner dark /> Reading your call logs…</div>}
            {objections?.error && <div style={{ fontSize: 13, color: '#A32D2D' }}>{objections.error}</div>}
            {objections && !objections.error && objections.items.length === 0 && <div style={{ fontSize: 13, color: '#9ca3af' }}>None found yet. Log calls with what the customer said (e.g. "Alicia said it's too expensive vs Multivac") and they'll appear here.</div>}
            {(objections?.items || []).map((o, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '0.5px solid #f3f3f3', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>“{o.objection}”</div>
                  <div style={{ fontSize: 11, color: '#9ca3af' }}>{o.category} · heard {o.count || 1}× · {(o.accounts || []).join(', ')}</div>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => { setCustomObjection(o.objection); const s = { ...setup, scenario: 'objection', objection: '__custom', account: (o.accounts || [])[0] && (accounts || []).some(a => a.name === o.accounts[0]) ? o.accounts[0] : '' }; setSetup(s); setTab('practice'); start({ ...s }) }}>🥊 Practise</button>
              </div>
            ))}
          </div>
        )}

        {/* ── COACHING METHOD ── */}
        {tab === 'methods' && (
          <div className="card">
            <div className="card-title">Coaching methods</div>
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 10, lineHeight: 1.5 }}>
              Add the principles of a coach or framework you like (Hebrew or English). Pick it in Practice → Coaching, and the coach and scorecard will judge you by those rules and name the principle each time.
            </div>
            {demo && <div style={{ fontSize: 13, color: '#9ca3af' }}>Works on your own account.</div>}
            {!demo && methods.map(m => (
              <div key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 0', borderTop: '0.5px solid #f3f3f3' }}>
                <span style={{ flex: 1, fontSize: 14, fontWeight: 500 }}>📘 {m.name}<div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 400 }}>{m.text.slice(0, 90)}{m.text.length > 90 ? '…' : ''}</div></span>
                <button className="btn btn-secondary btn-sm" onClick={() => setEditMethod({ ...m })}>Edit</button>
                <button className="btn btn-secondary btn-sm" onClick={async () => { if (!window.confirm('Delete ' + m.name + '?')) return; setMethods(await gymSaveMethods(methods.filter(x => x.id !== m.id))) }}>Delete</button>
              </div>
            ))}
            {!demo && !editMethod && <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setEditMethod({ name: '', text: '' })}>+ Add a method</button>}
            {editMethod && (
              <div style={{ marginTop: 12 }}>
                <input className="form-input" placeholder="Name, e.g. Edelman method" value={editMethod.name} onChange={e => setEditMethod(p => ({ ...p, name: e.target.value }))} style={{ marginBottom: 8 }} />
                <textarea className="form-input" rows={8} dir="auto" placeholder={'The principles, one per line. For example:\n1. Listen more than you talk — ask before you pitch\n2. Find the pain behind the request\n3. Always close on a dated next step'} value={editMethod.text} onChange={e => setEditMethod(p => ({ ...p, text: e.target.value }))} />
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={async () => {
                    if (!editMethod.name.trim() || editMethod.text.trim().length < 20) return showToast('Add a name and the principles', 'error')
                    const items = editMethod.id ? methods.map(m => m.id === editMethod.id ? editMethod : m) : [...methods, editMethod]
                    try { setMethods(await gymSaveMethods(items)); setEditMethod(null); showToast('Method saved', 'success') } catch (e) { showToast(e.message, 'error') }
                  }}>Save</button>
                  <button className="btn btn-secondary btn-sm" onClick={() => setEditMethod(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
