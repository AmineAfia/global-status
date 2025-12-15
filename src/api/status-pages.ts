import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { db } from '../db';
import { statusPages } from '../db/schema';
import { eq } from 'drizzle-orm';
import { runDiscoveryJob } from '../jobs/discovery';
import { deriveLandingPageUrl } from '../lib/providers/base';

const app = new Hono();

// Schema for creating a status page
const createPageSchema = z.object({
  name: z.string().min(1),
  url: z.string().url(),
});

app.get('/', async (c) => {
  const pages = await db.select().from(statusPages);
  return c.json(pages);
});

app.get('/:id', async (c) => {
  const id = c.req.param('id');
  const result = await db.select().from(statusPages).where(eq(statusPages.id, id));
  if (result.length === 0) return c.json({ error: 'Not found' }, 404);
  return c.json(result[0]);
});

app.post('/', zValidator('json', createPageSchema), async (c) => {
  const body = c.req.valid('json');
  try {
    const result = await db.insert(statusPages).values({
      name: body.name,
      url: body.url,
      landingPageUrl: deriveLandingPageUrl(body.url),
    }).returning();
    
    // Trigger discovery immediately in background? Or let user trigger it?
    // Let's trigger it manually via separate endpoint or wait for cron. 
    // User query said "manual discovery" endpoint exists.

    return c.json(result[0], 201);
  } catch (e: any) {
    if (e.code === '23505') { // Unique violation
      return c.json({ error: 'URL already exists' }, 409);
    }
    return c.json({ error: 'Internal Error' }, 500);
  }
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const result = await db.delete(statusPages).where(eq(statusPages.id, id)).returning();
  if (result.length === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ message: 'Deleted', id });
});

app.post('/:id/discover', async (c) => {
  const id = c.req.param('id');
  // Check existence
  const page = await db.select().from(statusPages).where(eq(statusPages.id, id));
  if (page.length === 0) return c.json({ error: 'Not found' }, 404);

  // Run discovery just for this (conceptually), or run the full job? 
  // The job iterates all "unknown". If we want to force re-discovery for a specific ID, 
  // we should refactor the job to accept an optional ID or logic.
  // For MVP, let's just run the general discovery job, it will pick it up if it's unknown.
  // If it's already known, we might want to force update. 
  
  // Hack: Reset provider to unknown first to force re-discovery if needed?
  // Or better: just run the job. The job currently selects unknown OR old discovery.
  // Let's update the logic in `discovery.ts` to be more flexible or just call it here.
  
  // For now, simplest approach: Run the global discovery job in background.
  // Ideally we'd pass the ID to `runDiscoveryJob` to be specific.
  
  runDiscoveryJob().catch(console.error);
  
  return c.json({ message: 'Discovery triggered in background' });
});

export default app;

