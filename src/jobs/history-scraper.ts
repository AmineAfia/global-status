import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db';
import { statusPages } from '../db/schema';
import { tinybird } from '../lib/tinybird';
import { getScraper } from '../lib/scrapers';
import { NormalizedDailyMetric, ProviderType } from '../lib/types';

export async function runHistoryScraperJob() {
  console.log('Starting History Scraper Job...');

  const activePages = await db
    .select()
    .from(statusPages)
    .where(
      and(
        eq(statusPages.isActive, true),
        ne(statusPages.provider, ProviderType.UNKNOWN)
      )
    );

  console.log(`Found ${activePages.length} pages to backfill history.`);

  const dailyBatch: NormalizedDailyMetric[] = [];
  const incidentsBatch: any[] = [];

  for (const page of activePages) {
    const scraper = getScraper(page.provider as ProviderType);
    if (!scraper) {
      console.warn(
        `No history scraper for provider ${page.provider} (Page: ${page.url})`
      );
      continue;
    }

    try {
      console.log(`Scraping history for ${page.name} (${page.url})...`);
      const result = await scraper(page.url);

      const seenDaily = new Set<string>();
      for (const entry of result.daily) {
        const key = `${page.id}:${entry.component_id}:${entry.date}`;
        if (seenDaily.has(key)) continue;
        seenDaily.add(key);

        dailyBatch.push({
          ...entry,
          status_page_id: page.id,
        });
      }

      for (const incident of result.incidents ?? []) {
        incidentsBatch.push({
          ...incident,
          status_page_id: page.id,
        });
      }
    } catch (error) {
      console.error(`History scrape failed for ${page.url}:`, error);
    }
  }

  console.log(
    `Ingesting ${dailyBatch.length} daily records, ${incidentsBatch.length} incidents...`
  );

  try {
    if (dailyBatch.length) {
      await tinybird.ingest('component_daily_history', dailyBatch);
    }
    if (incidentsBatch.length) {
      await tinybird.ingest('incidents', incidentsBatch);
    }
  } catch (error) {
    console.error('Tinybird ingestion failed for history:', error);
  }

  console.log('History Scraper Job Completed.');
}
