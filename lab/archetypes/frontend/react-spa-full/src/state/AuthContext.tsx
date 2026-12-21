import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface AuthUser {
  email: string;
  name: string;
}

interface FixtureAccount {
  email: string;
  password: string;
  name: string;
}

// Fixture-only accounts; mirrors the express-layered-api archetype seed data.
const fixtureAccounts: FixtureAccount[] = [
  { email: 'alice@example.com', password: 'alice-demo-pass', name: 'Alice Smith' },
  { email: 'bob@example.com', password: 'bob-demo-pass', name: 'Bob Jones' },
];

interface AuthContextValue {
  user: AuthUser | null;
  login: (email: string, password: string) => boolean;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);

  const login = useCallback((email: string, password: string): boolean => {
    const account = fixtureAccounts.find((a) => a.email === email && a.password === password);
    if (!account) {
      return false;
    }
    setUser({ email: account.email, name: account.name });
    return true;
  }, []);

  const logout = useCallback(() => {
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, login, logout }), [user, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
