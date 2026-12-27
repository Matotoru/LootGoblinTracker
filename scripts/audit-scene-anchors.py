"""Audit 4 reviewed manual-only scene anchors against local authored placements.

No game starts or changes. Read specified unprotected CMapData blocks and
OpenRage XML for an interior; keep only factual model/coordinate evidence.
"""
import argparse, csv, hashlib, json, math, pathlib, runpy, struct, subprocess, tempfile
import xml.etree.ElementTree as ET
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUTDOOR={
 "easter-egg-045":("0x0682873010","73bedc505ba9576a","d6850c05","2c3732b27e8525a6"),
 "easter-egg-095":("0x06EA805010","7c4bce442ad9d740","e1e74a26","b8b1bd4437a107cf"),
 "easter-egg-049":("0x05A8465010","5dd89744876041ec","3b89adcc","26199ad1e3b1f72f"),
}
CONTROLS={
 "second-tent":("0x06827B9010","cf22989157d8c2f2","fa55b82d","8a15319d58db4372"),
 "second-carving":("0x05A8466010","6d7ecb6e5a61145d","4be04e79","54d17448e87ce10c"),
 "tree-plaque":("0x05A83AC010","0654e1df0bbbc5c2","b4aa6da1","3db2d0b4897564ab"),
}
INTERIOR=("0x011BBE6010","50ffedfd1e072396","hash_26E34A1F","10810284115047371385")
INSTANCES=["0x04AACD9010","0x04F73FA010","0x05EDA4A010","0x0659A21010","0x06EA730010"]
def jsonfile(path):return json.loads((ROOT/path).read_bytes())
def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument("--archive",required=True,type=pathlib.Path);ap.add_argument("--world-index",required=True,type=pathlib.Path)
 ap.add_argument("--cli",required=True,type=pathlib.Path);ap.add_argument("--generate",action="store_true");args=ap.parse_args()
 source={r["id"]:r for r in jsonfile("vendor/gta6-weapons-data/extra_pois.json")}
 positions=jsonfile("server/reviewed_manual_positions.json")["positions"];records={}
 rb=runpy.run_path(str(ROOT/"scripts/read-world-placements.py"))["read_block"]
 models={r[1] for r in [*OUTDOOR.values(),*CONTROLS.values()]}
 count={m:0 for m in models}
 with args.world_index.open("r",encoding="utf-8",newline="") as f:
  for row in csv.DictReader(f):
   if row["model"] in count:count[row["model"]]+=1
 assert all(n==1 for n in count.values()),count
 with args.archive.open("rb") as f:
  for id,(offset,model,arch,guid) in {**OUTDOOR,**CONTROLS}.items():
   d=rb(f,int(offset,16));assert d[16:20]==b"0DRP"
   t=struct.unpack_from("<Q",d,0x38)[0]-0x50000000;n=struct.unpack_from("<H",d,0x4c)[0]
   assert 0<=t<=len(d)-n*16
   found=[]
   for i in range(n):
    k,sz,ptr=struct.unpack_from("<IIQ",d,t+i*16)
    if k!=0xce501483:continue
    start=ptr-0x50000000;assert sz%144==0 and 0<=start<=len(d)-sz
    for o in range(start,start+sz,144):
     if f"{struct.unpack_from('<Q',d,o+32)[0]:016x}"!=model:continue
     assert f"{struct.unpack_from('<Q',d,o+8)[0]:016x}"==guid
     assert f"{struct.unpack_from('<I',d,o+68)[0]:08x}"==arch
     xyz=list(struct.unpack_from("<fff",d,o+56))
     found.append(dict(placement=offset,model64=model,archetype32=arch,guid=guid,xyz=xyz,recordOffset=o,recordSHA256=hashlib.sha256(d[o:o+144]).hexdigest()))
   assert len(found)==1,id
   records[id]=found[0]
   if id in OUTDOOR:
    p=positions[id];r=source[id]
    assert p["xyz"]==records[id]["xyz"] and p["model64"]==model and p["placement"]==offset
    assert (p["title"],p["description"],p["original"])==(r["name"],r["desc"],[r["wx"],r["wy"]])
 assert math.dist(records["easter-egg-049"]["xyz"],records["second-carving"]["xyz"])<.1
 assert math.dist(records["easter-egg-045"]["xyz"],records["second-tent"]["xyz"])>100
 # Independently re-read the interior layout and all five known instance
 # blocks; only the declared selected entity set includes the framed photo.
 candidates=runpy.run_path(str(ROOT/"scripts/check-interior-placements.py"))["candidates"]
 layout,model,group,layout_id=INTERIOR
 with tempfile.TemporaryDirectory(prefix="lgt-scene-proof-") as temp:
  def read(addr):
   path=pathlib.Path(temp)/"scene.xml"
   subprocess.run([str(args.cli.resolve()),"rpf","scan-body",str(args.archive.resolve()),addr,str(path),"--xml"],check=True,stdout=subprocess.DEVNULL)
   return ET.parse(path)
  interior=read(layout);selected=[];active=[]
  for addr in INSTANCES:
   world=read(addr)
   inst=[x for x in world.findall("entities/Item[@type='CMloInstanceDef']") if x.find("hash_C8A7B90A").get("value")==layout_id]
   assert len(inst)==1
   enabled=group in {x.text for x in inst[0].findall("defaultEntitySets/Item")}
   xyz=list(candidates(interior,world,model,group))
   assert len(xyz)==int(enabled)
   if enabled:selected.append(addr);active.extend(xyz)
  assert selected==["0x0659A21010"] and len(active)==1
  projected=list(active[0]);p=positions["easter-egg-262"];r=source["easter-egg-262"]
  assert math.dist(projected,p["xyz"])<.001 and p["model64"]==model and p["placement"]==layout+"/"+selected[0]+"/"+group
  assert (p["title"],p["description"],p["original"])==(r["name"],r["desc"],[r["wx"],r["wy"]])
  records["easter-egg-262"]={"layout":layout,"layoutId":layout_id,"model64":model,"group":group,"instances":INSTANCES,"activeInstance":selected[0],"projectedXYZ":projected}
 # Check independent prebuilt factual index: one photo local model in one
 # layout entity-set, exactly five instances, one enables that group.
 db=ROOT/"dist/qa164"
 photo_rows=[]
 for line in (db/"xml-layouts.ndjson").open(encoding="utf8"):
  addr,rows,error=json.loads(line)
  for lid,groups in rows:
   for layer,props in groups:
    for prop in props:
     if prop[1]==model:photo_rows.append((addr,lid,layer))
 assert photo_rows==[(layout,layout_id,group)]
 seen=[];enable=[]
 for line in (db/"xml-instances.ndjson").open(encoding="utf8"):
  addr,rows,error=json.loads(line)
  for inst in rows:
   if inst[0]==layout_id:
    seen.append(addr)
    if group in inst[-1]:enable.append(addr)
 assert sorted(seen)==sorted(INSTANCES) and enable==selected
 proof={"version":1,"archiveBytes":args.archive.stat().st_size,"records":records}
 target=ROOT/"logs/working/scene-anchors-world-records-2026-12-27.json"
 if args.generate and not target.exists():target.write_text(json.dumps(proof,indent=2)+"\n",encoding="utf-8")
 assert json.loads(target.read_bytes())==proof
 print("PASS 3 direct world scenes, 3 independent placement controls, 1 active interior out of 5; no completion signal")
if __name__=="__main__":main()
