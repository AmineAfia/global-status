import {
  AtlassianHistoryJson,
  ComponentMetadata,
  HistoryMetadataResult,
  IncidentHistoryCard,
  ProviderType,
  StatusPageMetadata,
} from '../types';
import { AtlassianProvider } from '../providers/atlassian';

const provider = new AtlassianProvider();

/**
 * Month name to number mapping (1-indexed)
 */
const MONTH_MAP: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

/**
 * Parse ISO date string to Date, returning null if invalid
 */
function parseIsoDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Parse a date-only string (YYYY-MM-DD) from ISO datetime or date
 */
function toDateOnlyString(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Best-effort parse of timestamp_raw from history.json incident cards.
 * Format examples:
 *   "Dec 5, 01:00 UTC"
 *   "Dec 5, 10:47 - 11:27 UTC"  
 *   "Dec 1, 22:09 - Dec 2, 00:15 UTC"
 *   "Nov 4, 22:09 - Nov 5, 17:41 UTC"
 * 
 * Returns {started_at, resolved_at} as Date or null
 */
function parseTimestampRaw(
  timestampRaw: string,
  year: number
): { started_at: Date | null; resolved_at: Date | null } {
  // Remove HTML tags like <var data-var='date'>5</var>
  const cleaned = timestampRaw.replace(/<[^>]+>/g, '');
  
  // Check if there's a range (contains ' - ')
  const rangeMatch = cleaned.match(/^(.+?)\s*-\s*(.+)$/);
  
  if (rangeMatch) {
    const startPart = rangeMatch[1].trim();
    const endPart = rangeMatch[2].trim();
    
    const started_at = parseTimestampPart(startPart, year);
    const resolved_at = parseTimestampPart(endPart, year, started_at);
    
    return { started_at, resolved_at };
  } else {
    // Single timestamp (no resolution time)
    const started_at = parseTimestampPart(cleaned.replace(/\s*UTC\s*$/i, '').trim(), year);
    return { started_at, resolved_at: null };
  }
}

/**
 * Parse a single timestamp part like "Dec 5, 01:00" or "01:00" (time only)
 */
function parseTimestampPart(part: string, year: number, referenceDate?: Date | null): Date | null {
  // Remove trailing timezone indicator
  const cleaned = part.replace(/\s*UTC\s*$/i, '').trim();
  
  // Pattern: "Mon DD, HH:MM" (e.g., "Dec 5, 01:00")
  const fullMatch = cleaned.match(/^([A-Za-z]+)\s+(\d+),?\s+(\d{1,2}):(\d{2})$/);
  if (fullMatch) {
    const monthName = fullMatch[1].toLowerCase();
    const day = parseInt(fullMatch[2], 10);
    const hour = parseInt(fullMatch[3], 10);
    const minute = parseInt(fullMatch[4], 10);
    
    const monthNum = MONTH_MAP[monthName];
    if (monthNum) {
      const d = new Date(Date.UTC(year, monthNum - 1, day, hour, minute, 0, 0));
      return isNaN(d.getTime()) ? null : d;
    }
    return null;
  }
  
  // Pattern: "HH:MM" only (time, use reference date)
  const timeOnlyMatch = cleaned.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnlyMatch && referenceDate) {
    const hour = parseInt(timeOnlyMatch[1], 10);
    const minute = parseInt(timeOnlyMatch[2], 10);
    const d = new Date(referenceDate);
    d.setUTCHours(hour, minute, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  
  return null;
}

/**
 * Parse page metadata from history.json page_status.page
 */
function parsePageMetadata(
  historyJson: AtlassianHistoryJson,
  baseUrl: string
): Omit<StatusPageMetadata, 'status_page_id'> | undefined {
  const page = historyJson.page_status?.page;
  if (!page) return undefined;

  return {
    provider: ProviderType.ATLASSIAN,
    provider_page_id: page.id,
    page_name: page.name,
    url: page.url || baseUrl,
    domain: page.domain || null,
    subdomain: page.subdomain || null,
    time_zone: page.time_zone || null,
    headline: page.headline || null,
    support_url: page.support_url || null,
    source_created_at: parseIsoDate(page.created_at),
    source_updated_at: parseIsoDate(page.updated_at),
    raw: JSON.stringify(page),
  };
}

/**
 * Parse component metadata from history.json components[]
 */
function parseComponentMetadata(
  historyJson: AtlassianHistoryJson
): Omit<ComponentMetadata, 'status_page_id'>[] {
  const components = historyJson.components || [];
  const providerPageId = historyJson.page_status?.page?.id || '';

  return components.map((comp) => ({
    provider: ProviderType.ATLASSIAN,
    provider_page_id: providerPageId,
    component_id: comp.id,
    component_name: comp.name,
    group_id: comp.group_id || null,
    is_group: comp.group === true,
    position: comp.position ?? null,
    start_date: toDateOnlyString(comp.start_date),
    showcase: comp.showcase ?? null,
    only_show_if_degraded: comp.only_show_if_degraded ?? null,
    source_created_at: parseIsoDate(comp.created_at),
    source_updated_at: parseIsoDate(comp.updated_at),
    raw: JSON.stringify(comp),
  }));
}

/**
 * Parse incident history cards from history.json months[].incidents[]
 */
function parseIncidentCards(
  historyJson: AtlassianHistoryJson
): Omit<IncidentHistoryCard, 'status_page_id'>[] {
  const months = historyJson.months || [];
  const cards: Omit<IncidentHistoryCard, 'status_page_id'>[] = [];

  for (const month of months) {
    const monthNum = MONTH_MAP[month.name.toLowerCase()] || 0;
    const year = month.year;

    for (const incident of month.incidents || []) {
      const { started_at, resolved_at } = parseTimestampRaw(incident.timestamp, year);

      cards.push({
        provider: ProviderType.ATLASSIAN,
        provider_incident_id: incident.code,
        name: incident.name,
        impact: incident.impact,
        timestamp_raw: incident.timestamp,
        message: incident.message,
        month: monthNum,
        year,
        started_at,
        resolved_at,
        raw: JSON.stringify(incident),
      });
    }
  }

  return cards;
}

/**
 * Fetch and parse history.json metadata for an Atlassian status page
 */
export async function fetchAtlassianMetadata(
  url: string
): Promise<HistoryMetadataResult> {
  const historyJson = await provider.fetchHistoryJson(url);

  const pageMetadata = parsePageMetadata(historyJson, url);
  const componentMetadata = parseComponentMetadata(historyJson);
  const incidentCards = parseIncidentCards(historyJson);

  return {
    pageMetadata,
    componentMetadata,
    incidentCards,
  };
}

/**
 * Fetch raw history.json data (for use by history-scraper)
 */
export async function fetchAtlassianHistoryJson(
  url: string
): Promise<AtlassianHistoryJson> {
  return provider.fetchHistoryJson(url);
}
