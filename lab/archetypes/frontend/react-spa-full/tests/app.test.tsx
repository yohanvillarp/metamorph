import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../src/App';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

async function signIn(email: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/email/i), email);
  await user.type(screen.getByLabelText(/password/i), password);
  await user.click(screen.getByRole('button', { name: /sign in/i }));
  return user;
}

describe('routing', () => {
  it('renders the home view by default', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: /home view/i })).toBeTruthy();
  });

  it('redirects unauthenticated visitors from protected routes to the login view', () => {
    renderAt('/dashboard');
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeTruthy();
  });
});

describe('authentication', () => {
  it('rejects invalid credentials with a visible error', async () => {
    renderAt('/login');
    await signIn('alice@example.com', 'wrong-pass');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeTruthy();
  });

  it('returns the user to the route they originally requested after login', async () => {
    renderAt('/settings');
    await signIn('bob@example.com', 'bob-demo-pass');
    expect(await screen.findByRole('heading', { name: /settings view/i })).toBeTruthy();
    expect(screen.getByText(/Account: bob@example\.com/)).toBeTruthy();
  });

  it('sign out puts protected routes back behind the login gate', async () => {
    renderAt('/dashboard');
    const user = await signIn('alice@example.com', 'alice-demo-pass');
    expect(await screen.findByRole('heading', { name: /dashboard view/i })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /sign out/i }));
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeTruthy();
  });
});

describe('dashboard data loading', () => {
  it('fetches and renders the team after login', async () => {
    renderAt('/dashboard');
    await signIn('alice@example.com', 'alice-demo-pass');
    expect(await screen.findByRole('heading', { name: /dashboard view/i })).toBeTruthy();
    expect(await screen.findByText(/Carol Reyes/)).toBeTruthy();
    expect(screen.getByText(/Alice Smith — Engineering/)).toBeTruthy();
  });
});
