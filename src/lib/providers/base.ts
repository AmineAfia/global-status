import { FetchResult, ProviderType } from '../types';

export abstract class BaseProvider {
  abstract providerType: ProviderType;

  abstract detect(url: string): Promise<boolean>;
  abstract fetchSnapshot(url: string): Promise<FetchResult>;

  protected async fetchJson(url: string): Promise<any> {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'GlobalStatusCollector/1.0',
      },
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
    }
    return response.json();
  }
}

