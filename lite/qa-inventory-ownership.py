"""Synthetic Full/Lite inventory-ownership comparison; no actual save or game."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/"server"),str(ROOT/"vendor/save-garage/tests")]
import save_parser_bridge as bridge
import synth
import featurelib as fl
from test_guns_copy_recipes import build_inventory,guns,M

KIT=0x2c65966e
PIN="unique-weapon-074"
def make(who,owned=False):
    return build_inventory(who,[(KIT,guns.OWNED_SLOT,"container",0,0,[])] if owned else [])

def main():
    with tempfile.TemporaryDirectory(prefix="lgt-inventory-proof-") as tmp:
        root=Path(tmp); env={**os.environ,"LOCALAPPDATA":tmp,"TEMP":tmp,"TMP":tmp,"PYTHONDONTWRITEBYTECODE":"1"}
        env.pop("GTA6_SAVE_KEYS",None)
        for rel in ("lite-build/test.exe","LootGoblinLite/pins.json","LootGoblinLite/dashboard/overlay-atlas.json"):
            dest=root/rel;dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(ROOT/"dist"/rel,dest)
        cases=[]
        cases.append(("intact",make("lucia",True),make("jason"),True))
        for label in ("no-guid","no-items","length-mismatch","invalid-parent"):
            inv=make("lucia",True)
            if label=="no-guid":del inv[M.K_SUBLISTS[1]][M.K_GUID]
            elif label=="no-items":del inv["$0xabb1e011"]
            elif label=="length-mismatch":inv[M.K_SUBLISTS[1]][M.K_GUID]["$data"]=[]
            else:inv[M.K_SUBLISTS[1]]["$0xc5730137"]["$data"][0]=9999
            cases.append((label,inv,make("jason"),False))
        corrupt=make("lucia",True);del corrupt[M.K_SUBLISTS[1]][M.K_GUID]
        cases.append(("other-character-valid",corrupt,make("jason",True),True))
        anchor=(fl.STATS,synth.stats_section([("float","totalprogressmade","story","story000",10)]))
        for label,lucia,jason,expected in cases:
            target=root/"input.sav"
            target.write_bytes(synth.container([anchor,(M.SEC_INV,synth.code_section(M.SEC_INV,{guns.K_INVS:[lucia,jason]}))]))
            full=bridge.parse_save_file(target)
            full_owned=f"{KIT:08x}" in (full.get("extendedProgress") or {}).get("weapons",[])
            result=subprocess.run([root/"lite-build/test.exe"],cwd=root,env={**env,"LITE_COMPARE_FILE":str(target)},timeout=40)
            assert result.returncode==0,(label,result.returncode)
            lite_owned=PIN in (root/"comparison.txt").read_text().splitlines()
            assert full_owned==lite_owned==expected,(label,full_owned,lite_owned,expected)
            print("PASS",label,expected,flush=True)
        print(f"{len(cases)}/{len(cases)} Full/Lite synthetic inventory checks passed")
if __name__=="__main__":main()
