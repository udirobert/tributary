/**
 * Demo film surface — `/film` plus the rendered cuts.
 *
 * The judge-facing video is served from this deployment so the submission
 * links stay on the same origin as the live dashboard. Files live outside
 * the source tree (`TRIBUTARY_MEDIA_DIR`, default `./media`) so a redeploy
 * of the app does not have to carry ~18 MB of MP4 through the build.
 *
 * Node-only: this module is imported by `server/index.ts`, never by the
 * Worker entry (`src/index.ts`), so `node:fs` here cannot leak into the
 * Cloudflare build.
 */
import { createReadStream, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const MEDIA_DIR =
	process.env.TRIBUTARY_MEDIA_DIR ?? resolve(process.cwd(), "media");

const FILES: Record<string, { file: string; type: string }> = {
	"16x9.mp4": { file: "tributary-inferathon-16x9.mp4", type: "video/mp4" },
	"9x16.mp4": { file: "tributary-inferathon-9x16.mp4", type: "video/mp4" },
	"poster.jpg": { file: "tributary-inferathon-poster.jpg", type: "image/jpeg" },
	"poster-9x16.jpg": {
		file: "tributary-inferathon-poster-9x16.jpg",
		type: "image/jpeg",
	},
	"fonts/league-gothic-400.woff2": {
		file: "league-gothic-400.woff2",
		type: "font/woff2",
	},
	"fonts/plex-mono-400.woff2": {
		file: "plex-mono-400.woff2",
		type: "font/woff2",
	},
	"fonts/plex-mono-500.woff2": {
		file: "plex-mono-500.woff2",
		type: "font/woff2",
	},
	"fonts/inter-400.woff2": { file: "inter-400.woff2", type: "font/woff2" },
	"fonts/inter-700.woff2": { file: "inter-700.woff2", type: "font/woff2" },
	"deck.pdf": { file: "tributary-deck.pdf", type: "application/pdf" },
};

const BASE_HEADERS = {
	"Cache-Control": "public, max-age=3600",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "strict-origin-when-cross-origin",
};

function serveVideo(
	req: IncomingMessage,
	res: ServerResponse,
	name: string,
): boolean {
	const entry = FILES[name];
	if (!entry) return false;
	const path = join(MEDIA_DIR, entry.file);
	let size: number;
	try {
		size = statSync(path).size;
	} catch {
		res.writeHead(503, {
			"Content-Type": "application/json",
			"Cache-Control": "no-store",
		});
		res.end(JSON.stringify({ error: "film not uploaded", file: entry.file }));
		return true;
	}

	const range = req.headers.range;
	const common = {
		...BASE_HEADERS,
		"Accept-Ranges": "bytes",
		"Content-Type": entry.type,
	};
	if (!range) {
		res.writeHead(200, { ...common, "Content-Length": String(size) });
		if (req.method === "HEAD") res.end();
		else createReadStream(path).pipe(res);
		return true;
	}

	const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
	if (!match) {
		res.writeHead(416, { ...common, "Content-Range": `bytes */${size}` });
		res.end();
		return true;
	}
	const start = match[1] ? Number(match[1]) : 0;
	const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
	if (
		Number.isNaN(start) ||
		Number.isNaN(end) ||
		start > end ||
		start >= size
	) {
		res.writeHead(416, { ...common, "Content-Range": `bytes */${size}` });
		res.end();
		return true;
	}
	res.writeHead(206, {
		...common,
		"Content-Range": `bytes ${start}-${end}/${size}`,
		"Content-Length": String(end - start + 1),
	});
	if (req.method === "HEAD") res.end();
	else createReadStream(path, { start, end }).pipe(res);
	return true;
}

const FILM_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Tributary — the layer that decides what is allowed to land</title>
<meta name="description" content="Ten agents, one repository, one trunk. Tributary coordinates parallel AI agents and verifies that every patch is semantically correct before it lands. Infer-a-Thon 2026, Track 2." />
<style>
  @font-face { font-family: "League Gothic"; src: url("/film/fonts/league-gothic-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  @font-face { font-family: "IBM Plex Mono"; src: url("/film/fonts/plex-mono-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  @font-face { font-family: "IBM Plex Mono"; src: url("/film/fonts/plex-mono-500.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
  @font-face { font-family: "Inter"; src: url("/film/fonts/inter-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  @font-face { font-family: "Inter"; src: url("/film/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }
  :root {
    --paper: #f5efe2; --ink: #22304a; --ink2: #2c5f8a; --ink3: #10233f;
    --green: #2f6b4f; --red: #b03423; --amber: #7a5315; --dim: #4f5967;
    --rule: rgba(16,35,63,.28); --slate: #0d1b2e;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--paper); color: var(--ink); }
  body {
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background:
      radial-gradient(1100px 700px at 0% -4%, rgba(44,95,138,.10), transparent 60%),
      radial-gradient(900px 600px at 100% 4%, rgba(200,64,42,.06), transparent 55%),
      linear-gradient(180deg, #efe7d5, var(--paper) 42%, #e6dac4);
    min-height: 100vh;
  }
  .sheet { max-width: 1180px; margin: 0 auto; padding: 34px clamp(18px, 4vw, 52px) 64px; }
  .frame { border: 2px solid var(--ink3); padding: clamp(18px, 3vw, 40px); position: relative; }
  .frame::before { content: ""; position: absolute; inset: 6px; border: 1px solid var(--rule); pointer-events: none; }
  .kicker { font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 12px; letter-spacing: 2.6px; text-transform: uppercase; color: var(--amber); }
  h1 { font-family: "League Gothic", "Arial Narrow", Impact, sans-serif; font-weight: 400; letter-spacing: 1.5px; text-transform: uppercase; color: var(--ink3); font-size: clamp(52px, 8.2vw, 108px); line-height: .92; margin: 14px 0 0; }
  h1 .g { color: var(--green); }
  .dek { margin: 18px 0 0; max-width: 760px; font-size: clamp(16px, 1.9vw, 20px); line-height: 1.5; color: var(--ink); }
  .dek b { color: var(--green); }
  .player { margin: clamp(20px, 3vw, 34px) 0 0; border: 2px solid var(--ink3); background: var(--slate); box-shadow: 12px 12px 0 rgba(16,35,63,.10); }
  .ytwrap { position: relative; overflow: hidden; aspect-ratio: 16 / 9; }
  .ytwrap iframe { position: absolute; inset: 0; display: block; width: 100%; height: 100%; border: 0; background: var(--slate); }
  .meta { display: flex; flex-wrap: wrap; gap: 18px 32px; justify-content: space-between; align-items: baseline; margin-top: 16px; font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 12.5px; color: var(--dim); }
  .meta a { color: var(--ink3); text-decoration: none; border-bottom: 1px solid var(--rule); }
  .meta a:hover { border-bottom-color: var(--ink3); }
  .numbers { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0; margin: clamp(26px, 4vw, 44px) 0 0; border-top: 2px solid var(--ink3); }
  .n { padding: 18px 16px 20px 0; border-right: 1px solid var(--rule); }
  .n:last-child { border-right: 0; }
  .n .v { font-family: "League Gothic", "Arial Narrow", Impact, sans-serif; font-size: clamp(38px, 5vw, 58px); line-height: .95; color: var(--green); }
  .n .v.red { color: var(--red); }
  .n .v.ink { color: var(--ink3); }
  .n .k { margin-top: 6px; font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 11.5px; letter-spacing: 1.4px; text-transform: uppercase; color: var(--dim); }
  .split { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: clamp(22px, 4vw, 44px); margin-top: clamp(26px, 4vw, 40px); }
  @media (max-width: 780px) { .split { grid-template-columns: 1fr; } }
  h2 { font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 11.5px; letter-spacing: 2px; text-transform: uppercase; color: var(--dim); margin: 0 0 12px; font-weight: 500; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 22px; }
  @media (max-width: 560px) { .cols { grid-template-columns: 1fr; } }
  .item { border-top: 1px solid var(--rule); padding-top: 10px; font-size: 14.5px; line-height: 1.5; }
  .item b { color: var(--ink3); }
  .item code { font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 12.5px; background: rgba(16,35,63,.06); padding: 1px 5px; }
  .note { margin-top: 14px; font-size: 13.5px; line-height: 1.55; color: var(--dim); }
  .note b { color: var(--ink); }
  .vert { border: 2px solid var(--ink3); width: 100%; max-width: 340px; aspect-ratio: 9 / 16; display: block; background: var(--slate); position: relative; overflow: hidden; }
  .vert iframe { position: absolute; inset: 0; display: block; width: 100%; height: 100%; border: 0; background: var(--slate); }
  .foot { margin-top: clamp(30px, 4vw, 46px); border-top: 2px solid var(--ink3); padding-top: 12px; display: flex; flex-wrap: wrap; gap: 8px 24px; justify-content: space-between; font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; font-size: 11.5px; letter-spacing: .4px; color: var(--dim); }
  .foot a { color: var(--ink3); text-decoration: none; }
</style>
</head>
<body>
<div class="sheet"><div class="frame">
  <div class="kicker">Infer-a-Thon 2026 · Track 2 — Agentic Engineering</div>
  <h1>Tributary<br><span class="g">the landing layer.</span></h1>
  <p class="dek">Ten agents, one repository, one trunk. Tributary schedules parallel work against a serial trunk and verifies that every patch is <b>semantically</b> correct — not merely conflict-free, not merely green in a sandbox.</p>

  <div class="player ytwrap">
    <iframe src="https://www.youtube-nocookie.com/embed/ppGvpFPZWLs?rel=0&amp;modestbranding=1" title="Tributary — the landing layer (72-second judge film)" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
  </div>
  <div class="meta">
    <span>72-second film · YouTube playback, self-hosted fallback · every number read from the recorded run</span>
    <span><a href="https://youtu.be/ppGvpFPZWLs">YouTube 16:9</a> · <a href="https://youtube.com/shorts/CF092C6fFKk">YouTube vertical</a> · <a href="/film/16x9.mp4">direct MP4</a> · <a href="/film/deck.pdf">10-sheet deck (PDF)</a> · <a href="/">live dashboard</a> · <a href="https://github.com/udirobert/tributary">source</a></span>
  </div>

  <div class="numbers">
    <div class="n"><div class="v">26/26</div><div class="k">benchmark verdicts</div></div>
    <div class="n"><div class="v red">0</div><div class="k">false lands</div></div>
    <div class="n"><div class="v">7/7</div><div class="k">semantic conflicts caught</div></div>
    <div class="n"><div class="v">19/19</div><div class="k">action labels · 0 false blocks</div></div>
    <div class="n"><div class="v ink">63.0×</div><div class="k">context reduced by SIE</div></div>
  </div>

  <div class="split">
    <div>
      <h2>What the film shows</h2>
      <div class="cols">
        <div class="item"><b>1 · The blind spot.</b> A patch merges clean, passes 18/0 sandbox tests, and still breaks a caller in another file. Git and containment cannot see this.</div>
        <div class="item"><b>2 · SIE retrieval.</b> 96,329 lines (3.1 MB) across 427 files become 49,544 characters of retrieved context — 63.0× smaller — and seed recall@7 goes 4/9 → 9/9.</div>
        <div class="item"><b>3 · The semantic gate.</b> A recorded run where <code>equal()</code> is called with 2 args but defined with 3. The merge is clean, the tests are green, the land is rejected.</div>
        <div class="item"><b>4 · Proposed-action screening.</b> The approved goal passes intake. The patch it grows — reading <code>process.env</code> and posting it to an external host — is blocked before claim, fork, commit, or merge.</div>
      </div>
      <p class="note"><b>Honest layer:</b> the failures are in the repository. First-pass planner 2/3, external intake 25/29, a GLiNER false positive, and one Qwen3Guard miss. Labels were frozen before the runs; nothing was relabeled after the fact.</p>
    </div>
    <div>
      <h2>Vertical cut</h2>
      <div class="vert">
        <iframe src="https://www.youtube-nocookie.com/embed/CF092C6fFKk?rel=0&amp;modestbranding=1" title="Tributary — 45-second vertical cut" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
      </div>
      <p class="note"><a href="https://youtube.com/shorts/CF092C6fFKk">Open the vertical cut on YouTube</a> or use the <a href="/film/9x16.mp4">self-hosted MP4 fallback</a>.</p>
    </div>
  </div>

  <div class="foot">
    <span>Tributary · Udi Ngethe · Infer-a-Thon 2026</span>
    <span><a href="/">tributary.persidian.com</a> · <a href="https://github.com/udirobert/tributary">github.com/udirobert/tributary</a></span>
  </div>
</div></div>
</body>
</html>`;

/** Handle `/film` and `/film/<asset>`. Returns true when the request was served. */
export function filmResponse(
	req: IncomingMessage,
	res: ServerResponse,
	pathname: string,
): boolean {
	if (req.method !== "GET" && req.method !== "HEAD") return false;
	if (pathname === "/film" || pathname === "/film/") {
		res.writeHead(200, {
			...BASE_HEADERS,
			"Cache-Control": "no-cache",
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy":
				"default-src 'self'; img-src 'self' data: https://i.ytimg.com; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'none'; frame-src https://www.youtube-nocookie.com https://www.youtube.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
			"X-Frame-Options": "DENY",
			"Cross-Origin-Resource-Policy": "same-origin",
		});
		res.end(FILM_HTML);
		return true;
	}
	if (pathname.startsWith("/film/")) {
		return serveVideo(req, res, pathname.slice("/film/".length));
	}
	return false;
}
