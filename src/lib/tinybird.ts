import { config } from '../config';

interface TinybirdResponse {
  success: boolean;
  message?: string;
  error?: string;
  quarantined_rows?: number;
}

export class TinybirdClient {
  private baseUrl: string;
  private token: string;

  constructor() {
    this.baseUrl = config.TINYBIRD_HOST;
    this.token = config.TINYBIRD_TOKEN;
  }

  /**
   * Send a single record to a specific Tinybird table
   */
  private async sendSingleRecord(
    datasourceName: string,
    record: any
  ): Promise<TinybirdResponse> {
    try {
      const url = `${this.baseUrl}/v0/events?name=${datasourceName}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(record),
      });

      if (!response.ok) {
        const text = await response.text();
        return {
          success: false,
          error: `Tinybird API error: ${response.status} - ${text}`,
        };
      }

      const responseText = await response.text();
      if (!responseText.trim()) {
        return { success: true, message: 'Success (empty response)' };
      }

      let result: any;
      try {
        result = JSON.parse(responseText);
      } catch (e) {
        return { success: true, message: 'Success (non-JSON response)' };
      }

      if (result?.quarantined_rows && result.quarantined_rows > 0) {
        console.warn(
          `⚠️ [Tinybird] ${result.quarantined_rows} rows quarantined for ${datasourceName}. Record:`,
          JSON.stringify(record).slice(0, 200) + '...'
        );
        return {
            success: true, // Technically the request succeeded, but data was quarantined
            quarantined_rows: result.quarantined_rows, 
            message: 'Request succeeded but data quarantined'
        };
      }

      return { success: true, message: 'Success' };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Unknown error',
      };
    }
  }

  /**
   * Send a batch of records to a specific Tinybird table using NDJSON format
   */
  private async sendBatch(
    datasourceName: string,
    events: any[]
  ): Promise<TinybirdResponse> {
    try {
      const url = `${this.baseUrl}/v0/events?name=${datasourceName}`;
      const ndjson = events.map((e) => JSON.stringify(e)).join('\n');

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/x-ndjson',
        },
        body: ndjson,
      });

      if (!response.ok) {
        const text = await response.text();
        return {
          success: false,
          error: `Tinybird API error: ${response.status} - ${text}`,
        };
      }

      const responseText = await response.text();
      if (!responseText.trim()) {
        return { success: true, message: 'Batch success (empty response)' };
      }

      let result: any;
      try {
        result = JSON.parse(responseText);
      } catch (e) {
        return { success: true, message: 'Batch success (non-JSON response)' };
      }

      if (result?.quarantined_rows && result.quarantined_rows > 0) {
        console.warn(
          `⚠️ [Tinybird] ${result.quarantined_rows} rows quarantined for ${datasourceName}.`
        );
         return {
            success: true, 
            quarantined_rows: result.quarantined_rows,
            message: 'Request succeeded but data quarantined'
        };
      }

      return { success: true, message: 'Batch success' };
    } catch (error: any) {
      return {
        success: false,
        error: error.message || 'Unknown error',
      };
    }
  }

  /**
   * Ingest data to Tinybird (Batch first, Fallback to Single)
   */
  async ingest(datasourceName: string, events: any[]): Promise<void> {
    if (events.length === 0) return;

    // Attempt Batch
    const batchResult = await this.sendBatch(datasourceName, events);
    
    // If batch succeeded and NO quarantine, we are done
    if (batchResult.success && !batchResult.quarantined_rows) {
      return;
    }

    // If batch failed OR (optional strategy) if batch had quarantine, 
    // we might want to retry individually to see which ones pass? 
    // Usually quarantine in batch means those specific rows failed but others might have passed if it returns 200.
    // Tinybird batch response returns "successful_rows" and "quarantined_rows".
    // If 200 OK, valid rows ARE ingested. So we don't need to re-send everything.
    // BUT if the network request failed (batchResult.success === false), we should retry individually.
    
    if (batchResult.success) {
        // Batch request succeeded (200 OK), but maybe some rows were quarantined.
        // We don't retry ingestion for quarantined rows because they are invalid schema-wise 
        // and will fail individually too.
        if (batchResult.quarantined_rows) {
            console.warn(`[Tinybird] ${datasourceName}: ${batchResult.quarantined_rows} rows quarantined. Check Tinybird logs.`);
        }
        return;
    }

    // Fallback: Network/Server error on batch -> Retry individually
    console.warn(
      `[Tinybird] Batch failed for ${datasourceName}, falling back to individual records. Error: ${batchResult.error}`
    );

    const errors: string[] = [];
    for (let i = 0; i < events.length; i++) {
      const result = await this.sendSingleRecord(datasourceName, events[i]);
      if (!result.success) {
        errors.push(`Record ${i}: ${result.error}`);
      }
    }

    if (errors.length > 0) {
      throw new Error(
        `Tinybird ingestion fallback failed for ${errors.length}/${events.length} records. Sample: ${errors[0]}`
      );
    }
  }
}

export const tinybird = new TinybirdClient();
