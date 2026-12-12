# Phase 2 / Step 15 gate verification

## Scope

This gate only updates verification tooling. No production source was edited in
this pass. The existing Step 15 product changes remain responsible for the
legacy level-only/manual path and the complete-history automatic path.

The 08 matrix now answers every seeded incomplete-history review with
`Remove level only`; it also handles the class chooser that appears when the
last seeded level is reached and waits for the persisted `Choose class…` state
before asserting removal. The 13 UI driver now fails if complete level-gain
history unexpectedly opens the legacy review dialog, rather than silently
using the removed `Remove level` branch. The 08, 13, and 15 drivers use a
programmatic Vite server when `BASE_URL` is not supplied, with `strictPort`
and `finally` cleanup; an externally supplied `BASE_URL` still skips server
launch.

## Exact verification

All local runs used the installed Chromium. The `LOCALAPPDATA` assignment is
only a host-shell workaround for this Codex sandbox's injected temporary
value; it is not embedded in any driver.

- `set LOCALAPPDATA=C:\Users\buyp1\AppData\Local&&set DEV_PORT=5326&&node Lunacy\\runs\\multiclass-repairs\\phases\\phase-2\\08-matrix.mjs` — PASS, 14/14 class rows. Every row passed initial identity, hit die, reload, level-only fallback/removal, and reload-after-removal checks.
- `set LOCALAPPDATA=C:\Users\buyp1\AppData\Local&&set DEV_PORT=5327&&node Lunacy\\runs\\multiclass-repairs\\phases\\phase-2\\13-ui.mjs` — PASS, 14/14 checks. ASI and feat complete-history rollback, manual-edit preservation, two-source spell selection, and reload checks all passed; no complete-history review dialog appeared.
- `set LOCALAPPDATA=C:\Users\buyp1\AppData\Local&&set DEV_PORT=5325&&node Lunacy\\runs\\multiclass-repairs\\phases\\phase-2\\15-ui.mjs` — PASS, 14/14 checks. Fallback cancel/level-only/export/reload, explicit manual spell removal, surviving subclass, final class identity removal, primary legacy before/after export preservation, and complete-history automatic rollback/reload all passed.
- `node --check Lunacy/runs/multiclass-repairs/phases/phase-2/08-matrix.mjs && node --check Lunacy/runs/multiclass-repairs/phases/phase-2/13-ui.mjs && node --check Lunacy/runs/multiclass-repairs/phases/phase-2/15-ui.mjs` — PASS.

## External preview constraint

The requested external run was attempted with:

`set LOCALAPPDATA=C:\Users\buyp1\AppData\Local&&set BASE_URL=http://127.0.0.1:4217&&node Lunacy\\runs\\multiclass-repairs\\phases\\phase-2\\15-ui.mjs`

That process exited 1 because the supplied preview was not reachable from this
verification process: all five harnesses timed out in `page.goto` at
`http://127.0.0.1:4217/` before exercising any assertions. The local
programmatic-server run above is the successful end-to-end evidence for the
same driver and current working tree.

No commit or push was made. Existing unrelated `package-lock.json`,
`debug.log`, and phase working-document changes were left untouched.
