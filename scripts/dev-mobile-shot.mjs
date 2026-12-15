// Mobile-fidelity screenshot: real device emulation, not just a viewport.
// usage: node dev-mobile-shot.mjs <url> <outfile> [width] [height]
import { chromium } from "playwright";
// document/window below run inside page.evaluate in the browser, not in node
/* global document, window */

const [url, out, w = "375", h = "812"] = process.argv.slice(2);
const browser = await chromium.launch();
const context = await browser.newContext({
	viewport: { width: Number(w), height: Number(h) },
	deviceScaleFactor: 2,
	isMobile: true,
	hasTouch: true,
	userAgent:
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
});
const page = await context.newPage();
page.on("console", (m) => {
	if (m.type() === "error")
		console.log("[console.error]", m.text().slice(0, 200));
});
page.on("pageerror", (e) =>
	console.log("[pageerror]", String(e).slice(0, 200)),
);
await page
	.goto(url, { waitUntil: "networkidle", timeout: 20000 })
	.catch((e) => console.log("[nav]", String(e).slice(0, 120)));
await page.waitForTimeout(2500);
await page.screenshot({ path: out });
// also report horizontal overflow — the mobile killer
const overflow = await page.evaluate(() => ({
	scrollWidth: document.documentElement.scrollWidth,
	innerWidth: window.innerWidth,
}));
console.log("shot done", JSON.stringify(overflow));
await browser.close();
