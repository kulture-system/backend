import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import { createInvoice, listInvoices } from '@/lib/billing/invoiceService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/invoices?page&pageSize&q&status&clientId&contractId
 * → { invoices, total, page, pageSize, summary }
 * One page, newest first, without the per-entry items. `status` is a status
 * or `overdue`; `q` searches the invoice ID, client and who is billed.
 * `summary` is the headline numbers over every invoice, not just this page.
 */
export async function GET(request: Request) {
    try {
        await requirePermission('invoices', 'view');
        const q = new URL(request.url).searchParams;
        await dbConnect();
        return NextResponse.json(await listInvoices({
            clientId: q.get('clientId') || undefined,
            contractId: q.get('contractId') || undefined,
            status: q.get('status') || undefined,
            search: q.get('q') || undefined,
            page: Number(q.get('page')) || 1,
            pageSize: Number(q.get('pageSize')) || undefined,
        }));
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
        const by = await requirePermission('invoices', 'create');
        await dbConnect();
        return NextResponse.json({ invoice: await createInvoice(await readJson(request), by) }, { status: 201 });
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}
