import { Link } from 'react-router-dom';
import { useAuth } from '../state/AuthContext';

export function Navbar() {
  const { user, logout } = useAuth();

  return (
    <nav
      style={{
        display: 'flex',
        gap: '1rem',
        padding: '1rem',
        background: '#f1f5f9',
        borderBottom: '1px solid #cbd5e1',
        alignItems: 'center',
      }}
    >
      <strong>Full SPA Archetype</strong>
      <Link to="/">Home</Link>
      <Link to="/dashboard">Dashboard</Link>
      <Link to="/settings">Settings</Link>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        {user ? (
          <>
            <span>{user.email}</span>
            <button type="button" onClick={logout}>
              Sign out
            </button>
          </>
        ) : (
          <Link to="/login">Sign in</Link>
        )}
      </span>
    </nav>
  );
}
