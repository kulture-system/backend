/**
 * Links between records in the dashboard: "open this client", "open that
 * task". The dashboard is one page whose tabs are picked by `?tab=`; a record
 * shown inside a tab is named by one more value in the address
 * (`?tab=clients&client=CL-000012`), so it survives a reload, can be sent to a
 * colleague, and the browser's Back button returns to where the link was
 * clicked.
 *
 * These IDs are not secrets: every endpoint behind them checks the caller's
 * role first, and a role that may open one client may list them all.
 */
import { useCallback, useEffect, useState } from 'react';

export type RecordKind = 'client' | 'contract' | 'task';
export interface RecordTarget { kind: RecordKind; id: string }

/** Which tab shows each kind of record. */
export const RECORD_TAB: Record<RecordKind, string> = { client: 'clients', contract: 'clients', task: 'care-tasks' };
export const RECORD_KINDS = Object.keys(RECORD_TAB) as RecordKind[];

/** Opens a record wherever it lives; given to the tabs by the dashboard. */
export type OpenRecord = (target: RecordTarget) => void;
/** Which kinds the signed-in role may open, so nothing links to a dead end. */
export type Linkable = Record<RecordKind, boolean>;

/** The address of a record. */
export function recordHref(target: RecordTarget): string {
    return `/dashboard?tab=${RECORD_TAB[target.kind]}&${target.kind}=${encodeURIComponent(target.id)}`;
}

const readParam = (kind: RecordKind): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(kind));

/**
 * The record of one kind named in the address, kept in step with it both
 * ways: setting it rewrites the address in place, and Back / Forward update
 * what is returned.
 */
export function useRecordParam(kind: RecordKind): [string | null, (id: string | null) => void] {
    const [id, setId] = useState<string | null>(() => readParam(kind));

    useEffect(() => {
        const onPop = () => setId(readParam(kind));
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [kind]);

    const set = useCallback((next: string | null) => {
        setId(next);
        const params = new URLSearchParams(window.location.search);
        if (next) params.set(kind, next); else params.delete(kind);
        const query = params.toString();
        window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    }, [kind]);

    return [id, set];
}
