import Link from "next/link";

export function AuthShell({
  title,
  subtitle,
  children,
  asideTitle = "One workspace.\nEvery shipment.",
  asideText = "Invoices, packing lists, BL worksheets, GD preparation, freight calculations and exchange rates — connected in one clean workspace.",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  asideTitle?: string;
  asideText?: string;
}) {
  return (
    <div className="auth-shell">
      <div className="auth-panel">
        <div className="auth-panel-inner">
          <Link className="auth-brand" href="/">
            <span className="dash-brand-mark">
              <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
                <path d="M5 29 24 38 43 29 24 20 5 29Z" stroke="currentColor" strokeWidth="3" />
                <path d="M24 11v27M14 17l10-6 10 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                <path d="M7 39c5 3 9 3 14 0s9-3 14 0 9 3 13 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </span>
            <span>
              <b>CargoFlow</b>
              <small>Pakistan workspace</small>
            </span>
          </Link>
          <h1>{title}</h1>
          {subtitle ? <p className="auth-sub">{subtitle}</p> : null}
          {children}
          <p className="auth-note">
            Protected by secure sign-in and private database access. CargoFlow never asks for your card PIN, OTP or bank
            password.
          </p>
        </div>
      </div>
      <aside className="auth-aside" aria-hidden="true">
        <div className="auth-aside-inner">
          <span className="eyebrow">CARGOFLOW / PAKISTAN</span>
          <h2>{asideTitle}</h2>
          <p>{asideText}</p>
          <ul>
            <li>Commercial &amp; proforma invoices</li>
            <li>Packing lists and shipping worksheets</li>
            <li>Freight, landed cost and FX tools</li>
            <li>Private cloud workspace, per account</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
