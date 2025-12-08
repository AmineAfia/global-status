import cron from "node-cron";
import { runDiscoveryJob } from "./discovery";
import { runCollectorJob } from "./collector";

export function startScheduler() {
	console.log("Initializing Scheduler...");

	// Run Discovery every day at midnight (or more frequent if needed)
		// "0 0 * * *" = daily at 00:00
		// cron.schedule("0 0 * * *", () => {
		runDiscoveryJob().catch(console.error);
	// });

	// Run Collector every hour at minute 0
	// "0 * * * *" = hourly
	// "* * * * *" = every minute
	cron.schedule("0 * * * *", () => {
		console.log("Running Collector Job...");
		runCollectorJob().catch(console.error);
	});

	console.log(
		"Scheduler started. Jobs scheduled: Discovery (Daily), Collector (Hourly).",
	);
}
