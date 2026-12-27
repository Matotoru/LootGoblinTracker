"""Fixture-only tests for explicit PE evidence tool; no actual executable launched."""
import pathlib, runpy, struct, tempfile, unittest, subprocess, sys, json
ROOT=pathlib.Path(__file__).resolve().parents[1]
SCRIPT=ROOT/"scripts/audit-lmb-native-map-pe.py"
M=runpy.run_path(str(SCRIPT));regions=M["REGIONS"];compare=M["compare"]
def write_pe(path,native=True,code=None,vtable=None,missing_manager=False,wrong_base=False,wrong_data_flags=False,overlap=False):
    sections=[]
    def sec(name,start,vs,raw,flags):
        sections.append((name,start,vs,raw,flags))
    sec(b".text",0x022DA000,0x1000,b"\0"*0x8c0+(M["PROLOGUE"]+b"x"*24 if code is None else code)+b"\0"*(0x1000-0x8e0),0x60000020)
    sec(b".rdata",0x0630E000,0x1000,b"\0"*0xbf8+(b"V"*64 if vtable is None else vtable)+b"\0"*(0x1000-0xc38),0x40000040)
    # Three BSS regions, no invented pointer values.
    if not missing_manager:sec(b".data",0x074FC000,0x1000,b"",0x40000040 if wrong_data_flags else 0xc0000040)
    sec(b".data2",0x07F00000,0x1000,b"",0xc0000040)
    sec(b".data3",0x07BC7000,0x1000,b"",0xc0000040)
    if overlap:sec(b".bad",0x07BC7000,0x1000,b"",0xc0000040)
    if native:sec(b".nvi",0x08000000,0x1000,b"N"*0x200,0x60000020)
    pe=0x80;opt=0xf0;table=pe+24+opt;data=bytearray(0x400)
    data[:2]=b"MZ";struct.pack_into("<I",data,0x3c,pe)
    data[pe:pe+4]=b"PE\0\0";struct.pack_into("<HH",data,pe+4,0x8664,len(sections))
    struct.pack_into("<H",data,pe+20,opt);struct.pack_into("<H",data,pe+24,0x20b)
    struct.pack_into("<Q",data,pe+24+24,0x150000000 if wrong_base else 0x140000000)
    struct.pack_into("<I",data,pe+24+56,0x08100000)
    for i,(name,start,vs,raw,fl) in enumerate(sections):
        rp=len(data) if raw else 0
        struct.pack_into("<8sIIIIIIHHI",data,table+i*40,name,vs,start,len(raw),rp,0,0,0,0,fl)
        data.extend(raw)
    path.write_bytes(data)
class Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix="lgt-map-pe-")
        self.base=pathlib.Path(self.temp.name)
        self.old=self.base/"original.exe";self.new=self.base/"native.exe"
        write_pe(self.old,native=False);write_pe(self.new)
    def tearDown(self):self.temp.cleanup()
    def test_exact_static_match_never_enables_runtime(self):
        r=compare(self.old,self.new)
        self.assertTrue(r["staticChecksPassed"]);self.assertFalse(r["runtimeSupport"])
        self.assertFalse(r["regions"]["map_mgr"]["native"]["fileBacked"])
        self.assertTrue(r["regions"]["norm_to_world"]["native"]["fileBacked"])
    def test_prologue_and_remaining_region_bytes_are_checked(self):
        for code in (b"!"*32,M["PROLOGUE"]+b"!"*24):
            write_pe(self.new,code=code);r=compare(self.old,self.new)
            self.assertFalse(r["staticChecksPassed"]);self.assertFalse(r["regions"]["norm_to_world"]["staticMatch"])
            self.assertFalse(r["runtimeSupport"])
    def test_vtable_changed(self):
        write_pe(self.new,vtable=b"Q"*64)
        self.assertFalse(compare(self.old,self.new)["regions"]["viewport_vtable"]["staticMatch"])
    def test_missing_global(self):
        write_pe(self.new,missing_manager=True)
        self.assertFalse(compare(self.old,self.new)["regions"]["map_mgr"]["staticMatch"])
    def test_ordinary_native_alias_wrong_base_overlap_permissions(self):
        for opts in (dict(native=False),dict(wrong_base=True),dict(overlap=True),dict(wrong_data_flags=True)):
            write_pe(self.new,**opts)
            with self.assertRaises(ValueError):compare(self.old,self.new)
    def test_truncation(self):
        data=self.new.read_bytes();self.new.write_bytes(data[:-1])
        with self.assertRaises(ValueError):compare(self.old,self.new)
    def test_cli_no_success_claim(self):
        r=subprocess.run([sys.executable,"-B",str(SCRIPT),"--original",str(self.old),"--native",str(self.new)],capture_output=True,check=True)
        self.assertFalse(json.loads(r.stdout)["runtimeSupport"])
    def test_cli_mismatch_is_nonzero_and_never_enables_runtime(self):
        write_pe(self.new,vtable=b"Q"*64)
        result=subprocess.run([sys.executable,"-B",str(SCRIPT),"--original",str(self.old),"--native",str(self.new)],capture_output=True)
        self.assertEqual(result.returncode,1)
        self.assertFalse(json.loads(result.stdout)["runtimeSupport"])
    def test_uses_existing_header_constants(self):
        import re
        h=(ROOT/"plugin/cpp/native_map_cam.h").read_text(encoding="utf-8-sig")
        keys={"map_mgr":"kRvaMapMgr","event_hub":"kRvaEventHub","map_viewport_mgr":"kRvaMapViewportMgr","norm_to_world":"kRvaNormToWorldFn","viewport_vtable":"kRvaVpCtxVtable"}
        for k,r in keys.items():self.assertEqual(int(re.search(r"\b"+r+r"\s*=\s*(0x[0-9a-fA-F]+)",h).group(1),16),regions[k][0])
if __name__=="__main__":unittest.main()
