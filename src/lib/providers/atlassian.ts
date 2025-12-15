import { BaseProvider } from './base';
import { FetchResult, ProviderType, UnifiedStatus } from '../types';
import { randomUUID } from 'crypto';

export class AtlassianProvider extends BaseProvider {
  providerType = ProviderType.ATLASSIAN;

  async detect(url: string): Promise<boolean> {
    try {
      const apiUrl = this.getApiUrl(url);
      const data = await this.fetchJson(apiUrl);
      return !!data?.page && !!data?.status;
    } catch (e) {
      return false;
    }
  }

  getApiUrl(baseUrl: string): string {
    const cleaned = baseUrl.replace(/\/$/, '');

    // Idempotency: if the full endpoint is already provided, keep it
    if (cleaned.endsWith('/summary.json')) return cleaned;

    // If user passed any "/api/v2/..." URL, normalize to "/api/v2/summary.json"
    const apiV2Normalized = cleaned.replace(/\/api\/v2(?:\/.*)?$/, '/api/v2');
    if (apiV2Normalized.includes('/api/v2')) return `${apiV2Normalized}/summary.json`;

    // Otherwise assume landing page URL
    return `${cleaned}/api/v2/summary.json`;
  }

  async fetchSnapshot(url: string): Promise<FetchResult> {
    const apiUrl = this.getApiUrl(url);
    const raw = await this.fetchJson(apiUrl);
    const now = new Date();

    // Map aggregate status
    const rawStatus = raw.status.indicator;
    const aggregateStatus = this.mapStatus(rawStatus);

    // Map components
    const components = (raw.components || []).map((comp: any) => ({
      component_id: String(comp.id),
      component_name: comp.name || 'Unknown Component',
      component_group_name: comp.group_id ? 'Group ' + comp.group_id : undefined,
      component_status_raw: comp.status || 'unknown',
      component_status: this.mapStatus(comp.status),
      provider_daily_availability: null, // Not available in summary
      provider: this.providerType,
    }));

    // Map incidents
    const incidents = (raw.incidents || []).map((inc: any) => ({
      incident_id: randomUUID(),
      provider_incident_id: String(inc.id),
      name: inc.name || 'Incident',
      impact: inc.impact || 'unknown',
      status: inc.status || 'unknown',
      started_at: new Date(inc.started_at || inc.created_at),
      resolved_at: inc.resolved_at ? new Date(inc.resolved_at) : undefined,
      url: inc.shortlink || '',
      provider: this.providerType,
    }));

    return {
      snapshot: {
        snapshot_ts: now,
        provider: this.providerType,
        provider_page_id: String(raw.page.id),
        aggregate_status: aggregateStatus,
        aggregate_status_raw: rawStatus || 'unknown',
        timezone: raw.page.time_zone,
      },
      components,
      incidents,
    };
  }

  private mapStatus(status: string): UnifiedStatus {
    switch (status?.toLowerCase()) {
      case 'none':
      case 'operational':
        return UnifiedStatus.OPERATIONAL;
      case 'minor':
      case 'degraded_performance':
        return UnifiedStatus.DEGRADED_PERFORMANCE;
      case 'major':
      case 'partial_outage':
        return UnifiedStatus.PARTIAL_OUTAGE;
      case 'critical':
      case 'major_outage':
        return UnifiedStatus.MAJOR_OUTAGE;
      case 'maintenance':
      case 'under_maintenance':
        return UnifiedStatus.MAINTENANCE;
      default:
        return UnifiedStatus.UNKNOWN;
    }
  }
}
