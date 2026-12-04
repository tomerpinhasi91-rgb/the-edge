import { useApp } from '../../lib/context'
import { initials } from '../../lib/helpers'
import LogoMark from '../ui/LogoMark'
import tenant from '../../lib/tenant'

// Returns true if account has a reminder due today or overdue (not completed)
const hasOverdueReminder = (account) => {
  const today = new Date().toISOString().split('T')[0]
  return (account.reminders || []).some(r => !r.completed && r.date <= today)
}

export default function Sidebar({ view, setView, activeId, setActiveId }) {
  const { user, leads, dealAccounts, isAdmin } = useApp()
  const go = (v, id = null) => { setView(v); setActiveId(id) }

  return (
    <div className="sidebar">
      <div className="sidebar-top">
        <div className="logo">
          <LogoMark size={28} variant="dark" />
          <span className="logo-name">{tenant.appName}</span>
        </div>
        <div className="tagline">{tenant.tagline}</div>

        {user && (
          <div className="nav">
            {isAdmin && (
              <button className={'nav-item' + (view === 'admin' ? ' active' : '')} onClick={() => go('admin')}>
                ⚙️ Admin view
              </button>
            )}
            <button
              className={'nav-item' + (view === 'leadroom' ? ' active' : '')}
              style={{ color: view === 'leadroom' ? '#F59E0B' : '', background: view === 'leadroom' ? 'rgba(245,158,11,0.1)' : '' }}
              onClick={() => go('leadroom')}
            >
              🎯 Lead Room
            </button>
            <button className={'nav-item' + (view === 'gym' ? ' active' : '')} onClick={() => go('gym')}>
              🥊 Sales Gym
            </button>
            <button className={'nav-item' + (view === 'profile' ? ' active' : '')} onClick={() => go('profile')}>
              👤 My profile
            </button>
          </div>
        )}
      </div>

      {user && (
        <div className="sidebar-accounts">

          {/* ── Leads section ── */}
          <div className="sidebar-section">
            <span style={{ color: '#F59E0B' }}>LEADS {leads.length > 0 && '(' + leads.length + ')'}</span>
            <button
              style={{ background: 'none', border: 'none', fontSize: 11, color: '#F59E0B', cursor: 'pointer' }}
              onClick={() => go('leadroom')}
            >
              + Find leads
            </button>
          </div>

          {leads.length === 0 ? (
            <div
              onClick={() => go('leadroom')}
              style={{ margin: '4px 0 8px', padding: '10px 10px', borderRadius: 8, border: '1px dashed rgba(245,158,11,0.3)', cursor: 'pointer', textAlign: 'center' }}
            >
              <div style={{ fontSize: 11, color: 'rgba(245,158,11,0.7)', lineHeight: 1.5 }}>No leads yet</div>
              <div style={{ fontSize: 10, color: 'rgba(245,158,11,0.5)', marginTop: 2 }}>Open Lead Room →</div>
            </div>
          ) : (
            leads.map(l => (
              <div
                key={l.id}
                className={'account-item' + (l.id === activeId && view === 'lead' ? ' active' : '')}
                onClick={() => go('lead', l.id)}
              >
                <div className="account-avatar" style={{ background: 'rgba(245,158,11,0.15)', color: '#F59E0B' }}>{initials(l.name)}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="account-name">{l.name}</div>
                  <div className="account-meta">{l.industry}</div>
                </div>
                {hasOverdueReminder(l) && (
                  <span title="Reminder due" style={{ width: 8, height: 8, borderRadius: '50%', background: '#F59E0B', flexShrink: 0, marginLeft: 4, marginTop: 2 }} />
                )}
              </div>
            ))
          )}

          {/* ── Deal Accounts section ── */}
          <div className="sidebar-section" style={{ marginTop: 8 }}>
            <span>DEAL ACCOUNTS</span>
          </div>

          {dealAccounts.length === 0 ? (
            <div
              onClick={() => go('new-account')}
              style={{ margin: '4px 0 8px', padding: '10px 10px', borderRadius: 8, border: '1px dashed rgba(255,255,255,0.12)', cursor: 'pointer', textAlign: 'center' }}
            >
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)', lineHeight: 1.5 }}>No deal accounts yet</div>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.25)', marginTop: 2 }}>+ Add your first deal →</div>
            </div>
          ) : (
            dealAccounts.map(a => (
              <div
                key={a.id}
                className={'account-item' + (a.id === activeId && view === 'account' ? ' active' : '')}
                onClick={() => go('account', a.id)}
              >
                <div className="account-avatar">{initials(a.name)}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="account-name">{a.name}</div>
                  <div className="account-meta">{a.stage ? a.stage.charAt(0).toUpperCase() + a.stage.slice(1) : ''}{a.location ? ' · ' + a.location : ''}</div>
                </div>
                {hasOverdueReminder(a) && (
                  <span title="Reminder due" style={{ width: 8, height: 8, borderRadius: '50%', background: '#F59E0B', flexShrink: 0, marginLeft: 4, marginTop: 2 }} />
                )}
              </div>
            ))
          )}

          <button className="add-account-btn" onClick={() => go('new-account')}>
            <span style={{ fontSize: 16 }}>+</span> Add account
          </button>
        </div>
      )}
    </div>
  )
}
