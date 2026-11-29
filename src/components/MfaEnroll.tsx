"use client";

import { useState } from "react";

import { createClient } from "@/lib/supabase/client";

interface EnrollState {
  factorId: string;
  qr: string;
  secret: string;
}

export function MfaEnroll({ hasVerifiedFactor }: { hasVerifiedFactor: boolean }) {
  const [state, setState] = useState<EnrollState | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function startEnrollment() {
    setBusy(true);
    setError("");
    try {
      const supabase = createClient();
      const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
      if (listError) throw listError;

      for (const factor of factors?.all || []) {
        if (factor.status === "unverified") {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }

      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `CargoFlow admin ${new Date().toISOString().slice(0, 10)}`,
      });
      if (enrollError) throw enrollError;
      if (!data?.totp) throw new Error("Authenticator setup did not return a QR code.");

      setState({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start two-factor setup.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state) return;
    setBusy(true);
    setError("");
    try {
      const supabase = createClient();
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId: state.factorId,
      });
      if (challengeError) throw challengeError;

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: state.factorId,
        challengeId: challenge.id,
        code: code.replace(/\s/g, ""),
      });
      if (verifyError) throw verifyError;

      await fetch("/api/security/mfa-enabled", { method: "POST" }).catch(() => undefined);
      window.location.href = "/admin";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That code could not be verified.");
      setBusy(false);
    }
  }

  if (!state) {
    return (
      <div>
        {hasVerifiedFactor ? (
          <div className="alert success">
            An authenticator app is already enrolled. You can add a second device for backup if you want.
          </div>
        ) : (
          <div className="alert warn">
            Two-factor authentication is required for admin access. Set up an authenticator app before opening the admin
            dashboard.
          </div>
        )}
        {error ? <div className="alert error">{error}</div> : null}
        <button className="btn btn-primary" onClick={startEnrollment} disabled={busy} type="button">
          {busy ? "Starting…" : hasVerifiedFactor ? "Add another authenticator" : "Set up authenticator app"}
        </button>
      </div>
    );
  }

  return (
    <div>
      <p>
        Scan this QR code with Google Authenticator, Microsoft Authenticator, 1Password or any TOTP app. Then enter the
        six-digit code to confirm.
      </p>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start", margin: "16px 0" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={state.qr} alt="Authenticator QR code" width={190} height={190} style={{ border: "1px solid #e3edf1", borderRadius: 10 }} />
        <div>
          <small style={{ display: "block", fontSize: 9, letterSpacing: "0.08em", color: "#93a3b0", fontWeight: 800 }}>
            MANUAL SETUP KEY
          </small>
          <code style={{ display: "block", fontSize: 12, marginTop: 4, wordBreak: "break-all" }}>{state.secret}</code>
          <p className="form-field help" style={{ marginTop: 8 }}>
            Keep this key private. Anyone with it can generate codes for your account.
          </p>
        </div>
      </div>
      <form onSubmit={verify} className="form-grid one">
        <div className="form-field">
          <label htmlFor="mfa-code">Six-digit code</label>
          <input
            id="mfa-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
        </div>
        {error ? <div className="alert error">{error}</div> : null}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Verifying…" : "Verify and enable 2FA"}
        </button>
      </form>
    </div>
  );
}
