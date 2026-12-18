import { Request, Response } from 'express';
import { UserService } from '../services/user.service.js';

const userService = new UserService();

export class UserController {
  public getUsers(_req: Request, res: Response): void {
    const users = userService.getAllUsers();
    res.json(users);
  }

  public getUserById(req: Request, res: Response): void {
    const user = userService.getUserById(String(req.params.id));
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json(user);
  }

  public createUser(req: Request, res: Response): void {
    const user = userService.createUser(req.body);
    res.status(201).json(user);
  }

  public updateUser(req: Request, res: Response): void {
    const user = userService.updateUser(String(req.params.id), req.body);
    res.json(user);
  }

  public deleteUser(req: Request, res: Response): void {
    userService.deleteUser(String(req.params.id));
    res.status(204).end();
  }
}
