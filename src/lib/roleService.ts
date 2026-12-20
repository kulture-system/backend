/**
 * Team & roles: the roles people can hold, and who holds which.
 *
 * Built-in roles (admin, superadmin) always have full access and are not
 * editable. The guards here keep the dashboard from locking everyone out:
 * nobody changes their own role or the role they hold, only administrators
 * hand out administrator roles, and the last person with full access keeps it.
 */
import Role from '@/models/Role';
import User from '@/models/User';
import mongoose from 'mongoose';
import { RecordError } from '@/lib/clientService';
import { forgetAccess, type Access } from '@/lib/access';
import { BUILT_IN_ROLES, FULL_ACCESS, cleanPermissions, isBuiltInRole, roleKeyFrom, type Permissions } from '@/lib/permissions';

type Obj = Record<string, unknown>;
const bad = (message: string) => new RecordError(400, 'bad_input', message);
const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());

export async function listRoles() {
    const [custom, counts] = await Promise.all([
        Role.find().sort({ name: 1 }).lean() as unknown as Promise<Obj[]>,
        User.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
    ]);
    const users = new Map(counts.map((c) => [String(c._id), c.n]));
    return [
        ...BUILT_IN_ROLES.map((r) => ({ key: r.key as string, name: r.name as string, description: r.description as string, builtIn: true, permissions: FULL_ACCESS, users: users.get(r.key) ?? 0 })),
        ...custom.map((r) => ({ key: String(r.key), name: String(r.name), description: text(r.description), builtIn: false, permissions: (r.permissions ?? {}) as Permissions, users: users.get(String(r.key)) ?? 0 })),
    ];
}

async function nameTaken(name: string, exceptKey?: string) {
    if (BUILT_IN_ROLES.some((r) => r.name.toLowerCase() === name.toLowerCase())) return true;
    const clash = await Role.findOne({ name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), ...(exceptKey ? { key: { $ne: exceptKey } } : {}) }).select('key').lean();
    return !!clash;
}

export async function createRole(input: Obj, by: string) {
    const name = text(input.name);
    if (!name) throw bad('Give the role a name.');
    const base = roleKeyFrom(name);
    if (!base) throw bad('The role name needs at least one letter or number.');
    if (await nameTaken(name)) throw new RecordError(409, 'role_exists', `There is already a role called "${name}".`);
    let key = base;
    for (let n = 2; isBuiltInRole(key) || (await Role.exists({ key })); n++) key = `${base}-${n}`;
    const role = await Role.create({ key, name, description: text(input.description), permissions: cleanPermissions(input.permissions), createdBy: by });
    return { key: role.key, name: role.name, description: role.description ?? '', builtIn: false, permissions: role.permissions, users: 0 };
}

export async function updateRole(key: string, input: Obj, actor: Access) {
    if (isBuiltInRole(key)) throw new RecordError(409, 'built_in_role', 'Built-in roles always have full access and cannot be changed.');
    if (key === actor.roleKey) throw new RecordError(409, 'own_role', 'You cannot change the role you hold yourself. Ask an administrator.');
    const role = await Role.findOne({ key });
    if (!role) throw new RecordError(404, 'role_not_found', `No role with key ${key}.`);
    if (input.name !== undefined) {
        const name = text(input.name);
        if (!name) throw bad('Give the role a name.');
        if (await nameTaken(name, key)) throw new RecordError(409, 'role_exists', `There is already a role called "${name}".`);
        role.name = name;
    }
    if (input.description !== undefined) role.description = text(input.description);
    if (input.permissions !== undefined) {
        role.permissions = cleanPermissions(input.permissions);
        role.markModified('permissions');
    }
    role.updatedBy = actor.email;
    await role.save();
    forgetAccess();
    return { key: role.key, name: role.name, description: role.description ?? '', builtIn: false, permissions: role.permissions, users: await User.countDocuments({ role: key }) };
}

export async function listUsers() {
    const users = (await User.find().select('name email role createdAt').sort({ name: 1 }).lean()) as unknown as Obj[];
    return users.map((u) => ({ id: String(u._id), name: text(u.name), email: text(u.email), role: text(u.role) || 'admin', createdAt: u.createdAt }));
}

/** Give a person a different role. */
export async function setUserRole(userId: string, roleKey: unknown, actor: Access) {
    const key = text(roleKey);
    if (!mongoose.isValidObjectId(userId)) throw new RecordError(404, 'user_not_found', 'No such user.');
    const user = (await User.findById(userId).select('email role').lean()) as { _id: unknown; email: string; role?: string } | null;
    if (!user) throw new RecordError(404, 'user_not_found', 'No such user.');
    if (!isBuiltInRole(key) && !(await Role.exists({ key }))) throw bad('Choose one of the existing roles.');
    if (user.email === actor.email) throw new RecordError(409, 'own_role', 'You cannot change your own role. Ask another administrator.');
    const was = user.role || 'admin';
    if ((isBuiltInRole(key) || isBuiltInRole(was)) && !actor.fullAccess) {
        throw new RecordError(403, 'forbidden', 'Only an administrator can give or take away an administrator role.');
    }
    if ((key === 'superadmin' || was === 'superadmin') && actor.roleKey !== 'superadmin') {
        throw new RecordError(403, 'forbidden', 'Only a super administrator can give or take away the super administrator role.');
    }
    if (isBuiltInRole(was) && !isBuiltInRole(key)) {
        const others = await User.countDocuments({ _id: { $ne: userId }, role: { $in: BUILT_IN_ROLES.map((r) => r.key) } });
        if (others === 0) throw new RecordError(409, 'last_admin', 'This is the only person with full access. Make someone else an administrator first.');
    }
    // updateOne: sets just this field, whatever the rest of the record holds.
    await User.updateOne({ _id: userId }, { $set: { role: key } });
    forgetAccess();
    return { id: String(user._id), email: user.email, role: key };
}
