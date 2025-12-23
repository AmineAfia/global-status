import { randomUUID } from 'crypto';
import {
  NormalizedDailyMetric,
  NormalizedIncident,
  ProviderType,
  ScrapeResult,
  UnifiedStatus,
} from '../types';
import {
  extractJsonFromScripts,
  fetchHtmlWithRetry,
  findDailyHistoryCandidates,
  toDateOnly,
} from './utils';

const mapStatus = (status?: string): UnifiedStatus => {
  switch (status?.toLowerCase()) {
    case 'operational':
      return UnifiedStatus.OPERATIONAL;
    case 'maintenance':
    case 'under_maintenance':
      return UnifiedStatus.MAINTENANCE;
    case 'degraded':
    case 'degraded_performance':
      return UnifiedStatus.DEGRADED_PERFORMANCE;
    case 'partial_outage':
    case 'partial':
      return UnifiedStatus.PARTIAL_OUTAGE;
    case 'outage':
    case 'major_outage':
    case 'full_outage':
      return UnifiedStatus.MAJOR_OUTAGE;
    default:
      return UnifiedStatus.UNKNOWN;
  }
};

const now = () => new Date();

function normalizeDaily(
  raw: {
    date: string;
    status?: string;
    uptime_pct?: number | null;
    component_id?: string;
    component_name?: string;
    timezone?: string;
  },
  providerPageId?: string
): Omit<NormalizedDailyMetric, 'status_page_id'> {
  return {
    provider: ProviderType.BETTERSTACK,
    component_id: raw.component_id ?? providerPageId ?? 'unknown',
    component_name: raw.component_name ?? 'Unknown Component',
    date: toDateOnly(raw.date),
    status: mapStatus(raw.status),
    uptime_pct: raw.uptime_pct ?? null,
    timezone: raw.timezone,
    source_ts: now(),
  };
}

function findIncidents(root: any): NormalizedIncident[] {
  const incidents: NormalizedIncident[] = [];

  const visit = (node: any) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node && typeof node === 'object') {
      const hasKeys =
        (node.status_report_id || node.id) &&
        (node.title || node.name) &&
        node.status &&
        (node.starts_at || node.created_at || node.createdAt);

      if (hasKeys) {
        incidents.push({
          incident_id: randomUUID(),
          status_page_id: '',
          provider: ProviderType.BETTERSTACK,
          provider_incident_id: String(node.status_report_id || node.id),
          name: String(node.title || node.name || 'Incident'),
          impact: String(node.impact || node.level || 'unknown'),
          status: String(node.status || 'unknown'),
          started_at: new Date(
            node.starts_at || node.created_at || node.createdAt
          ),
          resolved_at: node.ends_at
            ? new Date(node.ends_at)
            : node.resolved_at
            ? new Date(node.resolved_at)
            : undefined,
          url: node.url || '',
        });
      }

      Object.values(node).forEach(visit);
    }
  };

  visit(root);
  return incidents;
}

export async function fetchBetterStackHistory(
  url: string
): Promise<ScrapeResult> {
  const html = await fetchHtmlWithRetry(url);
  const blobs = extractJsonFromScripts(html);

  const daily: Omit<NormalizedDailyMetric, 'status_page_id'>[] = [];
  const incidents: Omit<NormalizedIncident, 'status_page_id'>[] = [];

  for (const blob of blobs) {
    const dailyCandidates = findDailyHistoryCandidates(blob);
    for (const candidate of dailyCandidates) {
      daily.push(normalizeDaily(candidate, blob?.data?.id));
    }

    const foundIncidents = findIncidents(blob).map((incident) => ({
      ...incident,
      status_page_id: undefined as unknown as string,
    }));
    incidents.push(...foundIncidents);
  }

  return { daily, incidents };
}


