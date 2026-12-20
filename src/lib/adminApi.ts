import { NextResponse } from 'next/server';

// Who may call a route is decided in `@/lib/access` (requirePermission).

interface CodedError { status: number; code: string; message: string; details?: unknown }
const isCoded = (e: unknown): e is CodedError =>
    !!e && typeof e === 'object' && typeof (e as CodedError).status === 'number' && typeof (e as CodedError).code === 'string';

/** Turn a thrown service error into a JSON response (anything else is a 500). */
export function errorResponse(err: unknown, tag: string) {
    if (isCoded(err)) {
        return NextResponse.json({ error: err.message, code: err.code, details: err.details }, { status: err.status });
    }
    console.error(`[${tag}]`, err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
    const body = await request.json().catch(() => null);
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
