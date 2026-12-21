import { useState } from 'react';
import { useAuth } from '../state/AuthContext';

export function Settings() {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState(true);

  return (
    <div style={{ padding: '2rem' }}>
      <h2>Settings View</h2>
      <p>Account: {user?.email}</p>
      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={notifications}
          onChange={(e) => setNotifications(e.target.checked)}
        />
        Enable Notifications
      </label>
    </div>
  );
}
