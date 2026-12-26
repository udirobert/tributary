import { createHash } from "node:crypto";

// An application layered onto Hono's source snapshot, not a bug in Hono.
export type Tree = Record<string, string>;
export const defaults = "tributary-example/defaults.ts";
export const limits = "tributary-example/limits.ts";
export const testPath = "runtime-tests/bun/tributary-pagination.test.ts";
export const marker = "TRIBUTARY_PAGINATION ";
export const invariant = "DEFAULT_PAGE_ACCEPTED";
export const verify = {
	command: "/usr/local/bin/bun",
	args: [
		"test",
		"--jsx-import-source",
		"../../src/jsx",
		"--timeout",
		"10000",
		"runtime-tests/bun",
	],
};

export const fixture: Tree = {
	[defaults]: "export const pageSize = 20\n",
	[limits]: "export const cap = 50\n",
	"tributary-example/app.ts": `import { Hono } from '../src/index'
import { pageSize } from './defaults'
import { cap } from './limits'

const items = Array.from({ length: 50 }, (_, i) => i)
export const app = new Hono()
app.get('/items', c => {
  const limit = Number(c.req.query('limit') ?? pageSize)
  if (!Number.isInteger(limit) || limit < 1 || limit > cap) return c.json([], 400)
  return c.json(items.slice(0, limit))
})
`,
	[testPath]: `import { test, expect } from 'bun:test'
import { app } from '../../tributary-example/app'
import { pageSize } from '../../tributary-example/defaults'
import { cap } from '../../tributary-example/limits'

test('${invariant}', async () => {
  const normal = await app.request('/items')
  const count = (await normal.json()).length
  const excess = await app.request('/items?limit=' + (cap + 1))
  console.log('${marker}' + JSON.stringify({ pageSize, cap, status: normal.status, count, excess: excess.status }))
  expect(excess.status).toBe(400)
  expect(normal.status).toBe(200)
  expect(count).toBe(pageSize)
})
`,
};

export const edits = {
	a: { [defaults]: "export const pageSize = 40\n" },
	b: { [limits]: "export const cap = 30\n" },
	repair: { [limits]: "export const cap = 40\n" },
};
export const roles = ["base", "a", "b", "combined"] as const;
export type Role = (typeof roles)[number] | "repair";

export function treeHash(files: Tree): string {
	const pairs = Object.keys(files)
		.sort()
		.map((path) => [path, files[path]]);
	return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}
