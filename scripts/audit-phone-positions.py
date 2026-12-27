"""Audit authored phonebox positions using read-only indexed local CMapData; no raw game data exported."""
import argparse, collections, hashlib, json, pathlib, runpy, struct, subprocess
root=pathlib.Path(__file__).resolve().parents[1]
def read(path):return json.loads((root/path).read_bytes())
def sha(data):return hashlib.sha256(data).hexdigest()
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("--archive",required=True,type=pathlib.Path);ap.add_argument("--world-index",required=True,type=pathlib.Path);ap.add_argument("--generate",action="store_true");args=ap.parse_args()
 cache=(root/"server/map_coordinates_cache.json").read_bytes()
 feeds=[r for g in json.loads(cache)["yellow-loot-boxes"] for r in g["markers"] if r["key"].startswith("yellow_phone_")]
 coords=read("server/map_coordinates.json");raw=read("vendor/gta6-weapons-data/extra_pois.json")
 legacy={v[0]:(k,v[1:]) for k,v in coords["boxes"].items() if v[0].startswith("yellow_phone_")}
 additional={k:(k,v) for k,v in coords["additional"].items() if k.startswith("yellow_phone_")}
 assert len(legacy)==88 and len(additional)==61 and len(feeds)==149 and not (legacy.keys()&additional.keys())
 table={**legacy,**additional};rawids=collections.defaultdict(list)
 for r in raw:rawids[r["id"]].append(r)
 xyz_by_key={r["key"]:tuple(r[a] for a in "xyz") for r in feeds}
 assert xyz_by_key.keys()==table.keys()
 offsets=set()
 with args.world_index.open("rb") as f:
  for line in f:
   cells=line.split(b",",3)
   if len(cells)==4 and cells[1]==b"f10697740c0407bd":offsets.add(int(cells[0],16))
 rb=runpy.run_path(str(root/"scripts/read-world-placements.py"))["read_block"]
 evidence=collections.defaultdict(list)
 with args.archive.open("rb") as f:
  for offset in sorted(offsets):
   d=rb(f,offset); assert d[16:20]==b"0DRP"
   tab=struct.unpack_from("<Q",d,0x38)[0]-0x50000000; n=struct.unpack_from("<H",d,0x4c)[0]
   assert 0<=tab<=len(d)-n*16
   for i in range(n):
    kind,size,ptr=struct.unpack_from("<IIQ",d,tab+i*16)
    if kind!=0xce501483:continue
    start=ptr-0x50000000; assert 0<=start<=len(d)-size and size%144==0
    for o in range(start,start+size,144):
     if struct.unpack_from("<Q",d,o+32)[0]!=0xf10697740c0407bd:continue
     guid=f"{struct.unpack_from('<Q',d,o+8)[0]:016x}"; xyz=struct.unpack_from("<fff",d,o+56)
     assert struct.unpack_from("<I",d,o+68)[0]==0x186855ac
     evidence["yellow_phone_"+guid[-8:]].append((guid,xyz,f"0x{offset:X}",o,sha(d[o:o+144])))
 titles=dict(json.loads(subprocess.check_output(["node","-e","const a=require('./server/live_action_matcher').mapExtras(require('./vendor/gta6-weapons-data/extra_pois.json'));console.log(JSON.stringify(a.filter(x=>x.subcat==='yellow-loot-boxes').map(x=>[x.id,x.name])));"],cwd=root)))
 rows=[];manifest=[]
 for key,(id,anchor) in sorted(table.items()):
  assert [round(n,3) for n in xyz_by_key[key]]==anchor
  row={"id":id,"key":key,"anchor":anchor,"title":titles[id]}
  if key in legacy:
   matches=rawids[id];assert len(matches)==1
   r=matches[0];assert r["subcat"]=="yellow-loot-boxes" and [r[k] for k in ("wx","wy","wz")]==anchor
   row["rawTitle"]=r["name"]
  if key in evidence:
   (guid,xyz,offset,record,digest),=evidence[key];assert xyz==xyz_by_key[key]
   row.update(guid=guid,xyz=list(xyz));manifest.append([key,offset,record,digest])
  else:assert key=="yellow_phone_c9518437"
  rows.append(row)
 assert len(set(r["id"] for r in rows))==149 and len(manifest)==148 and len(evidence)==148 and len(offsets)==148
 desc={"version":1,"category":"yellow-loot-boxes","sourceCacheSHA256":sha(cache),"model64":"f10697740c0407bd","archetype32":"186855ac","rows":rows}
 facts={"version":1,"model":"prop_am_phonebox_06c","archiveBytes":args.archive.stat().st_size,"records":manifest}
 for path,obj in [("server/reviewed_phone_positions.json",desc),("logs/working/phone-world-records-2026-12-27.json",facts)]:
  target=root/path
  if args.generate:target.write_text(json.dumps(obj,ensure_ascii=False,indent=1)+"\n",encoding="utf-8")
  assert json.loads(target.read_bytes())==obj
 print("PASS 148/149 exact local phone entity GUID + float32 XYZ + model + record fingerprints, 1 unproven; all 149 source IDs distinct; no opened flags.")
if __name__=="__main__":main()
