import { Router } from 'express';
import { UserController } from '../controllers/user.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';

const router = Router();
const controller = new UserController();

router.get('/', (req, res) => controller.getUsers(req, res));
router.get('/:id', (req, res) => controller.getUserById(req, res));
router.post('/', requireAuth, (req, res) => controller.createUser(req, res));
router.put('/:id', requireAuth, (req, res) => controller.updateUser(req, res));
router.delete('/:id', requireAuth, (req, res) => controller.deleteUser(req, res));

export const userRoutes = router;
