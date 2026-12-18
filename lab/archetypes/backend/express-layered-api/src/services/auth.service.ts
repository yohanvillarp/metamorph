import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';

interface FixtureAccount {
  email: string;
  password: string;
}

// Fixture-only accounts with plaintext passwords; a real app would hash these.
const fixtureAccounts: FixtureAccount[] = [
  { email: 'alice@example.com', password: 'alice-demo-pass' },
  { email: 'bob@example.com', password: 'bob-demo-pass' },
];

export class AuthService {
  private readonly activeTokens = new Map<string, string>();

  public login(email: string, password: string): string {
    const account = fixtureAccounts.find((a) => a.email === email && a.password === password);
    if (!account) {
      throw new HttpError(401, 'Invalid credentials');
    }
    const token = randomUUID();
    this.activeTokens.set(token, account.email);
    return token;
  }

  public logout(token: string): void {
    this.activeTokens.delete(token);
  }

  public resolveToken(token: string): string | undefined {
    return this.activeTokens.get(token);
  }
}

export const authService = new AuthService();
