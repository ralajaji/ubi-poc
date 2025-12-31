import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import apiRouter from './routes';
import { errorHandler } from './middlewares/errorHandler';

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Mount all API routes under /api prefix
app.use('/api', apiRouter);

// Error handler (must be last)
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
