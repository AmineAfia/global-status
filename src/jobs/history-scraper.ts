import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db';
import { statusPages } from '../db/schema';
import { tinybird } from '../lib/tinybird';
import { getScraper } from '../lib/scrapers';
import { NormalizedDailyMetric, ProviderType } from '../lib/types';

export async function runHistoryScraperJob() {
  console.log("Starting History Scraper Job...");

		let activePages;
		try {
			activePages = await db
				.select()
				.from(statusPages)
				.where(
					and(
						eq(statusPages.isActive, true),
						ne(statusPages.provider, ProviderType.UNKNOWN),
					),
				);
			console.log(`Found ${activePages.length} pages to backfill history.`);
			console.log(
				"Providers:",
				activePages
					.map((p) => `${p.name}: ${p.provider}`)
					.slice(0, 5)
					.join(", "),
			);
		} catch (error) {
			console.error("Failed to query database:", error);
			return;
		}

		const BATCH_SIZE = 10;
		let processedCount = 0;
		let totalDailyRecords = 0;
		let totalIncidents = 0;

		// Process pages in batches
		for (let i = 0; i < activePages.length; i += BATCH_SIZE) {
			const batch = activePages.slice(i, i + BATCH_SIZE);
			const dailyBatch: NormalizedDailyMetric[] = [];
			const incidentsBatch: any[] = [];

			console.log(
				`\nProcessing batch ${Math.floor(i / BATCH_SIZE) + 1} (pages ${i + 1}-${Math.min(i + BATCH_SIZE, activePages.length)})...`,
			);

			for (const page of batch) {
				const scraper = getScraper(page.provider as ProviderType);
				if (!scraper) {
					console.warn(
						`No history scraper for provider ${page.provider} (Page: ${page.url})`,
					);
					continue;
				}

				try {
					const landingUrl = page.landingPageUrl || page.url;
					console.log(`Scraping history for ${page.name} (${landingUrl})...`);
					const result = await scraper(landingUrl);
					console.log(
						`  Result: ${result.daily.length} daily, ${result.incidents?.length || 0} incidents`,
					);

					const seenDaily = new Set<string>();
					for (const entry of result.daily) {
						const key = `${page.id}:${entry.component_id}:${entry.date}`;
						if (seenDaily.has(key)) continue;
						seenDaily.add(key);

						dailyBatch.push({
							...entry,
							status_page_id: page.id,
							raw_source: entry.raw_source ?? {},
						});
					}

					for (const incident of result.incidents ?? []) {
						incidentsBatch.push({
							...incident,
							status_page_id: page.id,
						});
					}

					processedCount++;
				} catch (error) {
					console.error(`History scrape failed for ${page.url}:`, error);
				}
			}

			// Ingest batch after processing 10 pages
			if (dailyBatch.length > 0 || incidentsBatch.length > 0) {
				console.log(
					`Ingesting batch: ${dailyBatch.length} daily records, ${incidentsBatch.length} incidents...`,
				);

				try {
					await Promise.all([
						dailyBatch.length
							? tinybird.ingest("component_daily_history", dailyBatch)
							: Promise.resolve(),
						incidentsBatch.length
							? tinybird.ingest("incidents", incidentsBatch)
							: Promise.resolve(),
					]);
					console.log(
						`Batch ${Math.floor(i / BATCH_SIZE) + 1} ingestion successful.`,
					);
					totalDailyRecords += dailyBatch.length;
					totalIncidents += incidentsBatch.length;
				} catch (error) {
					console.error(
						`Tinybird ingestion failed for batch ${Math.floor(i / BATCH_SIZE) + 1}:`,
						error,
					);
				}
			} else {
				console.log(
					`Batch ${Math.floor(i / BATCH_SIZE) + 1} had no data to ingest.`,
				);
			}
		}

		console.log(`\nHistory Scraper Job Completed.`);
		console.log(
			`Processed ${processedCount} pages. Total ingested: ${totalDailyRecords} daily records, ${totalIncidents} incidents.`,
		);
}
