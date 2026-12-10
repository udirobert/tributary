/**
 * Prepare the historical Hono checkout used by a ContextMax replay corpus.
 *
 * The target is the parent of the bug-introducing commit pinned in the
 * selected corpus, so `--repo` points at the real pre-merge tree and the case
 * edits reproduce the real merged commit.
 *
 *   npx tsx scripts/prepare-hono-history.ts [dir] [--cases eval/contextmax/cases-history-lambda.yaml]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { parse as parseYaml } from "yaml";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const casesIdx = argv.indexOf("--cases");
const casesPath = resolve(
	repoRoot,
	casesIdx === -1 ? "eval/contextmax/cases-history.yaml" : argv[casesIdx + 1],
);
const corpus = parseYaml(readFileSync(casesPath, "utf8")) as {
	meta: { commit: string };
};

const commit = corpus.meta.commit;
const positional = argv.filter(
	(arg, idx) => !arg.startsWith("--") && argv[idx - 1] !== "--cases",
);
const target = resolve(positional[0] ?? "/tmp/hono-sse-base");

function git(args: string[]): string {
	return execFileSync("git", args, {
		cwd: target,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();
}

if (!existsSync(target)) {
	console.log(`cloning https://github.com/honojs/hono.git into ${target}`);
	execFileSync("git", ["clone", "https://github.com/honojs/hono.git", target], {
		stdio: "inherit",
	});
}
if (!existsSync(join(target, ".git"))) {
	throw new Error(`${target} exists but is not a git checkout`);
}

if (git(["rev-parse", "HEAD"]) !== commit) {
	git(["fetch", "origin"]);
	git(["checkout", "--detach", commit]);
}

for (const required of ["src/index.ts", "src/adapter/aws-lambda/handler.ts"]) {
	if (!existsSync(join(target, required))) {
		throw new Error(`historical checkout is missing ${required}`);
	}
}

console.log(`Hono history target ready: ${target}`);
console.log(`commit: ${git(["rev-parse", "--short", "HEAD"])}`);
console.log(
	`run with: --repo ${target} --cases ${relative(repoRoot, casesPath)}`,
);
