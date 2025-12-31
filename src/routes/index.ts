import { Router } from 'express';
import trademarkAppealsRouter from './trademarkAppeals.routes';

const router = Router();

// Health check route
router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Mount trademark appeals routes
router.use('/', trademarkAppealsRouter);

export default router;
