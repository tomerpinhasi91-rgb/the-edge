// Sales Gym API helpers
import { authedPost } from './ai'

const call = (action, body = {}) => authedPost('/api/gym', { action, ...body })
export const gymTurn = (setup, messages, repContext) => call('turn', { setup, messages, repContext })
export const gymModel = (setup, messages, repContext) => call('model', { setup, messages, repContext })
export const gymScore = (setup, messages, repContext) => call('score', { setup, messages, repContext })
export const gymHistory = () => call('history').then(r => r.sessions || [])
export const gymSession = (id) => call('session', { id })
export const gymObjections = (refresh = false) => call('objections', { refresh })
export const gymMethods = () => call('methods').then(r => r.items || [])
export const gymSaveMethods = (items) => call('save_methods', { items }).then(r => r.items || [])

export const PERSONAS = [
  { key: 'plant', label: 'Plant manager', icon: '🏭', hint: 'uptime, changeovers' },
  { key: 'engineer', label: 'Maintenance engineer', icon: '🔧', hint: 'spares, PLCs, service' },
  { key: 'procurement', label: 'Procurement', icon: '🧾', hint: 'price, terms' },
  { key: 'owner', label: 'Owner / MD', icon: '👔', hint: 'payback, cash flow' },
  { key: 'cfo', label: 'CFO', icon: '📊', hint: 'ROI, TCO' },
  { key: 'ops', label: 'Operations manager', icon: '📈', hint: 'throughput, labour' },
]
export const DIFFICULTIES = [
  { key: 'friendly', label: 'Friendly', hint: 'learn a new pitch' },
  { key: 'realistic', label: 'Realistic', hint: 'sceptical, busy' },
  { key: 'tough', label: 'Tough', hint: 'interrupts, goes quiet' },
]
export const SCENARIOS = [
  { key: 'objection', label: 'Objection drill', icon: '🛡️' },
  { key: 'cold_call', label: 'Cold call (gatekeeper)', icon: '📞' },
  { key: 'discovery', label: 'Discovery meeting', icon: '🔍' },
  { key: 'follow_up', label: 'Quote follow-up', icon: '⏳' },
  { key: 'negotiation', label: 'Negotiation', icon: '🤝' },
  { key: 'closing', label: 'Asking for the order', icon: '✍️' },
]
export const CATEGORY_LABEL = { listening: 'Listening', questioning: 'Questioning', value: 'Value', objection_handling: 'Objection handling', next_step: 'Next step', method_fit: 'Method' }

// The chat (or anywhere) can open the Gym with a session ready to go
export const launchGym = (setup) => {
  try { sessionStorage.setItem('te_gym_launch', JSON.stringify(setup || {})) } catch (e) {}
  window.dispatchEvent(new CustomEvent('edge:open-gym'))
}
export const takeGymLaunch = () => {
  try { const v = sessionStorage.getItem('te_gym_launch'); sessionStorage.removeItem('te_gym_launch'); return v ? JSON.parse(v) : null } catch (e) { return null }
}
