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
  extractUptimeData,
  fetchHtmlWithRetry,
  findDailyHistoryCandidates,
  toDateOnly,
} from './utils';

const mapStatus = (status?: string): UnifiedStatus => {
  switch (status?.toLowerCase()) {
    case 'none':
    case 'operational':
      return UnifiedStatus.OPERATIONAL;
    case 'minor':
    case 'degraded_performance':
    case 'degraded':
      return UnifiedStatus.DEGRADED_PERFORMANCE;
    case 'major':
    case 'partial_outage':
    case 'partial':
      return UnifiedStatus.PARTIAL_OUTAGE;
    case 'critical':
    case 'major_outage':
    case 'full_outage':
    case 'outage':
      return UnifiedStatus.MAJOR_OUTAGE;
    case 'maintenance':
    case 'under_maintenance':
      return UnifiedStatus.MAINTENANCE;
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
    provider: ProviderType.ATLASSIAN,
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
        (node.incident_id || node.id || node.incident_identifier) &&
        (node.name || node.title) &&
        node.status &&
        (node.started_at || node.created_at || node.createdAt || node.startedAt);

      if (hasKeys) {
        incidents.push({
          incident_id: randomUUID(),
          status_page_id: '', // to be filled by caller
          provider: ProviderType.ATLASSIAN,
          provider_incident_id:
            String(node.incident_id || node.id || node.incident_identifier),
          name: String(node.name || node.title),
          impact: String(node.impact || node.level || 'unknown'),
          status: String(node.status || 'unknown'),
          started_at: new Date(
            node.started_at || node.created_at || node.createdAt || node.startedAt
          ),
          resolved_at: node.resolved_at
            ? new Date(node.resolved_at)
            : node.resolvedAt
            ? new Date(node.resolvedAt)
            : undefined,
          url: node.url || node.shortlink || node.permalink || '',
        });
      }

      Object.values(node).forEach(visit);
    }
  };

  visit(root);
  return incidents;
}

export async function fetchAtlassianHistory(url: string): Promise<ScrapeResult> {
  const html = await fetchHtmlWithRetry(url);
  const blobs = extractJsonFromScripts(html);

  const daily: Omit<NormalizedDailyMetric, 'status_page_id'>[] = [];
  const incidents: Omit<NormalizedIncident, 'status_page_id'>[] = [];

  // Direct extraction for uptimeData when present as inline JS (using Cheerio + brace balancing)
  const uptimeData = extractUptimeData(html);
  if (uptimeData && typeof uptimeData === 'object') {
    blobs.push({ uptimeData });
  }

  // Extract timezone from page data
  let timezone: string | undefined;
  for (const blob of blobs) {
    if (blob && typeof blob === 'object') {
      const tz = blob.page_status?.page?.time_zone || blob.page?.time_zone;
      if (tz) {
        timezone = tz;
        break;
      }
    }
  }

  const fromUptimeData = (uptimeData: any, tz?: string) => {
    if (!uptimeData || typeof uptimeData !== 'object') return;
    const entries = Object.entries(uptimeData);
    for (const [code, value] of entries) {
      const comp: any = value;
      if (!comp?.days || !Array.isArray(comp.days)) continue;
      const componentName = comp.component?.name || 'Unknown Component';
      for (const day of comp.days) {
        // Atlassian surfaces outages in seconds
        const outages = day?.outages || {};
        const major = outages.m || 0;
        const partial = outages.p || 0;
        const totalOutageSeconds = major + partial;
        const daySeconds = 86400;
        const uptimePct =
          totalOutageSeconds > 0
            ? Math.max(
                0,
                Math.min(
                  100,
                  Math.round(((daySeconds - totalOutageSeconds) / daySeconds) * 100 * 100) /
                    100
                )
              )
            : 100.0;
        let status = UnifiedStatus.OPERATIONAL;
        if (major) status = UnifiedStatus.MAJOR_OUTAGE;
        else if (partial) status = UnifiedStatus.PARTIAL_OUTAGE;
        daily.push({
          provider: ProviderType.ATLASSIAN,
          component_id: String(code),
          component_name: String(componentName),
          date: toDateOnly(day.date),
          status,
          uptime_pct: uptimePct,
          timezone: tz,
          source_ts: now(),
        });
      }
    }
  };

  for (const blob of blobs) {
    // uptimeData presence (per-component 90-day bars)
    if (blob && typeof blob === 'object') {
      if (blob.uptimeData && typeof blob.uptimeData === 'object') {
        fromUptimeData(blob.uptimeData, timezone);
      } else {
        // Some sites have uptimeData at root (already the object)
        const values = Object.values(blob || {});
        const looksLikeUptimeData = values.some(
          (v: any) => v && typeof v === 'object' && Array.isArray(v.days)
        );
        if (looksLikeUptimeData) {
          fromUptimeData(blob, timezone);
        }
      }
    }

    const dailyCandidates = findDailyHistoryCandidates(blob);
    for (const candidate of dailyCandidates) {
      daily.push(normalizeDaily(candidate, blob?.page?.id));
    }

    const foundIncidents = findIncidents(blob).map((incident) => ({
      ...incident,
      status_page_id: undefined as unknown as string, // filled later
    }));

    incidents.push(...foundIncidents);
  }

  return { daily, incidents };
}
