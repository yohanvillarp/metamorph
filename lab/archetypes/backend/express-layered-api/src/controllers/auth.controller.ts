import { Request, Response } from 'express';
import { authService } from '../services/auth.service.js';
import { HttpError } from '../errors.js';

export class AuthController {
  public login(req: Request, res: Response): void {
    const { email, password } = (req.body ?? {}) as Partial<{ email: string; password: string }>;
    if (typeof email !== 'string' || typeof password !== 'string') {
      throw new HttpError(400, 'email and password are required');
    }
    const token = authService.login(email, password);
    res.json({ token });
  }

  public logout(req: Request, res: Response): void {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (token) {
      authService.logout(token);
    }
    res.status(204).end();
  }
}
