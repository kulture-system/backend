/**
 * Which staff fields leave the server.
 *
 * These are lists of what may be sent, not of what to hide: a field added to
 * the staff record later (a token, a hash) stays private until it is put here
 * on purpose. Sign-in secrets — passwordHash, otpCode, otpExpiry — are never
 * listed.
 */

/** For administrators: the staff list and a staff profile. */
export const STAFF_PROFILE_FIELDS = [
    'staffid', 'email', 'firstname', 'lastname', 'full_name', 'phonenumber', 'datecreated', 'default_language', 'profile_image',
    'admin', 'role', 'active', 'customfields', 'emailVerified', 'positionId', 'positionTitle',
    'shiftSource', 'shiftSourceChangedAt', 'shiftSourceChangedBy',
    'complianceSeverity', 'complianceProblemCount', 'complianceCheckedAt',
].join(' ');

/** For roles that only need to put a name to a staff ID (the Schedule, Timesheets, Payroll). */
export const STAFF_NAME_FIELDS = ['staffid', 'firstname', 'lastname', 'full_name', 'active', 'shiftSource'].join(' ');
