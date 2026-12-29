#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Measure guest-observed pause around layered virtax captures.

The guest runs a heartbeat thread which tracks the largest monotonic-clock gap
it observes. Before each capture the counter is reset; after the capture the
guest reports the largest gap. Capture flattening is compared by running the
same script with the worker setting off and on. This measures the guest-visible
pause of the whole capture, not only the merge, so A/B comparison is essential.
"""
import json, os, fcntl, subprocess, sys, time

BASE = int(sys.argv[1]) if len(sys.argv) > 1 else 512
D1 = int(sys.argv[2]) if len(sys.argv) > 2 else BASE // 2
D2 = int(sys.argv[3]) if len(sys.argv) > 3 else D1 // 2
IMAGE = 'public.ecr.aws/docker/library/python:3.13-alpine'

PROGRAM = f'''
import os, threading, time
size = {BASE} << 20
piece = bytearray(size)
pages = size // 4096
seen = {{"maxgap": 0.0, "last": time.monotonic()}}
def heartbeat():
    while True:
        now = time.monotonic()
        gap = now - seen["last"]
        seen["last"] = now
        if gap > seen["maxgap"]: seen["maxgap"] = gap
        time.sleep(0.004)
threading.Thread(target=heartbeat, daemon=True).start()
def stamp(limit_mib, value):
    count = (limit_mib << 20) // 4096
    piece[:(limit_mib << 20):4096] = bytes([value]) * count
def resetgap():
    seen["last"] = time.monotonic(); seen["maxgap"] = 0.0
def reportgap():
    print("maxgap %.6f" % seen["maxgap"], flush=True)
def verify():
    for page in range(pages):
        mib = (page * 4096) >> 20
        want = 3 if mib < {D2} else (2 if mib < {D1} else 1)
        got = piece[page * 4096]
        if got != want: raise SystemExit(f"wrong byte at page {{page}}: {{got}} != {{want}}")
def took(what, *args):
    t = time.monotonic(); what(*args); return time.monotonic() - t
print("filled", took(stamp, {BASE}, 1), flush=True)
steps = {{
    "mutate1": lambda: stamp({D1}, 2),
    "mutate2": lambda: stamp({D2}, 3),
    "resetgap": resetgap,
    "reportgap": reportgap,
    "verify": verify,
}}
while True:
    if not os.path.exists("/go"): time.sleep(0.02); continue
    word = open("/go").read().strip(); os.remove("/go")
    print(word, took(steps[word]), flush=True)
'''

def vx(*words): return subprocess.run(['vx', *words], check=True, capture_output=True, text=True, timeout=300).stdout
def made(*words): return json.loads(vx(*words[:2], '--json', *words[2:]))['id']
def lines(m, wanted=('filled','mutate1','mutate2','resetgap','reportgap','verify','maxgap')):
    return [l.split() for l in vx('machine', 'logs', m).splitlines() if l.split() and l.split()[0] in wanted]

def capture(machine, name):
    started=time.monotonic()
    point=made('machine','capture',machine,'--name',name)
    call_done=time.monotonic()
    vx('point','wait',point)
    ready_done=time.monotonic()
    print(f'capture {name}: call={call_done-started:.3f}s ready={ready_done-started:.3f}s', flush=True)
    return point

def tell(machine, word):
    had=len(lines(machine))
    vx('machine','exec',machine,'--','sh','-c',f'printf {word} > /go.new; mv /go.new /go')
    deadline=time.time()+30
    while len(lines(machine)) <= had:
        if time.time() > deadline: raise RuntimeError(f'{word} did not finish')
        time.sleep(0.08)

def gaps(machine):
    return [float(parts[1]) for parts in lines(machine) if parts[0]=='maxgap']

def pause_case(machine, point_name, mutate=None):
    if mutate: tell(machine, mutate)
    tell(machine, 'resetgap')
    time.sleep(0.7)
    started=time.monotonic()
    point=capture(machine, point_name)
    tell(machine, 'reportgap')
    values=gaps(machine)
    if not values: raise RuntimeError('no maxgap report')
    gap=values[-1]
    print(f'guest-observed capture pause {point_name}: {gap:.6f}s', flush=True)
    return point, gap

if json.loads(vx('machine','list','--json'))['machines']: sys.exit('another machine is there')
machines,disks,points=[],[],[]
try:
    boot=made('disk','from-image',IMAGE); disks.append(boot); vx('disk','wait',boot)
    memory=f'{BASE + 384}MiB'
    source=made('machine','create',boot,'--cpus','2','--memory',memory,'--','python3','-c',PROGRAM)
    machines.append(source); vx('machine','wait',source,'running')
    while not lines(source): time.sleep(0.1)
    print(f'pause workload: base={BASE} MiB, first delta={D1} MiB, second delta={D2} MiB, memory={memory}', flush=True)
    results=[]
    point,gap=pause_case(source,'pause-p1'); points.append(point); results.append(('p1',gap))
    point,gap=pause_case(source,'pause-p2','mutate1'); points.append(point); results.append(('p2',gap))
    point,gap=pause_case(source,'pause-p3','mutate2'); points.append(point); results.append(('p3',gap))
    tell(source,'verify')
    print('verify: newest byte correct on every page', flush=True)
    print('pause-summary ' + ' '.join(f'{name}={gap:.6f}s' for name,gap in results), flush=True)
finally:
    for m in list(machines):
        subprocess.run(['vx','machine','stop',m,'--force','--wait'],capture_output=True)
        subprocess.run(['vx','machine','remove',m],capture_output=True)
    for kind,them in (('point',points),('disk',disks)):
        for it in them: subprocess.run(['vx',kind,'remove',it],capture_output=True)
