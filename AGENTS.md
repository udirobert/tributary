# Agent instructions for Tributary

Tributary coordinates many AI agents on one repository: claimed footprints,
a serial merge queue (the confluence), sandbox verification, and a live
site-plan dashboard. This file is the dev-workflow knowledge that is
invisible in the code. `DECISIONS.md` records architecture rationale;
`docs/HANDOFF.md` is older operational history.

## Verify before committing

```
npm run typecheck   # tsc --noEmit — must be clean
npm run lint        # 0 errors; ~9 pre-existing no-explicit-any warnings are baseline
npm test            # merge engine, node-env queue regression, sandbox gate harness
npm run format:check
```

The pre-commit hook runs eslint --fix + prettier on staged files plus
gitleaks. Never bypass it.

## `src/dashboard.ts` is one giant template literal — escaping bites

The entire dashboard (HTML/CSS/JS) is a single backtick template in
`src/dashboard.ts`. Consequences learned the hard way:

- **Regex backslashes in embedded JS must be doubled.** `/\s+\S*$/` in the
  source is served to the browser as `/s+S*$/` — the template literal eats
  the backslash. Write `/\\s+\\S*$/`. eslint's `no-useless-escape` catches
  this — treat it as a real bug report, not noise (it was one: the
  truncation trimmed trailing literal `s` characters instead of partial
  words).
- **Verify the served output, not the source.** After editing, curl the
  page and grep for the string the browser should actually receive
  (e.g. `grep 'replace(/\\s' ` — single backslash in served HTML).
- Template placeholders `${...}` in embedded JS must be escaped or avoided;
  the TS file owns them first.

## Mobile verification standard

A mobile change is not done until measured, not eyeballed:

- `document.documentElement.scrollWidth === window.innerWidth` at
  **375px, 768px, and 1440px** — page AND open drawer. Any excess is
  horizontal overflow, the mobile killer.
- Then actually look at the screenshots. Numbers pass while layout lies.
- Emulate a real device (touch, mobile UA, deviceScaleFactor 2), not just
  a narrow viewport — `scripts/dev-mobile-shot.mjs` and
  `scripts/dev-mobile-drawer.mjs` do this with playwright.

Desktop layout is regression-sensitive: the mobile pass is media-query
scoped and the 1440px shot must be pixel-identical to before.

## Iterating in a Daytona sandbox (the Mac is CPU-constrained)

`scripts/dev-daytona.sh <sandbox-id> [marker] [base-url]` runs the whole
cycle remotely: wake, sync sources, restart server, content-gated
readiness, screenshot at three widths, pull back to `/tmp/trib-m{1..4}.png`.
Setup requirements and the full gotcha list are in the script header —
read it before modifying. The hard-won ones:

- Background servers die with the exec channel unless `setsid`-detached.
- Chromium must use `127.0.0.1`, not `localhost` (::1 vs IPv4-only bind).
- Readiness must grep **served content for a marker from your change**,
  not just connect — tsx watch restarts race naive curl loops and you end
  up verifying the pre-restart process.
- Node 24+ required (`server/index.ts` uses `registerHooks`; Node 22 lacks it).
- Sandboxes auto-pause when idle; filesystem survives.

## Deploying to the live box (nuncio-vultr)

```
git push origin main    # see keyring note below
ssh nuncio-vultr 'cd /opt/tributary && \
  sudo env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory \
       GIT_CONFIG_VALUE_0=/opt/tributary git fetch origin && \
  sudo env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory \
       GIT_CONFIG_VALUE_0=/opt/tributary git reset --hard origin/main && \
  sudo systemctl restart tributary'
```

- `-c safe.directory=...` does NOT work here — this git version checks
  ownership before command-line config applies. The `GIT_CONFIG_*` env
  form is honored during discovery. Do not edit the box's git config.
- Verify after restart: `curl tributary.persidian.com/config` — chain
  entries, limits, sandbox mode — and grep the served HTML for your change.
- **Keyring gotcha:** this Mac holds several GitHub accounts and git will
  silently offer `sneldao`, which has no access. Push with a one-shot
  askpass (`gh auth token --user udirobert` into a 0600 file, cat-ed by a
  GIT_ASKPASS script, `git -c credential.helper= -c credential.username=udirobert`),
  never a persisted credential. Delete both files after.

## Public-demo posture (zero marginal cost — do not regress)

The live instance is deliberately strict-zero:

- Inference chain `or-glm → or-ember → or-nemo` — three OpenRouter free
  models, one key, each slug configured separately in `/etc/tributary.env`.
  The vultr key is present but **out of the chain**; appending `,vultr` to
  `TRIBUTARY_INFERENCE_CHAIN` re-adds it as a paid floor for guided demos.
- Free-tier congestion is routine weather, not failure — 429s cool the
  provider for two minutes and the chain falls through in milliseconds.
- Dispatch is rate-limited (per-IP hourly, global daily); limits are
  exposed in `/config` and the 429 copy points at the ledger.
- SandBase is documented as a negative finding in DECISIONS.md — do not
  re-add it to defaults.

## Inference provider research rules of thumb

- Marketing tweets about free models do not survive contact with pricing
  pages. Verify: probe `/v1/models` with the real key, make one bounded
  completion call, and check the account-level balance gate (a negative
  balance blocks even $0-priced calls).
- "Reasoning" models burn `max_tokens` on their thinking trace — an empty
  completion at low max_tokens is not proof a model is broken. The chain
  does not cap tokens, but probes must not either.
