import { useState, useRef, useEffect } from 'react'
import { useApp } from '../../lib/context'
import { loadProfile, buildRepContext } from '../../lib/helpers'
import { loadICP, buildICPContext } from '../../lib/icp'
import { ev } from '../../lib/analytics'
import Spinner from './Spinner'
import { isDemoUser } from '../../lib/demo'
import { OutlookSend } from '../shared/EmailsTab'
import { launchGym } from '../../lib/gym'
import { sendChat, loadChatHistory, clearChatHistory, applyAction, repContextFor, voiceSupported, startListening, speak, stopSpeaking, PRACTICE_SCENARIOS } from '../../lib/chat'

const STARTERS = [
  'How do I find new prospects?',
  "What's the difference between a lead and a deal?",
  'How does the AI coach work?',
  'How does the RFQ analyser work?',
  'How do I log a call by voice?',
  'What is the Morning Briefing?',
  'What are intelligence signals?',
  'How do I set up my ICP?',
]

// Pre-written answers for starter chips — no API call needed
const STARTER_ANSWERS = {
  'How do I find new prospects?':
    `Go to Lead Room (🎯 in the sidebar) → Prospect Finder tab.\n\nType an industry, location or keyword (e.g. "food manufacturing Victoria") and hit Search. You'll get up to 12 matching companies.\n\nFrom there:\n• Click 🔍 Research to get signals + talking points on any company\n• Click ✉ Emails to find contact emails via Hunter\n• Click Save lead to add them to your pipeline`,

  "What's the difference between a lead and a deal?":
    `Leads are prospects you're still researching or nurturing — companies you haven't formally engaged yet.\n\nDeals are active pipeline opportunities — you're in conversation, there's a real chance of winning, and you want to track stages, value, and risk.\n\nWhen a lead is ready, open it → Activities tab → tap "Convert to deal →" at the bottom. All their data, signals and activities carry over automatically.`,

  'How does the AI coach work?':
    `Open any lead or deal → AI Coach tab.\n\nChoose a preset:\n• 📋 Full brief — complete account summary\n• 🎯 Deal score — win probability + reasoning\n• 📞 Pre-call prep — what to say before a call\n• ⚠️ Risk analysis — what could kill this deal\n• ✉️ Outreach email — ready-to-send draft\n• 📅 Meeting agenda — structured 45-min plan\n• 🏆 Win strategy — how to close\n\nThe coach uses your rep profile, ICP, deal data and last 5 activities — so the more you fill in, the sharper the output.`,

  'How does the RFQ analyser work?':
    `Open any lead or deal → tap the 📄 RFQ tab.\n\nUpload a PDF or paste the RFQ text, then hit Analyse. The AI reads the document and extracts:\n• Requirements table (with critical items flagged in red)\n• Risks and their severity\n• Win strategy tailored to that specific account\n• Key questions to ask the buyer\n• A numbered response structure to follow\n• Red flags to watch for\n\nBecause it's inside the lead or deal, the AI knows who you're selling to and tailors the win strategy to that account.\n\nPerfect for bid/tender responses — turns a 50-page RFQ into a clear action plan in under a minute.`,

  'How do I log a call by voice?':
    `Open any lead or deal → Activities tab → tap 🎙️ Voice Log at the top.\n\nHit the green microphone button and start talking — debrief your call out loud. Say what was discussed, decisions made, next steps, any buying signals.\n\nWhen you're done, tap Stop. The AI transcribes your words and automatically fills in:\n• Activity type and title\n• Notes from the call\n• Next action to take\n• Any signals detected\n\nThen hit "+ Log activity" to save it. Works hands-free — great for logging straight after a call while it's fresh.`,

  'What is the Morning Briefing?':
    `The Morning Briefing is a daily banner that appears at the top of the app when you log in.\n\nIt shows:\n• Deals going cold — accounts in active stages with no activity for 5+ days (red chips)\n• Leads going quiet — any account with 10+ days of silence (yellow chips)\n• 3 AI-generated priority actions for your day, based on your actual pipeline\n\nIt's designed to take 10 seconds — a fast daily pulse on where your energy should go.\n\nClick any cold account chip to jump straight to it. Dismiss the briefing once you've read it and it won't show again until tomorrow.`,

  'How do I analyse an email thread?':
    `Open any lead or deal → Activities tab → tap 📧 Email Analyse.\n\nPaste in any email thread — customer reply, objection, long negotiation chain — and hit Analyse.\n\nThe AI extracts:\n• Sentiment (positive / neutral / negative / mixed)\n• Summary of what was discussed\n• Key decisions made\n• Open questions still unanswered\n• Signals — buying intent, concerns, urgency\n• A suggested reply draft\n• Recommended next step\n\nYou can save individual signals straight to the account, and copy the suggested reply to use in your email client.`,

  'What are intelligence signals?':
    `Signals are AI-researched insights about a company — things that tell you the right time and angle to reach out.\n\n4 types:\n🔴 Urgent — act now (e.g. new funding round, leadership change)\n🟡 Watch — keep an eye on (e.g. expansion plans)\n🔵 Intel — useful context (e.g. market position, recent news)\n🟢 Grant — funding opportunity relevant to them\n\nTo get signals: open any lead or deal → Intel tab → hit ⚡ Sweep or tap one of the quick buttons. Signals are saved to the account for future reference.`,

  'How do I set up my ICP?':
    `Go to Profile (👤 sidebar) → ICP tab.\n\nFill in your Ideal Customer Profile:\n• Target industries (e.g. Food & Beverage, Logistics)\n• Company size range\n• Decision-maker personas (e.g. Procurement Manager, CFO)\n• Key pain points your product solves\n• Your value proposition\n• Messaging framework — how you open, what you say\n\nThis gets injected into every AI feature across the app — research, coaching, outreach emails, call scripts — making every output sharper and more relevant to your market.`,
}

// The app guide now lives on the server (api/_appguide.js) so the assistant can use it with your pipeline.

// Compress + resize image to keep payloads small (phone photos can be 4MB+)
async function compressImage(file, maxPx = 1024, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        const canvas = document.createElement('canvas')
        canvas.width = w; canvas.height = h
        canvas.getContext('2d').drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', quality)
        const base64 = dataUrl.split(',')[1]
        resolve({ base64, dataUrl, mediaType: 'image/jpeg' })
      }
      img.onerror = reject
      img.src = e.target.result
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

// Strip internal display fields before sending to API
function toApiMessages(messages) {
  return messages.map(({ _imageUrl, ...m }) => m)
}

// Extract text and image from a message for display
function getDisplayParts(m) {
  if (typeof m.content === 'string') return { text: m.content, imageUrl: m._imageUrl || null }
  const text = m.content.find(b => b.type === 'text')?.text || ''
  const img = m.content.find(b => b.type === 'image')
  const imageUrl = m._imageUrl || (img ? `data:${img.source.media_type};base64,${img.source.data}` : null)
  return { text, imageUrl }
}

// ── Proactive nudge helpers ──────────────────────────────────────
const WHATS_NEW_VERSION = 'v3_3' // bump this to re-show the "what's new" nudge

function isProfileEmpty(profile) {
  return !profile || (!profile.firstName && !profile.whatYouSell && !profile.company)
}
function isICPEmpty(icp) {
  return !icp || !icp.personas || icp.personas.length === 0
}

function buildWhatsNewMessage(profile) {
  const name = profile?.firstName || null
  const hi = name ? `Hey ${name}! 🎉` : 'Hey! 🎉'
  return `${hi} I just got a lot smarter:\n\n• I can see your pipeline — ask "What should I focus on today?" or "What's happening with Rivalea?"\n• I can do things — "Log a call with Peter, follow up Friday" and I'll set it up for you to confirm\n• 🎙️ Talk to me — tap the mic, and turn on 🔊 to hear answers (great in the car)\n• Live news — "Any news on Baiada this week?"\n• Your products — upload brochures in Profile → Product knowledge, then ask me specs\n• 🥊 Practice — rehearse objections with a tough buyer\n\nI also remember our chats on your phone and laptop.`
}

function buildNudgeMessage(profile, icp, user, accounts) {
  const profileEmpty = isProfileEmpty(profile)
  const icpEmpty = isICPEmpty(icp)
  if (!profileEmpty && !icpEmpty) return null // all good — use what's-new path instead

  const name = profile?.firstName || user?.email?.split('@')[0] || null
  const hi = name ? `Hey ${name}! 👋` : 'Hey there! 👋'
  const hasActivity = accounts && accounts.length > 0

  if (profileEmpty && icpEmpty) {
    return hasActivity
      ? `${hi} I can see you've been exploring — great start!\n\nOne thing that'll make a big difference: your Profile and ICP aren't set up yet. Every AI feature in The Edge — coaching, outreach emails, call scripts, intel sweeps — uses these to personalise every output to your market.\n\nTakes about 2 minutes. Go to Profile (👤 sidebar) → Sales Context tab, then fill in the ICP tab.\n\nWant me to walk you through what to put in each field?`
      : `${hi} Welcome to The Edge!\n\nBefore you dive in, the best thing you can do is set up your Profile and ICP. Every AI feature — research, coaching, outreach emails, call scripts — uses these to personalise outputs to your specific market and product.\n\nHead to Profile (👤 in the sidebar) → Sales Context to start, then the ICP tab.\n\nWant me to walk you through it?`
  }
  if (profileEmpty) {
    return `${hi} Quick tip — your Profile isn't filled in yet.\n\nThe AI coach, outreach emails, and call scripts all use your name, company, and what you sell to personalise every output. Without it, everything stays generic.\n\nHead to Profile → Sales Context — takes about 60 seconds.\n\nWant me to tell you what each field is for?`
  }
  // ICP only
  return `${hi} Your profile looks great — one more thing.\n\nYour ICP (Ideal Customer Profile) isn't set up yet. This tells the AI which industries to prioritise, what company sizes to target, which decision-makers matter, and how to position your product.\n\nGo to Profile → ICP tab to set it up. Every research result and AI output immediately gets more targeted.\n\nWant a quick walkthrough?`
}


// Starters that use your pipeline (sent to the assistant); "how do I" help is still answered too
const SMART_STARTERS = [
  'What should I focus on today?',
  'Which deals are going cold?',
  'Prep me for my next meeting',
  'Any news on my top deals?',
]
const PREFILL_STARTERS = [
  { label: '📝 Log a call…', text: 'Log a call with ' },
  { label: '⏰ Set a reminder…', text: 'Remind me to ' },
]

const ACTION_ICON = { start_practice: '🥊', log_activity: '📝', add_reminder: '⏰', update_stage: '➡️', update_deal: '💰', add_contact: '👤', add_note: '🗒️', save_lead: '⭐', draft_email: '✉️' }

function ActionCard({ action, onConfirm, onSkip, account }) {
  const [state, setState] = useState(action._state || 'pending')
  const [msg, setMsg] = useState(action._msg || '')
  if (action.type === 'draft_email') {
    return (
      <div style={{ border: '0.5px solid #9FE1CB', borderRadius: 10, padding: '8px 10px', background: 'white', fontSize: 12 }}>
        <div style={{ fontWeight: 600, color: '#0F6E56', marginBottom: 4 }}>✉️ {action.summary}</div>
        {action.subject && <div style={{ fontWeight: 600, marginBottom: 4 }}>{action.subject}</div>}
        <div style={{ whiteSpace: 'pre-wrap', color: '#374151', lineHeight: 1.5, maxHeight: 180, overflowY: 'auto' }}>{action.body}</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => { navigator.clipboard.writeText((action.subject ? 'Subject: ' + action.subject + '\n\n' : '') + action.body); setMsg('Copied') }}>📋 Copy</button>
          {msg && <span style={{ color: '#0F6E56', alignSelf: 'center' }}>{msg}</span>}
        </div>
        <OutlookSend subject={action.subject} body={action.body} contacts={account?.contacts || []} defaultTo={action.to || ''} onSent={() => onConfirm({ ...action, type: 'log_activity', activity_type: 'email', title: 'Sent: ' + (action.subject || 'email'), notes: (action.body || '').slice(0, 500) }, true)} />
      </div>
    )
  }
  if (action.type === 'start_practice') {
    return (
      <div style={{ border: '0.5px solid #e8b4b4', borderRadius: 10, padding: '8px 10px', background: '#fff8f8', fontSize: 12 }}>
        <div style={{ fontWeight: 600, color: '#7a2e2e' }}>🥊 {action.summary}</div>
        <div style={{ color: '#6b7280', marginTop: 2 }}>{[action.accountName, action.contact, action.scenario, action.difficulty].filter(Boolean).join(' · ')}</div>
        <button className="btn btn-primary btn-sm" style={{ fontSize: 11, marginTop: 6, background: '#7a2e2e', borderColor: '#7a2e2e' }}
          onClick={() => launchGym({ autostart: true, scenario: action.scenario || 'objection', objection: action.objection || '', persona: action.persona || 'plant', difficulty: action.difficulty || 'realistic', account: action.accountName || '', contact: action.contact || '' })}>▶ Start in Sales Gym</button>
      </div>
    )
  }
  const detail = [action.accountName, action.date, action.stage, action.dealValue && '$' + action.dealValue, action.next && 'Next: ' + action.next].filter(Boolean).join(' · ')
  const go = async () => { setState('working'); const r = await onConfirm(action); setState(r.ok ? 'done' : 'error'); setMsg(r.msg); action._state = r.ok ? 'done' : 'error'; action._msg = r.msg }
  return (
    <div style={{ border: '0.5px solid ' + (state === 'done' ? '#9FE1CB' : '#e5e5e5'), borderRadius: 10, padding: '8px 10px', background: state === 'done' ? '#f3faf7' : 'white', fontSize: 12 }}>
      <div style={{ fontWeight: 600, color: '#1f2937' }}>{ACTION_ICON[action.type] || '•'} {action.summary}</div>
      {detail && <div style={{ color: '#6b7280', marginTop: 2 }}>{detail}</div>}
      {action.notes && action.type !== 'add_note' && <div style={{ color: '#374151', marginTop: 2, whiteSpace: 'pre-wrap' }}>{String(action.notes).slice(0, 240)}</div>}
      {action.error ? <div style={{ color: '#A32D2D', marginTop: 4 }}>⚠️ {action.error}</div>
        : state === 'pending' ? (
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button className="btn btn-primary btn-sm" style={{ fontSize: 11 }} onClick={go}>✓ Confirm</button>
            <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} onClick={() => { setState('skipped'); action._state = 'skipped'; onSkip && onSkip(action) }}>Skip</button>
          </div>
        ) : state === 'working' ? <div style={{ marginTop: 4, color: '#6b7280' }}>Saving…</div>
          : state === 'skipped' ? <div style={{ marginTop: 4, color: '#9ca3af' }}>Skipped</div>
            : <div style={{ marginTop: 4, color: state === 'done' ? '#0F6E56' : '#A32D2D', fontWeight: 600 }}>{state === 'done' ? '✓ ' : '⚠️ '}{msg}</div>}
    </div>
  )
}

// Practice replies come back as "BUYER: ... COACH: ..." — show them as two parts
function PracticeText({ text }) {
  const m = String(text).match(/BUYER:\s*([\s\S]*?)(?:\n\s*COACH:\s*([\s\S]*))?$/)
  if (!m) return <span>{text}</span>
  return (
    <>
      <div><b style={{ color: '#A32D2D' }}>Buyer:</b> {m[1].trim()}</div>
      {m[2] && <div style={{ marginTop: 6, padding: '6px 8px', background: '#E1F5EE', borderRadius: 8, color: '#085041' }}><b>Coach:</b> {m[2].trim()}</div>}
    </>
  )
}

export default function ChatBot() {
  const { user, accounts, saveAccount } = useApp()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [pendingImage, setPendingImage] = useState(null)
  const [unread, setUnread] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const [listening, setListening] = useState(false)
  const [speakOn, setSpeakOn] = useState(() => { try { return localStorage.getItem('te_chat_speak') === '1' } catch (e) { return false } })
  const [practice, setPractice] = useState(null) // { scenario, account } when practising
  const [practicePicker, setPracticePicker] = useState(false)
  const [practiceMsgs, setPracticeMsgs] = useState([])
  const messagesEndRef = useRef(null)
  const inputRef = useRef(null)
  const fileInputRef = useRef(null)
  const recRef = useRef(null)
  const accountsRef = useRef(accounts)
  accountsRef.current = accounts

  // ── Proactive nudge — fires once per session after 4s ────────────
  useEffect(() => {
    if (!user) return
    const nudgeKey = `te_nudge_${user.id}`
    const whatsNewKey = `te_whats_new_${WHATS_NEW_VERSION}_${user.id}`
    if (sessionStorage.getItem(nudgeKey)) return
    const timer = setTimeout(() => {
      const profile = loadProfile(user.id)
      const icp = loadICP(user.id)
      const setupMsg = buildNudgeMessage(profile, icp, user, accounts)
      if (setupMsg) {
        sessionStorage.setItem(nudgeKey, '1')
        setMessages(prev => prev.length ? prev : [{ role: 'assistant', content: setupMsg, _nudge: true }])
        setUnread(true)
        ev.chatNudgeSeen(setupMsg.includes('ICP') && !setupMsg.includes('Profile') ? 'icp' : 'profile')
        return
      }
      if (!localStorage.getItem(whatsNewKey) && accounts && accounts.length > 0) {
        localStorage.setItem(whatsNewKey, '1')
        sessionStorage.setItem(nudgeKey, '1')
        setMessages(prev => prev.length ? prev : [{ role: 'assistant', content: buildWhatsNewMessage(profile), _nudge: true, _whatsNew: true }])
        setUnread(true)
        ev.chatNudgeSeen('whats_new')
      }
    }, 4000)
    return () => clearTimeout(timer)
  }, [user])

  // Load the synced conversation the first time the panel opens
  useEffect(() => {
    if (!open || historyLoaded || !user) return
    setHistoryLoaded(true)
    if (isDemoUser(user)) return
    loadChatHistory().then(h => {
      if (!h.length) return
      setMessages(prev => {
        const nudges = prev.filter(m => m._nudge)
        const real = prev.filter(m => !m._nudge)
        return real.length ? prev : [...h.map(m => ({ ...m, _history: true })), ...nudges]
      })
    })
  }, [open])

  useEffect(() => {
    if (open) { setUnread(false); ev.chatOpened(); setTimeout(() => inputRef.current?.focus(), 150) }
    else { stopSpeaking(); if (recRef.current) try { recRef.current.stop() } catch (e) {} }
  }, [open])

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, practiceMsgs, loading])

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    try { setPendingImage(await compressImage(file)); inputRef.current?.focus() } catch (err) { console.error('Image compress failed', err) }
  }

  const toggleSpeak = () => {
    const v = !speakOn
    setSpeakOn(v)
    try { localStorage.setItem('te_chat_speak', v ? '1' : '0') } catch (e) {}
    if (!v) stopSpeaking()
  }

  // ── Send a message ───────────────────────────────────────────────
  const send = async (textOverride, opts = {}) => {
    const text = (textOverride !== undefined ? textOverride : input).trim()
    if (!text && !pendingImage && !opts.practiceStart) return
    if (loading) return
    setInput('')
    if (inputRef.current) inputRef.current.style.height = 'auto'
    stopSpeaking()

    if (practice || opts.practiceStart) {
      const p = opts.practice || practice
      const next = opts.practiceStart ? [] : [...practiceMsgs, { role: 'user', content: text }]
      setPracticeMsgs(next)
      setLoading(true)
      try {
        if (isDemoUser(user)) {
          await new Promise(r => setTimeout(r, 800))
          const demo = opts.practiceStart ? 'BUYER: Look, your machine is good, but the other quote came in 15% cheaper. Why would I pay more?' : 'BUYER: Hmm. Lifetime cost matters, but my CFO only sees the upfront number.\nCOACH: Good move to shift to total cost. Next, put a number on it: downtime per year, film savings, labour hours.'
          setPracticeMsgs(prev => [...prev, { role: 'assistant', content: demo }])
          setLoading(false)
          return
        }
        const r = await sendChat(next, { mode: 'practice', practice: p, repContext: repContextFor(user?.id) })
        setPracticeMsgs(prev => [...prev, { role: 'assistant', content: r.reply }])
        if (speakOn) speak(r.reply.replace(/COACH:[\s\S]*$/, ''))
      } catch (e) { setPracticeMsgs(prev => [...prev, { role: 'assistant', content: '⚠️ ' + e.message }]) }
      setLoading(false)
      return
    }

    let userMessage
    if (pendingImage) {
      userMessage = { role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: pendingImage.mediaType, data: pendingImage.base64 } },
        { type: 'text', text: text || 'What company or brand is this, and how do I sell to them?' }
      ], _imageUrl: pendingImage.dataUrl }
      setPendingImage(null)
    } else userMessage = { role: 'user', content: text }

    const nextMessages = [...messages, userMessage]
    setMessages(nextMessages)
    ev.chatMessage(!!userMessage._imageUrl)

    const staticAnswer = !userMessage._imageUrl && STARTER_ANSWERS[text]
    if (staticAnswer) { setMessages(prev => [...prev, { role: 'assistant', content: staticAnswer }]); return }

    setLoading(true)
    try {
      if (isDemoUser(user)) {
        await new Promise(r => setTimeout(r, 900))
        setMessages(prev => [...prev, { role: 'assistant', content: 'In the demo account I can show you how this works — sign in with your own account and I can see your real pipeline, search the web, and log calls for you.' }])
      } else {
        const apiMsgs = toApiMessages(nextMessages.filter(m => !m._nudge))
        const r = await sendChat(apiMsgs, { repContext: repContextFor(user?.id) })
        setMessages(prev => [...prev, { role: 'assistant', content: r.reply, _actions: r.actions || [], _sources: r.sources || [], _docs: r.docsUsed || [] }])
        if (speakOn) speak(r.reply)
      }
    } catch (e) {
      setMessages(prev => [...prev, { role: 'assistant', content: '⚠️ ' + (e.message || 'Something went wrong. Please try again.') }])
    }
    setLoading(false)
  }

  // Remember what we just saved, so a second Confirm builds on the first even before the app reloads
  const savedRef = useRef({})
  const confirmAction = async (action) => {
    try {
      const latest = (accountsRef.current || []).map(a => savedRef.current[a.id] || a)
      const added = Object.values(savedRef.current).filter(x => !latest.some(a => a.id === x.id))
      const { msg, account } = await applyAction(action, { accounts: [...latest, ...added], saveAccount })
      if (account && account.id) savedRef.current[account.id] = account
      return { ok: true, msg }
    } catch (e) { return { ok: false, msg: e.message } }
  }

  // ── Voice ────────────────────────────────────────────────────────
  const toggleMic = () => {
    if (listening) { try { recRef.current?.stop() } catch (e) {} ; return }
    if (!voiceSupported()) { setInput(''); alertOnce('Voice needs Chrome (Android/desktop) or Safari (iPhone).'); return }
    stopSpeaking()
    setListening(true)
    try {
      recRef.current = startListening({
        onText: (t) => setInput(t),
        onEnd: (t) => { setListening(false); recRef.current = null; if (t) send(t) },
        onError: (err) => { setListening(false); alertOnce(err === 'not-allowed' ? 'Allow microphone access to talk to the assistant.' : 'Voice error: ' + err) }
      })
    } catch (e) { setListening(false) }
  }
  const [notice, setNotice] = useState('')
  const alertOnce = (m) => { setNotice(m); setTimeout(() => setNotice(''), 4000) }

  const handleKey = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }

  const clear = () => {
    stopSpeaking()
    if (practice) { setPractice(null); setPracticeMsgs([]); return }
    setMessages([]); setInput(''); setPendingImage(null)
    clearChatHistory()
  }

  const startPractice = (scenario, account) => {
    const p = { scenario, account: account || '' }
    setPractice(p); setPracticePicker(false); setPracticeMsgs([])
    send('', { practiceStart: true, practice: p })
  }

  const canSend = (input.trim() || pendingImage) && !loading
  const shown = practice ? practiceMsgs : messages
  const dealOptions = (accounts || []).filter(a => a.name).slice(0, 40)

  return (
    <>
      {/* ── Floating bubble ── */}
      <div className="edge-chat-bubble" style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 1000 }}>
        <button onClick={() => setOpen(o => !o)} title="Edge Assistant"
          style={{ width: 52, height: 52, borderRadius: '50%', background: open ? '#0a5a44' : '#0F6E56', border: 'none', cursor: 'pointer', boxShadow: '0 4px 20px rgba(15,110,86,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, transition: 'all 0.2s', color: 'white', animation: unread && !open ? 'chatPulse 2s ease-in-out infinite' : 'none' }}>
          {open ? '✕' : '💬'}
        </button>
        {unread && !open && <div style={{ position: 'absolute', top: 0, right: 0, width: 16, height: 16, borderRadius: '50%', background: '#ef4444', border: '2px solid white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, color: 'white', fontWeight: 700 }}>1</div>}
      </div>

      {/* ── Chat panel ── */}
      {open && (
        <div className="edge-chat-panel" style={{ position: 'fixed', bottom: 88, right: 24, zIndex: 999, width: 400, height: 'min(640px, calc(100vh - 110px))', background: 'white', borderRadius: 16, boxShadow: '0 8px 40px rgba(0,0,0,0.16)', display: 'flex', flexDirection: 'column', overflow: 'hidden', border: '0.5px solid #e5e5e5', animation: 'chatSlideUp 0.2s ease' }}>

          {/* Header */}
          <div style={{ background: practice ? '#7a2e2e' : '#0F6E56', padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>{practice ? '🥊' : '⚡'}</div>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'white', fontWeight: 700, fontSize: 14, lineHeight: 1.2 }}>{practice ? 'Objection practice' : 'Edge Assistant'}</div>
                <div style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{practice ? practice.scenario : 'Knows your pipeline · talk or type'}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              {!practice && <button onClick={() => { setOpen(false); launchGym({}) }} title="Open the Sales Gym" style={HDR_BTN}>🥊</button>}
              <button onClick={toggleSpeak} title={speakOn ? 'Stop reading answers aloud' : 'Read answers aloud'} style={{ ...HDR_BTN, background: speakOn ? 'rgba(255,255,255,0.35)' : HDR_BTN.background }}>{speakOn ? '🔊' : '🔈'}</button>
              {(shown.length > 0 || practice) && <button onClick={clear} style={{ ...HDR_BTN, fontSize: 11, padding: '4px 8px', width: 'auto' }}>{practice ? 'End' : 'Clear'}</button>}
            </div>
          </div>

          {/* Practice picker */}
          {practicePicker && !practice && (
            <div style={{ padding: 12, borderBottom: '0.5px solid #eee', background: '#fff8f8', flexShrink: 0, maxHeight: 260, overflowY: 'auto' }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Pick an objection to practise</div>
              <select id="practice-account" className="form-input" style={{ fontSize: 12, marginBottom: 8, padding: '6px 8px' }} defaultValue="">
                <option value="">Any buyer (made-up company)</option>
                {dealOptions.map(a => <option key={a.id} value={a.name}>{a.name}</option>)}
              </select>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {PRACTICE_SCENARIOS.map(sc => (
                  <button key={sc} onClick={() => startPractice(sc, document.getElementById('practice-account')?.value)} style={{ background: 'white', border: '0.5px solid #e8b4b4', borderRadius: 20, padding: '5px 10px', fontSize: 12, color: '#7a2e2e', cursor: 'pointer' }}>{sc}</button>
                ))}
              </div>
            </div>
          )}

          {/* Messages */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px 14px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!practice && shown.length === 0 && (
              <div>
                <div style={{ fontSize: 13, color: '#6b7280', textAlign: 'center', marginBottom: 12, marginTop: 4 }}>
                  Ask about your deals, tell me to log a call, or 🎙️ just talk. I can also check the news, your product docs, or 📷 a brand photo.
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {SMART_STARTERS.map(s => <button key={s} onClick={() => send(s)} style={CHIP}>{s}</button>)}
                  {PREFILL_STARTERS.map(s => <button key={s.label} onClick={() => { setInput(s.text); inputRef.current?.focus() }} style={CHIP}>{s.label}</button>)}
                  <button onClick={() => { setOpen(false); launchGym({}) }} style={{ ...CHIP, borderColor: '#e8b4b4', color: '#7a2e2e', background: '#fff8f8' }}>🥊 Sales Gym</button>
                </div>
                <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 4 }}>How do I…</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {STARTERS.slice(0, 5).map(s => <button key={s} onClick={() => send(s)} style={{ ...CHIP, background: 'white', borderColor: '#e5e5e5', color: '#6b7280' }}>{s}</button>)}
                </div>
              </div>
            )}

            {!practice && shown.length > 0 && shown[0]?._history && (
              <div style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center' }}>Earlier conversation · synced across your devices</div>
            )}
            {!practice && shown.length > 0 && shown[shown.length - 1]?._nudge && shown.filter(m => !m._nudge).length === 0 && (
              <div style={{ fontSize: 11, color: '#0F6E56', fontWeight: 600, textAlign: 'center', padding: '4px 8px', background: '#f3faf7', borderRadius: 6 }}>
                {shown[0]?._whatsNew ? "🚀 What's new" : '💡 Personalised tip for you'}
              </div>
            )}

            {shown.map((m, i) => {
              const { text, imageUrl } = getDisplayParts(m)
              const isUser = m.role === 'user'
              return (
                <div key={i} style={{ display: 'flex', flexDirection: isUser ? 'row-reverse' : 'row', gap: 8, alignItems: 'flex-end' }}>
                  {!isUser && <div style={{ width: 26, height: 26, borderRadius: 7, background: practice ? '#7a2e2e' : '#0F6E56', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0, marginBottom: 2, color: 'white' }}>{practice ? '🥊' : '⚡'}</div>}
                  <div style={{ maxWidth: '84%', display: 'flex', flexDirection: 'column', gap: 6, alignItems: isUser ? 'flex-end' : 'flex-start' }}>
                    {imageUrl && <div style={{ borderRadius: 12, overflow: 'hidden', maxWidth: 200, border: '0.5px solid #e5e5e5' }}><img src={imageUrl} alt="uploaded" style={{ width: '100%', display: 'block', maxHeight: 180, objectFit: 'cover' }} /></div>}
                    {text && (
                      <div style={{ padding: '9px 12px', borderRadius: isUser ? '14px 14px 4px 14px' : '14px 14px 14px 4px', background: isUser ? (practice ? '#7a2e2e' : '#0F6E56') : '#f4f4f5', color: isUser ? 'white' : '#1f2937', fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', opacity: m._history ? 0.85 : 1 }}>
                        {practice && !isUser ? <PracticeText text={text} /> : text}
                      </div>
                    )}
                    {(m._actions || []).length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                        {m._actions.map(a => <ActionCard key={a._id} action={a} onConfirm={confirmAction} account={(accounts || []).find(x => x.id === a.accountId)} />)}
                      </div>
                    )}
                    {(m._docs || []).length > 0 && <div style={{ fontSize: 11, color: '#6b7280' }}>📚 From: {m._docs.join(', ')}</div>}
                    {(m._sources || []).length > 0 && (
                      <div style={{ fontSize: 11, color: '#6b7280', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {m._sources.slice(0, 3).map((s, k) => <a key={k} href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: '#185FA5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 280 }}>🔗 {s.title}</a>)}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {loading && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <div style={{ width: 26, height: 26, borderRadius: 7, background: practice ? '#7a2e2e' : '#0F6E56', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0, color: 'white' }}>{practice ? '🥊' : '⚡'}</div>
                <div style={{ background: '#f4f4f5', borderRadius: '14px 14px 14px 4px', padding: '10px 14px', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Spinner /><span style={{ fontSize: 12, color: '#9ca3af' }}>{practice ? 'Buyer is thinking…' : 'Checking your pipeline…'}</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {pendingImage && (
            <div style={{ padding: '8px 12px 0', flexShrink: 0 }}>
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <img src={pendingImage.dataUrl} alt="preview" style={{ height: 64, width: 64, objectFit: 'cover', borderRadius: 10, border: '1.5px solid #9FE1CB', display: 'block' }} />
                <button onClick={() => setPendingImage(null)} style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%', background: '#374151', border: 'none', color: 'white', fontSize: 10, cursor: 'pointer' }}>✕</button>
              </div>
            </div>
          )}
          {notice && <div style={{ padding: '6px 12px', fontSize: 12, color: '#A32D2D', flexShrink: 0 }}>{notice}</div>}

          {/* Input */}
          <div style={{ padding: '10px 12px 12px', borderTop: '0.5px solid #f3f3f3', flexShrink: 0 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              {!practice && (
                <>
                  <button onClick={() => fileInputRef.current?.click()} title="Photo of a brand or product" style={ICON_BTN(!!pendingImage)}>📷</button>
                  <input ref={fileInputRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleImagePick} />
                </>
              )}
              <button onClick={toggleMic} title={listening ? 'Stop' : 'Talk'} style={{ ...ICON_BTN(listening), background: listening ? '#ef4444' : 'white', color: listening ? 'white' : '#6b7280', borderColor: listening ? '#ef4444' : '#e5e5e5', animation: listening ? 'chatPulse 1.4s ease-in-out infinite' : 'none' }}>🎙️</button>
              <textarea ref={inputRef} value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKey} rows={1} disabled={loading}
                placeholder={listening ? 'Listening… pause to send' : practice ? 'Your answer to the buyer…' : 'Ask, or say what to log…'}
                style={{ flex: 1, resize: 'none', border: '1px solid #e5e5e5', borderRadius: 10, padding: '9px 12px', fontSize: 13, fontFamily: 'inherit', lineHeight: 1.45, outline: 'none', color: '#1f2937', background: 'white', maxHeight: 110, overflowY: 'auto' }}
                onInput={e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 110) + 'px' }} />
              <button onClick={() => send()} disabled={!canSend} style={{ width: 36, height: 36, borderRadius: 10, border: 'none', background: canSend ? (practice ? '#7a2e2e' : '#0F6E56') : '#e5e5e5', color: canSend ? 'white' : '#9ca3af', cursor: canSend ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>↑</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes chatSlideUp { from { opacity: 0; transform: translateY(12px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes chatPulse { 0%, 100% { box-shadow: 0 4px 20px rgba(15,110,86,0.35); } 50% { box-shadow: 0 4px 28px rgba(15,110,86,0.65), 0 0 0 6px rgba(15,110,86,0.15); } }
        @media (max-width: 768px) {
          .edge-chat-bubble { bottom: 78px !important; right: 14px !important; }
          .edge-chat-panel { right: 8px !important; left: 8px !important; width: auto !important; bottom: 140px !important; height: calc(100vh - 160px) !important; }
        }
      `}</style>
    </>
  )
}

const HDR_BTN = { background: 'rgba(255,255,255,0.15)', border: 'none', color: 'white', fontSize: 14, width: 30, height: 28, borderRadius: 6, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }
const CHIP = { background: '#f3faf7', border: '0.5px solid #9FE1CB', borderRadius: 20, padding: '6px 12px', fontSize: 12, color: '#0F6E56', cursor: 'pointer', fontWeight: 500, lineHeight: 1.4, textAlign: 'left' }
const ICON_BTN = (active) => ({ width: 36, height: 36, borderRadius: 10, border: '1px solid #e5e5e5', background: active ? '#f3faf7' : 'white', color: active ? '#0F6E56' : '#9ca3af', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 })
