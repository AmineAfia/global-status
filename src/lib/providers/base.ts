import { FetchResult, ProviderType } from '../types';

/**
 * Derive the human-facing landing page URL for a status page.
 *
 * Accepts either a landing URL or a provider API endpoint URL and returns the
 * landing page URL without query/hash and without provider API suffixes.
 */
export function deriveLandingPageUrl(
  url: string,
  provider?: ProviderType
): string {
  try {
    const u = new URL(url);
    u.hash = '';
    u.search = '';

    let pathname = u.pathname || '/';

    const applyAtlassian = () => {
      // Strip "/api/v2", "/api/v2/", or "/api/v2/<anything...>" suffix
      pathname = pathname.replace(/\/api\/v2(?:\/.*)?$/, '');
    };
    const applyBetterStack = () => {
      // Strip "/index.json" suffix
      pathname = pathname.replace(/\/index\.json$/, '');
    };

    if (provider === ProviderType.ATLASSIAN) applyAtlassian();
    else if (provider === ProviderType.BETTERSTACK) applyBetterStack();
    else {
      // Heuristics when provider isn't known yet
      if (pathname.endsWith('/index.json')) applyBetterStack();
      if (pathname.includes('/api/v2')) applyAtlassian();
    }

    // Normalize path + final string form
    pathname = pathname.replace(/\/+$/, '');
    u.pathname = pathname.length ? pathname : '/';

    // Special-case root: return origin only (no trailing slash)
    if (u.pathname === '/') return u.origin;
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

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

