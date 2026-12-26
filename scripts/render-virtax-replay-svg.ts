import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	checkReplay,
	type Attempt,
	type ReplayReport,
} from "./virtax-replay-evidence";

const input = process.argv[2];
const inventoryInput = process.argv[3];
const output = process.argv[4];
if (!input || !inventoryInput || !output) {
	throw new Error(
		"usage: npm run render:virtax-replay -- <report.json> <inventory.json> <out.svg>",
	);
}

const report: ReplayReport = JSON.parse(readFileSync(input, "utf8"));
const inventory = JSON.parse(readFileSync(inventoryInput, "utf8")) as {
	at: string;
	nodes: {
		name: string;
		kind: string;
		cpus?: number;
		memoryTotal?: number;
		membership?: string;
		placement?: string;
		health?: string;
	}[];
	machines: unknown[];
	points: { id: string; ready: boolean; disks: { boot?: string } }[];
};
checkReplay(report);
if (
	inventory.nodes.filter((node) => node.kind === "control").length !== 1 ||
	inventory.machines.length !== 0 ||
	Date.parse(inventory.at) < Date.parse(report.generatedAt)
) {
	throw new Error("split-host inventory is inconsistent with the replay");
}
const inventoryWorker = inventory.nodes.find(
	(node) => node.name === report.runtime.worker,
);
if (
	!inventoryWorker ||
	inventoryWorker.kind !== "worker" ||
	inventoryWorker.cpus !== report.runtime.cpus ||
	inventoryWorker.memoryTotal !== report.runtime.memoryBytes ||
	inventoryWorker.membership !== "serving" ||
	inventoryWorker.placement !== "included" ||
	inventoryWorker.health !== "alive"
) {
	throw new Error("worker inventory does not match the replay");
}
if (
	!inventory.points.some(
		(point) =>
			point.id === report.runtime.point &&
			point.ready &&
			point.disks.boot === report.runtime.baseDisk,
	)
) {
	throw new Error("point inventory does not match the replay");
}

const colors = {
	bg0: "#08111f",
	bg1: "#101a2e",
	panel: "#132239",
	panel2: "#182a46",
	line: "#3b4d6d",
	text: "#edf4ff",
	muted: "#9fb2d0",
	green: "#30c48d",
	greenBg: "#0b352b",
	red: "#ff6b7a",
	redBg: "#4a1824",
	amber: "#f5bd4f",
	amberBg: "#403015",
	blue: "#69a8ff",
};

function xml(value: unknown) {
	return String(value)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function short(value: string, length = 10) {
	return `${value.slice(0, length)}…`;
}

function text(
	x: number,
	y: number,
	value: string,
	options: {
		size?: number;
		weight?: number;
		fill?: string;
		mono?: boolean;
		anchor?: string;
		letterSpacing?: number;
	} = {},
) {
	const family = options.mono
		? "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"
		: "Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif";
	return `<text x="${x}" y="${y}" fill="${options.fill ?? colors.text}" font-family="${family}" font-size="${options.size ?? 14}" font-weight="${options.weight ?? 400}" text-anchor="${options.anchor ?? "start"}"${options.letterSpacing ? ` letter-spacing="${options.letterSpacing}"` : ""}>${xml(value)}</text>`;
}

function rect(
	x: number,
	y: number,
	width: number,
	height: number,
	fill: string,
	stroke = colors.line,
	rx = 12,
	opacity = 1,
) {
	return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${fill}" stroke="${stroke}" opacity="${opacity}"/>`;
}

function chip(x: number, y: number, label: string, ok: boolean, width = 118) {
	const fill = ok ? colors.greenBg : colors.redBg;
	const stroke = ok ? colors.green : colors.red;
	const fg = ok ? colors.green : colors.red;
	return [
		rect(x, y, width, 28, fill, stroke, 8),
		text(x + width / 2, y + 19, label, {
			fill: fg,
			size: 12,
			weight: 800,
			mono: true,
			anchor: "middle",
		}),
	].join("\n");
}

function outcome(
	row: Attempt | undefined,
	label: string,
	x: number,
	y: number,
) {
	if (!row) return "";
	return chip(
		x,
		y,
		`${label} ${row.verifyExit === 0 ? "PASS" : "FAIL"} ${row.response?.status}`,
		row.verifyExit === 0,
		142,
	);
}

function lane(role: "base" | "a" | "b" | "combined", y: number) {
	const rows = report.attempts.filter((row) => row.role === role);
	const serial = rows.find((row) => row.round === "serial");
	const forward = rows.find((row) => row.round === "forward");
	const reverse = rows.find((row) => row.round === "reverse");
	const example = rows[0];
	const [pageSize, cap] = [example.response!.pageSize, example.response!.cap];
	const names = {
		base: "base tree",
		a: "agent A alone",
		b: "agent B alone",
		combined: "merged A+B",
	};
	return [
		rect(352, y, 798, 64, colors.panel, colors.line, 12),
		text(374, y + 24, names[role], { weight: 750, size: 15 }),
		text(
			374,
			y + 46,
			`default ${pageSize} / cap ${cap} · tree ${short(example.treeHash, 8)}`,
			{
				mono: true,
				fill: colors.muted,
				size: 11,
			},
		),
		outcome(serial, "MERGE", 620, y + 17),
		outcome(forward, "FWD", 772, y + 17),
		outcome(reverse, "REV", 924, y + 17),
	].join("\n");
}

function stat(x: number, value: string, label: string, fill = colors.blue) {
	return [
		text(x, 696, value, { size: 23, weight: 850, fill, mono: true }),
		text(x, 718, label, { size: 11, fill: colors.muted, letterSpacing: 0.3 }),
	].join("\n");
}

const machineCount = new Set(report.attempts.map((row) => row.machine)).size;
const diskCount = new Set(report.attempts.map((row) => row.disk)).size;
const repair = report.attempts.find((row) => row.role === "repair");
if (!repair) throw new Error("repair row missing");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="780" viewBox="0 0 1200 780">
<defs>
  <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
    <stop offset="0" stop-color="${colors.bg0}"/>
    <stop offset="1" stop-color="${colors.bg1}"/>
  </linearGradient>
  <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
    <feGaussianBlur stdDeviation="7" result="blur"/>
    <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <marker id="arrow" markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse">
    <path d="M0,0 L10,5 L0,10 z" fill="${colors.blue}"/>
  </marker>
  <marker id="arrowGreen" markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse">
    <path d="M0,0 L10,5 L0,10 z" fill="${colors.green}"/>
  </marker>
</defs>
<rect width="1200" height="780" fill="url(#bg)"/>
<circle cx="1030" cy="80" r="170" fill="${colors.blue}" opacity="0.07"/>
<circle cx="120" cy="680" r="210" fill="${colors.green}" opacity="0.05"/>
${text(48, 48, "TWO GREEN BRANCHES. ONE RED MERGE.", {
	size: 31,
	weight: 900,
	letterSpacing: 0.5,
})}
${text(
	48,
	76,
	"Counterfactual confluence · live virtax replay · 26 Dec 2026 · pinned Hono 717dc17c",
	{
		fill: colors.muted,
		size: 15,
	},
)}
${rect(48, 104, 246, 290, colors.panel2, colors.line, 16)}
${text(72, 136, "captured runtime point", { weight: 800, size: 15 })}
${text(72, 166, short(report.runtime.point, 16), { mono: true, fill: colors.blue, size: 13 })}
${text(72, 196, "one immutable machine state", { fill: colors.muted, size: 12 })}
${text(72, 234, "each gate receives", { fill: colors.muted, size: 12 })}
${text(72, 256, "a fresh copy-on-write disk", { weight: 700, size: 13 })}
${text(72, 294, "1 vCPU · 1 GiB · no NIC", { mono: true, fill: colors.amber, size: 13 })}
${text(72, 326, `serving worker: ${report.runtime.worker}`, { mono: true, fill: colors.muted, size: 12 })}
${text(72, 350, "control plane: separate host", { mono: true, fill: colors.muted, size: 12 })}
<path d="M294 167 C326 167 324 137 352 137" stroke="${colors.blue}" stroke-width="2" fill="none" marker-end="url(#arrow)" opacity="0.65"/>
<path d="M294 219 C326 219 324 213 352 213" stroke="${colors.blue}" stroke-width="2" fill="none" marker-end="url(#arrow)" opacity="0.65"/>
<path d="M294 271 C326 271 324 289 352 289" stroke="${colors.blue}" stroke-width="2" fill="none" marker-end="url(#arrow)" opacity="0.65"/>
<path d="M294 323 C326 323 324 365 352 365" stroke="${colors.blue}" stroke-width="2" fill="none" marker-end="url(#arrow)" opacity="0.65"/>
${lane("base", 105)}
${lane("a", 181)}
${lane("b", 257)}
${lane("combined", 333)}
${text(48, 442, "TRUNK LEDGER", { size: 12, weight: 900, fill: colors.blue, letterSpacing: 1.8 })}
${text(48, 466, "The rejected merge does not move the verified trunk.", { fill: colors.muted, size: 13 })}
<line x1="170" x2="405" y1="526" y2="526" stroke="${colors.green}" stroke-width="3" marker-end="url(#arrowGreen)"/>
<line x1="545" x2="905" y1="526" y2="526" stroke="${colors.green}" stroke-width="3" marker-end="url(#arrowGreen)"/>
<circle cx="140" cy="526" r="24" fill="${colors.panel2}" stroke="${colors.blue}" stroke-width="2"/>
<circle cx="480" cy="526" r="28" fill="${colors.greenBg}" stroke="${colors.green}" stroke-width="3" filter="url(#glow)"/>
<circle cx="980" cy="526" r="24" fill="${colors.panel2}" stroke="${colors.green}" stroke-width="2"/>
${text(140, 531, "BASE", { anchor: "middle", size: 11, weight: 900, mono: true })}
${text(480, 531, "A", { anchor: "middle", size: 18, weight: 900, mono: true, fill: colors.green })}
${text(980, 531, "REPAIR", { anchor: "middle", size: 10, weight: 900, mono: true, fill: colors.green })}
${text(140, 572, short(report.tips.base!.head, 8), { anchor: "middle", mono: true, fill: colors.muted, size: 11 })}
${text(480, 572, short(report.tips.afterA!.head, 8), { anchor: "middle", mono: true, fill: colors.green, size: 12, weight: 800 })}
${text(980, 572, short(report.tips.afterRepair!.head, 8), { anchor: "middle", mono: true, fill: colors.muted, size: 11 })}
${text(140, 594, `tree ${short(report.tips.base!.treeHash, 8)}`, { anchor: "middle", mono: true, fill: colors.muted, size: 10 })}
${text(480, 594, `tree ${short(report.tips.afterA!.treeHash, 8)}`, { anchor: "middle", mono: true, fill: colors.muted, size: 10 })}
${text(980, 594, `tree ${short(report.tips.afterRepair!.treeHash, 8)}`, { anchor: "middle", mono: true, fill: colors.muted, size: 10 })}
<path d="M480 554 C480 608 560 616 630 606" stroke="${colors.red}" stroke-width="2.5" stroke-dasharray="7 7" fill="none"/>
${rect(635, 576, 264, 54, colors.redBg, colors.red, 10)}
${text(651, 598, "A+B verification FAIL / HTTP 400", { fill: colors.red, size: 12, weight: 850 })}
${text(651, 617, `trunk held at ${short(report.tips.afterB!.head, 8)}`, { fill: colors.muted, mono: true, size: 11 })}
${text(287, 501, "merge A", { anchor: "middle", fill: colors.green, mono: true, size: 12, weight: 800 })}
${text(720, 501, "merge repaired B", { anchor: "middle", fill: colors.green, mono: true, size: 12, weight: 800 })}
${text(48, 664, "EVIDENCE READBACK", { size: 12, weight: 900, fill: colors.blue, letterSpacing: 1.8 })}
${stat(48, String(machineCount), "distinct KVM machines")}
${stat(238, String(diskCount), "distinct copy disks")}
${stat(438, "0", "guest network devices", colors.amber)}
${stat(676, "2", "max diagnostic fanout", colors.amber)}
${stat(896, "11/11", "cleanup readbacks green", colors.green)}
${text(
	48,
	758,
	"Constructed application fixture layered on pinned Hono — not a Hono vulnerability. Machine-readable source: eval_results/virtax-merge-replay.json",
	{
		fill: colors.muted,
		size: 11,
	},
)}
</svg>
`;

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${svg}\n`);
console.log(`rendered ${output}`);
