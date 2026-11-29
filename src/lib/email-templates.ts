import { escapeHtml, formatDate, formatMoney, planLabel, paymentMethodLabel, siteUrl } from "./utils";

interface EmailContent {
  subject: string;
  html: string;
}

function layout(title: string, body: string, footerNote?: string): string {
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f5f7fb;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(title)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f7fb;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e5ebf1;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
        <tr>
          <td style="background:#071827;padding:22px 26px;">
            <div style="font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.4px;">CargoFlow</div>
            <div style="font-size:10px;color:#8fb3c8;letter-spacing:0.12em;margin-top:3px;">PAKISTAN WORKSPACE</div>
          </td>
        </tr>
        <tr><td style="padding:28px 26px 8px;">
          <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#102b3d;letter-spacing:-0.6px;">${escapeHtml(title)}</h1>
          ${body}
        </td></tr>
        <tr><td style="padding:18px 26px 26px;">
          <div style="border-top:1px solid #e9eff3;padding-top:16px;font-size:11px;line-height:1.6;color:#8a9baa;">
            ${footerNote || "CargoFlow is an independent import &amp; export document preparation workspace. It is not an official customs, bank or shipping-line portal."}
          </div>
        </td></tr>
      </table>
      <div style="max-width:600px;margin:12px auto 0;font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#9aabb8;text-align:center;">
        CargoFlow · <a href="${siteUrl()}" style="color:#0b8d9a;text-decoration:none;">cargoflowpk.xyz</a>
      </div>
    </td></tr>
  </table>
</body>
</html>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 14px;font-size:14px;line-height:1.7;color:#52697a;">${text}</p>`;
}

function button(label: string, href: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0 8px;"><tr><td style="border-radius:9px;background:#0f9fa8;"><a href="${href}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:800;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
}

function detailTable(rows: Array<[string, string]>): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#f8fafc;border:1px solid #e7eef2;border-radius:10px;font-size:12px;color:#52697a;">
    ${rows
      .map(
        ([label, value]) =>
          `<tr><td style="padding:9px 13px;border-bottom:1px solid #edf2f5;color:#8192a2;width:42%;">${escapeHtml(label)}</td><td style="padding:9px 13px;border-bottom:1px solid #edf2f5;font-weight:700;color:#24465b;">${escapeHtml(value)}</td></tr>`,
      )
      .join("")}
  </table>`;
}

export function adminPaymentSubmitted(input: {
  paymentId: string;
  customerName: string;
  companyName: string;
  email: string;
  phone: string;
  countryCode: string;
  plan: "monthly" | "yearly";
  amount: number;
  currency: string;
  method: string;
  transactionId: string;
  paymentDate: string;
}): EmailContent {
  const adminUrl = `${siteUrl()}/admin/payments/${input.paymentId}`;
  return {
    subject: `Payment awaiting verification — ${input.customerName}`,
    html: layout(
      "New payment awaiting verification",
      `${paragraph("A customer has submitted a payment receipt. Verify the money in the receiving account before approving.")}
       ${detailTable([
         ["Customer", input.customerName],
         ["Company", input.companyName],
         ["Email", input.email],
         ["Phone", input.phone],
         ["Country", input.countryCode],
         ["Plan", planLabel(input.plan)],
         ["Expected amount", formatMoney(input.amount, input.currency)],
         ["Method", paymentMethodLabel(input.method)],
         ["Transaction ID", input.transactionId],
         ["Payment date", formatDate(input.paymentDate)],
       ])}
       ${button("Review payment", adminUrl)}
       ${paragraph('<span style="color:#9a6a28;font-weight:700;">A receipt screenshot is not proof of payment.</span> Confirm the actual funds in your Easypaisa or MCB account first.')}`,
    ),
  };
}

export function customerPaymentSubmitted(input: {
  name: string;
  plan: "monthly" | "yearly";
  amount: number;
  currency: string;
  transactionId: string;
  method: string;
}): EmailContent {
  return {
    subject: "We received your CargoFlow payment submission",
    html: layout(
      "Payment submitted for verification",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("Thank you — your payment details and receipt have been received. Your subscription will be activated after the payment is verified by our team. You will get another email as soon as it is approved.")}
       ${detailTable([
         ["Plan", planLabel(input.plan)],
         ["Amount", formatMoney(input.amount, input.currency)],
         ["Method", paymentMethodLabel(input.method)],
         ["Transaction ID", input.transactionId],
         ["Status", "Pending verification"],
       ])}
       ${paragraph("You can check the status anytime from your CargoFlow account dashboard.")}
       ${button("Open my account", `${siteUrl()}/account`)}`,
    ),
  };
}

export function paymentApproved(input: {
  name: string;
  plan: "monthly" | "yearly";
  expiresAt: string;
  amount: number;
  currency: string;
}): EmailContent {
  return {
    subject: "Your CargoFlow subscription is active",
    html: layout(
      "Your workspace is unlocked",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("Your payment has been verified. All CargoFlow premium features are now unlocked.")}
       ${detailTable([
         ["Plan", planLabel(input.plan)],
         ["Amount received", formatMoney(input.amount, input.currency)],
         ["Access expires", formatDate(input.expiresAt)],
         ["Status", "Active"],
       ])}
       ${button("Open CargoFlow workspace", `${siteUrl()}/workspace`)}
       ${paragraph("Your documents and business data are saved to your private workspace. You can sign in from another device with the same account.")}`,
    ),
  };
}

export function paymentRejected(input: { name: string; reason: string; paymentId: string }): EmailContent {
  return {
    subject: "CargoFlow payment could not be verified",
    html: layout(
      "Payment verification unsuccessful",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("We could not verify the payment you submitted. Your access has not been activated.")}
       ${detailTable([
         ["Reference", input.paymentId],
         ["Reason", input.reason || "The payment could not be matched to the receiving account."],
       ])}
       ${paragraph("If you believe this is a mistake, reply to this email or contact support with your transaction receipt.")}
       ${button("Contact support", `${siteUrl()}/support`)}`,
    ),
  };
}

export function infoRequested(input: { name: string; note: string; paymentId: string }): EmailContent {
  return {
    subject: "More information needed for your CargoFlow payment",
    html: layout(
      "We need a little more information",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("We are reviewing your payment and need one more detail before we can approve it.")}
       ${detailTable([
         ["Payment reference", input.paymentId],
         ["What we need", input.note || "Please send a clearer receipt or confirm the transaction reference."],
       ])}
       ${button("Open my account", `${siteUrl()}/account/payments`)}
       ${paragraph("You can reply to this email with the requested information.")}`,
    ),
  };
}

export function expiryReminder(input: {
  name: string;
  days: number;
  expiresAt: string;
  plan: "monthly" | "yearly";
}): EmailContent {
  const when = input.days <= 0 ? "today" : `in ${input.days} day${input.days === 1 ? "" : "s"}`;
  return {
    subject:
      input.days <= 0
        ? "Your CargoFlow subscription expires today"
        : `Your CargoFlow subscription expires ${when}`,
    html: layout(
      input.days <= 0 ? "Your subscription expires today" : "Your subscription is expiring soon",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph(`Your ${planLabel(input.plan)} access ${input.days <= 0 ? "expires today" : `expires ${when}`}. Your saved documents will stay safe, but premium tools will lock after the expiry date.`)}
       ${detailTable([
         ["Plan", planLabel(input.plan)],
         ["Expiry date", formatDate(input.expiresAt)],
       ])}
       ${button("Renew my subscription", `${siteUrl()}/subscribe`)}
       ${paragraph("Renew before expiry and your remaining days are added to the new period.")}`,
    ),
  };
}

export function manualAccessGranted(input: {
  name: string;
  plan: "monthly" | "yearly";
  expiresAt: string;
}): EmailContent {
  return {
    subject: "CargoFlow access has been granted",
    html: layout(
      "Your CargoFlow access is ready",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("An administrator has granted you access to CargoFlow Professional.")}
       ${detailTable([
         ["Plan", planLabel(input.plan)],
         ["Access expires", formatDate(input.expiresAt)],
       ])}
       ${button("Open CargoFlow workspace", `${siteUrl()}/workspace`)}`,
    ),
  };
}

export function subscriptionExpired(input: {
  name: string;
  plan: "monthly" | "yearly";
  expiresAt: string;
}): EmailContent {
  return {
    subject: "Your CargoFlow subscription has expired",
    html: layout(
      "Your subscription has expired",
      `${paragraph(`Assalam o Alaikum ${escapeHtml(input.name)},`)}
       ${paragraph("Your CargoFlow Professional access has ended. Your saved documents are safe, but premium tools are now locked until you renew.")}
       ${detailTable([
         ["Plan", planLabel(input.plan)],
         ["Expired on", formatDate(input.expiresAt)],
         ["Status", "Expired"],
       ])}
       ${button("Renew my subscription", `${siteUrl()}/subscribe`)}
       ${paragraph("Renew any time to restore access. Your existing records will still be there.")}`,
    ),
  };
}

export function supportRequestAdmin(input: {
  name: string;
  email: string;
  subject: string;
  message: string;
}): EmailContent {
  return {
    subject: `CargoFlow support request — ${input.subject}`,
    html: layout(
      "New support request",
      `${detailTable([
        ["Name", input.name],
        ["Email", input.email],
        ["Subject", input.subject],
      ])}
       ${paragraph(escapeHtml(input.message).replace(/\n/g, "<br>"))}
       ${button("Open admin dashboard", `${siteUrl()}/admin`)}`,
    ),
  };
}
