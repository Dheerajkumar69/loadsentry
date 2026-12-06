import React from 'react';
import { Link, Outlet } from '@tanstack/react-router';
import { useAuth } from '../hooks/useAuth.js';

export function Layout(): React.ReactElement {
  const { user, logout, isLoggingOut } = useAuth();

  const handleLogout = async () => {
    try {
      await logout();
      window.location.href = '/login';
    } catch {
      window.location.href = '/login';
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="sidebar-logo">
            <div className="sidebar-logo-icon">LS</div>
            <span>LoadSentry</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          <Link
            to="/overview"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>📊</span>
            <span>Overview</span>
          </Link>

          <Link
            to="/targets"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>🎯</span>
            <span>Targets</span>
          </Link>

          <Link
            to="/tests/new"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>⚡</span>
            <span>New Test</span>
          </Link>

          <Link
            to="/runs"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>⏱️</span>
            <span>Run History</span>
          </Link>

          <Link
            to="/schedules"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>🗓️</span>
            <span>Schedules</span>
          </Link>

          <Link
            to="/audit"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>📜</span>
            <span>Audit Log</span>
          </Link>

          <Link
            to="/settings"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
          >
            <span style={{ fontSize: '1.1rem' }}>⚙️</span>
            <span>Settings</span>
          </Link>
        </nav>

        <div className="sidebar-footer">
          {user && (
            <div className="user-badge">
              <span className="user-email" title={user.email}>
                {user.email}
              </span>
              <span className="user-role">{user.role || 'operator'}</span>
            </div>
          )}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{
              width: '100%',
              color: '#cbd5e1',
              borderColor: 'rgba(255,255,255,0.15)',
              justifyContent: 'flex-start',
            }}
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            <span>🚪</span>
            <span>{isLoggingOut ? 'Logging out...' : 'Sign Out'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
}
