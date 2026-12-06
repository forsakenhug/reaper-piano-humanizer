from pathlib import Path
import struct
from lupa.lua54 import LuaRuntime

lua=LuaRuntime(unpack_returned_tuples=True)
lua.execute(Path("tests/smoke.lua").read_text(encoding="utf-8"))
m=lua.execute(Path("Piano Humanizer.lua").read_text(encoding="utf-8"))
notes=[]
right=[72,76,79,76,74,77,81,77,72,76,79,84,83,79,74,72]
chords=[(48,55,60),(45,52,57),(41,48,53),(43,50,55)]
for bar, chord in enumerate(chords):
    for pitch in chord:
        notes.append((bar*4,2.8,pitch,60))
    for beat,pitch in enumerate(right[bar*4:bar*4+4]):
        notes.append((bar*4+beat*.5,.40,pitch,76))
    notes.append((bar*4+2.5,1.20,right[bar*4+3],73))
notes.sort()
src=lua.table_from([lua.table_from(dict(t=t*.6,e=(t+d)*.6,qn=t,bpm=100,chan=0,pitch=p,vel=v,target=True,muted=False)) for t,d,p,v in notes])
out,stats=m.perform(src,lua.table_from(dict(profile="ballad",strength=.65,seed=2026,max_time=9.6)))
assert len(out)==len(notes) and stats["max_shift_ms"]>0

def vlq(n):
    b=[n&127]
    while (n:=n>>7): b.insert(0,128|(n&127))
    return bytes(b)

def write(path, humanized):
    # Format 0, 480 ticks per quarter, 100 BPM, program 1 (GM piano).
    events=[]
    for i in range(1,len(out)+1):
        n=out[i]
        s,e,v=(n["nt"],n["ne"],n["nv"]) if humanized else (n["t"],n["e"],n["vel"])
        events += [(round(s*800),1,bytes([0x90,n["pitch"],v])),(round(e*800),0,bytes([0x80,n["pitch"],0]))]
    track=bytearray(b"\x00\xff\x51\x03\x09\x27\xc0\x00\xc0\x00")
    last=0
    for t,_,msg in sorted(events):
        track.extend(vlq(t-last)+msg);last=t
    track.extend(b"\x00\xff\x2f\x00")
    Path(path).write_bytes(b"MThd"+struct.pack(">IHHH",6,0,1,480)+b"MTrk"+struct.pack(">I",len(track))+track)

write("demo/Before.mid",False)
write("demo/After.mid",True)
assert Path("demo/Before.mid").read_bytes()!=Path("demo/After.mid").read_bytes()
print(f"MIDI pair generated: {len(notes)} notes each; max onset difference {stats['max_shift_ms']:.1f} ms")
