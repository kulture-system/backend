import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { previewInvoice } from '@/lib/billing/invoiceService';

export const dynamic = 'force-dynamic';

/** POST /api/admin/invoices/preview — what would be billed; writes nothing. Same body as creating. */
export async function POST(request: Request) {
    try {
        await requirePermission('invoices', 'create');
        await dbConnect();
        return NextResponse.json(await previewInvoice(await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}
