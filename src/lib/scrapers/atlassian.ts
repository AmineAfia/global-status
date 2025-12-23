import { randomUUID } from 'crypto';
import {
  NormalizedDailyMetric,
  NormalizedIncident,
  ProviderType,
  ScrapeResult,
  UnifiedStatus,
  AtlassianHistoryJson,
} from '../types';
import {
  extractJsonFromScripts,
  extractUptimeData,
  fetchHtmlWithRetry,
  findDailyHistoryCandidates,
  toDateOnly,
} from './utils';
import { fetchAtlassianHistoryJson } from './atlassian-metadata';
import { config } from '../../config';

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

/**
 * Month name to number mapping (1-indexed) for history.json parsing
 */
const MONTH_MAP: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

/**
 * Extract incidents from history.json format
 * This provides better data than HTML scraping for incident history
 */
function extractIncidentsFromHistoryJson(
  historyJson: AtlassianHistoryJson
): Omit<NormalizedIncident, 'status_page_id'>[] {
  const incidents: Omit<NormalizedIncident, 'status_page_id'>[] = [];
  const months = historyJson.months || [];

  for (const month of months) {
    const monthNum = MONTH_MAP[month.name.toLowerCase()] || 1;
    const year = month.year;

    for (const card of month.incidents || []) {
      // Parse timestamp_raw to get started_at
      // Format: "Dec 5, 01:00 UTC" or "Dec 5, 10:47 - 11:27 UTC"
      const started_at = parseCardTimestamp(card.timestamp, year, monthNum);
      const resolved_at = parseCardResolvedAt(card.timestamp, year, monthNum, started_at);

      // Map impact to status - history.json cards don't have a "status" field
      // The impact reflects severity; resolved cards typically have resolved timestamps
      const status = resolved_at ? 'resolved' : 'investigating';

      incidents.push({
        incident_id: randomUUID(),
        provider: ProviderType.ATLASSIAN,
        provider_incident_id: card.code,
        name: card.name,
        impact: card.impact,
        status,
        started_at: started_at || now(),
        resolved_at: resolved_at || undefined,
        url: '', // Not available in history.json cards
      });
    }
  }

  return incidents;
}

/**
 * Parse start timestamp from history.json card timestamp field
 */
function parseCardTimestamp(timestamp: string, year: number, defaultMonth: number): Date | null {
  // Remove HTML tags like <var data-var='date'>5</var>
  const cleaned = timestamp.replace(/<[^>]+>/g, '');
  
  // Extract the start part (before any " - ")
  const parts = cleaned.split(/\s*-\s*/);
  const startPart = parts[0].trim();
  
  // Pattern: "Mon DD, HH:MM" (e.g., "Dec 5, 01:00")
  const match = startPart.match(/^([A-Za-z]+)\s+(\d+),?\s+(\d{1,2}):(\d{2})/);
  if (match) {
    const monthName = match[1].toLowerCase();
    const day = parseInt(match[2], 10);
    const hour = parseInt(match[3], 10);
    const minute = parseInt(match[4], 10);
    
    const monthNum = MONTH_MAP[monthName] || defaultMonth;
    const d = new Date(Date.UTC(year, monthNum - 1, day, hour, minute, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }
  
  return null;
}

/**
 * Parse resolved timestamp from history.json card timestamp field (if range exists)
 */
function parseCardResolvedAt(
  timestamp: string, 
  year: number, 
  defaultMonth: number,
  startedAt: Date | null
): Date | null {
  // Remove HTML tags
  const cleaned = timestamp.replace(/<[^>]+>/g, '');
  
  // Check for range pattern
  const parts = cleaned.split(/\s*-\s*/);
  if (parts.length < 2) return null;
  
  const endPart = parts[parts.length - 1].replace(/\s*UTC\s*$/i, '').trim();
  
  // Pattern with date: "Dec 2, 00:15"
  const fullMatch = endPart.match(/^([A-Za-z]+)\s+(\d+),?\s+(\d{1,2}):(\d{2})/);
  if (fullMatch) {
    const monthName = fullMatch[1].toLowerCase();
    const day = parseInt(fullMatch[2], 10);
    const hour = parseInt(fullMatch[3], 10);
    const minute = parseInt(fullMatch[4], 10);
    
    const monthNum = MONTH_MAP[monthName] || defaultMonth;
    const d = new Date(Date.UTC(year, monthNum - 1, day, hour, minute, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }
  
  // Pattern time only: "11:27"
  const timeMatch = endPart.match(/^(\d{1,2}):(\d{2})$/);
  if (timeMatch && startedAt) {
    const hour = parseInt(timeMatch[1], 10);
    const minute = parseInt(timeMatch[2], 10);
    const d = new Date(startedAt);
    d.setUTCHours(hour, minute, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  
  return null;
}

/**
 * Fetch Atlassian history using history.json API when enabled,
 * falling back to HTML scraping for uptime data (which isn't in history.json)
 */
export async function fetchAtlassianHistory(url: string): Promise<ScrapeResult> {
  const daily: Omit<NormalizedDailyMetric, 'status_page_id'>[] = [];
  let incidents: Omit<NormalizedIncident, 'status_page_id'>[] = [];
  let timezone: string | undefined;

  // Try to use history.json for incidents when feature flag is enabled
  if (config.ATLASSIAN_HISTORY_METADATA_ENABLED) {
    try {
      const historyJson = await fetchAtlassianHistoryJson(url);
      
      // Extract timezone from history.json
      timezone = historyJson.page_status?.page?.time_zone;
      
      // Extract incidents from history.json (better than HTML scraping)
      incidents = extractIncidentsFromHistoryJson(historyJson);
      
      console.log(`[Atlassian] Extracted ${incidents.length} incidents from history.json for ${url}`);
    } catch (error) {
      console.warn(`[Atlassian] Failed to fetch history.json for ${url}, will fall back to HTML scraping:`, error);
    }
  }

  // Always fetch HTML for uptime data (history.json doesn't contain uptime bars)
  // Also use as fallback for incidents if history.json failed
  const html = await fetchHtmlWithRetry(url);
  const blobs = extractJsonFromScripts(html);

  // Direct extraction for uptimeData when present as inline JS (using Cheerio + brace balancing)
  const uptimeData = extractUptimeData(html);
  if (uptimeData && typeof uptimeData === 'object') {
    blobs.push({ uptimeData });
  }

  // Extract timezone from page data (fallback if not from history.json)
  if (!timezone) {
    for (const blob of blobs) {
      if (blob && typeof blob === 'object') {
        const tz = blob.page_status?.page?.time_zone || blob.page?.time_zone;
        if (tz) {
          timezone = tz;
          break;
        }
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

    // Only extract incidents from HTML if we didn't get them from history.json
    if (incidents.length === 0) {
      const foundIncidents = findIncidents(blob).map((incident) => ({
        ...incident,
        status_page_id: undefined as unknown as string, // filled later
      }));
      incidents.push(...foundIncidents);
    }
  }

  return { daily, incidents, timezone };
}
