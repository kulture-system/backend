/**
 * Staff references for URLs.
 *
 * Staff IDs come from Perfex and count up from 1, so a URL like /staff/7 tells
 * anyone who sees it that /staff/8 is worth trying. A reference is the staff ID
 * sealed with a server secret: it is the same every time for the same person,
 * it cannot be produced or altered without the secret, and it opens back to the
 * ID without a database lookup. Nothing is stored, so staff the Perfex sync
 * adds later have a reference at once.
 *
 * Access is still decided by who is signed in (see lib/access); the reference
 * only keeps the numbering out of addresses, history and screenshots.
 *
 * The secret is STAFF_REF_SECRET, or NEXTAUTH_SECRET when that is not set.
 * Changing it changes every reference, so old links stop opening.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Longest staff ID sealed; Perfex IDs are a few digits. */
const MAX_ID_LENGTH = 40;

function keysFrom(secret: string) {
    const material = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'staff-ref-v1', 64));
    return { seal: material.subarray(0, 32), nonce: material.subarray(32) };
}

/** The nonce is derived from the ID itself, which is what makes a reference stable. */
const nonceFor = (key: Buffer, staffId: string) => createHmac('sha256', key).update(staffId).digest().subarray(0, IV_BYTES);

function configuredSecret(): string {
    const secret = process.env.STAFF_REF_SECRET || process.env.NEXTAUTH_SECRET;
    if (!secret) throw new Error('STAFF_REF_SECRET or NEXTAUTH_SECRET must be set to build staff links.');
    return secret;
}

/** The reference for a staff ID. */
export function staffRef(staffId: string | number, secret: string = configuredSecret()): string {
    const id = String(staffId);
    const keys = keysFrom(secret);
    const iv = nonceFor(keys.nonce, id);
    const cipher = createCipheriv('aes-256-gcm', keys.seal, iv);
    const sealed = Buffer.concat([cipher.update(id, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url');
}

/** The staff ID a reference stands for, or null when it is not one of ours (wrong, altered, or a bare ID). */
export function resolveStaffRef(ref: unknown, secret: string = configuredSecret()): string | null {
    if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{38,96}$/.test(ref)) return null;
    const raw = Buffer.from(ref, 'base64url');
    if (raw.length <= IV_BYTES + TAG_BYTES || raw.length > IV_BYTES + TAG_BYTES + MAX_ID_LENGTH) return null;
    const keys = keysFrom(secret);
    const iv = raw.subarray(0, IV_BYTES);
    try {
        const decipher = createDecipheriv('aes-256-gcm', keys.seal, iv);
        decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        const id = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
        // One reference per ID: the nonce must be the one this ID always gets.
        return timingSafeEqual(iv, nonceFor(keys.nonce, id)) ? id : null;
    } catch {
        return null;
    }
}
