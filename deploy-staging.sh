#!/usr/bin/env bash
# =============================================================================
# CargoFlow Staging Redeployment Script (Validated & Fixed)
# - Proper dotenv parsing (handles spaces, angle brackets in EMAIL_FROM)
# - Production environment completely isolated (NO .env* fallback during build)
# - Explicit staging Site ID & context
# - ONE clean Netlify-managed build: `netlify build` runs the Next.js plugin
#   packaging hooks (onPreBuild → next build → onBuild/onPostBuild), producing
#   serverless functions, middleware and static assets from the SAME build.
#   No --dir overrides, no moving .next.
# - Stale function caches wiped before build; running `next dev` stopped first
# - Security scan runs on the FINAL PACKAGED artifacts (.next + .netlify)
# - Private draft deploy first → asset/content-type verification → gate →
#   atomic promotion via restoreSiteDeploy → final live verification
# - Zero secret exposure in output
# - Read-only security log review
# =============================================================================

set -euo pipefail

# -----------------------------------------------------------------------------
# Configuration (constants only)
# -----------------------------------------------------------------------------
readonly STAGING_SITE_ID="4b8e036d-0be9-4f9e-8fa9-284a59c93f23"
readonly STAGING_PROJECT="nbimswrapaapstgawkrs"
readonly ENV_STAGING=".env.staging"
readonly NETLIFY_TOML="netlify.toml"
readonly VERIFY_SCRIPT="verify-staging-redacted.js"
# Netlify Runtime v5 / @netlify/plugin-nextjs v5 contract:
#   1. `netlify build` runs the plugin's onPreBuild/onBuild/onPostBuild hooks.
#      The plugin invokes `next build` (netlify.toml build command) and then
#      packages the output into .netlify/: serverless functions in
#      .netlify/functions-internal, published statics in .netlify/static,
#      edge/middleware bundles — ALL derived from the SAME .next build.
#   2. `netlify deploy --no-build` uploads that packaged output.
#      Passing --dir, or moving .next elsewhere, bypasses this and ships a
#      deploy whose HTML references chunks that were never published
#      (the failure mode of deploy 6b1c1f199283bf92aac59d6b: unstyled page,
#      every /_next chunk 404).
readonly BUILD_DIR=".next"
readonly PACKAGED_DIR=".netlify"
readonly PROD_ENV_BACKUP_DIR="/tmp/cargoflow-env-backup-$$"

# Colors
readonly RED='\033[0;31m'
readonly GREEN='\033[0;32m'
readonly YELLOW='\033[1;33m'
readonly BLUE='\033[0;34m'
readonly NC='\033[0m'

log() { echo -e "${BLUE}[INFO]${NC} $*"; }
ok() { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
err() { echo -e "${RED}[ERR]${NC} $*"; }

# -----------------------------------------------------------------------------
# Cleanup: restore production env files on exit
# -----------------------------------------------------------------------------
cleanup() {
  [[ -d "$PROD_ENV_BACKUP_DIR" ]] || return
  for f in .env.local .env.production .env.production.local .env.development .env.development.local .env; do
    [[ -f "$PROD_ENV_BACKUP_DIR/$f" ]] && mv "$PROD_ENV_BACKUP_DIR/$f" . && log "Restored $f"
  done
  rmdir "$PROD_ENV_BACKUP_DIR" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# -----------------------------------------------------------------------------
# Phase 0: Preflight (no deployment)
# -----------------------------------------------------------------------------
preflight() {
  log "Phase 0: Preflight checks"
  cd "$(dirname "$0")"

  [[ -f "$NETLIFY_TOML" ]] || { err "netlify.toml not found"; return 1; }
  [[ -f "$ENV_STAGING" ]] || { err "$ENV_STAGING not found"; return 1; }
  [[ -f "$VERIFY_SCRIPT" ]] || { err "$VERIFY_SCRIPT not found"; return 1; }

  # Verify Netlify linked to STAGING site
  local linked_id
  linked_id=$(node -e "console.log(JSON.parse(require('fs').readFileSync('.netlify/state.json', 'utf8')).siteId)" 2>/dev/null)
  [[ "$linked_id" == "$STAGING_SITE_ID" ]] || {
    err "Netlify linked site ID mismatch: got '$linked_id', expected '$STAGING_SITE_ID'"
    return 1
  }
  ok "Netlify linked to staging site: $STAGING_SITE_ID"

  # Verify SSO protection enabled (proper JSON parsing)
  local site_json sso_login sso_ctx
  site_json=$(npx netlify api getSite --data "{\"site_id\":\"$STAGING_SITE_ID\"}" 2>/dev/null)
  sso_login=$(echo "$site_json" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).sso_login)")
  sso_ctx=$(echo "$site_json" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).sso_login_context)")
  [[ "$sso_login" == "true" && "$sso_ctx" == "all" ]] && ok "Team SSO login enforced (sso_login: true, context: all)" || warn "SSO not fully enforced — verify in dashboard"

  # Required tools
  command -v node >/dev/null && command -v npm >/dev/null && npx --version >/dev/null || {
    err "Node/npm/npx not available"; return 1
  }
  ok "Node/npm/npx available"

  # Verify dotenv parser available
  node -e "require('dotenv')" 2>/dev/null || { err "dotenv package not installed"; return 1; }
  ok "dotenv parser available"

  # Verify production project ref NOT in staging env
  local staging_ref prod_ref
  staging_ref=$(grep '^NEXT_PUBLIC_SUPABASE_URL' "$ENV_STAGING" | grep -oE '[a-z0-9]{20}\.supabase\.co' | cut -d. -f1)
  prod_ref=$(grep '^NEXT_PUBLIC_SUPABASE_URL' .env.local 2>/dev/null | grep -oE '[a-z0-9]{20}\.supabase\.co' | cut -d. -f1)
  [[ "$staging_ref" == "$STAGING_PROJECT" ]] || { err "Staging env has wrong project ref: $staging_ref"; return 1; }
  ok "Staging env project ref: $staging_ref"
  [[ -n "$prod_ref" ]] && log "Production project ref detected in .env.local: $prod_ref (will be isolated during build)"
}

# -----------------------------------------------------------------------------
# Phase 1: Isolate production environment files + stop local dev server
# -----------------------------------------------------------------------------
stop_dev_server() {
  # Requirement 2: the running `next dev` must not interfere with the build
  # (it holds .next locks and rewrites .next/dev concurrently). Stop ONLY the
  # dev server belonging to this project — nothing else.
  local killed=0 pid cwd
  for pid in $(pgrep -f "node_modules/.bin/next dev" 2>/dev/null || true); do
    cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep '^n' | sed 's/^n//' || true)
    if [[ "$cwd" == "$PWD" || "$cwd" == "$PWD"/* ]]; then
      kill "$pid" 2>/dev/null && killed=1 && log "Stopped local next dev (pid $pid)"
    fi
  done
  # Orphaned next-server children of this project's dev runs
  for pid in $(pgrep -f "next-server" 2>/dev/null || true); do
    cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep '^n' | sed 's/^n//' || true)
    if [[ "$cwd" == "$PWD" || "$cwd" == "$PWD"/* ]]; then
      kill "$pid" 2>/dev/null && killed=1 && log "Stopped orphaned next-server (pid $pid)"
    fi
  done
  sleep 1
  [[ "$killed" == 1 ]] && ok "Dev server stopped (only this project's processes)" || ok "No running dev server for this project"
}

isolate_production_env() {
  log "Phase 1: Isolating production environment files"
  mkdir -p "$PROD_ENV_BACKUP_DIR"
  for f in .env.local .env.production .env.production.local .env.development .env.development.local .env; do
    [[ -f "$f" ]] && mv "$f" "$PROD_ENV_BACKUP_DIR/" && log "Moved $f → $PROD_ENV_BACKUP_DIR/"
  done
  ok "Production env files isolated"
}

# -----------------------------------------------------------------------------
# Phase 2: Load staging env via proper dotenv parser (no shell sourcing)
# -----------------------------------------------------------------------------
load_staging_env() {
  log "Phase 2: Loading staging environment via dotenv parser"

  # Use Node to parse .env.staging and export as shell-compatible format
  # This correctly handles spaces, quotes, angle brackets in EMAIL_FROM etc.
  local env_json
  env_json=$(node -e "
    require('dotenv').config({ path: '$ENV_STAGING' });
    const allowed = [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'ADMIN_EMAIL',
      'CRON_SECRET',
      'SETUP_SECRET',
      'GEO_OVERRIDE'
    ];
    const out = {};
    for (const k of allowed) {
      if (process.env[k] !== undefined) out[k] = process.env[k];
    }
    out.NEXT_PUBLIC_SITE_URL = 'https://cargoflow-staging.netlify.app';
    console.log(JSON.stringify(out));
  ")

  # Export parsed values (no secrets printed)
  while IFS='=' read -r key value; do
    export "$key=$value"
  done < <(echo "$env_json" | node -e "
    const fs = require('fs');
    const obj = JSON.parse(fs.readFileSync(0, 'utf8'));
    for (const [k, v] of Object.entries(obj)) {
      console.log(k + '=' + v);
    }
  ")

  # Mask for logging
  local anon="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-}"
  local svc="${SUPABASE_SERVICE_ROLE_KEY:-}"
  log "NEXT_PUBLIC_SUPABASE_URL: ${NEXT_PUBLIC_SUPABASE_URL:-unset}"
  log "NEXT_PUBLIC_SUPABASE_ANON_KEY: ${anon:0:12}****${anon: -4}"
  log "SUPABASE_SERVICE_ROLE_KEY: ****${svc: -4}"
  log "NEXT_PUBLIC_SITE_URL: $NEXT_PUBLIC_SITE_URL"
  ok "Staging env loaded (values masked)"
}

# -----------------------------------------------------------------------------
# Phase 3: Clean Netlify build with scan-before-upload (validation pass)
# -----------------------------------------------------------------------------
build_staging() {
  log "Phase 3: Clean Netlify build — plugin packages functions+statics, scan runs onPostBuild"

  # Requirements 1 & 4: wipe ALL stale build + packaging output so nothing can
  # be reused: .next (Next build), .netlify packaging (previous functions,
  # statics, edge bundles) and Netlify's deploy blob cache.
  rm -rf "$BUILD_DIR" \
         "$PACKAGED_DIR/functions" "$PACKAGED_DIR/functions-internal" \
         "$PACKAGED_DIR/static" "$PACKAGED_DIR/edge-functions" \
         "$PACKAGED_DIR/edge-functions-dist" "$PACKAGED_DIR/deploy" \
         /tmp/netlify-build.log
  ok "Stale build + function caches wiped (.next, .netlify/functions*, edge-*, deploy blobs)"

  # `netlify build` runs: plugin onPreBuild → build command (next build) →
  # @netlify/plugin-nextjs packaging → scan-before-upload onPostBuild
  # (security scan; failBuild aborts here — nothing has been uploaded).
  # Staging env is already exported; production .env files are absent (Phase 1).
  npx netlify build --context production 2>&1 | tee /tmp/netlify-build.log

  grep -qiE "Netlify Build completed" /tmp/netlify-build.log \
    || { err "netlify build did not complete — aborting"; return 1; }
  if grep -q "scan-before-upload" /tmp/netlify-build.log; then
    grep -q "All packaged artifacts clean" /tmp/netlify-build.log \
      || { err "scan-before-upload did not pass inside the build — aborting"; return 1; }
    ok "Security scan passed INSIDE the build (pre-upload gate)"
  else
    err "scan-before-upload plugin did not run — aborting (cannot verify pre-upload scan)"
    return 1
  fi

  [[ -d "$PACKAGED_DIR/functions-internal/___netlify-server-handler" || -d "$PACKAGED_DIR/functions/___netlify-server-handler" ]] \
    || { err "Plugin did NOT package ___netlify-server-handler — Next.js runtime missing"; return 1; }
  ok "Plugin packaged Next.js server handler (fresh, same build)"

  # Same-build sanity: BUILD_ID + chunks present in .next/static
  local build_id css_count js_count
  build_id=$(cat "$BUILD_DIR/BUILD_ID" 2>/dev/null)
  [[ -n "$build_id" ]] || { err "Missing BUILD_ID in $BUILD_DIR — build output incomplete"; return 1; }
  css_count=$(find "$BUILD_DIR/static" -name '*.css' 2>/dev/null | wc -l | tr -d ' ')
  js_count=$(find "$BUILD_DIR/static" -name '*.js' 2>/dev/null | wc -l | tr -d ' ')
  [[ "$css_count" -ge 1 && "$js_count" -ge 1 ]] || { err "Static chunks missing (css=$css_count js=$js_count)"; return 1; }
  ok "Same-build sanity: BUILD_ID=$build_id, $css_count CSS / $js_count JS chunks in $BUILD_DIR/static"

  # Published statics must exist in the packaged dir (what actually ships)
  [[ -d "$PACKAGED_DIR/static/_next/static" ]] \
    || { err "$PACKAGED_DIR/static/_next/static missing — statics would 404 (broken-deploy failure mode)"; return 1; }
  ok "Packaged statics present: $PACKAGED_DIR/static/_next/static"
}

# -----------------------------------------------------------------------------
# Phase 4: Private DRAFT deploy — ONE Netlify-managed build+deploy command
# -----------------------------------------------------------------------------
DEPLOY_ID=""
DRAFT_URL=""

deploy_draft() {
  log "Phase 4: Deploying private DRAFT via netlify deploy --build (staging URL untouched)"

  # Fresh build for the deploy itself (no reuse of Phase 3 output at all)
  rm -rf "$BUILD_DIR" \
         "$PACKAGED_DIR/functions" "$PACKAGED_DIR/functions-internal" \
         "$PACKAGED_DIR/static" "$PACKAGED_DIR/edge-functions" \
         "$PACKAGED_DIR/edge-functions-dist" "$PACKAGED_DIR/deploy" \
         /tmp/netlify-deploy.log

  # ONE command, Netlify-managed end-to-end:
  #   --build               runs the full Netlify build pipeline (Next plugin
  #                         packages functions/statics/middleware from THIS
  #                         build, and swaps the publish dir to the packaged
  #                         .netlify/static IN-PROCESS before upload)
  #   --skip-functions-cache  forces fresh function bundling (no stale reuse)
  #   no --dir, no moving .next, no --prod → private draft, NOT live
  # scan-before-upload runs inside this build and failBuild()s — aborting the
  # upload — if the packaged artifacts fail the security scan.
  npx netlify deploy \
    --build \
    --site "$STAGING_SITE_ID" \
    --context production \
    --skip-functions-cache \
    --message "Staging redeploy (draft) — $(date -u +'%Y-%m-%dT%H:%M:%SZ')" 2>&1 | tee /tmp/netlify-deploy.log

  # The deploy must have uploaded the plugin-mutated publish dir
  # (.netlify/static), NOT raw .next. NOTE: the CLI's "Deploy path:" banner
  # prints the PRE-mutation dir (.next) — the plugin swaps publish to
  # .netlify/static in-process during onBuild. Reliable evidence: raw .next
  # is thousands of files; the packaged static root is ~40. Raw .next upload
  # = chunks land at /static/* instead of /_next/static/* (the broken mode).
  local file_count
  file_count=$(grep -oE "Deploying [0-9]+ files," /tmp/netlify-deploy.log | head -1 | grep -oE "[0-9]+")
  [[ -n "$file_count" && "$file_count" -lt 200 ]] \
    || { err "Deploy uploaded $file_count files — looks like raw .next, not packaged .netlify/static — aborting"; return 1; }
  ok "Deploy published $file_count files — packaged .netlify/static (plugin-mutated, same build), NOT raw .next"

  # Functions + edge middleware must be in the deploy summary
  local summary
  summary=$(grep -oE "Deploying [0-9]+ files, [0-9]+ functions? and [0-9]+ edge functions?" /tmp/netlify-deploy.log | head -1 || true)
  [[ -n "$summary" ]] || { err "Could not read deploy summary from log"; return 1; }
  echo "$summary" | grep -cE "[1-9][0-9]* functions? and [1-9][0-9]* edge functions?" >/dev/null \
    || { err "Deploy summary lacks functions/edge middleware: '$summary'"; return 1; }
  ok "Deploy summary: $summary"

  # Capture deploy ID + draft URL
  DRAFT_URL=$(grep -oE 'https://[a-z0-9-]+--cargoflow-staging\.netlify\.app' /tmp/netlify-deploy.log | head -1 || true)
  DEPLOY_ID=$(npx netlify api listSiteDeploys --data "{\"site_id\":\"$STAGING_SITE_ID\",\"per_page\":1}" 2>/dev/null \
    | node -e "const a=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(a[0]?.id || '')")
  [[ -n "$DEPLOY_ID" ]] || { err "Could not determine draft deploy ID"; return 1; }
  [[ -n "$DRAFT_URL" ]] || DRAFT_URL="https://$DEPLOY_ID--cargoflow-staging.netlify.app"

  # Persist for the separate --promote step
  printf '{"deploy_id":"%s","draft_url":"%s","created":"%s"}\n' \
    "$DEPLOY_ID" "$DRAFT_URL" "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" > /tmp/cargoflow-staging-draft.json

  ok "Draft deployed: $DRAFT_URL (deploy $DEPLOY_ID) — NOT live yet"
}

# -----------------------------------------------------------------------------
# Phase 5: Verify DRAFT (assets + content-types + server runtime), then
#          gated atomic promotion, then final live verification
# -----------------------------------------------------------------------------
BASE_URL=""   # verification target, set per phase

# Verify every /_next asset referenced by an HTML page: 200 + correct type
verify_assets_of_page() {
  local page="$1" asset_fail=0 acode atype html
  html=$(npx netlify curl "$BASE_URL$page" -s 2>/dev/null)
  [[ -n "$html" ]] || { err "Could not fetch $BASE_URL$page"; return 1; }
  while IFS= read -r asset; do
    acode=$(npx netlify curl "$BASE_URL$asset" -o /dev/null -s -w "%{http_code} %{content_type}" 2>/dev/null) || acode="000"
    atype="${acode#* }"; acode="${acode%% *}"
    case "$asset" in
      *.css)
        if [[ "$acode" == "200" && "$atype" == text/css* ]]; then
          ok "$page asset $asset → 200 $atype"
        else
          err "$page asset $asset → $acode $atype (expected 200 text/css — BROKEN styling)"; asset_fail=1
        fi ;;
      *.js)
        if [[ "$acode" == "200" && "$atype" == *javascript* ]]; then
          ok "$page asset $asset → 200 $atype"
        else
          err "$page asset $asset → $acode $atype (expected 200 javascript — BROKEN hydration)"; asset_fail=1
        fi ;;
      *)
        if [[ "$acode" == "200" ]]; then
          ok "$page asset $asset → 200"
        else
          err "$page asset $asset → $acode"; asset_fail=1
        fi ;;
    esac
  done < <(echo "$html" | grep -oE '(href|src)="/_next/[^"]+"' | sed -E 's/^(href|src)="//; s/"$//' | sort -u)
  [[ "$asset_fail" -eq 0 ]] || { err "Asset verification failed for $page"; return 1; }
}

verify_draft() {
  log "Phase 5: Automated draft verification (deploy $DEPLOY_ID)"
  # NOTE: `netlify curl` authenticates only against the site's primary domain;
  # draft subdomains are separately SSO-protected. Automated checks therefore
  # verify deploy state + packaging evidence; CONTENT verification of the draft
  # happens in a real browser (promotion gate below) and post-promotion.
  BASE_URL="$DRAFT_URL"

  # 5a: Deploy must be ready
  local state i
  for i in $(seq 1 30); do
    state=$(npx netlify api getSiteDeploy --data "{\"site_id\":\"$STAGING_SITE_ID\",\"deploy_id\":\"$DEPLOY_ID\"}" 2>/dev/null \
      | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).state)") || state=""
    [[ "$state" == "ready" ]] && break
    sleep 2
  done
  [[ "$state" == "ready" ]] || { err "Draft deploy never reached 'ready' (state=$state)"; return 1; }
  ok "Draft deploy state: ready"

  # 5b: Staging URL must STILL be on the old deploy (draft stayed private)
  local published
  published=$(npx netlify api getSite --data "{\"site_id\":\"$STAGING_SITE_ID\"}" 2>/dev/null \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log((d.published_deploy&&d.published_deploy.id)||'')")
  if [[ "$published" != "$DEPLOY_ID" ]]; then
    ok "Staging URL untouched (still on $published) — draft is private"
  else
    err "Draft unexpectedly became live before promotion"; return 1
  fi

  # 5c: Packaging evidence from the deploy log (file count, functions, edge) —
  # the "Deploy path:" banner prints the PRE-mutation dir, so we assert the
  # packaged-file count (raw .next would be thousands) instead.
  local fc
  fc=$(grep -oE "Deploying [0-9]+ files," /tmp/netlify-deploy.log | head -1 | grep -oE "[0-9]+")
  [[ -n "$fc" && "$fc" -lt 200 ]] \
    || { err "Deploy log: published $fc files — raw .next upload, not packaged statics"; return 1; }
  ok "Deploy log: published $fc files (packaged .netlify/static, plugin-mutated)"
  grep -oE "Deploying [0-9]+ files, [0-9]+ functions? and [0-9]+ edge functions?" /tmp/netlify-deploy.log | head -1 | { read -r summary; [[ -n "$summary" ]] && ok "Deploy log: $summary"; } || true

  cat <<EOF

  =========================================================================
  DRAFT READY FOR BROWSER VERIFICATION
    URL:        $DRAFT_URL
    Deploy ID:  $DEPLOY_ID
  Open it in a browser signed in to the Netlify team (SSO), with caching
  disabled (DevTools → Network → "Disable cache"), and check:
    homepage, /login and /register render fully styled.
  The staging URL is still on the previous deploy until you confirm.
  =========================================================================
EOF
}

confirm_promotion() {
  # Requirement 9: promote ONLY after checks pass. Interactive gate by default;
  # --auto-promote skips it (used only after automated+browser checks passed).
  if [[ "${AUTO_PROMOTE:-false}" == true ]]; then
    warn "AUTO-PROMOTE: skipping interactive confirmation (--auto-promote)"
    return 0
  fi
  local answer
  echo -n "Promote draft $DEPLOY_ID to https://cargoflow-staging.netlify.app now? [y/N] "
  read -r answer || { err "No terminal input (non-interactive) — refusing to auto-promote"; return 1; }
  [[ "$answer" == "y" || "$answer" == "Y" || "$answer" == "yes" ]] || { err "Promotion declined — staging URL left on previous deploy"; return 1; }
}

promote_draft() {
  log "Phase 6: Promoting verified draft $DEPLOY_ID to the staging URL (atomic)"

  npx netlify api restoreSiteDeploy --data "{\"site_id\":\"$STAGING_SITE_ID\",\"deploy_id\":\"$DEPLOY_ID\"}" 2>/dev/null \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log('restore accepted:', d.state || d.message || 'unknown')" \
    || { err "restoreSiteDeploy call failed"; return 1; }

  # Wait until the restored deploy is the published one
  local i published
  for i in $(seq 1 30); do
    published=$(npx netlify api getSite --data "{\"site_id\":\"$STAGING_SITE_ID\"}" 2>/dev/null \
      | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log((d.published_deploy&&d.published_deploy.id)||'')") || published=""
    if [[ "$published" == "$DEPLOY_ID" ]]; then
      ok "Staging URL now serves deploy $DEPLOY_ID"
      return 0
    fi
    sleep 2
  done
  err "Timed out waiting for deploy $DEPLOY_ID to become live (published_deploy=$published)"
  return 1
}

verify_live() {
  log "Phase 7: Final live verification (https://cargoflow-staging.netlify.app)"
  BASE_URL="https://cargoflow-staging.netlify.app"

  # SSO still on: public blocked (401 + Team Protection redirect),
  # authenticated works (200 + app content).
  local pub_code pub_body auth_code
  pub_code=$(curl -s "$BASE_URL/" -o /dev/null -w "%{http_code}")
  pub_body=$(curl -s "$BASE_URL/" 2>/dev/null || true)
  if [[ "$pub_code" == "401" ]] && echo "$pub_body" | grep -qi "edge-access"; then
    ok "Public blocked by SSO (401 → Netlify Team Protection login redirect)"
  else
    err "Public access NOT blocked (code=$pub_code, edge-access redirect missing)"
    return 1
  fi
  auth_code=$(npx netlify curl "$BASE_URL/" -o /dev/null -s -w "%{http_code}")
  [[ "$auth_code" == "200" ]] && ok "Authenticated access works (200)" || { err "Authenticated request → $auth_code"; return 1; }

  # Route checks (cron endpoint excluded — modifies subscriptions)
  local code route
  for route in "/login" "/register" "/admin" "/account/business" "/api/business/dashboard"; do
    code=$(npx netlify curl "$BASE_URL$route" -o /dev/null -s -w "%{http_code}")
    case "$route" in
      "/login"|"/register") [[ "$code" == "200" ]] && ok "$route → $code" || { err "$route → $code (expected 200)"; return 1; };;
      "/admin"|"/account/business") [[ "$code" == "307" ]] && ok "$route → $code (→ login)" || { err "$route → $code (expected 307)"; return 1; };;
      "/api/business/dashboard") [[ "$code" == "401" ]] && ok "$route → $code (auth required)" || { err "$route → $code (expected 401)"; return 1; };;
    esac
  done

  # Every asset referenced by the live HTML: 200 + correct content type
  verify_assets_of_page "/" || return 1
  verify_assets_of_page "/login" || return 1
  ok "All live assets verified (200, correct content types)"
}

# -----------------------------------------------------------------------------
# Phase 8: API & Security verification (redacted, read-only)
# -----------------------------------------------------------------------------
verify_api_security() {
  log "Phase 8: API connectivity & security log review"
  node "$VERIFY_SCRIPT" "$STAGING_PROJECT"
}

# -----------------------------------------------------------------------------
# Phase 9: Optional revoked-key check (hidden input, no echo)
# -----------------------------------------------------------------------------
verify_revoked_key() {
  log "Phase 7: Revoked key verification (optional, hidden input)"
  echo -n "Paste REVOKED service_role key to verify rejection (Enter to skip): "
  read -rs revoked_key
  echo
  [[ -z "$revoked_key" ]] && { log "Skipped."; return; }

  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" \
    -H "apikey: $revoked_key" \
    -H "Authorization: Bearer $revoked_key" \
    "https://$STAGING_PROJECT.supabase.co/rest/v1/profiles?select=count" 2>/dev/null)
  [[ "$code" == "401" ]] && ok "Revoked key rejected (401)" || warn "Revoked key returned $code (expected 401)"
}

# -----------------------------------------------------------------------------
# Main (guarded: preflight-only mode with --dry-run)
# -----------------------------------------------------------------------------
main() {
  local dry_run=false
  local build_scan_only=false
  local draft_only=false
  local promote_only=false
  AUTO_PROMOTE=false
  local arg
  for arg in "$@"; do
    case "$arg" in
      --dry-run) dry_run=true ;;
      --build-scan-only) build_scan_only=true ;;
      --draft-only) draft_only=true ;;
      --auto-promote) AUTO_PROMOTE=true ;;
      --promote) promote_only=true ;;
      *) err "Unknown flag: $arg (use --dry-run | --build-scan-only | --draft-only | --auto-promote | --promote)"; exit 1 ;;
    esac
  done

  # --promote: resume a previous --draft-only run (no rebuild)
  if [[ "$promote_only" == true ]]; then
    [[ -f /tmp/cargoflow-staging-draft.json ]] || { err "No draft found — run without flags first"; exit 1; }
    DEPLOY_ID=$(node -e "console.log(JSON.parse(require('fs').readFileSync('/tmp/cargoflow-staging-draft.json','utf8')).deploy_id)")
    DRAFT_URL=$(node -e "console.log(JSON.parse(require('fs').readFileSync('/tmp/cargoflow-staging-draft.json','utf8')).draft_url)")
    log "Resuming promotion of draft $DEPLOY_ID ($DRAFT_URL)"
    confirm_promotion || exit 1
    promote_draft || { err "Promotion failed — verify deploy $DEPLOY_ID in the Netlify dashboard"; exit 1; }
    verify_live || { err "Live verification FAILED — ROLL BACK: npx netlify api restoreSiteDeploy --data '{\"site_id\":\"$STAGING_SITE_ID\",\"deploy_id\":\"6b1c1f199283bf92aac59d6b\"}'"; exit 1; }
    verify_api_security
    verify_revoked_key
    echo "==============================================================================="
    ok "Staging redeployment complete"
    echo "  Staging URL: https://cargoflow-staging.netlify.app"
    echo "  Live deploy: $DEPLOY_ID"
    echo "==============================================================================="
    return 0
  fi

  echo "==============================================================================="
  echo "  CargoFlow Staging Redeployment"
  echo "  Site: $STAGING_SITE_ID  |  Project: $STAGING_PROJECT"
  [[ "$dry_run" == true ]] && echo "  MODE: DRY-RUN (preflight only)"
  [[ "$build_scan_only" == true ]] && echo "  MODE: BUILD + SCAN ONLY (no deploy)"
  [[ "$draft_only" == true ]] && echo "  MODE: DRAFT ONLY (no promotion)"
  [[ "$AUTO_PROMOTE" == true ]] && echo "  MODE: AUTO-PROMOTE (no interactive gate)"
  echo "==============================================================================="

  preflight || exit 1
  stop_dev_server
  isolate_production_env
  load_staging_env

  # Activate the in-build scan-before-upload plugin, pointing it at the
  # isolated production env file (its values must not appear in artifacts).
  export SCAN_BEFORE_UPLOAD=1
  export EXTRA_ENV_FILES="$PROD_ENV_BACKUP_DIR/.env.local"
  [[ -f "$EXTRA_ENV_FILES" ]] || export EXTRA_ENV_FILES=""

  if [[ "$dry_run" == true ]]; then
    echo "==============================================================================="
    ok "Dry-run preflight passed — ready for deployment"
    echo "==============================================================================="
    exit 0
  fi

  # Phase 3: validation build (packaging + pre-upload security scan, no upload)
  build_staging
  if [[ "$build_scan_only" == true ]]; then
    echo "==============================================================================="
    ok "Build + pre-upload security scan passed — packaged artifacts ready"
    echo "==============================================================================="
    exit 0
  fi

  # Phase 4+5: private draft deploy + automated draft verification
  deploy_draft || { err "Draft deploy FAILED — staging URL untouched"; exit 1; }
  verify_draft || { err "Draft verification FAILED — staging URL untouched"; exit 1; }

  if [[ "$draft_only" == true ]]; then
    echo "==============================================================================="
    ok "Draft-only mode: deploy $DEPLOY_ID uploaded and verified (not promoted)"
    echo "  Draft URL: $DRAFT_URL"
    echo "  Promote later with: bash deploy-staging.sh --promote"
    echo "==============================================================================="
    exit 0
  fi

  # Requirement 9: promote only after all checks pass (browser gate by default)
  confirm_promotion || exit 1

  promote_draft || { err "Promotion failed — verify deploy $DEPLOY_ID in the Netlify dashboard"; exit 1; }
  verify_live || { err "Live verification FAILED — ROLL BACK: npx netlify api restoreSiteDeploy --data '{\"site_id\":\"$STAGING_SITE_ID\",\"deploy_id\":\"6b1c1f199283bf92aac59d6b\"}'"; exit 1; }
  verify_api_security
  verify_revoked_key

  echo "==============================================================================="
  ok "Staging redeployment complete"
  echo "  Staging URL: https://cargoflow-staging.netlify.app"
  echo "  Live deploy: $DEPLOY_ID (promoted after draft verification passed)"
  echo "  (SSO-protected — requires Netlify team login)"
  echo "==============================================================================="
}

main "$@"