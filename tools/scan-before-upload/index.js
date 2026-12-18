'use strict';
/**
 * scan-before-upload — local Netlify build plugin.
 *
 * Runs in onPostBuild, i.e. AFTER @netlify/plugin-nextjs has finished
 * packaging (serverless functions in .netlify/functions-internal, published
 * statics in .netlify/static, edge middleware in .netlify/edge-functions-dist)
 * and BEFORE netlify deploy uploads anything. If the security scan fails,
 * failBuild() aborts the whole pipeline — nothing is uploaded.
 *
 * Activation: only runs when SCAN_BEFORE_UPLOAD=1 is exported by the caller
 * (deploy-staging.sh). In any other context (e.g. a CI build of production)
 * it no-ops so it can never block an unrelated pipeline.
 */
const { execFileSync } = require('child_process');
const path = require('path');

module.exports = {
  onPostBuild: async ({ utils }) => {
    if (process.env.SCAN_BEFORE_UPLOAD !== '1') {
      console.log('[scan-before-upload] SCAN_BEFORE_UPLOAD not set — skipping');
      return;
    }

    const scanner = path.resolve(process.cwd(), 'scan-build-artifacts.js');
    // .next     = raw Next build output (source of published statics)
    // .netlify  = FINAL packaged deployment set (functions, edge, statics)
    const targets = ['.next', '.netlify'];

    for (const target of targets) {
      console.log(`[scan-before-upload] Scanning ${target} (exact-value secret match)...`);
      try {
        execFileSync(process.execPath, [scanner], {
          stdio: 'inherit',
          env: { ...process.env, SCAN_DIR: path.resolve(process.cwd(), target) },
        });
      } catch {
        utils.build.failBuild(
          `Security scan FAILED for ${target} — deploy upload aborted. Nothing was uploaded.`
        );
        return;
      }
    }
    console.log('[scan-before-upload] All packaged artifacts clean — upload may proceed');
  },
};
