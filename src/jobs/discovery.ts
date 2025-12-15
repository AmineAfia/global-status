import { db } from '../db';
import { statusPages } from '../db/schema';
import { eq, isNull, or } from 'drizzle-orm';
import { BetterStackProvider } from '../lib/providers/betterstack';
import { AtlassianProvider } from '../lib/providers/atlassian';
import { ProviderType } from '../lib/types';
import { deriveLandingPageUrl } from '../lib/providers/base';

const providers = [
  new BetterStackProvider(),
  new AtlassianProvider(),
];

export async function runDiscoveryJob() {
  console.log('Starting Discovery Job...');
  
  // Find pages with unknown provider OR last discovery > 24h ago (optional re-discovery)
  // For now, focus on 'unknown' or explicitly null
  const pagesToDiscover = await db
    .select()
    .from(statusPages)
    .where(
      or(
        eq(statusPages.provider, ProviderType.UNKNOWN),
        isNull(statusPages.provider),
        isNull(statusPages.landingPageUrl),
        isNull(statusPages.apiBaseUrl),
      )
    );

  console.log(`Found ${pagesToDiscover.length} pages to discover.`);

  for (const page of pagesToDiscover) {
    console.log(`Discovering ${page.url}...`);
    let detectedProvider = ProviderType.UNKNOWN;
    let apiBaseUrl = null;
    let landingPageUrl = null;

    // If the provider is already known, we can derive landing/API URLs without network calls.
    const existingProvider = page.provider as ProviderType;
    const knownProvider =
      existingProvider && existingProvider !== ProviderType.UNKNOWN
        ? providers.find((p) => p.providerType === existingProvider)
        : undefined;

    if (knownProvider) {
      detectedProvider = knownProvider.providerType;
      landingPageUrl = deriveLandingPageUrl(page.url, detectedProvider);
      // @ts-ignore - concrete providers implement getApiUrl
      if (typeof knownProvider['getApiUrl'] === 'function') {
        // @ts-ignore
        apiBaseUrl = knownProvider.getApiUrl(landingPageUrl);
      }
    } else {
    for (const provider of providers) {
      const isMatch = await provider.detect(page.url);
      if (isMatch) {
        detectedProvider = provider.providerType;
        landingPageUrl = deriveLandingPageUrl(page.url, detectedProvider);
        // We instantiate provider again or just cast to access specific methods if needed, 
        // but here we know the concrete type has getApiUrl
        // @ts-ignore - we know these classes have getApiUrl but it's not in BaseProvider abstract strictly (it is now implied)
        if (typeof provider['getApiUrl'] === 'function') {
             // @ts-ignore
            apiBaseUrl = provider.getApiUrl(landingPageUrl);
        }
        break;
      }
    }
    }

    if (detectedProvider !== ProviderType.UNKNOWN) {
      console.log(`  -> Detected ${detectedProvider}`);
      await db.update(statusPages)
        .set({
          provider: detectedProvider,
          apiBaseUrl: apiBaseUrl,
          landingPageUrl: landingPageUrl,
          lastDiscoveryAt: new Date(),
        })
        .where(eq(statusPages.id, page.id));
    } else {
      console.log(`  -> Could not detect provider.`);
      await db.update(statusPages)
        .set({
          lastDiscoveryAt: new Date(),
          // Keep as unknown
        })
        .where(eq(statusPages.id, page.id));
    }
  }
  console.log('Discovery Job Completed.');
}

