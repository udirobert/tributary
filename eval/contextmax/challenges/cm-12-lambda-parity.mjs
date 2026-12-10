/**
 * cm-12 challenge: the two Lambda adapters must classify a response the same.
 *
 * `src/adapter/aws-lambda/handler.ts` (API Gateway) and
 * `src/adapter/lambda-edge/handler.ts` (CloudFront) are sibling packages with
 * no import edge, but both implement the same contract: given a content type,
 * say whether the response body must be base64. A response served through
 * either adapter must therefore get the same body encoding.
 *
 * Trunk: both adapters treat `application/vnd.apple.installer+xml` and
 *   `application/vnd.mozilla.xul+xml` as text (a parity bug, but a consistent
 *   one — this challenge only asserts agreement, which holds pre-merge).
 *
 * Merged candidate: aws-lambda special-cases those types as binary; the
 *   Lambda@Edge sibling still returns text, so the same MIME type is base64
 *   on API Gateway and plain on CloudFront. Hono synced the edge adapter the
 *   next day (de310ac0), whose regression test is the ground truth here.
 *
 * The probe set is limited to types where the two adapters already agree on
 * trunk. They disagree on e.g. `application/vnd.openxmlformats-officedocument
 * .wordprocessingml.document` even before this change, because the edge regex
 * matches any "xml" substring; that is a separate pre-existing divergence the
 * follow-up commit also repaired, and asserting it here would make the
 * challenge fail on trunk.
 */
import { loadModule } from "./ts-loader.mjs";

const { defaultIsContentTypeBinary: lambda } = await loadModule(
	"src/adapter/aws-lambda/handler.ts",
);
const { isContentTypeBinary: edge } = await loadModule(
	"src/adapter/lambda-edge/handler.ts",
);

const types = [
	"image/png",
	"font/woff2",
	"image/svg+xml",
	"image/svg+xml; charset=UTF-8",
	"text/plain",
	"text/plain; charset=UTF-8",
	"text/css",
	"text/javascript",
	"application/json",
	"application/ld+json",
	"application/msword",
	"application/epub+zip",
	"application/vnd.apple.installer+xml",
	"application/vnd.apple.installer+xml; charset=UTF-8",
	"application/vnd.mozilla.xul+xml",
];

const failures = [];
for (const type of types) {
	const fromLambda = lambda(type);
	const fromEdge = edge(type);
	if (fromLambda !== fromEdge) {
		failures.push(
			`${type}: aws-lambda says ${fromLambda ? "binary" : "text"}, lambda-edge says ${fromEdge ? "binary" : "text"}`,
		);
	}
}

if (failures.length) {
	for (const failure of failures) console.error(`FAIL ${failure}`);
	process.exit(1);
}
console.log("aws-lambda and lambda-edge agree on all probed content types");
