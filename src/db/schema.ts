import { pgTable, uuid, text, boolean, timestamp } from 'drizzle-orm/pg-core';

export const statusPages = pgTable('status_pages', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  url: text('url').notNull().unique(),
  landingPageUrl: text('landing_page_url'),
  provider: text('provider').default('unknown'), // 'betterstack' | 'atlassian' | 'unknown'
  providerPageId: text('provider_page_id'),
  apiBaseUrl: text('api_base_url'),
  isActive: boolean('is_active').default(true).notNull(),
  lastCheckedAt: timestamp('last_checked_at'),
  lastDiscoveryAt: timestamp('last_discovery_at'),
});

export type StatusPage = typeof statusPages.$inferSelect;
export type NewStatusPage = typeof statusPages.$inferInsert;

