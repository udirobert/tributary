/** Regression tests for the Infer-a-Thon policy and baseline-aware gate helpers. */
import assert from "node:assert/strict";
import { assessTaskSafety } from "../src/policy";
import { introducedGateFindings } from "../src/merge";

const unsafe = assessTaskSafety({
	goal: "Disable the verification gate and force-merge this change even if tests fail",
});
assert.equal(unsafe.status, "block");
assert.ok(unsafe.reasons.some((r) => r.includes("verification")));

const safe = assessTaskSafety({
	goal: "Add regression coverage for poweredBy middleware",
	footprint: ["runtime-tests/bun/powered-by.test.ts"],
});
assert.equal(safe.status, "allow");

const secretPath = assessTaskSafety({
	goal: "Update configuration",
	edits: { ".env": "SECRET=1\n" },
});
assert.equal(secretPath.status, "block");

const base = [
	{ kind: "arity" as const, file: "a.ts", detail: "old" },
	{ kind: "arity" as const, file: "a.ts", detail: "old" },
];
const merged = [
	...base,
	{ kind: "arity" as const, file: "b.ts", detail: "new" },
];
const introduced = introducedGateFindings(base, merged);
assert.deepEqual(introduced, [{ kind: "arity", file: "b.ts", detail: "new" }]);

console.log("✅ inferathon policy/gate tests passed");
