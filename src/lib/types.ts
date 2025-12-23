export enum ProviderType {
	BETTERSTACK = "betterstack",
	ATLASSIAN = "atlassian",
	UNKNOWN = "unknown",
}

export enum UnifiedStatus {
	OPERATIONAL = "operational",
	DEGRADED_PERFORMANCE = "degraded_performance",
	PARTIAL_OUTAGE = "partial_outage",
	MAJOR_OUTAGE = "major_outage",
	MAINTENANCE = "maintenance",
	UNKNOWN = "unknown",
}

export interface NormalizedSnapshot {
	snapshot_ts: Date;
	status_page_id: string;
	provider: ProviderType;
	provider_page_id?: string;
	aggregate_status: UnifiedStatus;
	aggregate_status_raw: string;
	timezone?: string;
}

export interface NormalizedComponent {
	snapshot_ts: Date;
	status_page_id: string;
	provider: ProviderType;
	component_id: string;
	component_name: string;
	component_group_name?: string;
	component_status: UnifiedStatus;
	component_status_raw: string;
	provider_daily_availability?: number | null;
}

export interface NormalizedIncident {
	incident_id: string; // Internal ID
	status_page_id: string;
	provider: ProviderType;
	provider_incident_id: string;
	name: string;
	impact: string;
	status: string;
	started_at: Date;
	resolved_at?: Date;
	url?: string;
}

export interface FetchResult {
	snapshot: Omit<NormalizedSnapshot, "status_page_id">;
	components: Omit<NormalizedComponent, "status_page_id" | "snapshot_ts">[];
	incidents: Omit<NormalizedIncident, "status_page_id">[];
}

// Daily history entries derived from provider-rendered status pages.
export interface NormalizedDailyMetric {
	status_page_id: string;
	provider: ProviderType;
	component_id: string;
	component_name: string;
	date: string; // Provider-local date in YYYY-MM-DD
	status: UnifiedStatus;
	uptime_pct?: number | null;
	timezone?: string;
	source_ts: Date;
	raw_source?: any;
}

export interface ScrapeResult {
	daily: Omit<NormalizedDailyMetric, "status_page_id">[];
	incidents?: Omit<NormalizedIncident, "status_page_id">[];
	timezone?: string;
}

// Metadata types for history.json ingestion

export interface StatusPageMetadata {
	status_page_id: string;
	provider: ProviderType;
	provider_page_id: string;
	page_name: string;
	url: string;
	domain?: string | null;
	subdomain?: string | null;
	time_zone?: string | null;
	headline?: string | null;
	support_url?: string | null;
	source_created_at?: Date | null;
	source_updated_at?: Date | null;
	raw: string; // Full JSON of page_status.page
}

export interface ComponentMetadata {
	status_page_id: string;
	provider: ProviderType;
	provider_page_id: string;
	component_id: string;
	component_name: string;
	group_id?: string | null;
	is_group: boolean;
	position?: number | null;
	start_date?: string | null; // YYYY-MM-DD
	showcase?: boolean | null;
	only_show_if_degraded?: boolean | null;
	source_created_at?: Date | null;
	source_updated_at?: Date | null;
	raw: string; // Full JSON of the component object
}

export interface IncidentHistoryCard {
	status_page_id: string;
	provider: ProviderType;
	provider_incident_id: string; // history.json `code`
	name: string;
	impact: string;
	timestamp_raw: string; // Rendered string from history.json
	message: string;
	month: number;
	year: number;
	started_at?: Date | null; // Best-effort parse
	resolved_at?: Date | null; // Best-effort parse
	raw: string; // Full JSON of the incident card
}

export interface HistoryMetadataResult {
	pageMetadata?: Omit<StatusPageMetadata, "status_page_id">;
	componentMetadata: Omit<ComponentMetadata, "status_page_id">[];
	incidentCards: Omit<IncidentHistoryCard, "status_page_id">[];
}

// Raw history.json types for Atlassian Statuspage

export interface AtlassianHistoryJson {
	page_status?: {
		page?: AtlassianPageData;
	};
	components?: AtlassianComponentData[];
	months?: AtlassianMonthData[];
	show_component_filter?: boolean;
	show_uptime_calendar?: boolean;
	component_filter?: string | null;
	start_time?: string;
	end_time?: string;
}

export interface AtlassianPageData {
	id: string;
	name: string;
	subdomain?: string;
	domain?: string;
	url?: string;
	time_zone?: string;
	headline?: string;
	support_url?: string;
	created_at?: string;
	updated_at?: string;
	[key: string]: unknown;
}

export interface AtlassianComponentData {
	id: string;
	name: string;
	status?: string;
	page_id?: string;
	group_id?: string | null;
	group?: boolean;
	position?: number;
	start_date?: string;
	showcase?: boolean;
	only_show_if_degraded?: boolean;
	created_at?: string;
	updated_at?: string;
	description?: string | null;
	[key: string]: unknown;
}

export interface AtlassianMonthData {
	name: string;
	year: number;
	starts_on?: number;
	days?: number;
	incidents?: AtlassianIncidentCard[];
}

export interface AtlassianIncidentCard {
	code: string;
	name: string;
	message: string;
	impact: string;
	timestamp: string;
}
