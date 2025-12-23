import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db';
import { statusPages } from '../db/schema';
import { tinybird } from '../lib/tinybird';
import { fetchAtlassianMetadata } from '../lib/scrapers/atlassian-metadata';
import {
  ComponentMetadata,
  IncidentHistoryCard,
  ProviderType,
  StatusPageMetadata,
} from '../lib/types';
import { config } from '../config';

/**
 * Metadata Refresh Job
 * 
 * Fetches and ingests rich metadata from Atlassian history.json endpoints.
 * Designed to run on a daily or weekly cadence.
 * 
 * Ingests to:
 * - status_page_metadata
 * - component_metadata
 * - incident_history_cards
 */
export async function runMetadataRefreshJob(): Promise<void> {
  console.log('Starting Metadata Refresh Job...');

  // Check feature flag
  if (!config.ATLASSIAN_HISTORY_METADATA_ENABLED) {
    console.log('Metadata refresh is disabled (ATLASSIAN_HISTORY_METADATA_ENABLED=false). Skipping.');
    return;
  }

  let activePages;
  try {
    // Only fetch Atlassian pages (history.json is Atlassian-specific)
    activePages = await db
      .select()
      .from(statusPages)
      .where(
        and(
          eq(statusPages.isActive, true),
          eq(statusPages.provider, ProviderType.ATLASSIAN)
        )
      );
    console.log(`Found ${activePages.length} Atlassian pages for metadata refresh.`);
  } catch (error) {
    console.error('Failed to query database:', error);
    return;
  }

  if (activePages.length === 0) {
    console.log('No Atlassian pages to process. Job complete.');
    return;
  }

  const BATCH_SIZE = 10;
  let processedCount = 0;
  let totalPageMetadata = 0;
  let totalComponentMetadata = 0;
  let totalIncidentCards = 0;

  // Process pages in batches
  for (let i = 0; i < activePages.length; i += BATCH_SIZE) {
    const batch = activePages.slice(i, i + BATCH_SIZE);
    const pageMetadataBatch: StatusPageMetadata[] = [];
    const componentMetadataBatch: ComponentMetadata[] = [];
    const incidentCardsBatch: IncidentHistoryCard[] = [];

    console.log(
      `\nProcessing batch ${Math.floor(i / BATCH_SIZE) + 1} (pages ${i + 1}-${Math.min(i + BATCH_SIZE, activePages.length)})...`
    );

    for (const page of batch) {
      try {
        console.log(`Fetching metadata for ${page.name} (${page.url})...`);
        const result = await fetchAtlassianMetadata(page.url);

        // Add page metadata
        if (result.pageMetadata) {
          pageMetadataBatch.push({
            ...result.pageMetadata,
            status_page_id: page.id,
          });
        }

        // Add component metadata
        for (const comp of result.componentMetadata) {
          componentMetadataBatch.push({
            ...comp,
            status_page_id: page.id,
          });
        }

        // Add incident cards
        for (const card of result.incidentCards) {
          incidentCardsBatch.push({
            ...card,
            status_page_id: page.id,
          });
        }

        console.log(
          `  Result: ${result.pageMetadata ? 1 : 0} page metadata, ${result.componentMetadata.length} components, ${result.incidentCards.length} incident cards`
        );
        processedCount++;
      } catch (error) {
        console.error(`Metadata fetch failed for ${page.url}:`, error);
      }
    }

    // Ingest batch after processing
    if (pageMetadataBatch.length > 0 || componentMetadataBatch.length > 0 || incidentCardsBatch.length > 0) {
      console.log(
        `Ingesting batch: ${pageMetadataBatch.length} page metadata, ${componentMetadataBatch.length} component metadata, ${incidentCardsBatch.length} incident cards...`
      );

      try {
        await Promise.all([
          pageMetadataBatch.length
            ? tinybird.ingest('status_page_metadata', pageMetadataBatch)
            : Promise.resolve(),
          componentMetadataBatch.length
            ? tinybird.ingest('component_metadata', componentMetadataBatch)
            : Promise.resolve(),
          incidentCardsBatch.length
            ? tinybird.ingest('incident_history_cards', incidentCardsBatch)
            : Promise.resolve(),
        ]);
        console.log(`Batch ${Math.floor(i / BATCH_SIZE) + 1} ingestion successful.`);
        totalPageMetadata += pageMetadataBatch.length;
        totalComponentMetadata += componentMetadataBatch.length;
        totalIncidentCards += incidentCardsBatch.length;
      } catch (error) {
        console.error(
          `Tinybird ingestion failed for batch ${Math.floor(i / BATCH_SIZE) + 1}:`,
          error
        );
      }
    } else {
      console.log(`Batch ${Math.floor(i / BATCH_SIZE) + 1} had no data to ingest.`);
    }
  }

  console.log(`\nMetadata Refresh Job Completed.`);
  console.log(
    `Processed ${processedCount} pages. Total ingested: ${totalPageMetadata} page metadata, ${totalComponentMetadata} component metadata, ${totalIncidentCards} incident cards.`
  );
}
