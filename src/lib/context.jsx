import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { sb, db, uid } from './supabase'
import { identifyUser, resetAnalytics, ev } from './analytics'

const AppContext = createContext(null)
export const useApp = () => useContext(AppContext)

async function checkIsAdmin(email) {
  if (!email) return false
  try {
    const res = await fetch('/api/admin-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    })
    const data = await res.json()
    return !!data.isAdmin
  } catch {
    return false
  }
}

// New device or browser: copy the profile synced to the account into local storage,
// so every feature that reads the profile (AI coach, research, triggers) has it straight away.
function hydrateProfile(u) {
  try {
    const synced = u?.user_metadata?.te_profile
    const key = 'te_profile_' + u.id
    if (synced && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(synced))
  } catch (e) {}
}

export function AppProvider({ children }) {
  const [user, setUser] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type, id: uid() })
    setTimeout(() => setToast(null), 3500)
  }, [])

  const loadAccounts = useCallback(async (userId) => {
    try {
      const data = await db.loadAccounts(userId)
      setAccounts(data)
    } catch (e) {
      showToast('Failed to load accounts', 'error')
    }
  }, [showToast])

  const saveAccount = useCallback(async (account) => {
    if (!user) throw new Error('Not logged in')
    const accountWithEmail = { ...account, userEmail: user.email }

    // Optimistic update — sidebar reflects name change immediately
    setAccounts(prev => {
      if (account._dbId) {
        return prev.map(a => a._dbId === account._dbId ? { ...accountWithEmail, _dbId: account._dbId } : a)
      }
      return prev
    })

    const dbId = await db.saveAccount(user.id, accountWithEmail)
    await loadAccounts(user.id) // full refresh from DB
    return dbId
  }, [user, loadAccounts])

  const deleteAccount = useCallback(async (dbId) => {
    await db.deleteAccount(dbId)
    setAccounts(prev => prev.filter(a => a._dbId !== dbId))
  }, [])

  useEffect(() => {
    sb.auth.getSession().then(async ({ data: { session } }) => {
      const u = session?.user ?? null
      setUser(u)
      if (u) {
        identifyUser(u)
        hydrateProfile(u)
        loadAccounts(u.id)
        checkIsAdmin(u.email).then(setIsAdmin)
      }
      setLoading(false)
    })

    const { data: { subscription } } = sb.auth.onAuthStateChange(async (_event, session) => {
      const u = session?.user ?? null
      setUser(u)
      if (u) {
        identifyUser(u)
        hydrateProfile(u)
        ev.signIn()
        loadAccounts(u.id)
        checkIsAdmin(u.email).then(setIsAdmin)
        // Notify admin on new signup — use localStorage flag to fire exactly once per user
        const notifyKey = 'te_notified_' + u.id
        const alreadyNotified = localStorage.getItem(notifyKey)
        const ageMs = u.created_at ? Date.now() - new Date(u.created_at).getTime() : Infinity
        if (!alreadyNotified && ageMs < 600000) { // within 10 minutes of account creation
          localStorage.setItem(notifyKey, '1')
          fetch('/api/notify-new-user', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: u.email, userId: u.id, signedUpAt: u.created_at })
          }).catch(() => {}) // fire and forget
        }
      } else {
        setAccounts([])
        setIsAdmin(false)
        resetAnalytics()
      }
    })

    // Reload accounts when the app comes back to the foreground after a while, so overnight
    // signals appear and an old copy of an account never overwrites newer data
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      if (hiddenAt && Date.now() - hiddenAt > 30 * 60 * 1000) {
        sb.auth.getSession().then(({ data }) => { if (data?.session?.user) loadAccounts(data.session.user.id) })
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => { subscription.unsubscribe(); document.removeEventListener('visibilitychange', onVisibility) }
  }, [loadAccounts])

  const leads = accounts.filter(a => a._type === 'lead')
  const dealAccounts = accounts.filter(a => a._type === 'account')

  return (
    <AppContext.Provider value={{ user, accounts, leads, dealAccounts, isAdmin, loading, toast, showToast, saveAccount, deleteAccount, loadAccounts }}>
      {children}
    </AppContext.Provider>
  )
}
