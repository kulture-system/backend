import { Resend } from 'resend';

export type OtpPurpose = 'verification' | 'reset';

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.EMAIL_FROM || 'noreply@staff.pristinehealthstaffing.com';
// Where public contact-form submissions are delivered.
const CONTACT_INBOX = process.env.CONTACT_INBOX || 'info@pristinehealthstaffing.com';

/**
 * Deliver a public contact-form submission to the support inbox. `replyTo` is
 * set to the submitter so staff can reply directly. Falls back to a console log
 * in dev when no RESEND_API_KEY is configured.
 */
export async function sendContactEmail(input: {
    name: string;
    email: string;
    phone?: string;
    inquiryType?: string;
    message: string;
}) {
    const { name, email, phone, inquiryType, message } = input;
    const type = inquiryType || 'General';

    if (!process.env.RESEND_API_KEY) {
        console.log(`\n========== [DEV] Contact form submission ==========`);
        console.log(`From: ${name} <${email}>${phone ? ` · ${phone}` : ''}`);
        console.log(`Type: ${type}`);
        console.log(`Message:\n${message}`);
        console.log(`===================================================\n`);
        return;
    }

    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const { error } = await resend.emails.send({
        from: `Pristine Website <${FROM}>`,
        to: CONTACT_INBOX,
        replyTo: email,
        subject: `New ${type} inquiry from ${name}`,
        text: `New contact submission\n\nName: ${name}\nEmail: ${email}\nPhone: ${phone || '—'}\nType: ${type}\n\nMessage:\n${message}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #F97316;">New ${esc(type)} Inquiry</h2>
                <table style="width: 100%; font-size: 14px; color: #111827; border-collapse: collapse;">
                    <tr><td style="padding: 6px 0; color: #6b7280; width: 90px;">Name</td><td style="padding: 6px 0; font-weight: bold;">${esc(name)}</td></tr>
                    <tr><td style="padding: 6px 0; color: #6b7280;">Email</td><td style="padding: 6px 0;"><a href="mailto:${esc(email)}">${esc(email)}</a></td></tr>
                    <tr><td style="padding: 6px 0; color: #6b7280;">Phone</td><td style="padding: 6px 0;">${esc(phone || '—')}</td></tr>
                    <tr><td style="padding: 6px 0; color: #6b7280;">Type</td><td style="padding: 6px 0;">${esc(type)}</td></tr>
                </table>
                <div style="margin-top: 16px; padding: 16px; background: #F3F4F6; border-radius: 8px; white-space: pre-wrap; color: #111827; font-size: 14px; line-height: 1.6;">${esc(message)}</div>
                <p style="color: #9ca3af; font-size: 12px; margin-top: 16px;">Reply directly to this email to respond to ${esc(name)}.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending contact inquiry:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Contact inquiry from ${email} delivered to ${CONTACT_INBOX}`);
}

/**
 * Notify the admin/recruiting inbox that a new job application was submitted.
 * Recipient: ADMIN_NOTIFICATION_EMAIL, falling back to the contact inbox
 * (info@pristinehealthstaffing.com).
 * Best-effort — callers should not let a mail failure block the submission.
 */
export async function sendNewApplicationAdminEmail(input: {
    applicantName: string;
    applicantEmail: string;
    jobTitle: string;
    applicationId: string;
}) {
    const { applicantName, applicantEmail, jobTitle, applicationId } = input;
    const to = process.env.ADMIN_NOTIFICATION_EMAIL || CONTACT_INBOX;

    if (!process.env.RESEND_API_KEY) {
        console.log(`\n========== [DEV] New application ==========`);
        console.log(`Applicant: ${applicantName} <${applicantEmail}>`);
        console.log(`Position: ${jobTitle}`);
        console.log(`Recipient: ${to}`);
        console.log(`===========================================\n`);
        return;
    }

    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const base = (process.env.PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || '').replace(/\/$/, '');
    const reviewUrl = base ? `${base}/dashboard?tab=jobs` : '';

    const { error } = await resend.emails.send({
        from: `Pristine Careers <${FROM}>`,
        to,
        replyTo: applicantEmail,
        subject: `New application: ${jobTitle} — ${applicantName}`,
        text: `A new job application was submitted.\n\nApplicant: ${applicantName}\nEmail: ${applicantEmail}\nPosition: ${jobTitle}\nApplication ID: ${applicationId}${reviewUrl ? `\n\nReview: ${reviewUrl}` : ''}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">New Job Application</h2>
                <table style="width: 100%; font-size: 14px; color: #111827; border-collapse: collapse;">
                    <tr><td style="padding: 6px 0; color: #6b7280; width: 90px;">Applicant</td><td style="padding: 6px 0; font-weight: bold;">${esc(applicantName)}</td></tr>
                    <tr><td style="padding: 6px 0; color: #6b7280;">Email</td><td style="padding: 6px 0;"><a href="mailto:${esc(applicantEmail)}">${esc(applicantEmail)}</a></td></tr>
                    <tr><td style="padding: 6px 0; color: #6b7280;">Position</td><td style="padding: 6px 0;">${esc(jobTitle)}</td></tr>
                </table>
                ${reviewUrl ? `<div style="margin: 22px 0;"><a href="${reviewUrl}" style="display: inline-block; background-color: #3B6BB5; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 8px;">Review in dashboard</a></div>` : ''}
                <p style="color: #9ca3af; font-size: 12px; margin-top: 16px;">Reply to this email to contact the applicant directly.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending new-application notice:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] New application notice for ${applicantEmail} delivered to ${to}`);
}

export async function sendOtpEmail(to: string, code: string, name: string, purpose: OtpPurpose = 'reset') {
    const apiKey = process.env.RESEND_API_KEY;

    // ── Dev fallback: no API key configured ──────────────────────────────────
    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] OTP for ${to} (${purpose.toUpperCase()})`);
        console.log(`CODE: ${code}`);
        console.log(`========================================\n`);
        return;
    }

    const subject = purpose === 'verification'
        ? 'Verify Your Pristine Account'
        : 'Pristine Password Reset Code';

    const bodyHeading = purpose === 'verification'
        ? 'Email Verification'
        : 'Password Reset';

    const bodyIntro = purpose === 'verification'
        ? 'Please use the code below to verify your email address and activate your account.'
        : 'Use the code below to reset your password. If you did not request this, please ignore this email.';

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject,
        text: `Hello ${name}, your ${purpose === 'verification' ? 'verification' : 'password reset'} code is: ${code}. It expires in 10 minutes.`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Pristine ${bodyHeading}</h2>
                <p>Hello ${name},</p>
                <p>${bodyIntro}</p>
                <div style="background-color: #F3F4F6; padding: 15px; font-size: 28px; font-weight: bold; text-align: center; letter-spacing: 8px; border-radius: 8px; margin: 24px 0; color: #111827;">
                    ${code}
                </div>
                <p style="color: #666; font-size: 12px;">This code will expire in 10 minutes.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] OTP email sent to ${to} (${purpose})`);
}

/**
 * Confirm to the applicant that we received their submission. `trackingUrl` is
 * an optional one-click access link (valid 7 days, same mechanism as the status
 * emails) so they can open their application without requesting a code. This is
 * NOT the access-code email — no code is sent; tracking later uses email + OTP.
 */
export async function sendApplicationReceivedEmail(
    to: string,
    name: string,
    jobTitle: string,
    trackingUrl?: string
) {
    const apiKey = process.env.RESEND_API_KEY;

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Application Received confirmation for ${to}`);
        console.log(`JOB: ${jobTitle}`);
        if (trackingUrl) console.log(`ACCESS LINK: ${trackingUrl}`);
        console.log(`========================================\n`);
        return;
    }

    const ctaHtml = trackingUrl
        ? `<div style="margin: 22px 0;">
                <a href="${trackingUrl}" style="display: inline-block; background-color: #3B6BB5; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 8px;">View your application</a>
            </div>
            <p style="color: #666; font-size: 12px;">This secure link is unique to you and expires in 7 days. After that, you can still track your application anytime from the candidate portal using your email and a one-time code.</p>`
        : `<p style="color: #666; font-size: 12px;">You can track your application anytime from the candidate portal using your email and a one-time code.</p>`;

    const ctaText = trackingUrl
        ? `\n\nView your application (secure link, expires in 7 days):\n${trackingUrl}`
        : '\n\nYou can track your application anytime from the candidate portal using your email and a one-time code.';

    const { error } = await resend.emails.send({
        from: `Pristine Careers <${FROM}>`,
        to,
        subject: `We received your application for ${jobTitle}`,
        text: `Hello ${name},\n\nThank you for applying for the position of ${jobTitle}. Your application has been received and our team will review it. We'll email you when its status changes.${ctaText}\n\nBest regards,\nPristine Staffing Team`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Application Received</h2>
                <p>Hello ${name},</p>
                <p>Thank you for applying for the position of <strong>${jobTitle}</strong>. Your application has been received and our team will review it.</p>
                <p style="color: #4B5563;">We'll email you whenever your application status changes. No action is needed from you right now.</p>
                ${ctaHtml}
                <p style="color: #9ca3af; font-size: 12px; margin-top: 16px;">If you didn't submit this application, you can safely ignore this email.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending application-received email to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Application received confirmation sent to ${to}`);
}

export async function sendApplicationAccessCodeEmail(to: string, code: string, name: string, jobTitle: string) {
    const apiKey = process.env.RESEND_API_KEY;

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Job Application Access Code for ${to}`);
        console.log(`JOB: ${jobTitle}`);
        console.log(`CODE: ${code}`);
        console.log(`========================================\n`);
        return;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject: `Your Application for ${jobTitle} - Access Code`,
        text: `Hello ${name},\n\nThank you for applying for the position of ${jobTitle}. You can track your application status using the access code: ${code}.\n\nBest regards,\nPristine Staffing Team`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Pristine Application Received</h2>
                <p>Hello ${name},</p>
                <p>Thank you for applying for the position of <strong>${jobTitle}</strong>.</p>
                <p>You can check and track your application status on our system using the access code below alongside your email:</p>
                <div style="background-color: #F3F4F6; padding: 15px; font-size: 28px; font-weight: bold; text-align: center; letter-spacing: 8px; border-radius: 8px; margin: 24px 0; color: #111827;">
                    ${code}
                </div>
                <p style="color: #666; font-size: 12px;">Please save this code to check your status later.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending application code to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Application access code email sent to ${to}`);
}

export async function sendApplicationTrackingOtpEmail(to: string, code: string) {
    const apiKey = process.env.RESEND_API_KEY;

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Tracking OTP for ${to}`);
        console.log(`CODE: ${code}`);
        console.log(`========================================\n`);
        return;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject: 'Your Pristine Application Access Code',
        text: `Use this one-time code to access your application: ${code}. The code expires in 10 minutes.`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Application Access Verification</h2>
                <p>Use the one-time code below to access your applications.</p>
                <div style="background-color: #F3F4F6; padding: 15px; font-size: 28px; font-weight: bold; text-align: center; letter-spacing: 8px; border-radius: 8px; margin: 24px 0; color: #111827;">
                    ${code}
                </div>
                <p style="color: #666; font-size: 12px;">This code expires in 10 minutes and can only be used to start a new access session.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending tracking OTP to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Tracking OTP email sent to ${to}`);
}

type ApplicationStatus = 'pending' | 'reviewed' | 'shortlisted' | 'rejected' | 'accepted' | 'changes_requested';

const statusLabelMap: Record<ApplicationStatus, string> = {
    pending: 'Pending',
    reviewed: 'Reviewed',
    shortlisted: 'Shortlisted',
    rejected: 'Rejected',
    accepted: 'Accepted',
    changes_requested: 'Changes Requested',
};

export async function sendApplicationStatusChangeEmail(
    to: string,
    name: string,
    jobTitle: string,
    status: ApplicationStatus,
    trackingUrl?: string,
    reason?: string
) {
    const apiKey = process.env.RESEND_API_KEY;
    const statusLabel = statusLabelMap[status] || status;
    const reasonText = (reason || '').trim();
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // Label the reason by what it is: changes requested vs a rejection.
    const reasonHeading = status === 'changes_requested' ? 'What we need you to update' : 'Reason';

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Application Status Update for ${to}`);
        console.log(`JOB: ${jobTitle}`);
        console.log(`STATUS: ${statusLabel}`);
        if (reasonText) console.log(`${reasonHeading.toUpperCase()}: ${reasonText}`);
        if (status === 'changes_requested') console.log(`HOW TO UPDATE:\n1. Open your application via the link below.\n2. Expand the section that needs changes and edit; click "Update" to replace a document.\n3. Click "Save updates" to submit — the application moves back to pending review.`);
        if (trackingUrl) console.log(`ACCESS LINK: ${trackingUrl}`);
        console.log(`========================================\n`);
        return;
    }

    const reasonHtml = reasonText
        ? `<div style="background-color: #FFF7ED; border: 1px solid #FED7AA; border-radius: 8px; padding: 14px; margin: 18px 0;">
                <p style="margin: 0; color: #9A3412; font-size: 12px; font-weight: 700;">${reasonHeading}</p>
                <p style="margin: 6px 0 0 0; color: #7C2D12; font-size: 14px; white-space: pre-wrap;">${esc(reasonText)}</p>
            </div>`
        : '';
    const reasonPlain = reasonText ? `\n\n${reasonHeading}:\n${reasonText}` : '';

    // When we ask for changes, spell out exactly how to update and re-submit so
    // the applicant isn't left guessing where to edit or how their changes save.
    const isChangesRequested = status === 'changes_requested';
    const howToHtml = isChangesRequested
        ? `<div style="background-color: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 8px; padding: 14px; margin: 18px 0;">
                <p style="margin: 0 0 8px 0; color: #1E40AF; font-size: 12px; font-weight: 700;">How to update your application</p>
                <ol style="margin: 0; padding-left: 18px; color: #1E3A8A; font-size: 14px; line-height: 1.6;">
                    <li>Open your application using the button below.</li>
                    <li>Expand the section that needs changes and edit your answers. To replace a document, click <strong>Update</strong> next to the file and upload a new one.</li>
                    <li>Click <strong>Save updates</strong> at the bottom to submit. Your application then moves back to pending review automatically.</li>
                </ol>
            </div>`
        : '';
    const howToPlain = isChangesRequested
        ? `\n\nHow to update your application:\n1. Open your application using the secure link below.\n2. Expand the section that needs changes and edit your answers. To replace a document, click "Update" next to the file and upload a new one.\n3. Click "Save updates" at the bottom to submit. Your application then moves back to pending review automatically.`
        : '';

    // One-click access link (valid 7 days) so applicants can open their
    // application straight from the email without requesting a new code.
    const ctaHtml = trackingUrl
        ? `<div style="margin: 22px 0;">
                <a href="${trackingUrl}" style="display: inline-block; background-color: #3B6BB5; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 8px;">View your application</a>
            </div>
            <p style="color: #666; font-size: 12px;">This secure link is unique to you and expires in 7 days. If it expires, you can still track your application anytime from the candidate portal using your email and a one-time code.</p>`
        : `<p style="color: #666; font-size: 12px;">You can continue tracking your application from the candidate portal using your email and access code.</p>`;

    const ctaText = trackingUrl
        ? `\n\nView your application (secure link, expires in 7 days):\n${trackingUrl}`
        : '';

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject: `Application Update: ${jobTitle} (${statusLabel})`,
        text: `Hello ${name},\n\nYour application for ${jobTitle} has been updated to: ${statusLabel}.${reasonPlain}${howToPlain}${ctaText}\n\nBest regards,\nPristine Staffing Team`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Pristine Application Update</h2>
                <p>Hello ${name},</p>
                <p>Your application for <strong>${jobTitle}</strong> has been updated.</p>
                <div style="background-color: #F3F4F6; padding: 14px; border-radius: 8px; margin: 18px 0;">
                    <p style="margin: 0; color: #4B5563; font-size: 12px;">Current Status</p>
                    <p style="margin: 6px 0 0 0; color: #111827; font-weight: 700; font-size: 20px;">${statusLabel}</p>
                </div>
                ${reasonHtml}
                ${howToHtml}
                ${ctaHtml}
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending status email to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Application status email sent to ${to}`);
}

/**
 * Invite an accepted applicant to complete onboarding — fill assigned
 * questionnaires and/or upload requested compliance documents — via a secure,
 * expiring one-click link. `expiresAt` drives the "expires in N days" copy.
 * Falls back to a console log in dev when no RESEND_API_KEY is configured.
 */
export async function sendOnboardingInviteEmail(
    to: string,
    name: string,
    onboardingUrl: string,
    expiresAt: Date
) {
    const apiKey = process.env.RESEND_API_KEY;
    const msLeft = expiresAt.getTime() - Date.now();
    const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Onboarding Invite for ${to}`);
        console.log(`LINK: ${onboardingUrl}`);
        console.log(`EXPIRES: ${expiresAt.toISOString()} (~${daysLeft} day(s))`);
        console.log(`========================================\n`);
        return;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Careers <${FROM}>`,
        to,
        subject: 'Complete your onboarding with Pristine',
        text: `Hello ${name},\n\nCongratulations and welcome! To continue onboarding, please complete the items we've requested — this may include a few questionnaires and uploading required documents.\n\nGet started (secure link, expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}):\n${onboardingUrl}\n\nIf the link expires, contact us and we'll send a new one.\n\nBest regards,\nPristine Staffing Team`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Complete Your Onboarding</h2>
                <p>Hello ${name},</p>
                <p>Congratulations and welcome! To continue your onboarding, please complete the items we've requested — this may include a few questionnaires and uploading required documents.</p>
                <div style="margin: 22px 0;">
                    <a href="${onboardingUrl}" style="display: inline-block; background-color: #3B6BB5; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 8px;">Start onboarding</a>
                </div>
                <p style="color: #666; font-size: 12px;">This secure link is unique to you and expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. If it expires, contact us and we'll send a new one.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending onboarding invite to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Onboarding invite sent to ${to}`);
}

export async function sendApplicationNoteNotificationEmail(
    recipients: string[],
    payload: {
        applicantName: string;
        applicantEmail: string;
        jobTitle: string;
        noteAuthor: string;
        noteText: string;
    }
) {
    const apiKey = process.env.RESEND_API_KEY;
    const toList = recipients.filter(Boolean);
    if (!toList.length) return;

    const notePreview = payload.noteText.length > 280
        ? `${payload.noteText.slice(0, 280)}...`
        : payload.noteText;

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Application Note Notification`);
        console.log(`RECIPIENTS: ${toList.join(', ')}`);
        console.log(`CANDIDATE: ${payload.applicantName} <${payload.applicantEmail}>`);
        console.log(`JOB: ${payload.jobTitle}`);
        console.log(`AUTHOR: ${payload.noteAuthor}`);
        console.log(`========================================\n`);
        return;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to: toList,
        subject: `Internal Note Added: ${payload.applicantName} (${payload.jobTitle})`,
        text: `An internal note was added by ${payload.noteAuthor}.\n\nCandidate: ${payload.applicantName} <${payload.applicantEmail}>\nJob: ${payload.jobTitle}\n\nNote:\n${notePreview}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Internal Application Note</h2>
                <p><strong>Author:</strong> ${payload.noteAuthor}</p>
                <p><strong>Candidate:</strong> ${payload.applicantName} (${payload.applicantEmail})</p>
                <p><strong>Job:</strong> ${payload.jobTitle}</p>
                <div style="background-color: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px; margin-top: 12px; white-space: pre-wrap; color: #111827;">
                    ${notePreview}
                </div>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending note notification:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Application note notification sent to ${toList.join(', ')}`);
}

export async function sendDocumentExpiryReminder(
    to: string,
    staffName: string,
    documentLabel: string,
    expiryDate: Date,
    daysUntilExpiry: number
) {
    const apiKey = process.env.RESEND_API_KEY;
    const isExpired = daysUntilExpiry <= 0;
    const expiryDateStr = expiryDate.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    });

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Document Expiry Reminder`);
        console.log(`TO: ${to}`);
        console.log(`STAFF: ${staffName}`);
        console.log(`DOCUMENT: ${documentLabel}`);
        console.log(`EXPIRY: ${expiryDateStr} (${daysUntilExpiry} days)`);
        console.log(`STATUS: ${isExpired ? 'EXPIRED' : 'EXPIRING'}`);
        console.log(`========================================\n`);
        return;
    }

    let subject: string;
    let urgencyColor: string;
    let urgencyText: string;

    if (isExpired) {
        subject = `URGENT: ${documentLabel} Has Expired`;
        urgencyColor = '#dc2626';
        urgencyText = 'This document has expired and requires immediate renewal.';
    } else if (daysUntilExpiry <= 7) {
        subject = `URGENT: ${documentLabel} Expires in ${daysUntilExpiry} Day${daysUntilExpiry === 1 ? '' : 's'}`;
        urgencyColor = '#ea580c';
        urgencyText = `This document expires on ${expiryDateStr}. Please renew it as soon as possible.`;
    } else {
        subject = `Reminder: ${documentLabel} Expires in ${daysUntilExpiry} Days`;
        urgencyColor = '#f59e0b';
        urgencyText = `Please plan to renew this document before ${expiryDateStr}.`;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject,
        text: `Hello ${staffName}, your ${documentLabel.toLowerCase()} document expires on ${expiryDateStr}. ${urgencyText}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <div style="background-color: ${urgencyColor}; color: white; padding: 16px; border-radius: 8px; margin-bottom: 20px;">
                    <h2 style="margin: 0; font-size: 20px;">Document Expiry Notice</h2>
                </div>
                <p>Hello ${staffName},</p>
                <p style="color: #dc2626; font-weight: bold; font-size: 16px;">${urgencyText}</p>
                <div style="background-color: #F3F4F6; padding: 16px; border-radius: 8px; margin: 16px 0; border-left: 4px solid ${urgencyColor};">
                    <p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">Document Type</p>
                    <p style="margin: 0 0 12px 0; font-weight: bold; color: #111827;">${documentLabel}</p>
                    <p style="margin: 0 0 8px 0; color: #666; font-size: 12px;">Expiry Date</p>
                    <p style="margin: 0; font-weight: bold; color: #111827; font-size: 16px;">${expiryDateStr}</p>
                </div>
                <p style="color: #666; font-size: 12px;">Please contact your administrator if you have any questions about document renewal requirements.</p>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending document expiry reminder to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Document expiry reminder sent to ${to} for ${documentLabel}`);
}

export async function sendStaffDocumentUploadNotification(
    to: string,
    staffName: string,
    documentLabel: string
) {
    const apiKey = process.env.RESEND_API_KEY;

    if (!apiKey) {
        console.log(`\n========================================`);
        console.log(`[DEV] Staff Document Upload Notification`);
        console.log(`TO: ${to}`);
        console.log(`STAFF: ${staffName}`);
        console.log(`DOCUMENT: ${documentLabel}`);
        console.log(`========================================\n`);
        return;
    }

    const { error } = await resend.emails.send({
        from: `Pristine Staffing <${FROM}>`,
        to,
        subject: `New Document Uploaded: ${documentLabel}`,
        text: `${staffName} has uploaded a new document: ${documentLabel}. Please review it in the staff management portal.`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
                <h2 style="color: #3B6BB5;">Document Upload Notification</h2>
                <p><strong>Staff Member:</strong> ${staffName}</p>
                <p><strong>Document Type:</strong> ${documentLabel}</p>
                <div style="background-color: #F3F4F6; padding: 14px; border-radius: 8px; margin: 18px 0;">
                    <p style="margin: 0; color: #666; font-size: 12px;">Please log in to the staff management portal to review and verify this document.</p>
                </div>
            </div>
        `,
    });

    if (error) {
        console.error(`[Mailer] Resend error sending document upload notification to ${to}:`, error);
        throw new Error(`Failed to send email: ${error.message}`);
    }

    console.log(`[Mailer] Document upload notification sent to ${to}`);
}

/**
 * Email an invoice to the contract's billing contact with the PDF attached.
 * In dev (no RESEND_API_KEY) it logs instead of sending, like the other mails.
 */
export async function sendInvoiceEmail(input: {
    to: string;
    invoiceId: string;
    billToName: string;
    clientName: string;
    periodLabel: string;
    total: string;
    balance: string;
    dueDate: string;
    note?: string;
    pdf: Uint8Array;
}) {
    const { to, invoiceId, billToName, clientName, periodLabel, total, balance, dueDate, note, pdf } = input;
    if (!process.env.RESEND_API_KEY) {
        console.log(`\n========== [DEV] Invoice email ==========`);
        console.log(`To: ${to} · ${invoiceId} · ${total} (balance ${balance}) · due ${dueDate} · PDF ${pdf.length} bytes`);
        console.log(`=========================================\n`);
        return;
    }
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const { error } = await resend.emails.send({
        from: `Pristine Health Staffing <${FROM}>`,
        to,
        replyTo: CONTACT_INBOX,
        subject: `Invoice ${invoiceId} from Pristine Health Staffing`,
        text: `Hello ${billToName},\n\nPlease find attached invoice ${invoiceId} for services provided to ${clientName}, ${periodLabel}.\n\nTotal: ${total}\nBalance due: ${balance}\nDue: ${dueDate}\n${note ? `\n${note}\n` : ''}\nThank you,\nPristine Health Staffing`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px; color: #111827;">
                <h2 style="color: #F97316; margin-top: 0;">Invoice ${esc(invoiceId)}</h2>
                <p>Hello ${esc(billToName)},</p>
                <p>Please find attached the invoice for services provided to <strong>${esc(clientName)}</strong>, ${esc(periodLabel)}.</p>
                <table style="font-size: 14px; border-collapse: collapse;">
                    <tr><td style="padding: 4px 16px 4px 0; color: #6b7280;">Total</td><td style="padding: 4px 0; font-weight: bold;">${esc(total)}</td></tr>
                    <tr><td style="padding: 4px 16px 4px 0; color: #6b7280;">Balance due</td><td style="padding: 4px 0; font-weight: bold;">${esc(balance)}</td></tr>
                    <tr><td style="padding: 4px 16px 4px 0; color: #6b7280;">Due</td><td style="padding: 4px 0;">${esc(dueDate)}</td></tr>
                </table>
                ${note ? `<p style="white-space: pre-line;">${esc(note)}</p>` : ''}
                <p>Thank you,<br/>Pristine Health Staffing</p>
            </div>`,
        attachments: [{ filename: `${invoiceId}.pdf`, content: Buffer.from(pdf) }],
    });
    if (error) throw new Error(`Could not send the invoice email: ${error.message}`);
}
