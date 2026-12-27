"""Fixture-only tests for NativeDirect deep static evidence audit."""
import pathlib, runpy, struct, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
M=runpy.run_path(str(ROOT/"scripts/audit-lmb-native-map-abi.py"))
class Tests(unittest.TestCase):
 def test_normalized_dir64(self):
  raw=struct.pack("<IIHH",0x2000,12,0xa008,0)
  self.assertEqual(M["parse_relocs"](raw),{0x2008:[10]})
 def test_relocation_rejects_duplicate_wrong_type_and_truncation(self):
  for raw in [struct.pack("<IIHH",0x2000,12,0xa008,0xa008),struct.pack("<IIHH",0x2000,12,0x3008,0),
              struct.pack("<IIH",0x2000,12,0xa008),struct.pack("<IIHH",0x2001,12,0xa008,0),b"bad"]:
   with self.assertRaises(ValueError):M["parse_relocs"](raw)
 def test_unique_function_exact_entry(self):
  self.assertEqual(M["locate"]([(0x100,0x130,0x1000)],0x100),(0x100,0x130,0x1000))
  for rows,rva in [([(0x100,0x130,0x1000)],0x110),([],0x100),([(0x100,0x130,1),(0x100,0x130,2)],0x100)]:
   with self.assertRaises(ValueError):M["locate"](rows,rva)
 def test_decode_reads_vs_writes_and_direct_call(self):
  # Synthetic arbitrary operands: mov eax,[rcx+0x100], mov [rcx+0x104],eax,
  # call +0, ret. Decode only facts, do not invoke code.
  code=bytes.fromhex("8b8100010000898104010000e800000000c3")
  calls,reads=M["decode"](code,0x500)
  self.assertEqual(calls,[0x511]);self.assertEqual(reads,[(0x100,4)])
 def test_decode_rejects_truncation(self):
  with self.assertRaises(ValueError):M["decode"](bytes.fromhex("e800"),0x500)
if __name__=="__main__":unittest.main()
