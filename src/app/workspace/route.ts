import { NextResponse, type NextRequest } from "next/server";

import { getActiveSubscription, getAuthContext, isAdminRole } from "@/lib/auth";

// Force function rebuild - workspace HTML with jszip.min.js for Excel export
const WORKSPACE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#081628">
<meta name="robots" content="noindex">
<title>CargoFlow | Workspace</title>
<!-- v10 -->
<link rel="icon" href="/workspace/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/workspace/assets/styles.css">
<script src="/workspace/assets/lib/xlsx.min.js"></script>
<script src="/workspace/assets/lib/pdf-lib.min.js"></script>
<script src="/workspace/assets/lib/jszip.min.js"></script>
<script src="/workspace/assets/lib/exceljs.min.js"></script>
</head>
<body>
<div class="app-shell"><aside class="sidebar" id="sidebar"><div class="brand" data-page="dashboard" role="button" tabindex="0"><span class="brand-mark"><svg viewBox="0 0 48 48" fill="none"><path d="M5 29 24 38 43 29 24 20 5 29Z" stroke="currentColor" stroke-width="3"/><path d="M24 11v27M14 17l10-6 10 6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M7 39c5 3 9 3 14 0s9-3 14 0 9 3 13 0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></span><span><b>CargoFlow</b><small>Pakistan workspace</small></span></div>
<div class="nav-heading">WORKSPACE</div><nav class="nav" id="nav"><button class="nav-link active" data-page="dashboard"><span class="ico">◈</span> Overview</button><button class="nav-link" data-page="shipments"><span class="ico">▤</span> Shipments</button><button class="nav-link" data-page="documents"><span class="ico">▣</span> Documents</button><button class="nav-link" data-page="parties"><span class="ico">♧</span> Party directory</button><button class="nav-link" data-page="products"><span class="ico">⬡</span> Product library</button><div class="nav-heading subt">TOOLS</div><button class="nav-link" data-page="freight"><span class="ico">▥</span> Freight calculator</button><button class="nav-link" data-page="currency"><span class="ico">⇄</span> Exchange rates</button><button class="nav-link" data-page="settings"><span class="ico">⚙</span> Settings & backup</button></nav>
<div class="sidebar-bottom"><span class="dot"></span><div><b>Private cloud workspace</b><small>Saved to your account</small></div></div></aside>
<div class="main-area"><header class="topbar"><div class="top-left"><button id="mobileMenu" class="icon-btn menu-mobile" aria-label="Toggle menu">☰</button><div class="breadcrumb">Workspace <span>/</span> <strong id="bread">Overview</strong></div></div><div class="top-actions"><span id="netStatus" class="status"><span class="dot"></span> Checking connection</span><button class="top-btn" id="backupTop" title="Export your saved data">⇩ <span>Backup</span></button><a class="top-btn" href="/account" title="Account and billing">Account</a><div class="avatar">CF</div></div></header><main id="main"></main><footer class="footer">CargoFlow · Pakistan edition <span>Independent document preparation tool — not an official customs portal</span></footer></div></div>
<div id="toast" role="status" aria-live="polite"></div>
<script src="/workspace/assets/app.js"></script>
</body>
</html>`;

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const revalidate = 0;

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

  return new NextResponse(WORKSPACE_HTML, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self' blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://api.frankfurter.dev; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    },
  });
}