"""Offline proof of specific NativeDirect map ABI fields, not live support.

Compares an explicitly authorized PE-only conversion and its copied source,
using official conversion manifest digests, exact .pdata boundaries,
normalized relocation tables and factual decoded operand locations.
No executable is run; no live memory, game saves, or runtime changes.
Requires Python capstone only for this developer audit.
"""
import argparse, collections, hashlib, json, pathlib, runpy, struct
from capstone import Cs, CS_ARCH_X86, CS_MODE_64, CS_AC_READ
from capstone.x86 import X86_OP_MEM, X86_OP_IMM, X86_REG_RCX
ROOT=pathlib.Path(__file__).resolve().parents[1]
M=runpy.run_path(str(ROOT/"scripts/audit-lmb-native-map-pe.py"))
PE=M["PE"];compare=M["compare"]
NORM=M["REGIONS"]["norm_to_world"][0]
VTABLE=M["REGIONS"]["viewport_vtable"][0]
# Public tagged LMB mapmouse.rs names these functions and baked_v2.rs
# binds these hooks; compare whole .pdata-bounded functions, not guessed RVAs.
HOOKS={"update":0x02322ea0,"bind":0x02323df0,"unbind":0x02322a20,"destructor":0x02322dc0,"getter":0x02324020}
def digest(b):return hashlib.sha256(b).hexdigest()
def file_sha(p):
 with pathlib.Path(p).open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def region_bytes(pe,rva,n):
 sec=[s for s in pe.sections if s[2]<=rva and rva+n<=s[2]+min(s[1],s[3])]
 if len(sec)!=1 or n<=0:raise ValueError("Not a unique file-backed span")
 name,vs,start,rs,rp,fl=sec[0]
 with pe.path.open("rb") as f:f.seek(rp+rva-start);d=f.read(n)
 if len(d)!=n:raise ValueError("Truncated span")
 return d
def directory_data(pe):
 with pe.path.open("rb") as f:b=f.read(65536)
 o=struct.unpack_from("<I",b,60)[0]+24
 if struct.unpack_from("<I",b,o+108)[0]<6:raise ValueError("Missing directories")
 return {i:struct.unpack_from("<II",b,o+112+8*i) for i in [3,5]},struct.unpack_from("<H",b,o+70)[0]
def functions(pe):
 dirs,_=directory_data(pe);rva,n=dirs[3]
 if not n or n%12:raise ValueError("Malformed .pdata")
 return list(struct.iter_unpack("<III",region_bytes(pe,rva,n)))
def parse_relocs(raw):
 p=0;rows=collections.defaultdict(list)
 while p<len(raw):
  if len(raw)-p<8:raise ValueError("Short relocation header")
  page,n=struct.unpack_from("<II",raw,p)
  if page%4096 or n<8 or n%2 or p+n>len(raw):raise ValueError("Bad relocation block")
  for v, in struct.iter_unpack("<H",raw[p+8:p+n]):
   typ=v>>12
   # Only DIR64 is expected in these verified AMD64 inputs; ABSOLUTE
   # alignment padding is discarded. Unknown type means stay unsupported.
   if typ not in (0,10):raise ValueError("Unexpected relocation type")
   if typ:
    rva=page+(v&0xfff)
    if rva in rows:raise ValueError("Duplicate relocation")
    rows[rva].append(typ)
  p+=n
 return dict(rows)
def relocs(pe):
 dirs,_=directory_data(pe);rva,n=dirs[5]
 return parse_relocs(region_bytes(pe,rva,n))
def locate(table,rva):
 hits=[v for v in table if v[0]<=rva<v[1]]
 if len(hits)!=1 or hits[0][0]!=rva:raise ValueError("Missing unique exact function boundary")
 return hits[0]
def decode(region,rva):
 md=Cs(CS_ARCH_X86,CS_MODE_64);md.detail=True
 inst=list(md.disasm(region,rva))
 if sum(i.size for i in inst)!=len(region):raise ValueError("Incomplete instruction decode")
 direct=[i.operands[0].imm for i in inst if i.mnemonic=="call" and i.operands[0].type==X86_OP_IMM]
 fields=sorted({(o.mem.disp,o.size) for i in inst for o in i.operands if o.type==X86_OP_MEM and o.mem.base==X86_REG_RCX and o.mem.index==0 and o.access&CS_AC_READ})
 return direct,fields
def fullfn(p,q,pt,qt,rva):
 a,b=locate(pt,rva),locate(qt,rva)
 if a!=b:raise ValueError("Function range changed")
 aa=region_bytes(p,a[0],a[1]-a[0]);bb=region_bytes(q,b[0],b[1]-b[0])
 return {"rva":rva,"size":len(aa),"same":aa==bb,"originalSHA256":digest(aa),"nativeSHA256":digest(bb),
         "changedByteCount":sum(x!=y for x,y in zip(aa,bb))},aa
def audit(original,native,manifest,patches):
 md=json.loads(pathlib.Path(manifest).read_bytes());mp=json.loads(pathlib.Path(patches).read_bytes())
 if md.get("schema_version")!=1 or mp.get("schema_version")!=1:raise ValueError("Manifest schema")
 for path,want in [(original,md["input_sha256"]["title_exe"]),(native,md["output_sha256"]["larp.exe"]),
                   (patches,md["input_sha256"]["byte_patches"])]:
  if file_sha(path)!=want:raise ValueError("Manifest file fingerprint mismatch")
 basic=compare(original,native)
 if not basic["staticChecksPassed"]:raise ValueError("Initial PE comparisons failed")
 a,b=PE(original),PE(native);at,bt=functions(a),functions(b);ar,br=relocs(a),relocs(b)
 if ar!=br:raise ValueError("Relocation maps changed")
 dirs,flags=directory_data(a);ndir,nflags=directory_data(b)
 if flags!=nflags or not flags&0x40:raise ValueError("ASLR flags changed")
 va0=struct.unpack("<Q",region_bytes(a,VTABLE,8))[0];va1=struct.unpack("<Q",region_bytes(b,VTABLE,8))[0]
 if ar.get(VTABLE)!=[10] or br.get(VTABLE)!=[10] or va0-a.base!=va1-b.base:
  raise ValueError("Vtable initial DIR64 relocation/target differs")
 vrva=va0-a.base
 slot,code=fullfn(a,b,at,bt,vrva)
 if not slot["same"]:raise ValueError("Initial vtable target changed")
 # Follow only the audited wrapper's single direct call, three times.
 # Do not execute or invoke any helper; RAGE's dynamic camera object
 # identity remains unproven even if these static reads are present.
 chain=[];rva=NORM
 for j in range(4):
  rec,code=fullfn(a,b,at,bt,rva)
  if not rec["same"]:raise ValueError("NormToWorld chain changed")
  calls,fields=decode(code,rva)
  rec["directCalls"]=calls;chain.append(rec)
  if j<3:
   if len(calls)!=1:raise ValueError("Expected one direct wrapped call")
   rva=calls[0]
 verified={(0x19a44,4),(0x19a48,4),(0x1abf4,1)}
 # These are observed reads relative to existing LGT grcViewport base.
 # Four 16-byte vector loads and sixteen 4-byte scalar loads establish
 # exact layout accesses, not the meaning/order of composited matrices.
 verified.update((0x1a4e0+i,4) for i in range(0x40,0x80,4))
 verified.update((0x1a4e0+i,16) for i in range(0x80,0xc0,16))
 if not verified.issubset(set(fields)):raise ValueError("Expected viewport field reads absent")
 hook_checks={}
 for name,rva in HOOKS.items():
  rec,_=fullfn(a,b,at,bt,rva);hook_checks[name]=rec
 # Conversion may change existing functions deliberately; these changes
 # demonstrate why a static view cannot certify behavior or thread state.
 return {"runtimeSupport":False,"staticEvidenceOnly":True,"staticChecksPassed":True,
   "inputSHA256":md["input_sha256"]["title_exe"],"outputSHA256":md["output_sha256"]["larp.exe"],
   "patchesSHA256":md["input_sha256"]["byte_patches"],"officialBytePatchCount":len(mp["patches"]),
   "basicRegions":basic["regions"],"relocatedSlotCount":len(ar),"relocationMapsIdentical":True,
   "dllCharacteristics":flags,"initialVtableSlot":{"rva":VTABLE,"type":10,"normalizedTargetRVA":vrva,"target":slot},
   "normToWorldChain":chain,"observedReadFields":[[x,n] for x,n in sorted(verified)],
   "publicMapMouseFunctions":hook_checks,
   "unproven":["Camera object lifetime and script/render ownership","EventHub bucket/list identity",
               "m00 and m200 access/semantic matrix composition; m40/m80 reads do not prove product",
               "Actual map zoom/pan/interior and framebuffer/virtual HUD projection alignment",
               "Radar viewport manager arrays, viewport ID, zScale, crop/scissor, minimap visibility",
               "VISE target_image mapped base/size/timestamp/build at live runtime"],
   "warning":"Exact static evidence only; never authorize raw camera reads or enable Native overlay."}
def main():
 ap=argparse.ArgumentParser(description=__doc__)
 for name in ["original","native","manifest","patches"]:ap.add_argument("--"+name,required=True,type=pathlib.Path)
 args=ap.parse_args()
 print(json.dumps(audit(args.original,args.native,args.manifest,args.patches),indent=2))
if __name__=="__main__":main()
