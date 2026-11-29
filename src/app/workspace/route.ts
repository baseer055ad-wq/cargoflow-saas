import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";

import { getActiveSubscription, getAuthContext, isAdminRole } from "@/lib/auth";

// Force fresh NFT trace by changing the traced file reference
const WORKSPACE_HTML_PATH = path.join(process.cwd(), "src/workspace-app/index.html");

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const context = await getAuthContext();

  if (!context.user || !context.profile) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", "/workspace");
    return NextResponse.redirect(login);
  }

  if (context.profile.suspended) {
    return NextResponse.redirect(new URL("/account?error=suspended", request.url));
  }

  if (!isAdminRole(context.profile.role)) {
    const subscription = await getActiveSubscription(context.supabase, context.user.id);
    if (!subscription) {
      return NextResponse.redirect(new URL("/subscribe?expired=1", request.url));
    }
  }

  try {
    const html = await readFile(WORKSPACE_HTML_PATH, "utf8");
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
          "default-src 'self' blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://api.frankfurter.dev; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      },
    });
  } catch (error) {
    console.error("Workspace HTML load failed", error);
    return new NextResponse("Workspace is temporarily unavailable.", { status: 500 });
  }
}
