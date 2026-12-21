import { useEffect, useState } from 'react';
import { fetchTeamMembers, type TeamMember } from '../api/team';
import { useAuth } from '../state/AuthContext';

export function Dashboard() {
  const { user } = useAuth();
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchTeamMembers()
      .then((data) => {
        if (!cancelled) setMembers(data);
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load team');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div style={{ padding: '2rem' }}>
      <h2>Dashboard View</h2>
      <p>Signed in as {user?.email}</p>
      {error && <p role="alert">{error}</p>}
      {!members && !error && <p>Loading team…</p>}
      {members && (
        <ul>
          {members.map((m) => (
            <li key={m.id}>
              {m.name} — {m.role}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
