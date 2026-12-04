// Browser side of the Edge Assistant: talking to /api/chat, applying confirmed actions, voice.
import { authedPost } from './ai'
import { uid } from './supabase'
import { loadProfile, buildRepContext } from './helpers'
import { loadICP, buildICPContext } from './icp'

export const repContextFor = (userId) => {
  const { repCtx } = buildRepContext(loadProfile(userId))
  const icp = buildICPContext(loadICP(userId))
  return [repCtx, icp ? 'ICP: ' + icp : ''].filter(Boolean).join('\n')
}

export const sendChat = (messages, opts = {}) => authedPost('/api/chat', { action: 'send', messages, ...opts })
export const loadChatHistory = () => authedPost('/api/chat', { action: 'history' }).then(r => r.messages || []).catch(() => [])
export const clearChatHistory = () => authedPost('/api/chat', { action: 'clear' }).catch(() => {})

// Product knowledge
export const listProductDocs = () => authedPost('/api/kb', { action: 'list' }).then(r => r.docs || [])
export const addProductDoc = (title, text) => authedPost('/api/kb', { action: 'add', title, text })
export const deleteProductDoc = (id) => authedPost('/api/kb', { action: 'delete', id })

const today = () => new Date().toLocaleDateString('en-CA')

export const findAccountRef = (accounts, action) => {
  if (action.accountId) { const a = accounts.find(x => x.id === action.accountId); if (a) return a }
  const q = String(action.accountName || action.account || '').toLowerCase()
  return accounts.find(a => (a.name || '').toLowerCase() === q) || accounts.find(a => (a.name || '').toLowerCase().includes(q)) || null
}

const ROLE_FROM_TITLE = (t = '') => {
  t = t.toLowerCase()
  if (/(ceo|managing director|owner|founder|general manager|\bgm\b|cfo)/.test(t)) return 'Economic Buyer'
  if (/(engineer|maintenance|technical|projects)/.test(t)) return 'Technical Buyer'
  if (/(operations|production|plant)/.test(t)) return 'Champion'
  return 'Influencer'
}

// Turn a confirmed action into a saved change. Returns a short confirmation message.
export async function applyAction(action, { accounts, saveAccount }) {
  if (action.type === 'save_lead') {
    const name = action.name || action.accountName || action.account
    if (accounts.some(a => (a.name || '').toLowerCase() === String(name).toLowerCase())) throw new Error(name + ' is already in your pipeline')
    const lead = { id: uid(), _type: 'lead', name, industry: action.industry || '', location: action.location || '', website: action.website || '', why: action.why || action.notes || '', savedAt: today(), signals: [], contacts: [], activities: [], checklist: [], coach_sessions: [] }
    await saveAccount(lead)
    return { msg: name + ' saved as a lead', account: lead }
  }
  const acc = findAccountRef(accounts, action)
  if (!acc) throw new Error('Could not find ' + (action.accountName || action.account))
  let update = {}
  let msg = ''
  switch (action.type) {
    case 'log_activity':
      update = { activities: [...(acc.activities || []), { id: uid(), type: action.activity_type || 'call', title: action.title || action.summary, date: action.date || today(), notes: action.notes || '', next: action.next || '', source: 'Assistant' }] }
      msg = 'Activity logged on ' + acc.name
      break
    case 'add_reminder':
      update = { reminders: [...(acc.reminders || []), { id: uid(), date: action.date || today(), note: action.note || action.notes || action.title || action.summary, type: action.reminder_type || 'follow_up', completed: false, createdAt: today() }] }
      msg = 'Reminder set for ' + (action.date || 'today')
      break
    case 'update_stage':
      update = { stage: action.stage }
      msg = acc.name + ' moved to ' + action.stage
      break
    case 'update_deal':
      for (const k of ['dealValue', 'nextMeeting', 'timeline', 'risk']) if (action[k]) update[k] = action[k]
      msg = acc.name + ' updated'
      break
    case 'add_contact':
      if ((acc.contacts || []).some(c => (c.name || '').toLowerCase() === String(action.name || '').toLowerCase())) throw new Error(action.name + ' is already a contact')
      update = { contacts: [...(acc.contacts || []), { id: uid(), name: action.name, title: action.title || '', role: action.role || ROLE_FROM_TITLE(action.title), email: action.email || '', phone: action.phone || '', linkedin: '', notes: action.notes || '' }] }
      msg = action.name + ' added to ' + acc.name
      break
    case 'add_note': {
      const text = `[${today()}] ${action.notes || action.title || action.summary}`
      update = { notes: acc.notes ? acc.notes + '\n\n' + text : text }
      msg = 'Note added to ' + acc.name
      break
    }
    default:
      throw new Error('Nothing to apply')
  }
  const updated = { ...acc, ...update }
  await saveAccount(updated)
  return { msg, account: updated }
}

// ── Voice ────────────────────────────────────────────────────────
export const voiceSupported = () => typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition)

export function startListening({ onText, onEnd, onError }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  const rec = new SR()
  rec.lang = 'en-AU'
  rec.interimResults = true
  rec.continuous = true
  let finalText = ''
  let silence = null
  rec.onresult = (e) => {
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' '
      else interim += e.results[i][0].transcript
    }
    onText((finalText + interim).trim())
    clearTimeout(silence)
    silence = setTimeout(() => { try { rec.stop() } catch (x) {} }, 2500) // stop after a pause
  }
  rec.onerror = (e) => { clearTimeout(silence); if (e.error !== 'aborted' && e.error !== 'no-speech') onError && onError(e.error) }
  rec.onend = () => { clearTimeout(silence); onEnd && onEnd(finalText.trim()) }
  rec.start()
  return rec
}

const forSpeech = (t) => String(t || '')
  .replace(/https?:\/\/\S+/g, '')
  .replace(/[*_#`>]/g, '')
  .replace(/^\s*[•\-]\s*/gm, '')
  .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
  .replace(/\n+/g, '. ')

export function speak(text, onEnd) {
  if (!('speechSynthesis' in window)) { onEnd && onEnd(); return }
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(forSpeech(text).slice(0, 1200))
  if (onEnd) { u.onend = () => onEnd(); u.onerror = () => onEnd() }
  u.lang = 'en-AU'
  const voices = window.speechSynthesis.getVoices()
  const v = voices.find(x => x.lang === 'en-AU') || voices.find(x => x.lang && x.lang.startsWith('en'))
  if (v) u.voice = v
  u.rate = 1.05
  window.speechSynthesis.speak(u)
}
export const stopSpeaking = () => { try { window.speechSynthesis.cancel() } catch (e) {} }

export const PRACTICE_SCENARIOS = [
  'Your price is too high',
  "We're happy with our current supplier (Multivac)",
  'Not the right time — maybe next financial year',
  'I need to run it past the owner / board',
  'Just send me a brochure',
  'Your lead time is too long',
  "We'll fix the old machine instead",
  'Another supplier offered a bigger discount',
]
