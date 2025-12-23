import { ProviderType, ScrapeResult } from '../types';
import { fetchAtlassianHistory } from './atlassian';
import { fetchBetterStackHistory } from './betterstack';

type ScraperFn = (url: string) => Promise<ScrapeResult>;

const scraperMap: Record<ProviderType, ScraperFn | null> = {
  [ProviderType.ATLASSIAN]: fetchAtlassianHistory,
  [ProviderType.BETTERSTACK]: fetchBetterStackHistory,
  [ProviderType.UNKNOWN]: null,
};

export function getScraper(provider: ProviderType): ScraperFn | null {
  return scraperMap[provider] ?? null;
}

// Re-export metadata functions for direct use
export { fetchAtlassianMetadata, fetchAtlassianHistoryJson } from './atlassian-metadata';


