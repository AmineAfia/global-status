import { db } from '../db';
import { statusPages } from '../db/schema';
import { eq, isNull, or, lt } from 'drizzle-orm';
import { BetterStackProvider } from '../lib/providers/betterstack';
import { AtlassianProvider } from '../lib/providers/atlassian';
import { ProviderType } from '../lib/types';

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
        isNull(statusPages.provider)
      )
    );

  console.log(`Found ${pagesToDiscover.length} pages to discover.`);

  for (const page of pagesToDiscover) {
    console.log(`Discovering ${page.url}...`);
    let detectedProvider = ProviderType.UNKNOWN;
    let apiBaseUrl = null;

    for (const provider of providers) {
      const isMatch = await provider.detect(page.url);
      if (isMatch) {
        detectedProvider = provider.providerType;
        // We instantiate provider again or just cast to access specific methods if needed, 
        // but here we know the concrete type has getApiUrl
        // @ts-ignore - we know these classes have getApiUrl but it's not in BaseProvider abstract strictly (it is now implied)
        if (typeof provider['getApiUrl'] === 'function') {
             // @ts-ignore
            apiBaseUrl = provider.getApiUrl(page.url);
        }
        break;
      }
    }

    if (detectedProvider !== ProviderType.UNKNOWN) {
      console.log(`  -> Detected ${detectedProvider}`);
      await db.update(statusPages)
        .set({
          provider: detectedProvider,
          apiBaseUrl: apiBaseUrl,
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

