"""Synthetic indexed-JSAV proof tests; no actual saves, no game."""
import json
import struct
import unittest
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(ROOT / "vendor" / "save-garage" / "tests"))
import synth
from encounter_group_evidence import read_reviewed_encounter_groups as read

TAGS, FLOW = 0x8496351D, 0xD9851844
GROUP = "no-paws-clause"
OVER, RESCUED, KILLED, TRIO = 0x7393EF18, 0xD263D73E, 0xED699CDE, 0x5B2A230B
RESCUE_TAG, ARMED, WAIT = 0x0308B043, 0x289F15B1, 0xA3CC9723


def signed(n):
    return n if n < 0x80000000 else n - (1 << 32)


def encode(obj):
    return json.dumps(obj, separators=(",", ":")).encode()


def tags(values=()):
    # Same exact captured shape as Save Garage's test_missables.tags_section.
    return synth.code_section(TAGS, {"$0x87fcfc4b": [
        {"$0x964561c1": {"$data": f"0x{v:08x}"}, "$0xc4a17a2d": 0, "$0x75ccd129": 0}
        for v in values
    ]})


def flow(nodes=(), wait=False):
    # Same exact ScriptFlow wrappers and signed IDs as test_nopaws.flow_section.
    return encode({"$0x24d043f2": {"$0xd9851844": {"$0x45a134ec": {"$0xb1c573d9": {
        "$0xaabfe8db": [{"$0xe30a73b2": signed(WAIT), "$0xfd24cf9c": 1, "$0x7c27f103": 0}] if wait else [],
        "$0xe528edb8": [{"$0xe30a73b2": signed(n)} for n in nodes],
    }}}}})


def blob(t=(), n=(), wait=False):
    return synth.container([(TAGS, tags(t)), (FLOW, flow(n, wait))])


class Evidence(unittest.TestCase):
    def test_strict_success(self):
        for t, wait in (([RESCUE_TAG], False), ([ARMED, RESCUE_TAG], True)):
            self.assertEqual(read(blob(t, [OVER, RESCUED], wait)), {GROUP: 2})

    def test_integral_tag_representation(self):
        raw = tags([RESCUE_TAG]).replace(b'{"$data":"0x0308b043"}', str(RESCUE_TAG).encode())
        self.assertEqual(read(synth.container([(TAGS, raw), (FLOW, flow([OVER, RESCUED]))])), {GROUP: 2})

    def test_exact_terminal_failures_only_started(self):
        for n in (KILLED, TRIO):
            for t in ([], [ARMED]):
                self.assertEqual(read(blob(t, [OVER, n])), {GROUP: 1})

    def test_unknown_not_reset(self):
        for t, n, wait in [
            ([], [], False), ([ARMED], [], True), ([ARMED], [OVER], False),
            ([RESCUE_TAG], [], True), ([RESCUE_TAG], [OVER], False),
            ([], [OVER, RESCUED], False), ([RESCUE_TAG], [RESCUED], False),
            ([ARMED], [KILLED], False), ([ARMED], [TRIO], False),
            ([ARMED], [OVER, KILLED, TRIO], False),
        ]:
            with self.subTest(tags=t, nodes=n):
                self.assertEqual(read(blob(t, n, wait)), {})

    def test_conflicting_markers_unknown(self):
        for t, n in [
            ([RESCUE_TAG], [OVER, RESCUED, KILLED]), ([RESCUE_TAG], [OVER, RESCUED, TRIO]),
            ([RESCUE_TAG], [OVER, KILLED]), ([RESCUE_TAG], [OVER, TRIO]),
            ([], [OVER, RESCUED, KILLED]), ([], [OVER, RESCUED, TRIO]),
        ]:
            self.assertEqual(read(blob(t, n)), {})

    def test_missing_duplicate_sections_fail_closed(self):
        t, f = tags([RESCUE_TAG]), flow([OVER, RESCUED])
        for rows in [
            [(TAGS, t)], [(FLOW, f)], [(TAGS, t), (TAGS, t), (FLOW, f)],
            [(TAGS, t), (FLOW, f), (FLOW, f)], [(TAGS, t), (FLOW, b"")],
        ]:
            self.assertEqual(read(synth.container(rows)), {})

    def test_duplicate_rows_and_keys_fail_closed(self):
        t, f = tags([RESCUE_TAG]), flow([OVER, RESCUED])
        for a, b in [
            (tags([RESCUE_TAG, RESCUE_TAG]), f),
            (tags([0x12345678, RESCUE_TAG, 0x12345678]), f),
            (t, flow([OVER, RESCUED, RESCUED])),
            (t, flow([OVER, RESCUED, 1, 1])),
            (t.replace(b'"$0x964561c1":', b'"$0x964561c1":0,"$0x964561c1":'), f),
            (t, f.replace(b'"$0xe30a73b2":', b'"$0xe30a73b2":0,"$0xe30a73b2":')),
        ]:
            self.assertEqual(read(synth.container([(TAGS, a), (FLOW, b)])), {})

    def test_untyped_wrong_domain_or_invalid_hash_rejected(self):
        t, f = tags([RESCUE_TAG]), flow([OVER, RESCUED])
        for val in (b'true', b'1.0', b'"0x0308b043"', b'{"$data":"0x10308b043"}',
                    b'{"$data":"0x308b043"}', b'{"$data":"0x0308b043","other":1}',
                    b'NaN', str(0x100000000 + RESCUE_TAG).encode()):
            a = t.replace(b'{"$data":"0x0308b043"}', val)
            self.assertEqual(read(synth.container([(TAGS, a), (FLOW, f)])), {})
        target = str(signed(RESCUED)).encode()
        for val in (b'false', b'1.0', b'"0xd263d73e"', str(RESCUED).encode(), b'NaN',
                    str(0x100000000 + RESCUED).encode()):
            b = f.replace(target, val)
            self.assertEqual(read(synth.container([(TAGS, t), (FLOW, b)])), {})

    def test_invalid_wrappers_lists_and_index_fail_closed(self):
        t, f = tags([RESCUE_TAG]), flow([OVER, RESCUED])
        for a, b in [
            (t.replace(b'"$0x7a47cb05"', b'"$0x24d043f2"'), f),
            (t.replace(b'"$0x87fcfc4b":[', b'"$0x87fcfc4b":{"data":[').replace(b']}}}',b']}}}}'), f),
            (t, f.replace(b'"$0xe528edb8"', b'"$0xaabfe8db"')),
            (t, f[:-1]),
        ]:
            self.assertEqual(read(synth.container([(TAGS, a), (FLOW, b)])), {})
        good = blob([RESCUE_TAG], [OVER, RESCUED])
        self.assertEqual(read(good[:20]), {})
        for offset, val in ((8, 8193), (16+12, 0), (16+16, len(good)+1), (36+12, 0)):
            corrupt = bytearray(good)
            struct.pack_into("<I", corrupt, offset, val)
            self.assertEqual(read(bytes(corrupt)), {})
        self.assertEqual(read(b'{"CodeSaveBlocks":[]}'), {})

    def test_data_manifest_rule_matches_decoder(self):
        data = json.loads((ROOT / "server" / "reviewed_encounter_groups.json").read_text(encoding="utf-8"))
        self.assertEqual(len(data["groups"]), 1)
        group = data["groups"][0]
        self.assertEqual(group["id"], GROUP)
        e = group["statusEvidence"]
        self.assertEqual(e["completed"]["contentTagsRequired"], [f"{RESCUE_TAG:08x}"])
        self.assertEqual(set(e["completed"]["flowDoneRequired"]), {f"{OVER:08x}", f"{RESCUED:08x}"})
        self.assertEqual(set(e["completed"]["flowDoneForbidden"]), {f"{KILLED:08x}", f"{TRIO:08x}"})
        self.assertEqual(e["started"]["flowDoneRequired"], [f"{OVER:08x}"])
        self.assertEqual(set(e["started"]["flowDoneAny"]), {f"{KILLED:08x}", f"{TRIO:08x}"})
        self.assertEqual(e["started"]["contentTagsForbidden"], [f"{RESCUE_TAG:08x}"])
        self.assertEqual(e["started"]["flowDoneForbidden"], [f"{RESCUED:08x}"])


if __name__ == "__main__":
    unittest.main()
