import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";

import { getActiveSubscription, getAuthContext, isAdminRole } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED: Record<string, string> = {
  "app.js": "text/javascript; charset=utf-8",
  "styles.css": "text/css; charset=utf-8",
  "favicon.svg": "image/svg+xml",
  "lib/xlsx.min.js": "text/javascript; charset=utf-8",
  "lib/pdf-lib.min.js": "text/javascript; charset=utf-8",
  "lib/jszip.min.js": "text/javascript; charset=utf-8",
  "lib/exceljs.min.js": "text/javascript; charset=utf-8",
};

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await context.params;
  const name = segments.join("/");

  if (!ALLOWED[name]) {
    return new NextResponse("Not found", { status: 404 });
  }

  const auth = await getAuthContext();
  if (!auth.user || !auth.profile) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  if (auth.profile.suspended) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  if (!isAdminRole(auth.profile.role)) {
    const subscription = await getActiveSubscription(auth.supabase, auth.user.id);
    if (!subscription) {
      return new NextResponse("Subscription required", { status: 402 });
    }
  }

  try {
    const filePath = path.join(process.cwd(), "src/workspace-app/assets", name);
    const file = await readFile(filePath);
    return new NextResponse(new Uint8Array(file), {
      status: 200,
      headers: {
        "Content-Type": ALLOWED[name],
        "Cache-Control": "private, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
