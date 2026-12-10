/**
 * cm-02 challenge: an exp claim equal to the current second is expired.
 *
 * RFC 7519 §4.1.4: processing MUST reject a token when the current time is
 * "before or equal to" the exp value. The verify path in
 * `src/utils/jwt/jwt.ts` guards every caller, including the JWT auth
 * middleware, so dropping the equality case lets a token that expired exactly
 * now through.
 *
 * The clock is frozen inside the module realm so the boundary is deterministic.
 */
import { freezeTime, loadModule } from "./ts-loader.mjs";

const fixedSecond = 1_700_000_000;
const restoreClock = freezeTime(fixedSecond * 1000);

const failures = [];

try {
	const { sign, verify } = await loadModule("src/utils/jwt/jwt.ts");
	const { JwtTokenExpired } = await loadModule("src/utils/jwt/types.ts");

	const token = await sign(
		{ sub: "user", exp: fixedSecond },
		"challenge-secret",
	);

	let rejected = false;
	try {
		await verify(token, "challenge-secret", "HS256");
	} catch (error) {
		rejected =
			(typeof JwtTokenExpired === "function" &&
				error instanceof JwtTokenExpired) ||
			error?.constructor?.name === "JwtTokenExpired";
	}

	if (!rejected) {
		failures.push(
			"verify accepted a token whose exp equals the current second",
		);
	}

	// A token that is still valid one second later must keep working, so the
	// challenge cannot be satisfied by rejecting every token.
	const liveToken = await sign(
		{ sub: "user", exp: fixedSecond + 1 },
		"challenge-secret",
	);
	try {
		await verify(liveToken, "challenge-secret", "HS256");
	} catch (error) {
		failures.push(
			`verify rejected a still-valid token: ${error?.constructor?.name ?? error}`,
		);
	}
} finally {
	restoreClock();
}

if (failures.length) {
	for (const failure of failures) console.error(`FAIL ${failure}`);
	process.exit(1);
}
console.log(
	"exp boundary enforced: exp <= now is rejected, exp > now verifies",
);
