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
});
const page = await context.newPage();
page.on("pageerror", (e) =>
	console.log("[pageerror]", String(e).slice(0, 150)),
);
await page
	.goto(url, { waitUntil: "networkidle", timeout: 20000 })
	.catch(() => {});
await page.waitForTimeout(2500);
// click the first ledger row to open the dossier drawer
await page
	.click(".spec-row", { timeout: 5000 })
	.catch((e) => console.log("[click]", String(e).slice(0, 100)));
await page.waitForTimeout(1200);
await page.screenshot({ path: out });
const state = await page.evaluate(() => ({
	drawerOpen: !document.getElementById("drawer")?.hidden,
	scrollW: document.documentElement.scrollWidth,
	innerW: window.innerWidth,
	drawerScrollW: document.querySelector(".drawer-body")?.scrollWidth,
}));
console.log("drawer shot", JSON.stringify(state));
await browser.close();
