import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { config } from './config';
import { startScheduler } from './jobs/scheduler';
import statusPagesRouter from './api/status-pages';

const app = new Hono();

// Mount API routes
app.route('/status-pages', statusPagesRouter);

app.get('/health', (c) => c.json({ status: 'ok', version: '1.0.0' }));

// Start Scheduler
startScheduler();

const port = config.PORT;
console.log(`Server is running on port ${port}`);

serve({
  fetch: app.fetch,
  port,
});

