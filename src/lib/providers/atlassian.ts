import { BaseProvider } from './base';
import { FetchResult, ProviderType, UnifiedStatus, AtlassianHistoryJson } from '../types';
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
    if (baseUrl.includes('/api/v2')) return `${baseUrl.replace(/\/$/, '')}/summary.json`;
    return `${baseUrl.replace(/\/$/, '')}/api/v2/summary.json`;
  }

  /**
   * Get the history.json URL for fetching metadata and incident history cards
   */
  getHistoryJsonUrl(baseUrl: string): string {
    return `${baseUrl.replace(/\/$/, '')}/history.json`;
  }

  /**
   * Fetch history.json for metadata extraction
   * This endpoint provides rich page metadata, component info, and incident cards
   */
  async fetchHistoryJson(url: string): Promise<AtlassianHistoryJson> {
    const historyUrl = this.getHistoryJsonUrl(url);
    return this.fetchJson(historyUrl) as Promise<AtlassianHistoryJson>;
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
