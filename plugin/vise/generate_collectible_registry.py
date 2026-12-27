"""Regenerate the single-file VISE registry from the native exact ID list."""
import argparse
from pathlib import Path
import re

root = Path(__file__).resolve().parents[2]
header = (root / "plugin/cpp/collectible_hashes.h").read_text(encoding="utf-8")
script = root / "plugin/vise/auto_tracker.luau"
keys = re.findall(r"\{0x([0-9A-Fa-f]{8})u,", header)
count = int(re.search(r"kCollectibleHashes\[(\d+)\]", header)[1])
assert len(keys) == len(set(keys)) == count and all(int(k,16)>0 for k in keys)
begin = "-- BEGIN GENERATED COLLECTIBLE REGISTRY\n"
end = "\n-- END GENERATED COLLECTIBLE REGISTRY"
source = script.read_text(encoding="utf-8")
assert source.count(begin) == source.count(end) == 1
rows = ["    " + ", ".join("0x"+k.upper() for k in keys[i:i+10])+","
        for i in range(0,len(keys),10)]
body = ("-- Exact keys from plugin/cpp/collectible_hashes.h, in the same order.\n"
        "-- Keep synchronized; plugin/vise/test_exact_poll.py validates parity.\n"
        "local WATCHED_ITEMS = {\n" + "\n".join(rows) + "\n}")
left, right = source.split(begin)
_, tail = right.split(end)
updated = left + begin + body + end + tail
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("--write", action="store_true", help="Update the generated block")
args=parser.parse_args()
if updated != source:
    if not args.write:
        raise SystemExit("Registry drift: run generate_collectible_registry.py --write")
    script.write_text(updated,encoding="utf-8",newline="\n")
print(f"VISE registry: {count} exact item IDs, parity verified")
