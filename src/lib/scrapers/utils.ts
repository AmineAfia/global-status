import { load } from 'cheerio';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseJsonLoose(str: string): any | undefined {
  // First try strict JSON
  try {
    return JSON.parse(str);
  } catch (_) {
    // Fallback to a sandboxed Function parse (handles unquoted keys as in uptimeData)
    try {
      // eslint-disable-next-line no-new-func
      return Function(`"use strict"; return (${str});`)();
    } catch (__) {
      return undefined;
    }
  }
}

export async function fetchHtmlWithRetry(
  url: string,
  attempts = 3,
  initialBackoffMs = 500
): Promise<string> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'GlobalStatusScraper/1.0',
          Accept: 'text/html,application/xhtml+xml,application/json',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return await res.text();
    } catch (error) {
      lastError = error;
      const backoff = initialBackoffMs * Math.pow(2, i);
      await wait(backoff);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Failed to fetch HTML after retries');
}

/**
 * Extract JSON blobs from script tags. Handles common patterns:
 * - window.__INITIAL_STATE__ = {...}
 * - window.__NEXT_DATA__ = {...}
 * - raw JSON in <script type="application/json">...</script>
 */
export function extractJsonFromScripts(html: string): any[] {
  const $ = load(html);
  const blobs: any[] = [];

  $('script').each((_, el) => {
    const text = $(el).text().trim();
    if (!text) return;

    const candidates: string[] = [];

    // Generic window assignment (beyond __NEXT_DATA__)
    const windowAssignMatch = text.match(/window\.[A-Za-z0-9_$]+\s*=\s*({[\s\S]*?});?/);
    if (windowAssignMatch?.[1]) {
      candidates.push(windowAssignMatch[1]);
    }

    // Generic var/let/const assignment
    const varAssignRegex =
      /(?:var|let|const)\s+[A-Za-z0-9_$]+\s*=\s*({[\s\S]*?});?/g;
    let varMatch: RegExpExecArray | null;
    while ((varMatch = varAssignRegex.exec(text)) !== null) {
      if (varMatch[1]) {
        candidates.push(varMatch[1]);
      }
    }

    // Handle assignment forms
    const assignmentMatch = text.match(
      /(window\.__INITIAL_STATE__|window\.__NEXT_DATA__|__NEXT_DATA__)\s*=\s*({[\s\S]*})/
    );
    if (assignmentMatch?.[2]) {
      candidates.push(assignmentMatch[2]);
    }

    // Raw JSON (application/json or plain object literal)
    if (!assignmentMatch && (text.startsWith('{') || text.startsWith('['))) {
      candidates.push(text);
    }

    for (const candidate of candidates) {
      const parsed = parseJsonLoose(candidate);
      if (parsed !== undefined) {
        blobs.push(parsed);
      }
    }
  });

  return blobs;
}

/**
 * Extract uptimeData object from HTML using Cheerio and brace balancing.
 * This handles cases where uptimeData is embedded as a JavaScript object literal
 * in a script tag (e.g., status.claude.com).
 */
export function extractUptimeData(html: string): any | undefined {
  const $ = load(html);
  let uptimeDataStr: string | null = null;

  $('script').each((_, el) => {
    const text = $(el).text();
    if (text.includes('uptimeData') && text.includes('component')) {
      const match = text.match(/uptimeData\s*=\s*({[\s\S]*?})\s*;/);
      if (match?.[1]) {
        uptimeDataStr = match[1];
        return false; // break
      }
    }
  });

  if (!uptimeDataStr) return undefined;

  // Balance braces to find the correct closing brace
  let depth = 0;
  let endPos = -1;
  for (let i = 0; i < uptimeDataStr.length; i++) {
    if (uptimeDataStr[i] === '{') depth++;
    if (uptimeDataStr[i] === '}') {
      depth--;
      if (depth === 0) {
        endPos = i;
        break;
      }
    }
  }

  if (endPos === -1) return undefined;

  const trimmed = uptimeDataStr.slice(0, endPos + 1);
  return parseJsonLoose(trimmed);
}

export interface DailyCandidate {
  date: string;
  status?: string;
  uptime_pct?: number | null;
  component_id?: string;
  component_name?: string;
  timezone?: string;
}

/**
 * Recursively search for arrays of daily history objects that contain a date and either
 * a status or uptime percentage.
 */
export function findDailyHistoryCandidates(root: any): DailyCandidate[] {
  const results: DailyCandidate[] = [];

  const visit = (node: any) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === 'object') {
      // Potential daily object
      const date =
        node.date ||
        node.day ||
        node.day_start ||
        node.dayStart ||
        node.timestamp ||
        node.date_iso ||
        node.dateISO;
      const status = node.status || node.state || node.level || node.indicator;
      const uptime =
        node.uptime_pct ||
        node.uptimePercent ||
        node.uptime_percentage ||
        node.uptime ||
        node.availability ||
        node.uptimePercentage;

      if (date && (status || uptime !== undefined)) {
        results.push({
          date: String(date),
          status: status ? String(status) : undefined,
          uptime_pct:
            uptime === undefined || uptime === null
              ? undefined
              : Number(uptime),
          component_id:
            node.component_id || node.componentId || node.id || node.component,
          component_name: node.component_name || node.componentName || node.name,
          timezone: node.timezone || node.tz,
        });
      }

      // Recurse into object values
      for (const value of Object.values(node)) visit(value);
    }
  };

  visit(root);
  return results;
}

export function toDateOnly(date: string): string {
  // Prefer YYYY-MM-DD form; fall back to ISO parsing
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const parsed = new Date(date);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const d = String(parsed.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return date;
}
