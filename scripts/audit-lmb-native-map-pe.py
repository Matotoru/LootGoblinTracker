"""Read-only comparison of LGT's existing native map reader assumptions.

This is developer evidence for a future NativeDirect test, NEVER a support
gate. Even identical static regions cannot validate live object layout,
pointer ancestry, thread timing, camera matrices, radar crop or HUD extent.
It executes neither input executable. It reads no process memory or saves.
"""
import argparse, hashlib, json, pathlib, struct

# All RVAs are existing LGT constants, not newly inferred addresses.
REGIONS = {
    "map_mgr": (0x074FC260, 8, "rw"), "event_hub": (0x07F00518, 8, "rw"),
    "map_viewport_mgr": (0x07BC7E60, 8, "rw"),
    "norm_to_world": (0x022DA8C0, 32, "rx"),
    "viewport_vtable": (0x0630EBF8, 64, "r"),
}
PROLOGUE=bytes.fromhex("564883ec304889ce")
HEADER_LIMIT=65536
class PE:
    def __init__(self, path):
        self.path=pathlib.Path(path)
        self.size=self.path.stat().st_size
        with self.path.open("rb") as f: b=f.read(HEADER_LIMIT)
        if len(b)<64 or b[:2]!=b"MZ":raise ValueError("Not MZ")
        pe=struct.unpack_from("<I",b,0x3c)[0]
        if pe<64 or pe+24>len(b) or b[pe:pe+4]!=b"PE\0\0":raise ValueError("Invalid PE")
        machine,n=struct.unpack_from("<HH",b,pe+4)
        sz=struct.unpack_from("<H",b,pe+20)[0]
        op=pe+24;table=op+sz
        if machine!=0x8664 or sz<112 or table+n*40>len(b) or not n or n>96 or struct.unpack_from("<H",b,op)[0]!=0x20b:
            raise ValueError("Expected bounded AMD64 PE32+")
        self.base=struct.unpack_from("<Q",b,op+24)[0]
        self.image=struct.unpack_from("<I",b,op+56)[0]
        if not self.image:raise ValueError("Missing image size")
        self.sections=[]
        for i in range(n):
            pos=table+i*40; name,vs,rva,rs,rp=struct.unpack_from("<8sIIII",b,pos)
            fl=struct.unpack_from("<I",b,pos+36)[0]
            if not vs or rva+max(vs,rs)>self.image or (rs and (rp<table+n*40 or rp+rs>self.size)):
                raise ValueError("Section bounds")
            self.sections.append((name.rstrip(b"\0").decode("ascii"),vs,rva,rs,rp,fl))
        for i,a in enumerate(self.sections):
            for c in self.sections[i+1:]:
                # Reject ambiguous virtual or file-backed mappings.
                if max(a[2],c[2])<min(a[2]+max(a[1],a[3]),c[2]+max(c[1],c[3])):
                    raise ValueError("Overlapping virtual sections")
                if a[3] and c[3] and max(a[4],c[4])<min(a[4]+a[3],c[4]+c[3]):
                    raise ValueError("Overlapping file sections")
        self.native=any(s[0].startswith(".nvi") for s in self.sections)
    def region(self,rva,size,required):
        ss=[s for s in self.sections if s[2]<=rva and rva+size<=s[2]+s[1]]
        if len(ss)!=1:return None,None
        name,vs,start,rs,rp,fl=ss[0];delta=rva-start
        flags="".join(k for k,v in [("r",0x40000000),("w",0x80000000),("x",0x20000000)] if fl&v)
        if flags!=required:raise ValueError(f"{name}: mismatched section permissions")
        backed=delta+size<=rs
        data=None
        if backed:
            with self.path.open("rb") as f:f.seek(rp+delta);data=f.read(size)
            if len(data)!=size:raise ValueError("Truncated region")
        elif delta<rs:raise ValueError("Region straddles raw/BSS")
        result={"section":name,"sectionRVA":start,"virtualSize":vs,"permissions":flags,
                "fileBacked":backed,"sha256":hashlib.sha256(data).hexdigest() if backed else None}
        return result,data

def compare(original,converted):
    a=PE(original);b=PE(converted)
    if a.native or not b.native:raise ValueError("Require original title and distinct NativeDirect PE")
    if a.base!=b.base:raise ValueError("Preferred image base differs")
    result={"runtimeSupport":False,"staticEvidenceOnly":True,"originalImageSize":a.image,"nativeImageSize":b.image,
            "originalPreferredImageBase":a.base,"nativePreferredImageBase":b.base,"regions":{}}
    for name,(rva,sz,perm) in REGIONS.items():
        aa,ad=a.region(rva,sz,perm);bb,bd=b.region(rva,sz,perm)
        same=bool(aa and bb and aa==bb and ad==bd)
        if name=="norm_to_world":
            same=bool(same and ad and ad.startswith(PROLOGUE))
        elif name=="viewport_vtable":
            same=bool(same and ad)
        result["regions"][name]={"rva":rva,"size":sz,"original":aa,"native":bb,
             "staticMatch":same}
    result["staticChecksPassed"]=all(v["staticMatch"] for v in result["regions"].values())
    result["warning"]="No active map/camera/HUD geometry authority. Native overlay stays unsupported pending explicit runtime validation."
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original",required=True,type=pathlib.Path)
    parser.add_argument("--native",required=True,type=pathlib.Path)
    args=parser.parse_args()
    try:
        result=compare(args.original,args.native)
        print(json.dumps(result,indent=2))
    except (OSError,ValueError,struct.error,UnicodeError) as e:
        print(json.dumps({"runtimeSupport":False,"staticChecksPassed":False,"error":str(e)},indent=2));return 2
    return 0 if result["staticChecksPassed"] else 1
if __name__=="__main__":raise SystemExit(main())
