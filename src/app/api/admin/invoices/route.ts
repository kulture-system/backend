import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { adminEmail, errorResponse, readJson, unauthorized } from '@/lib/adminApi';
import { createInvoice, listInvoices } from '@/lib/billing/invoiceService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/invoices?clientId&contractId → { invoices } (without the per-entry items) */
export async function GET(request: Request) {
    try {
        if (!(await adminEmail())) return unauthorized();
        const q = new URL(request.url).searchParams;
        await dbConnect();
        return NextResponse.json({ invoices: await listInvoices({ clientId: q.get('clientId') || undefined, contractId: q.get('contractId') || undefined }) });
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}

/**
 * POST /api/admin/invoices — generate an invoice from a client's approved time.
 * { clientId, from, to, basis?, grouping?, includeNotes?, issueDate?, dueDate?,
 *   authorizationNumber?, saleAgent?, clientNote?, terms?, adminNote? }
 */
export async function POST(request: Request) {
    try {
        const by = await adminEmail();
        if (!by) return unauthorized();
        await dbConnect();
        return NextResponse.json({ invoice: await createInvoice(await readJson(request), by) }, { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}
