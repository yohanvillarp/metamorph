import { NextFunction, Request, Response } from 'express';
import { authService } from '../services/auth.service.js';
import { HttpError } from '../errors.js';

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const email = token ? authService.resolveToken(token) : undefined;
  if (!email) {
    next(new HttpError(401, 'Authentication required'));
    return;
  }
  res.locals.userEmail = email;
  next();
}
