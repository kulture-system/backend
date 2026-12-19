import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';

/** The signed-in admin's email, or null when the caller is not an admin. */
export async function adminEmail(): Promise<string | null> {
    const session = await getServerSession(authOptions);
    const role = session?.user?.role;
    if (role !== 'admin' && role !== 'superadmin') return null;
    return session?.user?.email || 'admin';
}

export const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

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
