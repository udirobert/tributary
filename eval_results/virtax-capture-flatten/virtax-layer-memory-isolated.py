#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Memory held by the first copy of one isolated layered virtax point.

Makes a guest with BASE MiB of non-zero anonymous memory, captures it, rewrites
D1 MiB and captures again, then rewrites D2 MiB and captures a third point.
The first two points are removed once the third is ready, leaving the third as
the only memory-bearing point.  The source machine is removed before a copy of
that point starts.  The host module's whole-memory counter is sampled before
and after that copy.  The resumed guest verifies the newest byte of every
page, so a flattened chain is not only smaller but still correct.
"""
import json, os, fcntl, subprocess, sys, time

BASE = int(sys.argv[1]) if len(sys.argv) > 1 else 128
D1 = int(sys.argv[2]) if len(sys.argv) > 2 else BASE // 2
D2 = int(sys.argv[3]) if len(sys.argv) > 3 else D1 // 2
IMAGE = 'public.ecr.aws/docker/library/python:3.13-alpine'

PROGRAM = f'''
import os, time
size = {BASE} << 20
piece = bytearray(size)
pages = size // 4096
def stamp(limit_mib, value):
    count = (limit_mib << 20) // 4096
    piece[:(limit_mib << 20):4096] = bytes([value]) * count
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
    "verify": verify,
}}
while True:
    if not os.path.exists("/go"): time.sleep(0.02); continue
    word = open("/go").read().strip(); os.remove("/go")
    print(word, took(steps[word]), flush=True)
'''

def vx(*words): return subprocess.run(['vx', *words], check=True, capture_output=True, text=True, timeout=300).stdout
def made(*words): return json.loads(vx(*words[:2], '--json', *words[2:]))['id']
def said(m): return [l.split() for l in vx('machine', 'logs', m).splitlines() if l.split() and l.split()[0] in ('filled','mutate1','mutate2','verify')]

def held():
    # virtax-control's whole-memory counts: in-memory pages, put-away pages,
    # room, layer count and region count.
    cmd=(3<<30)|(40<<16)|(ord('x')<<8)|12
    script='import os,fcntl,struct; fd=os.open("/dev/virtax-control",os.O_RDWR); b=bytearray(40); fcntl.ioctl(fd,%d,b,True); print(*struct.unpack("<5Q",b)); os.close(fd)' % cmd
    out=subprocess.run(['sudo','python3','-c',script],check=True,capture_output=True,text=True).stdout.split()
    return dict(zip(('in_memory','put_away','room','layers','regions'),map(int,out)))

def mib(bytes_): return bytes_ / float(1 << 20)

def pool_free():
    node=json.loads(vx('node','get','worker-0','--json'))
    return node.get('poolFree')

def sample(label):
    h=held()
    free=pool_free()
    print(f'{label}: in_memory={mib(h["in_memory"]):.1f} MiB put_away={mib(h["put_away"]):.1f} MiB layers={h["layers"]} regions={h["regions"]} pool_free={free/2**30:.3f} GiB', flush=True)
    return h

def settle(label, seconds=6):
    # Let removal/forget work settle, then take the last sample.  The exact
    # value can include host noise, so comparisons use before/after deltas on
    # the same worker rather than absolute memory size.
    time.sleep(seconds)
    return sample(label)

def capture(machine, name):
    started=time.monotonic()
    point=made('machine','capture',machine,'--name',name)
    call_done=time.monotonic()
    vx('point','wait',point)
    ready_done=time.monotonic()
    print(f'capture {name}: call={call_done-started:.3f}s ready={ready_done-started:.3f}s', flush=True)
    return point

def tell(machine, word):
    had=len(said(machine))
    vx('machine','exec',machine,'--','sh','-c',f'printf {word} > /go.new; mv /go.new /go')
    deadline=time.time()+30
    while len(said(machine)) <= had:
        if time.time() > deadline: raise RuntimeError(f'{word} did not finish')
        time.sleep(0.1)

if json.loads(vx('machine','list','--json'))['machines']: sys.exit('another machine is there')
machines,disks,points=[],[],[]
try:
    boot=made('disk','from-image',IMAGE); disks.append(boot); vx('disk','wait',boot)
    memory=f'{BASE + 384}MiB'
    source=made('machine','create',boot,'--cpus','2','--memory',memory,'--','python3','-c',PROGRAM)
    machines.append(source); vx('machine','wait',source,'running')
    while not said(source): time.sleep(0.1)
    print(f'workload: base={BASE} MiB, first delta={D1} MiB, second delta={D2} MiB', flush=True)
    sample('after fill')
    points.append(capture(source,'layer-memory-p1'))
    sample('after point 1')
    tell(source,'mutate1')
    points.append(capture(source,'layer-memory-p2'))
    sample('after point 2')
    tell(source,'mutate2')
    points.append(capture(source,'layer-memory-p3'))
    sample('after point 3')
    print('point3='+points[-1], flush=True)
    point_json=json.loads(vx('point','get',points[-1],'--json'))
    print('point3 json keys='+','.join(sorted(point_json.keys())), flush=True)
    print('point3 memory='+json.dumps(point_json.get('memory'),sort_keys=True), flush=True)

    for earlier in points[:-1]:
        vx('point','remove',earlier)
        points.remove(earlier)
    settle('earlier points removed',8)

    vx('machine','stop',source,'--force','--wait'); vx('machine','remove',source); machines.remove(source)
    before=settle('source removed')
    frozen_boot=point_json['disks'][0]['disk']
    copydisk=made('disk','copy',frozen_boot); disks.append(copydisk); vx('disk','wait',copydisk)
    copy_started=time.monotonic()
    copy=made('machine','create',copydisk,'--point',points[-1])
    machines.append(copy); vx('machine','wait',copy,'running')
    print(f'first copy create-to-running: {time.monotonic()-copy_started:.3f}s', flush=True)
    vx('machine','exec',copy,'--','true')
    after=settle('first copy settled',8)
    delta=after['in_memory']-before['in_memory']
    print(f'first-copy memory delta: {mib(delta):.1f} MiB ({delta} bytes)', flush=True)
    tell(copy,'verify')
    print('verify: newest byte correct on every page', flush=True)
finally:
    for m in list(machines):
        subprocess.run(['vx','machine','stop',m,'--force','--wait'],capture_output=True)
        subprocess.run(['vx','machine','remove',m],capture_output=True)
    for kind,them in (('point',points),('disk',disks)):
        for it in them: subprocess.run(['vx',kind,'remove',it],capture_output=True)
