"""Offline comparison of native map results. Pass a committed story blob path."""
import os
import subprocess
import json
import sys
import tempfile
from pathlib import Path
from collections import Counter

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "server"))
import save_parser_bridge as bridge

def compare(blob):
    blob = Path(blob).resolve()
    source=blob
    if blob.is_dir():
        candidates=[]
        for slot in blob.rglob("manifest"):
            folder=slot.parent.parent
            if not folder.name.startswith("SARC") or any(p.endswith((".gone",".new")) for p in slot.parts):
                continue
            if slot.parent.name.startswith("v") and slot.parent.name[1:].isdigit():
                candidates.append(slot)
        manifest=max(candidates,key=lambda f:f.stat().st_mtime_ns)
        blob=max((f for f in manifest.parent.iterdir() if f.name.isdecimal()),key=lambda f:f.stat().st_size)
    reference = bridge.parse_save_file(blob, os.environ.get("GTA6_SAVE_KEYS"))
    assert reference["ok"] and not reference.get("headerOnly")
    ext = reference["extendedProgress"]
    hashes = {bridge.norm_hash(i["hash"]) for i in reference["items"]}
    for group in ["animals", "weapons", "standouts", "vehicles"]:
        hashes.update(bridge.norm_hash(i) for i in ext.get(group, []))
    saved = subprocess.run(["node", "-e", """
const match=require('./server/live_action_matcher').createLiveActionMatcher();
const pins=[];
for(const row of JSON.parse(require('fs').readFileSync(0,'utf8'))){
    if(row.observationOnly)continue;
    const hit=match.matchLiveActionPickup({...row,action:'saved_container',subcats:[row.subcat],fromSaveParser:true});
    if(hit)pins.push(hit.id);
}
console.log(JSON.stringify(pins));
"""], cwd=root, input=json.dumps(ext.get("savedContainers", [])), text=True, capture_output=True, check=True)
    required = set(json.loads(saved.stdout)) | set(ext["matchedClothingPins"])
    catalog = json.loads((root / "dist/LootGoblinLite/pins.json").read_text(encoding="utf-8"))["pins"]
    cats = {p["id"]:p["c"] for p in catalog}
    for p in catalog:
        if (p["gameHash"] and p["gameHash"] in hashes or p["id"] in hashes
            or p["c"] == "murals" and ext["murals1010Completed"]
            or p["c"] == "effigies" and ext["skunkApeCompleted"]):
            required.add(p["id"])
    required.intersection_update(cats)
    with tempfile.TemporaryDirectory(dir=root / "dist/lite-build") as tmp:
        proc = subprocess.run([root / "dist/lite-build/test.exe"], cwd=tmp,
                              env={**os.environ,"LITE_COMPARE_FILE":str(source)},timeout=45)
        if proc.returncode:
            raise RuntimeError(f"Native read failed: {proc.returncode}")
        actual = set((Path(tmp) / "comparison.txt").read_text().splitlines())
    print("Full",len(required),"Lite",len(actual),"missing",Counter(cats[i] for i in required-actual),
          "extra",Counter(cats[i] for i in actual-required))
    return actual == required

if __name__ == "__main__":
    assert len(sys.argv)>1
    sys.exit(0 if all([compare(blob) for blob in sys.argv[1:]]) else 1)
