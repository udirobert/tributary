# SPEC — virtax-ledger-film

GOAL: a virtax judge finishes believing the evidence is real, re-runnable, and unlike the other entries — and opens the repo.
OUTPUT: HyperFrames, 1920x1080, 30 fps
TIME: 168 s target (2:48) = 5040 frames; HARD ceiling 179 s (3:00 rule). No music beat grid; motion timed to content.

LOOK:
Two worlds, constant type and palette across both.
Ledger world: paper ground #f5efe2 with 2% SVG grain, radial ink wash rgba(44,95,138,0.11) top-left,
hairline rules rgba(16,35,63,0.3). Ink #22304a, dim #4f5967. Red ink #c8402a ONLY for failures and stamps.
Display: League Gothic 90-140px uppercase, tracking +1%. Body/labels: Inter 24-30px. All terminal-derived
text: IBM Plex Mono 24-28px.
Machine world: the real monokai terminal footage (2098x1346 master) inside a machined frame:
2px ink border, hard offset shadow 8px/8px rgba(16,35,63,0.25), on the paper ground — the terminal is
a figure pasted into the ledger, never a floating dark void.
Honesty strip during all footage: IBM Plex Mono 20px, bottom-left inside frame margin:
"live · 1x · unedited · 1 Jan 2027 · boxd worker, Frankfurt" (+ "verification re-run on the pinned tree"
variant for the hook footage). Cut markers: thin red tick top-right + "cut" flash 6 frames when a cut happens.
Chapter marker top-right: Inter 20px dim, "2/6 · live capture" style.

OBJECTS:

- ledger sheet: the paper plate inset 26px, six claim lines in mono with empty checkbox squares
- red stamp: circular rubber stamp "VERIFIED" + date ring, rotated -8deg, ink texture, lands with a hit
- machined terminal frame: the video container, IBM Plex Mono frame captions
- leader lines: 1.5px red ink, hand-drawn slight curve (SVG path), small filled circle at the target token
- highlight lens: punch-in scaling of the footage wrapper (scale+x/y tween on wrapper, never the video)
- checkbox tick: red ink checkmark drawn by stroke-dashoffset
- end card: Tributary wordmark in League Gothic, repo + cast path in mono on paper

MOTION:
enter: expo.out 0.5s; camera moves power2.inOut 0.4-0.6s; exits power3.in 40-50% shorter.
Punch-ins on footage: scale 1→1.6-2.2 over 0.45s, hold while the line lands, return over 0.35s.
Stamp land: scale 2.6→1 with slight overshoot (back.out 1.4) in 0.22s + stamp.wav hit; paper micro-shake 2px.
Ledger lines: per-word blur-in 6px→0, 0.067s stagger. Titles land dead still.
Checkbox ticks: stroke draw 0.3s. Leader lines: draw 0.25s after the zoom lands.
NO breathing/floating loops, NO music-synced cuts, NO slow creeping pushes. Terminal footage is the motion.

SHOTS (frame ranges at 30fps; V = voice line):
0:00-0:08 HOOK. Cold open: hook footage mid-frame, the merged-tree line punched in 1.8x:
TRIBUTARY_PAGINATION {"pageSize":40,"cap":30,"status":400} — status:400 in red leader-circled.
Caption bottom: "Each branch passes alone. Merged, it returns 400."
No logo. No title. V1: none. Sound: none but room tone; one tick.
0:08-0:16 OBLIGATION. Blur-swap to ledger world: the sheet writes its first line in real time:
"what a proof would have to show". Then the six claims list writes in, boxes empty.
V1: "Git merges the work cleanly. The merged tree has never run."
0:16-0:52 COUNTERFACTUAL. Hook footage in frame: git merge output (clean), then the five trees live:
base 200 → agent A 200 → agent B 200 → MERGED 400 (red, punch-in, stamp claim 1) → repair 200.
Caption: "the fixture application is constructed; the verification is real, live, unedited".
Then the checker table scrolls: serial/forward/reverse, only combined rows red.
V2: "Every tree meets the same verification command. Only the merge fails."
0:52-0:58 BRIDGE. Ledger type alone, two lines: "Don't merge what you haven't run."
then "Where do you run it?" — the second line's question mark becomes the terminal frame edge.
0:58-1:38 THE MACHINE. take4 footage: machines appearing/removed on worker-0 with timestamps;
capture point pnt_43ca6ffab64186abb44f punched in at its 16:25:37 line (stamp claim 2&3 region);
probe continuity line: "pid 23 token intact, counter 8 -> 89 across capture+clone+wake" zoomed.
Honesty strip up. Mostly silent. V3 one line: "The counter lived in memory. It kept counting."
1:38-2:02 TRUST BOUNDARY + TRILOGY. Evidence readout: base 158fa0131f71 verifyExit 0,
regression e8f09cd18cf3 verifyExit 1 red, pristine b1f037ce66db verifyExit 0.
V4: "The dirty fork only diagnoses. The patch passes again in a pristine machine with no
network — or trunk doesn't move." Stamp claims 4&5.
2:02-2:24 UPSTREAM. Real GitHub pages (captured PNGs, labeled "github.com/boxd-sh/virtax"):
#2412 laurci "We are weighing the shape you describe for those hosts" zoomed;
#2929 "Decided, and being built" + selective-bring description.
Mono footnote: "prototype shape under maintainer evaluation; not merged. measurements in-repo."
V5: "The same week, two kernel-module contributions upstream. Measured, not merged."
2:24-2:44 VERIFIED. take4 tail: both checkers accepting, exit codes, authenticity boundary line visible.
Back in ledger world: all six boxes tick in sequence, stamp hits, then one large VERIFIED stamp.
V6: "Fork it and run it. Every hash is in the artifact."
2:44-2:48 END CARD. Tributary wordmark carried in by the stamp motion; mono lines:
github.com/udirobert/tributary · the unedited recording: docs/submission-media/virtax-live-film/
hold 2.5s. End on paper, not black.

BANNED: dark-void floating UI; glow/particles/gradients; music or swell; TTS ad-read; unmarked cuts or speed
changes; redrawn terminals; any number not in the repo or the footage; "accepted/merged upstream" claims;
logo-first opening; bullet slides; everything fading-and-sliding-up; text moving while read.

QA:

- pause test frames: 4s (red 400 legible), 30s (tree lines), 75s (capture line), 110s (trilogy),
  135s (upstream quotes), 155s (checker accept) — every frame must carry a verifiable artifact
- grep test: numbers on screen = 400/200, 8→89, verifyExit 0/1/0, tree hash prefixes as in artifacts,
  87% (copyup flushes), 40.4% (flatten memory) — each must trace to repo artifacts
- mute at 1x and 2x: the argument must survive on captions alone
- phone width: captions ≥ 20px at 1080, key mono lines ≥ 24px after punch-ins
