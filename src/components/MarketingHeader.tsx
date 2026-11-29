"use client";

import Link from "next/link";
import { useState } from "react";

export function MarketingHeader({ signedIn = false }: { signedIn?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link className="logo" href="/" aria-label="CargoFlow home">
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

        <nav className={`site-nav ${open ? "open" : ""}`} aria-label="Main navigation">
          <a href="/#features" onClick={() => setOpen(false)}>Features</a>
          <a href="/#how" onClick={() => setOpen(false)}>How it works</a>
          <a href="/#pricing" onClick={() => setOpen(false)}>Pricing</a>
          <a href="/#faq" onClick={() => setOpen(false)}>FAQ</a>
        </nav>

        <div className="header-actions">
          <Link className="btn btn-quiet" href={signedIn ? "/account" : "/login"}>
            {signedIn ? "My account" : "Sign in"}
          </Link>
          <a className="btn btn-primary" href="/#pricing">Get access</a>
          <button
            className="menu-btn"
            aria-label="Toggle menu"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "✕" : "☰"}
          </button>
        </div>
      </div>
    </header>
  );
}
