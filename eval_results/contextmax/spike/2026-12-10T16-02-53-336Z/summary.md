# ContextMax G1 spike

- Repository: `/tmp/hono-target`
- Commit: `717dc17cb80bff270ddc557614fe3c3e1b916a1f`
- Tree: 547 files, 100,246 lines, ~1,047,450 estimated tokens
- Tree SHA-256: `605aa21797a8a3c2ae889f6fe0cafaa7ae3c90c29bb87e4db36810358ab7670c`
- Model: `subq-savant-1.4`
- Verdict: **block** (effective: **block**)
- Usage: 1,096,335 input, 6,663 output (5,969 reasoning), 1,102,998 total
- Latency: 222.5s API, 222.5s wall
- Findings: 1 (1 with a valid citation)
- Citations: 4/4 valid

## Summary

The shared `tryDecodeURIComponent` now maps every `+` to a space, including plus signs produced by percent-decoding and literal pluses in path parameters and cookies.

## Findings

### plus-to-space-in-shared-decoder — Global '+' to space conversion corrupts decoded query, path, and cookie values

- Severity: **high**
- Kind: `behavior-regression`
- Citations: `src/utils/url.ts:237-238`, `src/utils/url.ts:241-246`, `src/request.ts:106-106`, `src/utils/cookie.ts:137-137`
- Challenge: provided

`tryDecodeURIComponent` is not query-only. `request.ts` uses it to decode path parameters, and `cookie.ts` uses it to decode cookie values. In both contexts a literal `+` is data, not a space, so `/users/a+b` becomes `a b` and a cookie value `a+b` becomes `a b`.

The change also double-converts query values: `_decodeURI` already maps literal `+` to space before calling `tryDecodeURIComponent`, so a percent-encoded plus such as `%2B` is decoded to `+` and then incorrectly converted to a space by the new `replaceAll`. For example `getQueryParam('http://example.com/?q=a%2Bb', 'q')` should return `a+b`, not `a b`.

## Invalid citations

None.
