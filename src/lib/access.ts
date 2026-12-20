/**
 * Who is calling, and what their role lets them do.
 *
 * The role is read from the user's record on every request, so changing
 * someone's role (or a role's permissions) takes effect at once, without them
 * signing in again. The lookup is kept for a few seconds per person (and
 * dropped the moment Team & roles changes anything), so a screen that makes
 * several requests asks the database once.
 */
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import dbConnect from '@/lib/mongoose';
import User from '@/models/User';
import Role from '@/models/Role';
import { forget, memo } from '@/lib/memo';
import { BUILT_IN_ROLES, FULL_ACCESS, can, canAny, isBuiltInRole, refusal, type Need, type Permissions, type ResourceKey } from '@/lib/permissions';

export class AccessError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export interface Access {
    userId: string | null;
    email: string;
    name: string;
    roleKey: string;
    roleName: string;
    /** admin or superadmin: everything, including the parts of the dashboard without their own permissions yet. */
    fullAccess: boolean;
    permissions: Permissions;
}

/** The signed-in user's access, or null when nobody is signed in. */
export async function currentAccess(): Promise<Access | null> {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return null;
    const sessionRole = String(session.user?.role ?? '');
    const sessionName = session.user?.name;
    return memo(`access:${email}:${sessionRole}`, ACCESS_TTL_MS, () => loadAccess(email, sessionRole, sessionName));
}

const ACCESS_TTL_MS = 15_000;

/** Call after changing a role or who holds it. */
export const forgetAccess = () => forget('access:');

async function loadAccess(email: string, sessionRole: string, sessionName?: string | null): Promise<Access> {
    await dbConnect();
    const user = (await User.findOne({ email }).select('role name').lean()) as { _id: unknown; role?: string; name?: string } | null;
    const roleKey = String(user?.role ?? sessionRole);
    const base = { userId: user ? String(user._id) : null, email, name: user?.name ?? sessionName ?? email, roleKey };

    const builtIn = BUILT_IN_ROLES.find((r) => r.key === roleKey);
    if (builtIn) return { ...base, roleName: builtIn.name, fullAccess: true, permissions: FULL_ACCESS };
    const role = roleKey ? ((await Role.findOne({ key: roleKey }).select('name permissions').lean()) as { name?: string; permissions?: Permissions } | null) : null;
    return { ...base, roleName: role?.name ?? 'No role', fullAccess: false, permissions: role?.permissions ?? {} };
}

async function signedIn(): Promise<Access> {
    const access = await currentAccess();
    if (!access) throw new AccessError(401, 'unauthorized', 'Unauthorized');
    return access;
}

/** The caller's email when their role allows this; otherwise throws 401 / 403. */
export async function requirePermission(resource: ResourceKey, action: string): Promise<string> {
    const access = await signedIn();
    if (!can(access.permissions, resource, action)) throw new AccessError(403, 'forbidden', refusal(access.roleName, resource, action));
    return access.email;
}

/** As `requirePermission`, for something several areas need to read (e.g. the client list on the Schedule). */
export async function requireAnyPermission(needs: Need[]): Promise<string> {
    const access = await signedIn();
    if (!canAny(access.permissions, needs)) throw new AccessError(403, 'forbidden', refusal(access.roleName, needs[0][0], needs[0][1]));
    return access.email;
}

/**
 * For the parts of the dashboard that have no permissions of their own yet
 * (staff records, compliance, onboarding): administrators only.
 */
export async function requireFullAccess(): Promise<Access> {
    const access = await signedIn();
    if (!access.fullAccess) throw new AccessError(403, 'forbidden', `Your role (${access.roleName}) cannot open staff records. Ask an administrator.`);
    return access;
}

export { isBuiltInRole };
