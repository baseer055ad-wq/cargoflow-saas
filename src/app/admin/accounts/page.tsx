import type { Metadata } from "next";

import { updatePaymentAccountAction } from "@/app/actions/admin";
import { DashboardShell } from "@/components/DashboardShell";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PaymentAccount } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Payment accounts" };
export const dynamic = "force-dynamic";

export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  const { data } = await admin.from("payment_accounts").select("*").order("sort_order", { ascending: true });
  const accounts = (data || []) as PaymentAccount[];

  return (
    <DashboardShell
      profile={profile}
      title="Payment receiving accounts"
      subtitle="Details shown to customers at checkout"
    >
      {params.message ? <div className="alert success">{params.message}</div> : null}
      {params.error ? <div className="alert error">{params.error}</div> : null}

      <div className="alert warn">
        <b>Only enter verified details.</b> Never publish an IBAN, SWIFT code or bank address until you have confirmed it
        with your bank. International customers are shown an assistance message while these fields are empty.
      </div>

      <div className="stack">
        {accounts.map((account) => {
          const international = account.method === "international";
          const configured = international
            ? Boolean(account.iban || account.account_number)
            : Boolean(account.account_number);
          return (
            <div className="dash-card" key={account.id}>
              <div className="dash-card-head">
                <div>
                  <h2>{account.label}</h2>
                  <p>
                    {account.method.toUpperCase()} · currencies: {account.currencies.join(", ")} · updated{" "}
                    {formatDate(account.updated_at)}
                  </p>
                </div>
                <span className={`badge ${account.is_active ? "active" : "draft"}`}>
                  {account.is_active ? "Active" : "Hidden"}
                </span>
              </div>

              {international && !configured ? (
                <div className="alert info">
                  International details are not configured. Customers will be told to contact support instead of sending
                  money.
                </div>
              ) : null}

              <form action={updatePaymentAccountAction} className="form-grid">
                <input type="hidden" name="id" value={account.id} />
                <div className="form-field">
                  <label htmlFor={`label-${account.id}`}>Display label</label>
                  <input id={`label-${account.id}`} name="label" type="text" defaultValue={account.label} required />
                </div>
                <div className="form-field">
                  <label htmlFor={`title-${account.id}`}>Account title</label>
                  <input id={`title-${account.id}`} name="accountTitle" type="text" defaultValue={account.account_title || ""} />
                </div>
                <div className="form-field">
                  <label htmlFor={`number-${account.id}`}>Account number / IBAN</label>
                  <input
                    id={`number-${account.id}`}
                    name="accountNumber"
                    type="text"
                    defaultValue={account.account_number || ""}
                    placeholder={international ? "IBAN or local account number" : "Account number"}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor={`bank-${account.id}`}>Bank name</label>
                  <input id={`bank-${account.id}`} name="bankName" type="text" defaultValue={account.bank_name || ""} />
                </div>
                <div className="form-field">
                  <label htmlFor={`iban-${account.id}`}>IBAN</label>
                  <input
                    id={`iban-${account.id}`}
                    name="iban"
                    type="text"
                    defaultValue={account.iban || ""}
                    placeholder="Leave blank until verified"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor={`swift-${account.id}`}>SWIFT / BIC</label>
                  <input
                    id={`swift-${account.id}`}
                    name="swift"
                    type="text"
                    defaultValue={account.swift || ""}
                    placeholder="Leave blank until verified"
                  />
                </div>
                <div className="form-field span2">
                  <label htmlFor={`bank-address-${account.id}`}>Bank address</label>
                  <input
                    id={`bank-address-${account.id}`}
                    name="bankAddress"
                    type="text"
                    defaultValue={account.bank_address || ""}
                  />
                </div>
                <div className="form-field span2">
                  <label htmlFor={`instructions-${account.id}`}>Customer instructions</label>
                  <textarea
                    id={`instructions-${account.id}`}
                    name="instructions"
                    rows={3}
                    defaultValue={account.instructions || ""}
                  />
                </div>
                <label className="checkbox-row span2">
                  <input type="checkbox" name="isActive" defaultChecked={account.is_active} />
                  Show this account to customers
                </label>
                <div className="form-field span2">
                  <button className="btn btn-primary" type="submit">
                    Save {account.label}
                  </button>
                </div>
              </form>
            </div>
          );
        })}
      </div>
    </DashboardShell>
  );
}
