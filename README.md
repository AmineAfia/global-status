# Global Status Backend

This repository contains the backend code for a tool designed to access and normalize the status of various SaaS, Cloud, or API products. The backend scrapes status data from target product status pages, normalizes it, and stores it in ClickHouse via the Tinybird API.

## Architecture

The system consists of three main components:

1.  **Discovery Job**: Resolves each configured status page URL to a specific provider (Better Stack or Atlassian) and persists provider-specific metadata.
2.  **Collector Job**: A scheduled (hourly) process that reads active status pages, fetches data from the provider APIs, normalizes the data, and ships it to Tinybird/ClickHouse.
3.  **Storage Layer**:
    *   **Postgres**: Stores configuration (list of status pages, provider details).
    *   **ClickHouse (via Tinybird)**: Stores time-series snapshots of status data and incident history.

### Data Flow
`Postgres (Config)` → `Collector Job` → `Provider API (Better Stack / Atlassian)` → `Normalizer` → `Tinybird Ingestion API` → `ClickHouse`

---

## Data Schemas

### 1. Configuration Store (Postgres)

Table: `status_pages`
| Column | Type | Description |
| :--- | :--- | :--- |
| `id` | `UUID` / `BIGINT` | Primary Key. |
| `name` | `TEXT` | Human-readable name of the service (e.g., "Thirdweb"). |
| `url` | `TEXT` | The public URL of the status page (e.g., `https://status.thirdweb.com`). Unique. |
| `provider` | `TEXT` | Enum: `betterstack`, `atlassian`, `unknown`. Populated by Discovery Job. |
| `provider_page_id` | `TEXT` | The internal ID used by the provider (if applicable). |
| `api_base_url` | `TEXT` | The discovered API endpoint for the status page. |
| `is_active` | `BOOLEAN` | Flag to enable/disable collection for this page. Default: `true`. |
| `last_checked_at` | `TIMESTAMP` | When the collector last successfully processed this page. |
| `last_discovery_at` | `TIMESTAMP` | When the discovery logic last ran. |

### 2. Time-Series Store (ClickHouse via Tinybird)

These tables are conceptual contracts. The actual DDL is managed in the Tinybird repository.

#### `status_page_snapshots`
Stores the high-level status of a page at a point in time.
*   `snapshot_ts` (DateTime): Timestamp of the snapshot (truncated to hour).
*   `status_page_id` (String): FK to Postgres `status_pages.id`.
*   `provider` (String): 'betterstack' or 'atlassian'.
*   `aggregate_status` (String): Normalized status (see Normalization Rules).
*   `aggregate_status_raw` (String): Original status string from provider.
*   `timezone` (String): Timezone of the status page.
*   `ingested_at` (DateTime): When the record was processed.

#### `component_snapshots`
Stores the status of individual components (e.g., "API", "Website") per page per hour.
*   `snapshot_ts` (DateTime): Timestamp of the snapshot.
*   `status_page_id` (String): FK to Postgres `status_pages.id`.
*   `provider` (String): Provider name.
*   `component_id` (String): Provider-specific component ID.
*   `component_name` (String): Name of the component.
*   `component_group_name` (String): Group/Section name (nullable).
*   `component_status` (String): Normalized status.
*   `component_status_raw` (String): Original status string.
*   `provider_daily_availability` (Float): Daily availability percentage (0.0-1.0) if provided by source. Nullable.

#### `incidents`
Append-only log of incidents.
*   `incident_id` (String): Unique ID for the incident event.
*   `status_page_id` (String): FK to Postgres.
*   `provider` (String): Provider name.
*   `provider_incident_id` (String): ID from the provider.
*   `name` (String): Incident title.
*   `impact` (String): Normalized impact level.
*   `status` (String): Current status (Investigating, Identified, Monitoring, Resolved).
*   `started_at` (DateTime): When the incident began.
*   `resolved_at` (DateTime): When it was resolved (nullable).
*   `url` (String): Link to the incident.

---

## Provider Discovery & Detection

The **Discovery Job** determines the provider for a given URL to avoid redundant checks during collection.

### Algorithm

1.  **Better Stack Detection**:
    *   Target: `GET <url>/index.json`
    *   Criteria: Response is JSON, root contains `data.type == "status_page"`, and `attributes.aggregate_state` exists.
    *   Action: Set `provider = 'betterstack'`, `api_base_url = <url>/index.json`.

2.  **Atlassian Statuspage Detection**:
    *   Target: `GET <url>/api/v2/summary.json`
    *   Criteria: Response is JSON, root contains `page` and `status` objects.
    *   Action: Set `provider = 'atlassian'`, `api_base_url = <url>/api/v2`.

3.  **Failure**:
    *   If neither matches, set `provider = 'unknown'` and log the failure.

---

## Data Models & Normalization

We map provider-specific states to a unified enum to allow consistent querying.

### Unified Status Enum
*   `operational`
*   `degraded_performance`
*   `partial_outage`
*   `major_outage`
*   `maintenance`
*   `unknown`

### 1. Better Stack
**Raw Source**: `/index.json` (JSON:API format)
*   **Page Status**: derived from `data.attributes.aggregate_state`.
*   **Components**: Entities in `included` array where `type == "status_page_resource"`.
    *   `attributes.status` maps to Unified Enum.
    *   `attributes.public_name` -> `component_name`.
    *   `attributes.availability` -> `provider_daily_availability` (float).

**Mapping Rules**:
| Better Stack Status | Unified Status |
| :--- | :--- |
| `operational` | `operational` |
| `maintenance` | `maintenance` |
| (Implicit/Other) | Maps based on availability or impact keywords if explicit status is missing. |

### 2. Atlassian Statuspage
**Raw Source**: `/api/v2/summary.json`
*   **Page Status**: `status.indicator` + `status.description`.
*   **Components**: `components[]` array.
    *   `status` field maps to Unified Enum.
    *   `provider_daily_availability` is `null` (not provided in summary).

**Mapping Rules**:
| Atlassian Indicator/Status | Unified Status |
| :--- | :--- |
| `none` | `operational` |
| `minor` | `degraded_performance` |
| `major` | `partial_outage` |
| `critical` | `major_outage` |
| `maintenance` | `maintenance` |

---

## Runtime Behavior

### Hourly Collection Job (Cron)
The job executes the following steps every hour:

1.  **Fetch**: Query `status_pages` from Postgres where `is_active = true` and `provider != 'unknown'`.
2.  **Iterate**: For each page:
    *   Fetch data from `api_base_url`.
    *   Parse and normalize data into `Snapshot` and `Incident` objects.
    *   Handle errors (network timeouts, 404s) by logging and skipping (or recording a failure event).
3.  **Ingest**: Batch send the normalized records to Tinybird via the Events API (NDJSON format).
4.  **Update State**: Update `last_checked_at` in Postgres.

### Tinybird Integration Contract
The collector writes to specific Tinybird Data Sources (inferred from the endpoints):
*   Endpoint: `https://api.tinybird.co/v0/events` (or region specific)
*   Params: `name=status_page_snapshots`, `name=component_snapshots`, `name=incidents`
*   Format: NDJSON (Newline Delimited JSON).

---

## Configuration

The application follows 12-factor app principles. Configuration is supplied via environment variables.

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | Connection string for the Postgres database. |
| `TINYBIRD_TOKEN` | API token with write access to the Tinybird Data Sources. |
| `TINYBIRD_HOST` | Tinybird API host (e.g., `https://api.tinybird.co`). |
| `LOG_LEVEL` | Logging verbosity (`debug`, `info`, `warn`, `error`). |
| `HTTP_TIMEOUT` | Timeout for provider API requests (seconds). |

---

## Operational Concerns

### Error Handling
*   **Discovery Failures**: If a provider cannot be detected, the page remains in `unknown` state. It should be manually reviewed or retried periodically (e.g., daily).
*   **Collection Failures**: If a fetch fails (5xx, Timeout), log the error including the page ID and URL. Do not block the batch for other pages.
*   **Partial Data**: If component data is missing but page status is available, record what is present and log a warning.

### Observability
Key metrics to track:
*   `jobs.discovery.count`: Number of pages processed for discovery.
*   `jobs.collection.success_count`: Number of pages successfully scraped.
*   `jobs.collection.failure_count`: Number of pages failed.
*   `api.response_time`: Latency of provider APIs.

### Rate Limiting
*   Implement a polite backoff/concurrency limit when scraping to avoid triggering WAFs or rate limits on provider status pages.

---

## Extensibility

To add a new provider (e.g., "Cachet" or custom JSON):
1.  Implement a **Detector** class that tries to fetch/validate the URL.
2.  Implement a **ProviderClient** that fetches and maps the raw response to the Normalized Schema.
3.  Register the provider in the `provider` enum and Discovery logic.
