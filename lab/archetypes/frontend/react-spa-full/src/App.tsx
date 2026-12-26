import { Route, Routes } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './state/AuthContext';
import { Home } from './routes/Home';
import { Dashboard } from './routes/Dashboard';
import { Settings } from './routes/Settings';
import { Login } from './routes/Login';

export function App() {
  return (
    <AuthProvider>
      <div style={{ minHeight: '100vh', fontFamily: 'system-ui, sans-serif' }}>
        <Navbar />
        <main>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <Dashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute>
                  <Settings />
                </ProtectedRoute>
              }
            />
          </Routes>
        </main>
      </div>
    </AuthProvider>
  );
}
