import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import dbConnect from '@/lib/mongoose';
import { getImportDetail, isImportType, ImportError } from '@/lib/perfexImport/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/perfex-import/detail?type=&perfexId=&linkTo=
 * The field-by-field comparison for one Perfex record: against the app record
 * it already stands for, or against `linkTo` (an app record the user believes
 * is the same thing). Reads only.
 */
export async function GET(request: Request) {
    try {
        const session = await getServerSession(authOptions);
        const role = session?.user?.role;
        if (role !== 'admin' && role !== 'superadmin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        const params = new URL(request.url).searchParams;
        const type = params.get('type');
        const perfexId = params.get('perfexId');
        if (!isImportType(type) || !perfexId) {
            return NextResponse.json({ error: 'type and perfexId are required.' }, { status: 400 });
        }
        await dbConnect();
        return NextResponse.json(await getImportDetail(type, perfexId, params.get('linkTo')));
    } catch (err) {
        if (err instanceof ImportError) {
            return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
        }
        console.error('[Perfex Import] Detail failed:', err);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
