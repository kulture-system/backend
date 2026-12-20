import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import { errorResponse, readJson } from '@/lib/adminApi';
import { requirePermission } from '@/lib/access';
import {
    getInvoice, markInvoiceSent, recordPayment, removePayment, sendInvoice, updateInvoice, voidInvoice,
} from '@/lib/billing/invoiceService';

export const dynamic = 'force-dynamic';

/** GET /api/admin/invoices/:id → { invoice } with its lines, billed items and payments. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        await requirePermission('invoices', 'view');
        const { id } = await params;
        await dbConnect();
        return NextResponse.json({ invoice: await getInvoice(id) });
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}

/**
 * PATCH /api/admin/invoices/:id
 *   { action: 'payment', amountCents, date?, method?, reference?, note? }
 *   { action: 'remove_payment', paymentId }
 *   { action: 'send', to? }          — email the PDF and mark as sent
 *   { action: 'mark_sent' }          — delivered some other way
 *   { action: 'void', reason }       — releases its shifts; invoices are never deleted
 *   { dueDate?, authorizationNumber?, saleAgent?, clientNote?, terms?, adminNote? }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const body = await readJson(request);
        const by = await requirePermission('invoices', body.action === 'void' ? 'void' : 'edit');
        await dbConnect();
        const invoice =
            body.action === 'payment' ? await recordPayment(id, body, by)
            : body.action === 'remove_payment' ? await removePayment(id, body.paymentId, by)
            : body.action === 'send' ? await sendInvoice(id, body, by)
            : body.action === 'mark_sent' ? await markInvoiceSent(id, by)
            : body.action === 'void' ? await voidInvoice(id, body, by)
            : await updateInvoice(id, body, by);
        return NextResponse.json({ invoice });
    } catch (err) {
        return errorResponse(err, 'Invoices');
    }
}
