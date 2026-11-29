"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";

interface Factor {
  id: string;
  friendly_name?: string;
}

export function MfaChallenge() {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      const supabase = createClient();
      const { data, error: listError } = await supabase.auth.mfa.listFactors();
      if (!active) return;
      if (listError) {
        setError(listError.message);
        setLoading(false);
        return;
      }
      const verified = (data?.totp || []).map((factor: { id: string; friendly_name?: string }) => ({
        id: factor.id,
        friendly_name: factor.friendly_name,
      }));
      setFactors(verified);
      setFactorId(verified[0]?.id || "");
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setError("");
    try {
      const supabase = createClient();
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
      if (challengeError) throw challengeError;
      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge.id,
        code: code.replace(/\s/g, ""),
      });
      if (verifyError) throw verifyError;
      window.location.href = "/admin";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That code could not be verified.");
      setBusy(false);
    }
  }

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/";
  }

  if (loading) {
    return <p className="form-field help">Checking your security settings…</p>;
  }

  if (factors.length === 0) {
    return (
      <div className="alert warn">
        No authenticator app is enrolled. <a href="/admin/security?enroll=1">Set up 2FA first</a>.
      </div>
    );
  }

  return (
    <form onSubmit={verify} className="auth-form">
      {factors.length > 1 ? (
        <div className="form-field">
          <label htmlFor="factor">Authenticator</label>
          <select id="factor" value={factorId} onChange={(event) => setFactorId(event.target.value)}>
            {factors.map((factor) => (
              <option key={factor.id} value={factor.id}>
                {factor.friendly_name || factor.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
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
          autoFocus
        />
        <span className="help">Open your authenticator app and enter the current CargoFlow code.</span>
      </div>
      {error ? <div className="alert error">{error}</div> : null}
      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? "Verifying…" : "Verify and continue"}
      </button>
      <button className="btn btn-secondary" type="button" onClick={signOut}>
        Sign out
      </button>
    </form>
  );
}
