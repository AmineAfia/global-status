import cron from "node-cron";
import { runDiscoveryJob } from "./discovery";
import { runCollectorJob } from "./collector";
import { runHistoryScraperJob } from "./history-scraper";
import { runMetadataRefreshJob } from "./metadata-refresh";

export function startScheduler() {
	console.log("Initializing Scheduler...");

	// Run Discovery every day at midnight (or more frequent if needed)
	// "0 0 * * *" = daily at 00:00
	cron.schedule("0 0 * * *", () => {
		console.log("Running Discovery Job...");
		runDiscoveryJob().catch(console.error);
	});

	// Run Collector every hour at minute 0
	// "0 * * * *" = hourly
	// "* * * * *" = every minute
	cron.schedule("0 * * * *", () => {
		console.log("Running Collector Job...");
		runCollectorJob().catch(console.error);
	});

	// Run History backfill every 2 hours
	cron.schedule("0 */2 * * *", () => {
		console.log("Running History Scraper Job...");
		runHistoryScraperJob().catch(console.error);
	});

	// Run Metadata Refresh daily at 06:00 UTC
	// This refreshes status_page_metadata, component_metadata, and incident_history_cards
	// Only runs when ATLASSIAN_HISTORY_METADATA_ENABLED is true
	cron.schedule("0 6 * * *", () => {
		console.log("Running Metadata Refresh Job...");
		runMetadataRefreshJob().catch(console.error);
	});

	console.log(
		"Scheduler started. Jobs scheduled: Discovery (Daily), Collector (Hourly), History (2hr), Metadata Refresh (Daily).",
	);
}
