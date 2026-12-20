import mongoose from 'mongoose';
import type { Permissions } from '@/lib/permissions';

/**
 * Role — a named set of permissions made in Team & roles. The two built-in
 * roles (admin, superadmin) are not stored here; they always have full access.
 * A user's `role` holds a role's `key`.
 */
export interface RoleDocument extends mongoose.Document {
    key: string; // 'scheduler'
    name: string;
    description?: string;
    permissions: Permissions;
    createdBy: string;
    updatedBy?: string | null;
}

const RoleSchema = new mongoose.Schema<RoleDocument>(
    {
        key: { type: String, required: true, unique: true },
        name: { type: String, required: true, trim: true },
        description: { type: String, trim: true },
        permissions: { type: mongoose.Schema.Types.Mixed, default: {} },
        createdBy: { type: String, required: true },
        updatedBy: { type: String, default: null },
    },
    { timestamps: true, minimize: false },
);

export default (mongoose.models.Role as mongoose.Model<RoleDocument>)
    || mongoose.model<RoleDocument>('Role', RoleSchema);
