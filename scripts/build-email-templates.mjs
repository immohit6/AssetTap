// Builds the branded Supabase Auth e-mail templates in supabase/templates/ from one layout, so all five look the same.
// Run: node scripts/build-email-templates.mjs   (then paste each file into Supabase → Authentication → Email Templates;
// see docs/EMAIL_SETUP.md). Links use the token-hash style that /auth/confirm accepts. No external images or trackers.
import { writeFileSync } from "node:fs";

const BRAND = "#0f766e";
const layout = ({ preheader, heading, body, button, link, after }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<span style="display:none;max-height:0;overflow:hidden">${preheader}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${BRAND};padding:20px 28px;color:#ffffff"><span style="font-size:22px;font-weight:bold">AssetTap</span><br><span style="font-size:13px;opacity:.9">Scan. Collect. Return.</span></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:22px">${heading}</h1>
${body}
<p style="margin:24px 0"><a href="${link}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${button}</a></p>
<p style="font-size:13px;color:#475569">If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all">${link}</span></p>
${after}
</td></tr>
<tr><td style="padding:16px 28px;background:#f8fafc;font-size:12px;color:#64748b">You received this because of activity on an AssetTap account. AssetTap staff will never ask for your password or authenticator codes. Questions: admin@assettap.com.au</td></tr>
</table></td></tr></table></body></html>
`;
const p = (t) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${t}</p>`;
const ignore = p("If you didn't ask for this, you can ignore this email. Nothing will change.");
const confirm = (type, next) => `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}&amp;next=${next}`;

const templates = {
  "confirmation.html": { subject: "Confirm your AssetTap account", preheader: "One click to confirm your email and set up your facility.",
    heading: "Confirm your email", body: p("Welcome to AssetTap. Please confirm this email address to finish creating your manager account.") + p("Next you'll choose your plan and set up your facility."),
    button: "Confirm my email", link: confirm("signup", "/onboarding"), after: p("This link expires in 24 hours.") + ignore },
  "recovery.html": { subject: "Reset your AssetTap password", preheader: "Use this link to choose a new password.",
    heading: "Reset your password", body: p("We received a request to reset the password for your AssetTap account."),
    button: "Choose a new password", link: confirm("recovery", "/reset-password"), after: p("This link expires in 1 hour and can be used once.") + ignore },
  "magic_link.html": { subject: "Your AssetTap sign-in link", preheader: "Use this link to sign in to AssetTap.",
    heading: "Sign in to AssetTap", body: p("Use the button below to sign in."),
    button: "Sign in", link: confirm("magiclink", "/manage"), after: p("This link expires soon and can be used once.") + ignore },
  "email_change.html": { subject: "Confirm your new AssetTap email", preheader: "Confirm the change to your account email.",
    heading: "Confirm your new email", body: p("Please confirm that you want to change your AssetTap sign-in email from {{ .Email }} to {{ .NewEmail }}."),
    button: "Confirm new email", link: confirm("email_change", "/manage"), after: p("If you didn't ask for this change, contact admin@assettap.com.au straight away.") },
  "invite.html": { subject: "You've been invited to AssetTap", preheader: "Accept your invitation to manage equipment in AssetTap.",
    heading: "You've been invited", body: p("You've been invited to help manage equipment in AssetTap. Accept the invitation to create your sign-in."),
    button: "Accept invitation", link: confirm("invite", "/manage"), after: ignore },
};

const subjects = {};
for (const [file, t] of Object.entries(templates)) {
  writeFileSync(new URL(`../supabase/templates/${file}`, import.meta.url), layout(t));
  subjects[file] = t.subject;
}
writeFileSync(new URL("../supabase/templates/subjects.json", import.meta.url), JSON.stringify(subjects, null, 2) + "\n");
console.log("Wrote", Object.keys(templates).length, "templates");
