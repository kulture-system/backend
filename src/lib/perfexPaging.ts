/**
 * Fetch every row of a Perfex list endpoint.
 *
 * The CRM's API is asked for pages (`start`/`length`) but in practice ignores
 * both and returns the whole list every time. A loop that only stops on "a page
 * shorter than `length`" therefore never stops once a list has 50+ rows. This
 * collector stops on what it actually sees:
 *   - an empty page, or
 *   - a page whose size is not exactly `pageSize` (short last page, or the API
 *     ignored `length` and sent everything), or
 *   - a page that adds no ID we have not already seen (the API ignored `start`).
 *
 * Dependency-free so it can be unit tested and reused by `cron.js`.
 */

/** A row as Perfex sends it: a loose JSON object. */
export type PerfexRow = Record<string, unknown>;

export interface PageResult {
    ok: boolean;
    status?: number;
    statusText?: string;
    rows: PerfexRow[];
}

export interface CollectResult {
    rows: PerfexRow[];
    /** True when a page failed; `rows` is then incomplete and must not drive deletes. */
    fetchError: boolean;
    errorMessage?: string;
    pagesFetched: number;
}

export const PERFEX_PAGE_SIZE = 50;
/** Hard stop so a misbehaving API can never spin forever. */
export const PERFEX_MAX_PAGES = 500;

/** Normalise a Perfex list body: a bare array, or `{ data: [...] }`. */
export function rowsFromBody(body: unknown): PerfexRow[] {
    if (Array.isArray(body)) return body as PerfexRow[];
    const data = (body as { data?: unknown } | null)?.data;
    if (Array.isArray(data)) return data as PerfexRow[];
    return [];
}

export async function collectAllPages(
    fetchPage: (start: number, length: number) => Promise<PageResult>,
    idKey: string,
    pageSize: number = PERFEX_PAGE_SIZE,
    maxPages: number = PERFEX_MAX_PAGES,
): Promise<CollectResult> {
    const seen = new Set<string>();
    const rows: PerfexRow[] = [];
    let start = 0;
    let pagesFetched = 0;

    while (pagesFetched < maxPages) {
        let page: PageResult;
        try {
            page = await fetchPage(start, pageSize);
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            return { rows, fetchError: true, errorMessage, pagesFetched };
        }
        pagesFetched++;

        if (!page.ok) {
            return {
                rows,
                fetchError: true,
                errorMessage: `${page.status ?? ''} ${page.statusText ?? ''}`.trim() || 'request failed',
                pagesFetched,
            };
        }

        const chunk = page.rows;
        if (chunk.length === 0) break;

        let added = 0;
        for (const row of chunk) {
            const key = String(row?.[idKey]);
            if (seen.has(key)) continue;
            seen.add(key);
            rows.push(row);
            added++;
        }

        if (added === 0) break; // `start` was ignored — same rows again
        if (chunk.length !== pageSize) break; // last page, or `length` was ignored
        start += pageSize;
    }

    if (pagesFetched >= maxPages) {
        return { rows, fetchError: true, errorMessage: `gave up after ${maxPages} pages`, pagesFetched };
    }
    return { rows, fetchError: false, pagesFetched };
}
