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

def reviewed_expected(catalog, reference):
    """Independent typed reference, not generic hash aliases or discovery."""
    def joaat(name):
        h = 0
        for b in name.lower().encode("ascii"):
            h = (h + b) & 0xffffffff
            h = (h + (h << 10)) & 0xffffffff
            h ^= h >> 6
        h = (h + (h << 3)) & 0xffffffff
        h ^= h >> 11
        return f"{(h + (h << 15)) & 0xffffffff:08x}"
    ext = reference.get("extendedProgress", {})
    scores = {joaat(f"basketballhoop{n}") for n in ext.get("scoredHoops", [])
              if type(n) is int and 0 <= n < 100}
    exact = {}
    for item in reference.get("items", []):
        h = item["hash"]
        category = item.get("category")
        if category not in ("droneTrials", "shootingRanges", "ordinaryRaces"):
            h = bridge.norm_hash(h)
        exact.setdefault(category, set()).add(h)
    typed = {
        "collection": exact.get("collectible", set()) | exact.get("collectibles", set()),
        "stunt": exact.get("stunts", set()), "meditation": exact.get("meditations", set()),
        "raceTrial": exact.get("raceTrials", set()), "hoop": scores, "bottle": exact.get("bottles", set()),
    }
    out = set()
    for link in catalog["reviewedCompletion"]["links"]:
        if link["kind"] == "drone":
            if link["id"] in exact.get("droneTrials", set()):
                out.add(link["id"])
        elif link["kind"] == "shootingRange":
            if "range:" + link["id"] in exact.get("shootingRanges", set()):
                out.add(link["id"])
        elif link["kind"] == "ordinaryRace":
            if "race:" + link["id"] in exact.get("ordinaryRaces", set()):
                out.add(link["id"])
        elif set(link["hashes"]).issubset(typed.get(link["kind"], set())):
            out.add(link["id"])
    return out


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
    domains = {
        "collectible": {bridge.norm_hash(i["hash"]) for i in reference["items"] if i.get("category") in ("collectible", "collectibles")},
        "stunt": {bridge.norm_hash(i["hash"]) for i in reference["items"] if i.get("category")=="stunts"},
        "vehicle": {bridge.norm_hash(i) for i in ext.get("standouts", [])},
        "weapon": {bridge.norm_hash(i) for i in ext.get("weapons", [])},
        "animal": {bridge.norm_hash(i) for i in ext.get("animals", [])},
    }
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
    full_catalog = json.loads((root / "dist/LootGoblinLite/pins.json").read_text(encoding="utf-8"))
    catalog = full_catalog["pins"]
    reserved = set(full_catalog["reviewedCompletion"]["reserved"])
    required.update(reviewed_expected(full_catalog, reference))
    known_groups = {g["id"]: g for g in full_catalog["reviewedEncounterGroups"]}
    group_states = {id: status for id, status in ext.get("encounterGroupStates", {}).items()
                    if id in known_groups and type(status) is int and status in (1, 2)}
    for id, status in group_states.items():
        if status == 2:
            required.update(p["id"] for p in known_groups[id]["pins"])
    cats = {p["id"]:p["c"] for p in catalog}
    for row in full_catalog["genericBindings"]:
        if row["hash"] in domains.get(row["domain"], set()):
            required.add(row["id"])
    for p in catalog:
        if p["id"] in reserved:
            continue
        if p["c"] == "murals" and ext["murals1010Completed"]:
            required.add(p["id"])
    required.intersection_update(cats)
    with tempfile.TemporaryDirectory(dir=root / "dist/lite-build") as tmp:
        proc = subprocess.run([root / "dist/lite-build/test.exe"], cwd=tmp,
                              env={**os.environ,"LITE_COMPARE_FILE":str(source)},timeout=45)
        if proc.returncode:
            raise RuntimeError(f"Native read failed: {proc.returncode}")
        actual = set((Path(tmp) / "comparison.txt").read_text().splitlines())
        actual_groups = {id: int(status) for id, status in
                         (line.split() for line in (Path(tmp) / "comparison-encounters.txt").read_text().splitlines())}
    print("Full",len(required),"Lite",len(actual),"missing",Counter(cats[i] for i in required-actual),
          "extra",Counter(cats[i] for i in actual-required))
    return actual == required and actual_groups == group_states

if __name__ == "__main__":
    assert len(sys.argv)>1
    sys.exit(0 if all([compare(blob) for blob in sys.argv[1:]]) else 1)
