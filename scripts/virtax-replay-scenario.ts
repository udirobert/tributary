import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import type { SandboxGate, SandboxGateResult } from "../src/merge";
import {
	edits,
	fixture,
	roles,
	treeHash,
	type Role,
	type Tree,
} from "./virtax-replay-fixture";
import {
	attempt,
	checkAttempt,
	type Cleanup,
	type ReplayReport,
	type Round,
} from "./virtax-replay-evidence";

export async function makeStore(seed: Tree) {
	// Install the same DurableObject stand-in as the Node server before
	// loading LocalArtifacts, without booting an HTTP server or a database.
	const hooks = registerHooks({
		resolve(specifier, context, next) {
			if (specifier !== "cloudflare:workers") return next(specifier, context);
			return { url: specifier, shortCircuit: true };
		},
		load(url, context, next) {
			if (url !== "cloudflare:workers") return next(url, context);
			return {
				format: "module",
				shortCircuit: true,
				source:
					"export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
			};
		},
	});
	try {
		const { LocalArtifacts } = await import("../src/artifacts-local");
		return new LocalArtifacts({} as DurableObjectState, { TRUNK_FILES: seed });
	} finally {
		hooks.deregister();
	}
}

export async function replayScenario(
	source: Tree,
	report: ReplayReport,
	gate: SandboxGate,
	readback: (result: SandboxGateResult) => Promise<Cleanup>,
) {
	for (const path of Object.keys(fixture))
		assert.ok(!Object.hasOwn(source, path), `fixture collision: ${path}`);
	const seed = { ...source, ...fixture };
	const store = await makeStore(seed);
	const trunk = { repo: "ejs-trunk" };
	const tip = async () => ({
		head: await store.readHead(trunk),
		treeHash: treeHash(await store.readTree(trunk)),
	});
	await store.importRepo({ name: trunk.repo });
	report.tips.base = await tip();
	const base = await store.readTree(trunk);
	assert.equal(treeHash(base), treeHash(seed));

	async function branch(repo: keyof typeof edits) {
		await store.forkRepo({ from: trunk.repo, to: repo });
		const from = await store.readHead({ repo });
		const { commit } = await store.commitFiles({ repo, files: edits[repo] });
		report.branches[repo] = { from, commit };
		return store.readTree({ repo });
	}
	// Both writers must start before A lands. All Git operations remain serial.
	const a = await branch("a");
	const b = await branch("b");
	assert.equal(report.branches.a?.from, report.tips.base.head);
	assert.equal(report.branches.b?.from, report.tips.base.head);
	assert.equal(treeHash(a), treeHash({ ...base, ...edits.a }));
	assert.equal(treeHash(b), treeHash({ ...base, ...edits.b }));

	async function run(round: Round, role: Role, files: Tree) {
		const result = await gate(files);
		const cleanup = await readback(result).catch(() => ({
			machineGone: false,
			bootDiskGone: false,
		}));
		return { result, row: attempt(round, role, files, result, cleanup) };
	}

	async function merge(task: "a" | "b" | "repair") {
		const role = task === "b" ? "combined" : task;
		let captured: Tree | undefined;
		const outcome = await store.mergeTask({
			task,
			gate: async (files) => {
				// This is the real checked-out merge, before a failure rewinds it.
				// Calling store.readTree here would deadlock the store mutex.
				captured = { ...files };
				const { result, row } = await run("serial", role, files);
				report.attempts.push(row);
				return result;
			},
		});
		report.merges[role] = outcome.status;
		const after = await tip();
		report.tips[
			task === "a" ? "afterA" : task === "b" ? "afterB" : "afterRepair"
		] = after;
		assert.ok(captured, `no ${role} gate input`);
		assert.equal(outcome.status, task === "b" ? "failed" : "merged");
		if (outcome.status === "merged") {
			assert.equal(after.head, outcome.commit);
			assert.equal(after.treeHash, treeHash(captured));
		}
		checkAttempt(report.attempts.at(-1)!, report.runtime);
		return captured;
	}

	assert.equal(treeHash(await merge("a")), treeHash(a));
	const combined = await merge("b");
	assert.deepEqual(report.tips.afterB, report.tips.afterA);
	// Independently check that Git preserved exactly the two disjoint edits.
	assert.equal(treeHash(combined), treeHash({ ...a, ...edits.b }));
	const trees = { base, a, b, combined };
	for (const round of ["forward", "reverse"] as const) {
		const order = round === "forward" ? roles : [...roles].reverse();
		// Four simultaneous guests caused unrelated Hono streaming timeouts.
		// Bound contention without skipping tests, retrying or raising timeouts.
		for (let i = 0; i < order.length; i += report.maxInFlight) {
			const batch = order.slice(i, i + report.maxInFlight);
			const settled = await Promise.allSettled(
				batch.map((role) => run(round, role, trees[role])),
			);
			// Drain the batch before checking it so every guest gets cleaned up.
			for (const item of settled)
				if (item.status === "fulfilled") report.attempts.push(item.value.row);
			for (const item of settled) {
				if (item.status === "rejected") throw item.reason;
				checkAttempt(item.value.row, report.runtime);
			}
		}
		assert.deepEqual(await tip(), report.tips.afterA);
	}
	const repair = await branch("repair");
	assert.equal(treeHash(repair), treeHash({ ...a, ...edits.repair }));
	assert.equal(treeHash(await merge("repair")), treeHash(repair));
}
