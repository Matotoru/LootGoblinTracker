#!/usr/bin/env python3
"""Developer evidence audit for bound container placements, without game execution.

Default checks the compact runtime descriptors against exact local factual manifests
and pinned public source cache. Optional --archive explicitly reads only recorded
CMapData bodies to verify authored GUID, full model, XYZ and SHA256. No raw resources
are exported or modified. Does not verify opened state, which is a separate runtime
or save-backed fact. The manifests live in logs/working and are not release assets.
"""
import argparse
import collections
import hashlib
import json
import pathlib
import runpy
import struct
import subprocess
import time

ROOT=pathlib.Path(__file__).resolve().parents[1]
GROUPS=(
    ("yellow","yellow-loot-boxes","vendor/gta6-weapons-data/extra_pois.json",1123),
    ("scoop","scoop-containers","server/map_coordinates.json",125),
)
def sha(data):
    return hashlib.sha256(data).hexdigest()

def load(path):
    return json.loads((ROOT/path).read_bytes())

def fail(cond,msg):
    if not cond: raise AssertionError(msg)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive",type=pathlib.Path,help="Explicit authorized local levels.rpf (read only).")
    args=parser.parse_args()
    cache=(ROOT/"server/map_coordinates_cache.json").read_bytes()
    source=json.loads(cache)
    all_guid=set(); all_ids=set(); all_key=set(); manifests={}; wanted=collections.defaultdict(list)
    for name,feed_name,extra_source,expected in GROUPS:
        descriptor=load(f"server/reviewed_{name}_world_links.json")
        proof_path=ROOT/f"logs/working/{name}-local-world-exact-links-2026-12-27.json"
        proof_bytes=proof_path.read_bytes(); proof=json.loads(proof_bytes)
        prov=descriptor["provenance"]
        fail(sha(cache)==proof["sourceCacheSHA256"]==prov["sourceCacheSHA256"],f"{name}: pinned native cache changed")
        fail(sha(proof_bytes)==prov["localProofSHA256"],f"{name}: changed local manifest")
        fail(sha((ROOT/extra_source).read_bytes())==prov["currentExtrasSHA256"],f"{name}: source snapshot changed")
        fail(len(descriptor["rows"])==len(proof["rows"])==expected,f"{name}: row count")
        rows={r["id"]:r for r in proof["rows"]}
        native={}
        for g in source[feed_name]:
            for r in g["markers"]:
                fail(r["key"] not in native,"duplicate source key")
                native[r["key"]]=r
        for row in descriptor["rows"]:
            p=rows[row["id"]];key=row["sourceKey"];r=native[key]; source_xyz=[r[q] for q in "xyz"]
            fail(source_xyz==p["sourceXYZ"]==p["rawXYZ"]==row["xyz"],f"{row['id']}: exact XYZ")
            fail(p["sourceKey"]==key and p["currentPinXYZ"]==row["anchor"],f"{row['id']}: exact key/anchor")
            fail(row["guid"]==p["entityGuid"] and row["guid"]!="0000000000000000" and key.endswith(row["guid"][-8:]),f"{row['id']}: GUID")
            fail(p["model64"]==descriptor["model64"] and p["archetype32"]==descriptor["archetype32"],f"{row['id']}: model")
            fail(struct.pack("<fff",*row["xyz"]).hex()==p["float32LeHex"],f"{row['id']}: float32 bits")
            fail(row["guid"] not in all_guid and row["id"] not in all_ids and key not in all_key,"duplicate global identity")
            all_guid.add(row["guid"]);all_ids.add(row["id"]);all_key.add(key)
            meta=proof["bodyManifest"][p["bodyOffset"]]
            fail(meta["sha256Inflated"]==p["bodySHA256Inflated"] and 0<=p["recordOffset"]<=meta["sizeInflated"]-144,"record/body bounds")
            wanted[p["bodyOffset"]].append(p)
        for address,meta in proof["bodyManifest"].items():
            if address in manifests:fail(manifests[address]==meta,"conflicting body manifest")
            manifests[address]=meta
        if args.archive:fail(args.archive.stat().st_size==proof["localArchiveBytes"],"archive size changed")
        print(name,expected,"descriptor/source/GUID/float32/manifest checks",flush=True)
    # Runtime validates data-source identity, exact active row title and original
    # raw XYZ at bind time; run the actual shared guarded binder as independent
    # source audit rather than reimplementing JavaScript toFixed rounding here.
    js="""
    const assert=require('node:assert/strict');
    const m=require('./server/container_world_proofs');
    const p=require('./server/live_action_matcher').createLiveActionMatcher().getPins();
    const raw=require('./vendor/gta6-weapons-data/extra_pois.json');
    const b=m.bindContainerWorldRows({pins:p,rawExtras:raw,coordinateSource:require('./server/coordinate_feed').coordinates});
    assert.equal(b.size,1248);
    for(const c of Object.values(m.configs)){
      m.validateDescriptor(c.descriptor);
      for(const row of c.descriptor.rows)assert.ok(b.has(row.id),row.id);
    }
    console.log('1248 runtime stable source identities and current exact anchors PASS');
    """
    subprocess.run(["node","-e",js],cwd=ROOT,check=True)
    if args.archive:
        read_block=runpy.run_path(str(ROOT/"scripts/read-world-placements.py"))["read_block"]
        size=0; raw_seen=0;begin=time.perf_counter()
        with args.archive.open("rb") as f:
            for address,m in sorted(manifests.items(),key=lambda x:int(x[0],16)):
                data=read_block(f,int(address,16));size+=len(data)
                fail(len(data)==m["sizeInflated"] and sha(data)==m["sha256Inflated"],f"{address}: raw body changed")
                fail(data[16:20]==b"0DRP",f"{address}: expected CMapData")
                table=struct.unpack_from("<Q",data,0x38)[0]-0x50000000
                count=struct.unpack_from("<H",data,0x4c)[0]
                fail(0<=table<=len(data)-count*16,f"{address}: pointer table bounds")
                ranges=[]
                for i in range(count):
                    kind,sz,ptr=struct.unpack_from("<IIQ",data,table+i*16)
                    if kind==0xce501483:
                        start=ptr-0x50000000
                        fail(sz%144==0 and 0<=start<=len(data)-sz,f"{address}: entity range")
                        ranges.append((start,start+sz))
                for p in wanted.get(address,[]):
                    off=p["recordOffset"]
                    fail(sum(a<=off<b and (off-a)%144==0 for a,b in ranges)==1,f"{address}: exact entity record")
                    fail(sha(data[off:off+144])==p["recordSHA256"],f"{p['id']}: raw entity record SHA")
                    fail(f"{struct.unpack_from('<Q',data,off+8)[0]:016x}"==p["entityGuid"],f"{p['id']}: raw GUID")
                    fail(f"{struct.unpack_from('<Q',data,off+32)[0]:016x}"==p["model64"],f"{p['id']}: raw model64")
                    fail(f"{struct.unpack_from('<I',data,off+68)[0]:08x}"==p["archetype32"],f"{p['id']}: raw archetype")
                    fail(list(struct.unpack_from("<fff",data,off+56))==p["rawXYZ"],f"{p['id']}: raw XYZ")
                    raw_seen+=1
        fail(raw_seen==1248,"missing raw rows")
        print("raw archive proof",raw_seen,"records",len(manifests),"unique bounded bodies",size,"inflated bytes",
              round(time.perf_counter()-begin,3),"seconds; archive read only")
    print("PASS 1248 reviewed container placements (not opened state)")
if __name__=="__main__":
    main()
