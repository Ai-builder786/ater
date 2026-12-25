import { NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

// Shell used by all authenticated portals: dark navy top bar + left sidebar.
// Preserves the ATERS v2.0 design system from index.css.
export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth()
  const location = useLocation()

  const nav = [
    { to: '/dispatch', name: 'Dispatch', icon: 'alert' },
    { to: '/driver', name: 'Driver', icon: 'ambulance' },
    { to: '/hospital', name: 'Hospital', icon: 'hospital' },
    { to: '/admin', name: 'Admin', icon: 'shield' }
  ]

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => {}} aria-label="ATERS">
          <span className="brand-icon">A</span>
          <span>
            ATERS<small>EMERGENCY RESPONSE</small>
          </span>
        </button>
        <div className="topbar-right">
          {user ? (
            <>
              <span className="user-chip">
                <b>{user.name.slice(0, 1).toUpperCase()}</b>
                <span>
                  {user.name}<small>{user.role}</small>
                </span>
              </span>
              <button className="btn btn-ghost" onClick={logout}>
                Sign out
              </button>
            </>
          ) : (
            <button className="btn btn-outline" onClick={() => {}}>
              Staff login
            </button>
          )}
        </div>
      </header>

      <div className="workspace">
        <aside className="workspace-nav">
          <div className="workspace-nav-title">OPERATIONS</div>
          {nav.map((item) => {
            const isActive = location.pathname === item.to
            return (
              <NavLink
                key={item.name}
                to={item.to}
                className={({ isActive: active }) =>
                  `side-link ${active ? 'active' : ''}`
                }
                end={item.name === 'Dispatch'}
              >
                <span>{item.name}</span>
              </NavLink>
            )
          })}
          <div className="nav-bottom">
            <div className="security-note">
              <b>Protected workspace</b>
              <small>Actions are recorded in the audit log.</small>
            </div>
            <span>ATERS v2.0 · Local</span>
          </div>
        </aside>
        <section className="workspace-main">{children}</section>
      </div>
    </div>
  )
}
