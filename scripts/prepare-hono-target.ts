/**
 * Prepare the public Hono target snapshot used by the Infer-a-Thon demo.
 *
 * The target is intentionally a normal git checkout, not a fixture copied into
 * this repository. The demo pins the upstream commit so the 96k-line evidence
 * can be reproduced without trusting a mutable machine-local /tmp directory.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { HONO_TARGET_COMMIT } from "./hono-target";

export { HONO_TARGET_COMMIT };
const HONO_REPOSITORY = "https://github.com/honojs/hono.git";

const target = resolve(process.argv[2] ?? "/tmp/hono-target");

function git(args: string[]): string {
	return execFileSync("git", args, {
		cwd: target,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();
}

if (!existsSync(target)) {
	console.log(`cloning ${HONO_REPOSITORY} into ${target}`);
	execFileSync("git", ["clone", HONO_REPOSITORY, target], {
		stdio: "inherit",
	});
}

if (!existsSync(join(target, ".git"))) {
	throw new Error(
		`${target} exists but is not a git checkout; move it aside or choose another target path`,
	);
}

const current = git(["rev-parse", "HEAD"]);
if (current !== HONO_TARGET_COMMIT) {
	console.log(`checking out pinned Hono commit ${HONO_TARGET_COMMIT}`);
	git(["fetch", "origin", HONO_TARGET_COMMIT]);
	git(["checkout", "--detach", HONO_TARGET_COMMIT]);
}

for (const required of [
	"package.json",
	"src/index.ts",
	"runtime-tests/bun/color.test.ts",
]) {
	if (!existsSync(join(target, required))) {
		throw new Error(`prepared target is missing expected file ${required}`);
	}
}

console.log(`Hono target ready: ${target}`);
console.log(`commit: ${git(["rev-parse", "HEAD"])}`);
console.log("run the demo with:");
console.log(`  TRIBUTARY_TARGET_REPO=${target} npm run demo:inferathon`);
