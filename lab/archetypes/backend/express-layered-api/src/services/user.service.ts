import { HttpError } from '../errors.js';

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface UserInput {
  name: string;
  email: string;
}

const seedUsers: User[] = [
  { id: '1', name: 'Alice Smith', email: 'alice@example.com' },
  { id: '2', name: 'Bob Jones', email: 'bob@example.com' },
];

function assertValidInput(input: unknown): asserts input is UserInput {
  const candidate = input as Partial<UserInput> | null | undefined;
  if (!candidate || typeof candidate.name !== 'string' || candidate.name.trim() === '') {
    throw new HttpError(400, 'name is required');
  }
  if (typeof candidate.email !== 'string' || !candidate.email.includes('@')) {
    throw new HttpError(400, 'a valid email is required');
  }
}

export class UserService {
  private readonly users: User[] = seedUsers.map((u) => ({ ...u }));
  private nextId = seedUsers.length + 1;

  public getAllUsers(): User[] {
    return [...this.users];
  }

  public getUserById(id: string): User | undefined {
    return this.users.find((u) => u.id === id);
  }

  public createUser(input: unknown): User {
    assertValidInput(input);
    if (this.users.some((u) => u.email === input.email)) {
      throw new HttpError(409, 'email already in use');
    }
    const user: User = { id: String(this.nextId++), name: input.name, email: input.email };
    this.users.push(user);
    return user;
  }

  public updateUser(id: string, input: unknown): User {
    assertValidInput(input);
    const user = this.users.find((u) => u.id === id);
    if (!user) {
      throw new HttpError(404, 'User not found');
    }
    if (this.users.some((u) => u.email === input.email && u.id !== id)) {
      throw new HttpError(409, 'email already in use');
    }
    user.name = input.name;
    user.email = input.email;
    return user;
  }

  public deleteUser(id: string): void {
    const index = this.users.findIndex((u) => u.id === id);
    if (index === -1) {
      throw new HttpError(404, 'User not found');
    }
    this.users.splice(index, 1);
  }
}
