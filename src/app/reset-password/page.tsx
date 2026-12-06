import type { Metadata } from "next";

import { ResetPasswordClient } from "./ResetPasswordClient";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; mfa_required?: string }>;
}) {
  const params = await searchParams;
  return <ResetPasswordClient initialSearchParams={params} />;
}