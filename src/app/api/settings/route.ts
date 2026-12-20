import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongoose';
import Settings from '@/models/Settings';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { DATA_OWNER_KEY, validateDataOwner } from '@/lib/dataOwner';
import { forget } from '@/lib/memo';
import { OVERTIME_ALLOWED_KEY, OVERTIME_MULTIPLIER_KEY, parseMultiplier } from '@/lib/overtimePolicy';

/** GET /api/settings — returns all settings as { key: value } map */
export async function GET() {
    try {
        await dbConnect();
        const docs = await Settings.find({});
        const map: Record<string, string> = {};
        for (const doc of docs) map[doc.key] = doc.value;
        return NextResponse.json({ success: true, settings: map });
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}

/** POST /api/settings — upsert one or more settings { key: value, ... } */
export async function POST(req: Request) {
    try {
        await dbConnect();
        const body = await req.json();
        const updates: Promise<any>[] = [];

        // `data_owner` decides whether the Perfex sync may overwrite or delete a
        // group of records. Changing it is a cutover step: superadmin only, and
        // the value must be a complete, valid map.
        if (body && Object.prototype.hasOwnProperty.call(body, DATA_OWNER_KEY)) {
            const session = await getServerSession(authOptions);
            if ((session?.user as any)?.role !== 'superadmin') {
                return NextResponse.json(
                    { error: 'Only a superadmin can change data ownership.' },
                    { status: 403 }
                );
            }
            const owner = validateDataOwner(body[DATA_OWNER_KEY]);
            if (!owner) {
                return NextResponse.json(
                    { error: 'data_owner must set shifts, clients and staff to "perfex" or "app".' },
                    { status: 400 }
                );
            }
            body[DATA_OWNER_KEY] = JSON.stringify(owner);
        }

        // Overtime policy: read by the schedule and by payroll, so only clean values are stored.
        if (body && Object.prototype.hasOwnProperty.call(body, OVERTIME_ALLOWED_KEY)) {
            const v = String(body[OVERTIME_ALLOWED_KEY]);
            if (v !== 'true' && v !== 'false') {
                return NextResponse.json({ error: 'overtime_allowed must be "true" or "false".' }, { status: 400 });
            }
            body[OVERTIME_ALLOWED_KEY] = v;
        }
        if (body && Object.prototype.hasOwnProperty.call(body, OVERTIME_MULTIPLIER_KEY)) {
            const multiplier = parseMultiplier(body[OVERTIME_MULTIPLIER_KEY]);
            if (multiplier === null) {
                return NextResponse.json({ error: 'The overtime pay rate must be between 1 and 3 times the hourly rate.' }, { status: 400 });
            }
            body[OVERTIME_MULTIPLIER_KEY] = String(multiplier);
        }

        for (const [key, value] of Object.entries(body)) {
            if (typeof value !== 'string' && typeof value !== 'number') continue;
            updates.push(
                Settings.findOneAndUpdate(
                    { key },
                    { $set: { value: String(value) } },
                    { upsert: true, new: true }
                )
            );
        }

        await Promise.all(updates);
        // Both are read through a short cache elsewhere.
        forget('business_timezone');
        forget('overtime_policy');
        return NextResponse.json({ success: true });
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
