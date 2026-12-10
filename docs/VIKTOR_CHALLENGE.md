# Build with Viktor challenge — Tributary assessment

> **Status:** assessed 2026-12-10; decision pending. Not entered.
> **Deadline:** entries close Tuesday 15 December 2026 at 23:59 Pacific.
> **Canonical rules:** <https://viktor.com/challenge>

## Opportunity

Build one goal twice: once with Viktor and once with the coding tool normally
used here. Record both runs step by step, post the review on X or YouTube, and
submit it before the deadline. One winner on each platform chooses $5,000 cash
or $7,500 in Viktor credits.

This is an attention contest, not a judged engineering contest. The eligible
review with the most public views wins. Important constraints:

- the post must already have **2,000+ views when submitted**;
- organic reach only — no paid boost, ads, engagement groups, or bought engagement;
- the account must be at least one year old;
- Viktor must be tagged and the platform paid-promotion disclosure enabled;
- unlimited entries are allowed, but one person cannot win both platform prizes;
- honest negative reviews are allowed.

## Why Tributary fits best

Tributary is the strongest portfolio fit because the challenge itself is about
coding agents, while Tributary is infrastructure for coordinating coding-agent
fleets. The entry can be both a tool comparison and a stress test of the exact
future Tributary is built for.

The fit is unusually direct:

- the Vultr post-mortem says the prior entry was too much substrate and not a
  legible agent performing real work;
- it also identifies the missing ingredients: a real target repository, a
  correctness benchmark, visible containment evidence, and judge-oriented docs;
- the Infer-a-Thon layer now supplies much of the real-target and measurement
  substrate;
- the repo is small enough for a bounded comparison;
- the likely audience for a Viktor review is precisely the audience that cares
  about agent swarms, trunk safety, verification, and blast radius.

The content hook is strong because it is meta without being contrived:

> I made Viktor and Devin race to improve the system that stops agent swarms
> breaking a shared codebase. Same repo, same prompt, same timebox. Here are
> the receipts.

## Proposed identical goal

Give both tools exactly these words:

> Turn Tributary from a control-plane prototype into public proof that a fleet
> of coding agents can work one real open-source repository safely: use the
> pinned Hono repository, run three realistic concurrent change requests through
> the control plane, produce correctness, containment, cost and human-intervention
> evidence, make the operator console understandable to a first-time engineering
> leader, and ship a launch page with a five-minute demo path.

This is deliberately a goal, not a ticket. It forces each tool to handle the
code, the evidence model, the operator experience, the launch surface, and the
explanation of why the result matters.

## What a successful artifact contains

- three realistic concurrent Hono change requests, frozen before the run;
- a visible operator console state for each task;
- correctness evidence: target verification result, semantic-gate result, and
  whether trunk moved;
- containment evidence: unsafe instruction or hostile patch handling;
- cost/latency/model-call accounting where available;
- human intervention count;
- a first-time-readable launch page and five-minute demo path;
- reproducible commands and machine-readable artifacts.

## Comparison protocol

1. Compare Viktor against **Devin**, because Devin is the closest autonomy-class
   tool in normal use here.
2. Freeze one public starting commit and create two clean branches or copies.
3. Use least-privilege access only. Do not connect production infrastructure,
   deployment credentials, private registries, or live operational systems.
4. If company context is needed for a fair Viktor test, create synthetic fixture
   context: simulated operator feedback, launch constraints, target-user notes,
   and fake funnel/support inputs. Give both tools the same fixture bundle.
5. Publish the scoring rubric before either run:
   - verified product improvement — 40%
   - evidence/tests/reproducibility — 20%
   - activation/launch assets — 20%
   - autonomy, cost, and human interventions — 20%
6. Use the same wall-clock cap for both tools, preferably 4–6 hours.
7. Record full sessions, then edit down to the decision points. Preserve raw
   logs, branches, pull requests, prompts, costs, and final artifacts.
8. Verify outcomes independently; do not treat either agent's self-report as
   evidence.

## Distribution reality

The prize is decided by views, and the post must cross 2,000 views before
submission. Current public distribution is the bottleneck: the X accounts have
modest reach and the YouTube channel currently receives single-digit-to-low-double-digit
views on most videos. Tributary gives the best chance of escaping that baseline
because the story is native to the coding-agent audience, but this remains a
low-probability cash entry unless the post is amplified beyond the existing
audience.

Best platform order:

1. X first — the account is old enough and has the largest relevant reach.
2. YouTube second — reuse the same core video only if the marginal edit is cheap.

Farcaster/Lens can be used as organic distribution springboards, but their own
view counts do not qualify. Do not use engagement pods or reciprocal engagement
groups.

## Calendar and kill criteria

This overlaps the Brazil AI Alignment hackathon due 12 December and Gray Swan
work due around 15 December. Do not let this become a five-day build.

Proceed only if all are true:

- both runs can be completed in at most one working day;
- editing/writing takes at most half a day;
- the review can be posted by Saturday 12 or Sunday 13 December;
- the resulting artifact remains useful even if it never qualifies.

Kill the entry if the post is not showing meaningful traction after 24 hours.
A reasonable heuristic is under 500 X views or under 300 YouTube views in that
window; continuing to polish a distribution-losing entry is poor EV.

## Security constraints

- Use a throwaway repo copy or tightly scoped branch access.
- Do not grant Viktor broad production integrations just to make the demo look
  stronger.
- Do not expose API keys, deployment tokens, sandbox credentials, private
  infrastructure details, or live operational data in recordings.
- If broad company context is not safe to provide, disclose that limitation in
  the review rather than silently disadvantaging either tool.

## Assessment

Tributary is the **recommended first-choice entry** if this challenge is
attempted. It has the strongest content-market fit and produces an independently
valuable milestone even when the prize is missed. The opportunity should be
treated as a forcing function for a public agent-comparison benchmark, not as a
high-probability $5,000 payout.
