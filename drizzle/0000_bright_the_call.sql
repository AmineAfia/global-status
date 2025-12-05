CREATE TABLE "status_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"provider" text DEFAULT 'unknown',
	"provider_page_id" text,
	"api_base_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_checked_at" timestamp,
	"last_discovery_at" timestamp,
	CONSTRAINT "status_pages_url_unique" UNIQUE("url")
);
