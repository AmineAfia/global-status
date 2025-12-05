import { db } from '../db';
import { statusPages } from '../db/schema';
import { eq, and, ne } from 'drizzle-orm';
import { tinybird } from '../lib/tinybird';
import { BetterStackProvider } from '../lib/providers/betterstack';
import { AtlassianProvider } from '../lib/providers/atlassian';
import { ProviderType } from '../lib/types';

const providerMap = {
  [ProviderType.BETTERSTACK]: new BetterStackProvider(),
  [ProviderType.ATLASSIAN]: new AtlassianProvider(),
  [ProviderType.UNKNOWN]: null,
};

export async function runCollectorJob() {
  console.log('Starting Collector Job...');

  const activePages = await db
    .select()
    .from(statusPages)
    .where(
      and(
        eq(statusPages.isActive, true),
        ne(statusPages.provider, ProviderType.UNKNOWN)
      )
    );

  console.log(`Found ${activePages.length} active pages to collect.`);

  const snapshotsBatch: any[] = [];
  const componentsBatch: any[] = [];
  const incidentsBatch: any[] = [];

  for (const page of activePages) {
    const provider = providerMap[page.provider as ProviderType];
    if (!provider) {
      console.warn(`No provider handler for ${page.provider} (Page: ${page.url})`);
      continue;
    }

    try {
      console.log(`Fetching ${page.name} (${page.url})...`);
      const result = await provider.fetchSnapshot(page.url);
      
      // Extract common timestamp for this collection run
      const snapshotTimestamp = result.snapshot.snapshot_ts;

      // Enrich with status_page_id
      snapshotsBatch.push({ 
        ...result.snapshot, 
        status_page_id: page.id 
      });

      // Enrich components with status_page_id AND snapshot_ts
      componentsBatch.push(...result.components.map(c => ({ 
        ...c, 
        status_page_id: page.id,
        snapshot_ts: snapshotTimestamp // <--- Added this
      })));

      // Enrich incidents with status_page_id (Incidents table doesn't usually use snapshot_ts based on schema provided)
      incidentsBatch.push(...result.incidents.map(i => ({ 
        ...i, 
        status_page_id: page.id 
      })));

      await db.update(statusPages)
        .set({ lastCheckedAt: new Date() })
        .where(eq(statusPages.id, page.id));

    } catch (error) {
      console.error(`Failed to collect ${page.url}:`, error);
    }
  }

  // Flush to Tinybird
  console.log(`Ingesting ${snapshotsBatch.length} snapshots, ${componentsBatch.length} components, ${incidentsBatch.length} incidents...`);
  
  try {
    await Promise.all([
      tinybird.ingest('status_page_snapshots', snapshotsBatch),
      tinybird.ingest('component_snapshots', componentsBatch),
      tinybird.ingest('incidents', incidentsBatch),
    ]);
    console.log('Ingestion successful.');
  } catch (e) {
    console.error('Tinybird ingestion failed:', e);
  }

  console.log('Collector Job Completed.');
}
