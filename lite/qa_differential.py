"""Deterministic synthetic Full/Native Lite parser differential; no real saves.
Usage: python -B lite/qa_differential.py dist/qa-integrated-<id>
       python -B lite/qa_differential.py dist/qa-staged-native-<id>
Use only an isolated QA artifact containing lite-build/test.exe and
LootGoblinLite/pins.json (under dist/ for the staged native build), generated
from the same source revision.
"""
import json
import os
import random
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "server"), str(ROOT / "vendor/save-garage/tests")]
import save_parser_bridge as bridge
import compare
import synth
import featurelib as fl
from test_collectibles2_kenton import tables, K
from test_sidemissions import build as task_fixture

SEED = 8271227

def plain(table, unique=False):
    return json.dumps({"CodeSaveBlocks": [{"Name": "e4fcc5fa", "Data": {
        ("UniqueCollectibles" if unique else "InfiniteCollectibles"): table}}]},
        separators=(",", ":")).encode()

def row(h, state=5, found=1, turned=0):
    return dict(keys=[h], stateFlags=[state], foundCounts=[found], turnedInCounts=[turned])

def run(artifact):
    artifact = artifact.resolve()
    import re
    if artifact.parent != ROOT / "dist" or not re.fullmatch(r"qa-(?:integrated|staged-native)-[0-9a-f]{32}", artifact.name):
        raise ValueError("Isolated QA artifact required")
    build = artifact / "dist" if artifact.name.startswith("qa-staged-native-") else artifact
    cat = json.loads((build / "LootGoblinLite/pins.json").read_text("utf8"))
    exe = build / "lite-build/test.exe"
    rng = random.Random(SEED)
    links = cat["reviewedCompletion"]["links"]
    def family(prefix):
        return [r for r in links if r["category"].startswith(prefix)]
    cards, mets, flam, kent, bottles = (family(x) for x in ("cardset:", "meteorites", "flamingos", "kenton", "bottles"))
    card, met, k, f = [rs[0]["hashes"][0] for rs in (cards, mets, kent, flam)]
    generic = next(x["hash"] for x in cat["genericBindings"] if x["domain"] == "collectible")
    fixtures = []
    for h in [card, met, k, f, generic]:
        for state, found, turned in [(5, 0xffffffff, 0), (7, 0xffffffff, 0xffffffff),
            (5, 0x100000000, 0), (5, 1, 0x100000000), (5.0, 1, 0), (5, 1.0, 0),
            (5, 1, 0.0), (256, 1, 0), (5, 1, False)]:
            valid = type(state) is int and 0 <= state <= 255 and type(found) is int and 0 <= found <= 0xffffffff and type(turned) is int and 0 <= turned <= 0xffffffff
            fixtures.append((f"{h}-{state}-{found}-{turned}", plain(row(h,state,found,turned),h in (k,f)),valid))
    for h in [card, met, generic]:
        for alt, raw in [("keys","2c99b768"), ("stateFlags","cab27d5f"), ("foundCounts","69e24cfe"), ("turnedInCounts","9607f9af")]:
            data = row(h)
            data[raw] = data[alt]
            fixtures.append((f"{h}-duplicate-alias-{alt}",plain(data),False))
    for h in [card, met, generic]:
        number = int(h,16)
        for variant in ["0X"+h, " "+h+" ", number, number-2**32 if number>=2**31 else number]:
            fixtures.append((f"hash-{variant}",plain(row(variant)),True))
    # Every current exact card/meteorite/flamingo/Kenton hash gets a seeded
    # state, including sold, repicked, invalid count combinations and maximum
    # counters; same-save independently selected bottle flags.
    for i in range(10):
        us, ins = {}, {}
        for rows, which in [(cards,ins),(mets,ins),(flam,us),(kent,us)]:
            for h in sorted({int(x["hashes"][0],16) for x in rows}):
                state, found, turned = rng.choice([(0,0,0),(5,1,0),(7,1,1),(7,2,1),
                    (5,2,1),(5,0,0),(7,1,2),(1,3,0),(5,0xffffffff,0),(7,0xffffffff,0xfffffffe)])
                which[h] = (1,state,found,turned) if which is ins else (1,state)
        stats = [("bool","found",int(x["hashes"][0],16),"story000",bool(rng.getrandbits(1))) for x in bottles]
        blob = synth.container([(K.SEC,synth.code_section(K.SEC,tables(us,ins))),(fl.STATS,synth.stats_section(stats))])
        fixtures.append((f"all-families-random-{i}",blob,True))

    # Native STATS in a plaintext legacy export is only a typed-looking
    # optional object, not supported indexed-save authority. Confirm valid
    # collection remains readable without awarding bottles or stunts.
    stats = json.loads(synth.stats_section([("bool","found",0x04845f87,"story000",True),
        ("u8","completionstate",0x32417154,"story000",1)]))["$0x7a47cb05"]["$0x0635cbd9"]
    mixed = json.loads(plain(row(k),True))
    mixed["CodeSaveBlocks"].append({"Name":"0635cbd9","Data":stats})
    fixtures.append(("legacy-unsupported-native-stats",json.dumps(mixed).encode(),True))
    fixtures.append(("legacy-native-stats-alone",json.dumps({"CodeSaveBlocks":[mixed["CodeSaveBlocks"][-1]]}).encode(),False))
    # Seeded full-table activity comparisons independently exercise every
    # reviewed stunt, including aerial state3 (unknown, never completed).
    stunts = [r for r in links if r["kind"] == "stunt"]
    for i in range(4):
        rows = [("u8","completionstate",int(r["hashes"][0],16),"story000",rng.choice([0,1,2,3])) for r in stunts]
        rows.extend(("bool","found",int(r["hashes"][0],16),"story000",bool(rng.getrandbits(1))) for r in bottles)
        fixtures.append((f"all-stunts-random-{i}",synth.container([(fl.STATS,synth.stats_section(rows))]),True))
    # Issue #24: exact 100 scored BoolData rows. Every qualifier gets a
    # one-hot score, including native replacement IDs, plus partial/duplicate
    # other-row negatives that independently reproduced Full/Lite divergence.
    hoop_links={r["hashes"][0]:r["id"] for r in links if r["kind"]=="hoop"}
    hoop_ids={hoop_links[f"{fl.joaat('basketballhoop'+str(i)):08x}"] for i in range(100)}
    assert len(hoop_links)==len(hoop_ids)==100
    hoop_expected={}
    hoop_anchor=[("u8","completionstate",int(stunts[0]["hashes"][0],16),"story000",0)]
    def score_rows(made=(),n=100):
        return [("bool","hoopscored","basketballhoop"+str(i),"story000",i in made) for i in range(n)]
    def hoop_case(name,rows,expected):
        fixtures.append((name,synth.container([(fl.STATS,synth.stats_section(hoop_anchor+rows))]),True))
        hoop_expected[name]=expected
    for i in range(100):
        hoop_case(f"hoop-exact-{i}",score_rows([i]),{hoop_links[f"{fl.joaat('basketballhoop'+str(i)):08x}"]})
    visits=[("bool","hoopfound","basketballhoop"+str(i),"story000",True) for i in range(100)]
    hoop_case("hoop-all-exact",score_rows(range(100)),hoop_ids)
    hoop_case("hoop-found-only",visits,set())
    hoop_case("hoop-visited-zero-score",score_rows()+visits,set())
    hoop_case("hoop-partial-positive",score_rows([0],99),set())
    hoop_case("hoop-duplicate-other-score",score_rows([1])+[("bool","hoopscored","basketballhoop0","story000",False)],set())
    hoop_case("hoop-cross-type-other-score",score_rows([1])+[("u8","hoopscored","basketballhoop0","story000",1)],set())
    hoop_case("hoop-extra-owner",score_rows()+[("bool","hoopscored","basketballhoop0","charlucia",True)],set())
    hoop_case("hoop-extra-aggregate",score_rows()+[("u8","hoopscored","basketballhoopalllocations","story000",100)],set())
    # Real script-block wrapper and completion type, but no per-site record.
    # Include independently readable table evidence so ignored aggregate does
    # not turn a valid snapshot into an unreadable one.
    task = fl.Save(task_fixture(records=[(0xcb69e1a3,2)]))
    sections = [(e[0], raw) for e,raw in zip(task.ents,task.secs)]
    sections.append((K.SEC,synth.code_section(K.SEC,tables({}, {int(card,16):(1,5,1,0)}))))
    fixtures.append(("effigy-quest-not-site-proof",synth.container(sections),True))
    # A full exact uint64 ContentId is never a WinRT double. Positive pool
    # sets and optional Long Loop stat must be present in one indexed save.
    ordinary = [r for r in links if r["kind"] == "ordinaryRace" and "pool" in r]
    last_results = [r for r in links if r["kind"] == "ordinaryRace" and "resultKey" in r and "requiredStat" not in r]
    stat_results = [r for r in links if r["kind"] == "ordinaryRace" and "resultKey" in r and "requiredStat" in r]
    assert len(ordinary) == 10 and len(last_results) == 29 and len(stat_results) == 1
    ordinary_ids = {r["id"] for r in ordinary+last_results+stat_results}
    race_expected = {}
    unlocks = ["5bf7f75e", "afe8c284", "7437b693", "6d65fff1"]
    def pool_row(pool, cid, keys=unlocks):
        return {"$key": "0x" + pool, "$0xee18971a": [
            {"$0x7ba4461c": cid, "$0x98bab591": {"$data": "0x" + key}} for key in keys]}
    def race_save(pools, stat=(), duplicate_section=False):
        anchor = [("u8", "completionstate", int(stunts[0]["hashes"][0],16), "story000", 0), *stat]
        raw = json.dumps({"$0x24d043f2": {"$0xba7a26ca": {"$0x86ed7191": pools}}}, separators=(",", ":")).encode()
        sections = [(fl.STATS, synth.stats_section(anchor)), (0xba7a26ca,raw)]
        if duplicate_section:
            sections.append((0xba7a26ca,raw))
        return synth.container(sections)
    win = ("u32","raceswon",0xaad55c3d,"story000",1)
    for r in ordinary:
        pool, cid = r["pool"], int(r["contentId"],16)
        stat = [win] if r.get("requiredStat") else []
        rname = r["id"]
        before = len(fixtures)
        fixtures.extend([
            (rname+"-exact-pool-cumulative",race_save([pool_row(pool,cid)],stat),True),
            (rname+"-missing-unlock",race_save([pool_row(pool,cid,unlocks[:-1])],stat),True),
            (rname+"-wrong-pool",race_save([pool_row("ffffffff",cid)],stat),True),
            (rname+"-adjacent-u64",race_save([pool_row(pool,cid+1)],stat),True),
            (rname+"-duplicate-pair",race_save([pool_row(pool,cid,unlocks+[unlocks[0]])],stat),True),
            (rname+"-duplicate-normalized-pool",race_save([pool_row(pool,cid),pool_row(pool.upper(),cid+1)],stat),True),
            (rname+"-duplicate-section",race_save([pool_row(pool,cid)],stat,True),True),
            (rname+"-float-content",race_save([pool_row(pool,float(cid))],stat),True),
            (rname+"-string-content",race_save([pool_row(pool,str(cid))],stat),True),
        ])
        if r.get("requiredStat"):
            fixtures.extend([
                (rname+"-no-stat",race_save([pool_row(pool,cid)]),True),
                (rname+"-zero-stat",race_save([pool_row(pool,cid)],[(*win[:-1],0)]),True),
                (rname+"-wrong-owner",race_save([pool_row(pool,cid)],[(*win[:3],"charlucia",1)]),True),
                (rname+"-wrong-type",race_save([pool_row(pool,cid)],[("u8",*win[1:])]),True),
                (rname+"-duplicate-stat",race_save([pool_row(pool,cid)],[win,win]),True),
            ])
        for name, _, _ in fixtures[before:]:
            race_expected[name] = {rname} if name.endswith("-exact-pool-cumulative") else set()
        name = rname+"-pool-win-plus-dnf"
        fixtures.append((name,race_save([pool_row(pool,cid,unlocks+["d56f86b2"])],stat),True))
        race_expected[name] = {rname}
    first = int("6d65fff1",16)
    dnf = int("d56f86b2",16) - (1<<32)
    def last_row(key,value=first):
        return {"$0x6098a50e":{"$data":"0x"+key},"$0xf4e53011":value}
    def last_bytes(rows):
        return json.dumps({"$0x24d043f2":{"$0xc5c89169":{"$0x45a134ec":{"$0x0924889d":rows}}}},separators=(",",":")).encode()
    def last_save(raw,section=0xc5c89169,duplicate=False,anchor=True,additional=()):
        sections = [(fl.STATS,synth.stats_section([("u8","completionstate",int(stunts[0]["hashes"][0],16),"story000",0)]))] if anchor else []
        sections.extend([(section,raw),*additional])
        if duplicate:sections.append((section,raw))
        return synth.container(sections)
    def race_check(name,blob,expected,valid=True):
        fixtures.append((name,blob,valid));race_expected[name]=set(expected)
    for r in last_results:
        name,key = r["id"],r["resultKey"]
        for label,rows,winners in [
            ("last-first",[last_row(key)],{name}),
            ("last-dnf",[last_row(key,dnf)],set()),
            ("last-ordinary-int1",[last_row(key,1)],set()),
            ("last-float",[last_row(key,float(first))],set()),
            ("last-duplicate",[last_row(key),last_row(key)],set()),
            ("last-wrong-key",[last_row("ffffffff")],set())]:
            race_check(name+"-"+label,last_save(last_bytes(rows)),winners)
    r=last_results[0]; key=r["resultKey"]; winner={r["id"]}; positive=last_bytes([last_row(key)])
    race_check("last-no-anchor-first",last_save(positive,anchor=False),winner)
    race_check("last-wrong-indexed-section",last_save(positive,section=0xaabbccdd),set())
    race_check("last-duplicate-section",last_save(positive,duplicate=True),set())
    race_check("last-missing-value",last_save(last_bytes([{"$0x6098a50e":{"$data":"0x"+key}}])),set())
    race_check("last-string-value",last_save(last_bytes([last_row(key,str(first))])),set())
    race_check("last-bool-value",last_save(last_bytes([last_row(key,True)])),set())
    race_check("last-out-of-range",last_save(last_bytes([last_row(key,4294967295)])),set())
    race_check("last-duplicate-key-case",last_save(last_bytes([last_row(key),last_row(key.upper())])),set())
    race_check("last-duplicate-field",last_save(positive.replace(b'"$0xf4e53011":',b'"$0xf4e53011":0,"$0xf4e53011":')),set())
    race_check("last-extra-wrapper-key",last_save(last_bytes([{"$0x6098a50e":{"$data":"0x"+key,"extra":0},"$0xf4e53011":first}])),set())
    race_check("last-extra-row-field",last_save(last_bytes([{**last_row(key),"extra":0}])),set())
    race_check("last-independent-pool",last_save(last_bytes([last_row(key),last_row(key)]),additional=[(0xba7a26ca,json.dumps({"$0x24d043f2":{"$0xba7a26ca":{"$0x86ed7191":[pool_row(ordinary[0]["pool"],int(ordinary[0]["contentId"],16))]}}}).encode())]),{ordinary[0]["id"]})
    race_check("last-independent-invalid-pool",last_save(positive,additional=[(0xba7a26ca,b"{}")]),winner)
    race_check("last-zero-unknown",last_save(last_bytes([last_row(key),last_row("00000000",0)])),winner)
    race_check("last-zero-duplicate",last_save(last_bytes([last_row(key),last_row("00000000",0),last_row("00000000",0)])),set())
    race_check("last-trailing-nul",last_save(positive+b"\0"),set())
    pool_nul=json.dumps({"$0x24d043f2":{"$0xba7a26ca":{"$0x86ed7191":[pool_row(ordinary[0]["pool"],int(ordinary[0]["contentId"],16))]}}}).encode()+b"\0"
    race_check("pool-trailing-nul",last_save(last_bytes([]),additional=[(0xba7a26ca,pool_nul)]),set())
    basic=stat_results[0]; bkey=basic["resultKey"]; bwin={basic["id"]}
    bstat=("u32","raceswon",0x968b33a9,"story000",1)
    def basic_save(rows,stats=(),extra=(),anchor=True):
        other= [("u8","completionstate",int(stunts[0]["hashes"][0],16),"story000",0)] if anchor else []
        sections=[(0xc5c89169,last_bytes(rows)),*extra]
        if stats or other:sections.insert(0,(fl.STATS,synth.stats_section([*other,*stats])))
        return synth.container(sections)
    for name,rows,stats,expected in [
        ("positive-time-and-win",[last_row(bkey,55035)],[bstat],bwin),
        ("max-valid-time-and-win",[last_row(bkey,(1<<31)-1)],[(*bstat[:-1],0xffffffff)],bwin),
        ("time-alone",[last_row(bkey,55035)],[],set()),
        ("win-alone",[],[bstat],set()),
        ("zero-time",[last_row(bkey,0)],[bstat],set()),
        ("negative-time",[last_row(bkey,-1)],[bstat],set()),
        ("float-time",[last_row(bkey,55035.0)],[bstat],set()),
        ("string-time",[last_row(bkey,"55035")],[bstat],set()),
        ("duplicate-time",[last_row(bkey,55035),last_row(bkey,55035)],[bstat],set()),
        ("zero-wins",[last_row(bkey,55035)],[(*bstat[:-1],0)],set()),
        ("wrong-stat-type",[last_row(bkey,55035)],[("u8",*bstat[1:])],set()),
        ("wrong-stat-owner",[last_row(bkey,55035)],[(*bstat[:3],"charlucia",1)],set()),
        ("wrong-stat-qualifier",[last_row(bkey,55035)],[(*bstat[:2],0xaad55c3d,*bstat[3:])],set()),
        ("duplicate-stat",[last_row(bkey,55035)],[bstat,bstat],set()),
        ("first-code-alone",[last_row(bkey,first)],[],set()),
        ("wrong-course-time",[last_row("ffffffff",55035)],[bstat],set())]:
        race_check("basic-"+name,basic_save(rows,stats),expected)
    race_check("basic-positive-no-anchor",basic_save([last_row(bkey,55035)],[bstat],anchor=False),bwin)
    race_check("basic-plus-last-first",basic_save([last_row(bkey,55035),last_row(key)],[bstat]),bwin|winner)
    for r in last_results:
        name,key = r["id"],r["resultKey"]
        qualifying = ("u32","raceswon",int(r["fallbackStat"]["qualifier"],16),"story000",1)
        race_check(name+"-dnf-with-exact-cumulative-win",basic_save([last_row(key,dnf)],[qualifying]),{name})
        race_check(name+"-stat-without-result",basic_save([],[qualifying]),set())
        race_check(name+"-dnf-wrong-qualifier",basic_save([last_row(key,dnf)],[(*qualifying[:2],0xffffffff,*qualifying[3:])]),set())
    r=last_results[0]; key=r["resultKey"]; winner={r["id"]}
    qstat=("u32","raceswon",int(r["fallbackStat"]["qualifier"],16),"story000",1)
    def signed_code(h):
        n=int(h,16);return n-(1<<32) if n>=(1<<31) else n
    for code in ("6d65fff1","7437b693","afe8c284","5bf7f75e","d56f86b2"):
        race_check("fallback-recognized-"+code,basic_save([last_row(key,signed_code(code))],[qstat]),winner)
    for name,rows,stats,expected in [
        ("unknown-result",[last_row(key,1)],[qstat],set()),
        ("unsigned-dnf",[last_row(key,int("d56f86b2",16))],[qstat],set()),
        ("zero-stat",[last_row(key,dnf)],[(*qstat[:-1],0)],set()),
        ("wrong-owner",[last_row(key,dnf)],[(*qstat[:3],"charlucia",1)],set()),
        ("wrong-type",[last_row(key,dnf)],[("u8",*qstat[1:])],set()),
        ("duplicate-stat",[last_row(key,dnf)],[qstat,qstat],set()),
        ("cross-group-duplicate",[last_row(key,dnf)],[qstat,("u8",*qstat[1:])],set()),
        ("duplicate-result",[last_row(key,dnf),last_row(key,dnf)],[qstat],set()),
        ("first-with-duplicate-stat",[last_row(key,first)],[qstat,qstat],winner),
        ("max-stat",[last_row(key,dnf)],[(*qstat[:-1],0xffffffff)],winner)]:
        race_check("fallback-"+name,basic_save(rows,stats),expected)
    # All 29 proof keys in one same-save pass; no repeated STAT parsing.
    race_check("fallback-all-cumulative-win-after-dnf",basic_save([last_row(r["resultKey"],dnf) for r in last_results],
        [("u32","raceswon",int(r["fallbackStat"]["qualifier"],16),"story000",1) for r in last_results]),{r["id"] for r in last_results})
    # Do not sanitize declared malformed authority bytes before validation.
    # A trailing NUL in STATS previously made a DNF+typed race false positive
    # in Lite; Full correctly rejected the entire indexed snapshot.
    nul_stat=synth.stats_section([qstat])+b"\0"
    race_check("indexed-nul-stat-fallback",synth.container([(fl.STATS,nul_stat),(0xc5c89169,last_bytes([last_row(key,dnf)]))]),set(),False)
    race_check("indexed-nul-stat-direct-first",synth.container([(fl.STATS,nul_stat),(0xc5c89169,last_bytes([last_row(key,first)]))]),set(),False)
    card_row=next(r for r in cards if int(r["hashes"][0],16) in set(K.CARDS))
    card_section=synth.code_section(K.SEC,tables({}, {int(card_row["hashes"][0],16):(1,5,1,0)}))
    fixtures.append(("indexed-collectible-control",synth.container([(K.SEC,card_section)]),True))
    fixtures.append(("indexed-collectible-trailing-nul",synth.container([(K.SEC,card_section+b"\0")]),False))
    # Indexed compendium must use the exact native list and typed vectors.
    # Plaintext aliases remain supported only in the distinct legacy import.
    discovery_section=0xdbf71c51
    anchor=synth.stats_section([("u8","completionstate",int(stunts[0]["hashes"][0],16),"story000",0)])
    arr=lambda x:{"$content":"int_array","$data":x}
    vehicle=next(r for r in cat["genericBindings"] if r["domain"]=="vehicle" and r["id"]=="standout-vehicle-001")
    model=int(vehicle["hash"],16)
    group={"$0x53786a88":3,"$0x872289a1":arr([model]),"$0x4b621302":arr([1])}
    valid_discovery=synth.code_section(discovery_section,{"$0x1b02caf4":[group]})
    alias_group={"DiscoverableType":3,"NameHashes":[vehicle["hash"]],"Flags":[1]}
    indexed_alias_group={"DiscoverableType":3,"NameHashes":[model],"Flags":[1]}
    def discovery_save(raw):return synth.container([(fl.STATS,anchor),(discovery_section,raw)])
    discovery_expected={"indexed-discovery-control":{vehicle["id"]},"indexed-discovery-legacy-alias":set(),
                        "plain-discovery-control":{vehicle["id"]},"indexed-collectible-control":{card_row["id"]}}
    fixtures.extend([
        ("indexed-discovery-control",discovery_save(valid_discovery),True),
        ("indexed-discovery-nul",discovery_save(valid_discovery+b"\0"),False),
        ("indexed-discovery-direct-array",discovery_save(synth.code_section(discovery_section,{"$0x1b02caf4":[{**group,"$0x872289a1":[model],"$0x4b621302":[1]}]})),False),
        ("indexed-discovery-wrapped-list",discovery_save(synth.code_section(discovery_section,{"$0x1b02caf4":arr([group])})),False),
        ("indexed-discovery-legacy-group-alias",discovery_save(synth.code_section(discovery_section,{"$0x1b02caf4":[indexed_alias_group]})),False),
        ("indexed-discovery-legacy-alias",discovery_save(synth.code_section(discovery_section,{"DiscoverableMemoryData":[indexed_alias_group]})),True),
        ("plain-discovery-control",json.dumps({"CodeSaveBlocks":[{"Name":"dbf71c51","Data":{"DiscoverableMemoryData":[alias_group]}}]}).encode(),True),
    ])
    failed = []
    for name, blob, valid in fixtures:
        with tempfile.TemporaryDirectory(prefix="lgt-differential-") as tmp:
            src = Path(tmp) / "synthetic.sav"
            src.write_bytes(blob)
            expected = set()
            try:
                ref = bridge.parse_save_file(src)
                expected = compare.reviewed_expected(cat,ref)
                keys = {bridge.norm_hash(x["hash"]) for x in ref["items"] if x["category"] in ("collectible","collectibles")}
                expected.update(x["id"] for x in cat["genericBindings"] if x["domain"] == "collectible" and x["hash"] in keys)
                # Explicit same Full ownership domain as compare.py, not
                # accidental raw numeric discovery IDs or ordinary vehicles.
                ext=ref.get("extendedProgress",{})
                vehicle_keys={bridge.norm_hash(x) for x in ext.get("standouts",[])}
                expected.update(x["id"] for x in cat["genericBindings"] if x["domain"]=="vehicle" and x["hash"] in vehicle_keys)
                full_ok = True
            except Exception:
                full_ok = False
            proc = subprocess.run([exe],cwd=tmp,env={**os.environ,"LITE_COMPARE_FILE":str(src)},
                creationflags=subprocess.CREATE_NO_WINDOW,timeout=45)
            lite_ok = proc.returncode == 0
            actual = set((Path(tmp) / "comparison.txt").read_text().splitlines()) if lite_ok else set()
            if (full_ok != valid or lite_ok != valid or (valid and expected != actual) or
                (name in race_expected and (actual & ordinary_ids != race_expected[name] or expected & ordinary_ids != race_expected[name])) or
                (name in hoop_expected and (actual & hoop_ids != hoop_expected[name] or expected & hoop_ids != hoop_expected[name])) or
                (name in discovery_expected and (actual != discovery_expected[name] or expected != discovery_expected[name])) or
                (name == "effigy-quest-not-site-proof" and any(p["id"] in actual for p in cat["pins"] if p["c"]=="effigies"))):
                failed.append(name)
                print("DIFF",name,"expected valid",valid,"Full",full_ok,"Lite",proc.returncode,
                    "missing",sorted(expected-actual)[:10],"extra",sorted(actual-expected)[:10],flush=True)
            else:
                print("PASS",name,len(actual),flush=True)
    print(f"Seed {SEED}: {len(fixtures)-len(failed)}/{len(fixtures)} passed",flush=True)
    return not failed

if __name__ == "__main__":
    if len(sys.argv)!=2:
        raise SystemExit(__doc__)
    raise SystemExit(0 if run(Path(sys.argv[1])) else 1)
