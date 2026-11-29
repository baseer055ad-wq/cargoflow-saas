import Link from "next/link";

export function MarketingFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-brand">
          <Link className="logo" href="/">
            <span className="logo-mark">
              <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
                <path d="M5 29 24 38 43 29 24 20 5 29Z" stroke="currentColor" strokeWidth="3" />
                <path d="M24 11v27M14 17l10-6 10 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                <path d="M7 39c5 3 9 3 14 0s9-3 14 0 9 3 13 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </span>
            <span className="logo-text">
              <b>CargoFlow</b>
              <small>Pakistan workspace</small>
            </span>
          </Link>
          <p>Independent import &amp; export document preparation for Pakistani traders and international logistics teams.</p>
          <div className="landing-footer-links">
            <Link href="/legal/about">About</Link>
            <Link href="/legal/privacy">Privacy</Link>
            <Link href="/legal/terms">Terms</Link>
            <Link href="/legal/refund-policy">Refunds</Link>
            <Link href="/support">Support</Link>
          </div>
        </div>
        <div className="footer-col">
          <b>Product</b>
          <a href="/#features">Features</a>
          <a href="/#pricing">Pricing</a>
          <Link href="/account">Open workspace</Link>
          <Link href="/login">Sign in</Link>
        </div>
        <div className="footer-col">
          <b>Contact</b>
          <a href="https://wa.me/923202089445" target="_blank" rel="noopener">WhatsApp: 0320 2089445</a>
          <a href="mailto:baseer.055.ad@iqra.edu.pk">baseer.055.ad@iqra.edu.pk</a>
          <Link href="/support">Contact form</Link>
          <Link href="/legal/payment-instructions">Payment instructions</Link>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>© 2026 CargoFlow. All rights reserved.</span>
        <span>
          CargoFlow is not an official customs, bank or shipping-line portal. Verify all final documents before submission.
        </span>
      </div>
    </footer>
  );
}
