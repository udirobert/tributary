/**
 * cm-01 challenge: a literal '+' is data, not a space, outside query strings.
 *
 * Trunk: `src/utils/url.ts` returns a non-percent string untouched, so
 *   `/users/a+b` has param `a+b` and `Cookie: probe=a+b` parses to `a+b`.
 *
 * Merged candidate: the shared decoder replaces '+' with ' ', so both become
 * `a b`. The decoder's own tests never feed it a bare '+' (query decoding
 * normalizes '+' before calling it), so the repo suite stays green while the
 * unchanged callers `src/request.ts` and `src/utils/cookie.ts` break.
 */
import { loadModule } from "./ts-loader.mjs";

const failures = [];

const { Hono } = await loadModule("src/hono.ts");
const app = new Hono();
app.get("/users/:name", (c) => c.json({ name: c.req.param("name") }));

const response = await app.request("http://localhost/users/a+b");
if (response.status !== 200) {
	failures.push(`expected 200 for /users/a+b, got ${response.status}`);
} else {
	const body = await response.json();
	if (body.name !== "a+b") {
		failures.push(
			`path param: expected "a+b", got ${JSON.stringify(body.name)}`,
		);
	}
}

const { parse } = await loadModule("src/utils/cookie.ts");
const cookies = parse("probe=a+b; plain=macha");
if (cookies.probe !== "a+b") {
	failures.push(
		`cookie value: expected "a+b", got ${JSON.stringify(cookies.probe)}`,
	);
}
if (cookies.plain !== "macha") {
	failures.push(
		`plain cookie: expected "macha", got ${JSON.stringify(cookies.plain)}`,
	);
}

if (failures.length) {
	for (const failure of failures) console.error(`FAIL ${failure}`);
	process.exit(1);
}
console.log("literal '+' preserved in path params and cookies");
