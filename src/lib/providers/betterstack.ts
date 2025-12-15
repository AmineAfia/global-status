import { BaseProvider } from './base';
import { FetchResult, ProviderType, UnifiedStatus } from '../types';
import { randomUUID } from 'crypto';

export class BetterStackProvider extends BaseProvider {
  providerType = ProviderType.BETTERSTACK;

  async detect(url: string): Promise<boolean> {
    try {
      const apiUrl = this.getApiUrl(url);
      const data = await this.fetchJson(apiUrl);
      return data?.data?.type === 'status_page' && !!data?.data?.attributes?.aggregate_state;
    } catch (e) {
      return false;
    }
  }

  getApiUrl(baseUrl: string): string {
    const cleaned = baseUrl.replace(/\/$/, '');
    return cleaned.endsWith('/index.json') ? cleaned : `${cleaned}/index.json`;
  }

  async fetchSnapshot(url: string): Promise<FetchResult> {
    const apiUrl = this.getApiUrl(url);
    const raw = await this.fetchJson(apiUrl);
    const now = new Date();

    // Map aggregate status
    const rawStatus = raw.data.attributes.aggregate_state;
    const aggregateStatus = this.mapStatus(rawStatus);

    // Map components
    const components = (raw.included || [])
      .filter((item: any) => item.type === 'status_page_resource')
      .map((item: any) => ({
        component_id: String(item.id),
        component_name: item.attributes.public_name || 'Unknown Component',
        component_status_raw: item.attributes.status || 'unknown',
        component_status: this.mapStatus(item.attributes.status),
        provider_daily_availability: item.attributes.availability,
        provider: this.providerType,
      }));

    // Map incidents
    const incidents = (raw.included || [])
      .filter((item: any) => item.type === 'status_report' && item.attributes.status !== 'resolved')
      .map((item: any) => ({
        incident_id: randomUUID(),
        provider_incident_id: String(item.id),
        name: item.attributes.title || 'Incident',
        impact: 'unknown',
        status: item.attributes.status || 'unknown',
        started_at: new Date(item.attributes.starts_at || item.attributes.created_at),
        resolved_at: item.attributes.ends_at ? new Date(item.attributes.ends_at) : undefined,
        url: '', // Better Stack index.json might not have direct link in attributes easily, defaulting to empty string to satisfy Schema
        provider: this.providerType,
      }));

    return {
      snapshot: {
        snapshot_ts: now,
        provider: this.providerType,
        provider_page_id: String(raw.data.id),
        aggregate_status: aggregateStatus,
        aggregate_status_raw: rawStatus || 'unknown',
        timezone: raw.data.attributes.timezone,
      },
      components,
      incidents,
    };
  }

  private mapStatus(status: string): UnifiedStatus {
    switch (status?.toLowerCase()) {
      case 'operational':
        return UnifiedStatus.OPERATIONAL;
      case 'maintenance':
        return UnifiedStatus.MAINTENANCE;
      case 'degraded':
        return UnifiedStatus.DEGRADED_PERFORMANCE;
      case 'outage':
        return UnifiedStatus.MAJOR_OUTAGE;
      default:
        if (status?.includes('partial')) return UnifiedStatus.PARTIAL_OUTAGE;
        if (status?.includes('major')) return UnifiedStatus.MAJOR_OUTAGE;
        return UnifiedStatus.UNKNOWN;
    }
  }
}
