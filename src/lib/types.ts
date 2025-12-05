export enum ProviderType {
  BETTERSTACK = 'betterstack',
  ATLASSIAN = 'atlassian',
  UNKNOWN = 'unknown',
}

export enum UnifiedStatus {
  OPERATIONAL = 'operational',
  DEGRADED_PERFORMANCE = 'degraded_performance',
  PARTIAL_OUTAGE = 'partial_outage',
  MAJOR_OUTAGE = 'major_outage',
  MAINTENANCE = 'maintenance',
  UNKNOWN = 'unknown',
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
  snapshot: Omit<NormalizedSnapshot, 'status_page_id'>;
  components: Omit<NormalizedComponent, 'status_page_id' | 'snapshot_ts'>[];
  incidents: Omit<NormalizedIncident, 'status_page_id'>[];
}
