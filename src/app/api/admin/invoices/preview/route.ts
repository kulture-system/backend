import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { previewInvoice } from '@/lib/billing/invoiceService';

export const dynamic = 'force-dynamic';

/** POST /api/admin/invoices/preview — what would be billed; writes nothing. Same body as creating. */
export async function POST(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        await dbConnect();
        return NextResponse.json(await previewInvoice(await readJson(request)));
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}
