import { useState, useEffect } from 'react'
import { useApp } from './lib/context'
import NewPassword from './components/ui/NewPassword'
import Sidebar from './components/layout/Sidebar'
import MobileNav from './components/layout/MobileNav'
import Toast from './components/ui/Toast'
import ErrorBoundary from './components/ui/ErrorBoundary'
import ChatBot from './components/ui/ChatBot'
import OnboardingModal from './components/ui/OnboardingModal'
import AuthScreen from './views/AuthScreen'
import ProfileView from './views/ProfileView'
import SalesGymView from './views/SalesGymView'
import AdminView from './views/AdminView'
import AccountView from './views/AccountView'
import LeadView from './views/LeadView'
import LeadRoomView from './views/LeadRoomView'
import NewAccountView from './views/NewAccountView'
import { loadProfile, exportAccountsCSV } from './lib/helpers'
import MorningBriefing from './components/ui/MorningBriefing'
import { initMonitoring } from './lib/monitoring'

const persistView = (v) => { try { localStorage.setItem('te_view', v) } catch (e) {} }
const getPersistedView = () => { try { return localStorage.getItem('te_view') || 'leadroom' } catch (e) { return 'leadroom' } }
const persistActive = (id) => { try { if (id) localStorage.setItem('te_active', id); else localStorage.removeItem('te_active') } catch (e) {} }
const getPersistedActive = () => { try { return localStorage.getItem('te_active') || null } catch (e) { return null } }

// ── Empty state shown to brand-new users ─────────────────────────
function EmptyState({ setView }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', padding: '40px 24px' }}>
      <div style={{ maxWidth: 420, width: '100%', textAlign: 'center' }}>
        {/* Logo mark */}
        <div style={{ width: 56, height: 56, borderRadius: 14, background: 'linear-gradient(135deg, #0F6E56, #1D9E75)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px', color: 'white', fontWeight: 700, fontSize: 20, letterSpacing: -0.5 }}>te</div>
        <div style={{ fontSize: 22, fontWeight: 700, color: '#1f2937', marginBottom: 8 }}>Welcome to the edge 👋</div>
        <div style={{ fontSize: 14, color: '#6b7280', lineHeight: 1.6, marginBottom: 32 }}>
          Your B2B sales intelligence platform. Find prospects, research companies, track deals and get AI coaching — all in one place.
        </div>

        {/* Two CTA cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24 }}>
          <div
            onClick={() => setView('leadroom')}
            style={{ background: 'white', border: '1.5px solid #9FE1CB', borderRadius: 14, padding: '18px 20px', cursor: 'pointer', textAlign: 'left', transition: 'box-shadow 0.15s' }}
            onMouseEnter={e => e.currentTarget.style.boxShadow = '0 4px 16px rgba(15,110,86,0.12)'}
            onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ fontSize: 28, flexShrink: 0 }}>🎯</div>
              <div>
                <div style={{ fontWeight: 600, color: '#0F6E56', fontSize: 15, marginBottom: 3 }}>Start in Lead Room</div>
                <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>Find companies, research prospects and save leads to your pipeline</div>
              </div>
            </div>
          </div>

          <div
            onClick={() => setView('new-account')}
            style={{ background: 'white', border: '1.5px solid #e5e5e5', borderRadius: 14, padding: '18px 20px', cursor: 'pointer', textAlign: 'left' }}
            onMouseEnter={e => e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.06)'}
            onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ fontSize: 28, flexShrink: 0 }}>💼</div>
              <div>
                <div style={{ fontWeight: 600, color: '#1f2937', fontSize: 15, marginBottom: 3 }}>Add a deal account</div>
                <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>Already working a deal? Add it and start tracking signals and activities</div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ fontSize: 12, color: '#9ca3af' }}>Intelligence that closes deals ⚡</div>
      </div>
    </div>
  )
}

// Mobile account switcher strip — horizontal scroll between leads/deals
function MobileAccountSwitcher({ accounts, activeId, setActiveId, view }) {
  if (view !== 'lead' && view !== 'account') return null
  const list = accounts.filter(a => a._type === (view === 'lead' ? 'lead' : 'account'))
  if (list.length <= 1) return null
  return (
    <div style={{
      display: 'flex', overflowX: 'auto', gap: 8, padding: '8px 12px',
      background: 'white', borderBottom: '0.5px solid #e5e7eb',
      scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch', flexShrink: 0,
    }}
      className="mobile-only"
    >
      {list.map(acct => (
        <button
          key={acct.id}
          onClick={() => setActiveId(acct.id)}
          style={{
            flexShrink: 0, padding: '5px 14px', borderRadius: 20,
            border: '1px solid', fontSize: 12, fontWeight: 500, cursor: 'pointer',
            background: acct.id === activeId ? '#0F6E56' : 'white',
            color: acct.id === activeId ? 'white' : '#374151',
            borderColor: acct.id === activeId ? '#0F6E56' : '#e5e7eb',
            whiteSpace: 'nowrap',
          }}
        >
          {acct.name}
        </button>
      ))}
    </div>
  )
}

export default function App() {
  const { user, loading, accounts, dealAccounts, showToast } = useApp()

  // Error monitoring (Sentry) once we know who is signed in
  useEffect(() => { if (user) initMonitoring(user) }, [user])

  // Back from the Microsoft sign-in page
  useEffect(() => {
    if (!user) return
    const q = new URLSearchParams(window.location.search)
    const st = q.get('outlook')
    if (!st) return
    if (st === 'connected') showToast('Outlook connected ✅', 'success')
    else showToast('Outlook: ' + (q.get('msg') || 'could not connect'), 'error')
    window.history.replaceState({}, '', window.location.pathname)
  }, [user])
  const [view, setViewRaw] = useState(getPersistedView)
  const [activeId, setActiveIdRaw] = useState(getPersistedActive)

  // Shared into the app from LinkedIn, a magazine or the browser (Android share sheet):
  // open Lead Room → Triggers, which reads it and pulls out the buying signals.
  // main.jsx stores it before sign-in finishes, so it survives the login screen too.
  useEffect(() => {
    if (!user) return
    let share = null
    try { share = JSON.parse(sessionStorage.getItem('te_share_pending') || 'null'); sessionStorage.removeItem('te_share_pending') } catch (e) {}
    // Temporary diagnostic: in the installed app, any launch that isn't the normal icon tap shows what arrived
    const launched = window.__launchUrl || ''
    const installed = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
    if (installed) showToast('Opened with: ' + (launched || '(nothing)').slice(0, 160) + (share ? ' · share received ✓' : ' · no share data'), 'error')
    if (!share || (!share.url && !share.text)) return
    try { sessionStorage.setItem('te_share', JSON.stringify(share)); sessionStorage.setItem('te_leadroom_tab', 'triggers') } catch (e) {}
    showToast('Reading what you shared…', 'success')
    setView('leadroom')
    setTimeout(() => window.dispatchEvent(new CustomEvent('edge:shared')), 50)
  }, [user])

  // The chat (or anything else) can open the Sales Gym with a session ready to start
  useEffect(() => {
    const open = () => { setView('gym'); setTimeout(() => window.dispatchEvent(new CustomEvent('edge:gym-launch')), 120) }
    window.addEventListener('edge:open-gym', open)
    return () => window.removeEventListener('edge:open-gym', open)
  }, [])

  // Show onboarding modal for new users who haven't filled in their profile
  const [showOnboarding, setShowOnboarding] = useState(false)
  useEffect(() => {
    if (!user) return
    const done = localStorage.getItem('te_onboarded_' + user.id)
    if (done) return
    const profile = loadProfile(user.id)
    // If no profile saved yet, show onboarding after a short delay
    if (!profile || (!profile.firstName && !profile.whatYouSell)) {
      const t = setTimeout(() => setShowOnboarding(true), 1200)
      return () => clearTimeout(t)
    }
  }, [user])

  const setView = (v) => { setViewRaw(v); persistView(v) }
  const setActiveId = (id) => { setActiveIdRaw(id); persistActive(id) }

  const activeAccount = accounts.find(a => a.id === activeId && a._type === 'account')
  const activeLead = accounts.find(a => a.id === activeId && a._type === 'lead')

  // If persisted active is gone (deleted), reset to leadroom
  useEffect(() => {
    if (activeId && accounts.length > 0 && !accounts.find(a => a.id === activeId)) {
      setActiveId(null)
      setView('leadroom')
    }
  }, [accounts, activeId])

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#0F6E56', fontSize: 14 }}>
      Loading...
    </div>
  )

  if (!user) return <><AuthScreen /><Toast /></>

  // ✅ New user empty state — no accounts AND on leadroom/default view
  const isNewUser = !loading && accounts.length === 0

  const renderMain = () => {
    if (view === 'leadroom') return <LeadRoomView setView={setView} setActiveId={setActiveId} />
    if (view === 'profile') return <ProfileView />
    if (view === 'gym') return <SalesGymView />
    if (view === 'admin') return <AdminView />
    if (view === 'new-account') return <NewAccountView onSave={(id) => { setActiveId(id); setView('account') }} onCancel={() => setView(isNewUser ? 'leadroom' : 'leadroom')} />
    if (view === 'account' && activeAccount) return <AccountView account={activeAccount} setView={setView} />
    if (view === 'lead' && activeLead) return <LeadView lead={activeLead} setView={setView} setActiveId={setActiveId} />
    // Fallback — show empty state for new users, Lead Room for returning users
    return isNewUser ? <EmptyState setView={setView} /> : <LeadRoomView setView={setView} setActiveId={setActiveId} />
  }

  return (
    <div className="app">
      <NewPassword />
      <Sidebar view={view} setView={setView} activeId={activeId} setActiveId={setActiveId} />
      <div className="main">
        <MorningBriefing accounts={accounts} user={user} setView={setView} setActiveId={setActiveId} />
        <MobileAccountSwitcher accounts={accounts} activeId={activeId} setActiveId={setActiveId} view={view} />
        <ErrorBoundary>
          {isNewUser && view !== 'new-account' && view !== 'leadroom' && view !== 'profile' && view !== 'admin' && view !== 'gym'
            ? <EmptyState setView={setView} />
            : renderMain()
          }
        </ErrorBoundary>
      </div>
      <MobileNav view={view} setView={setView} setActiveId={setActiveId} accounts={accounts} user={user} isAdmin={accounts.__isAdmin} />
      <ChatBot />
      <Toast />
      {showOnboarding && <OnboardingModal onDone={() => setShowOnboarding(false)} />}
    </div>
  )
}
