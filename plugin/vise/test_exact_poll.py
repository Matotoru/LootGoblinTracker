"""Offline regression for the exact VISE progress sweep.

Runs the production scanner's Lua-compatible sections under LuaJIT with mock
native/storage/event APIs. This is not a game/native ABI or Luau VM test.
No real saves, game process, or installation are used.
"""
from pathlib import Path
import json
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
script = (ROOT / "plugin/vise/auto_tracker.luau").read_text(encoding="utf-8")
header = (ROOT / "plugin/cpp/collectible_hashes.h").read_text(encoding="utf-8")
profile = json.loads((ROOT / "vendor/vise/profiles/natives.1.0.2.1.json").read_text(encoding="utf-8"))
native = next(n for n in profile["natives"] if n["name"] == "COLLECTABLE::_COLLECTABLE_GET_NUM_FOUND")
assert native["hash"] == "0xB2C37E9607C2C225"

def cut(begin, end):
    return script.split(begin, 1)[1].split(end, 1)[0]

registry = cut("-- BEGIN GENERATED COLLECTIBLE REGISTRY", "-- END GENERATED COLLECTIBLE REGISTRY")
keys = re.findall(r"0x([0-9A-Fa-f]{8})\b", registry)
expected = re.findall(r"\{0x([0-9A-Fa-f]{8})u,", header)
assert keys == expected and len(keys) == len(set(keys)) == int(re.search(r"kCollectibleHashes\[(\d+)\]", header)[1])
assert all(int(k,16) > 0 for k in keys)
assert "mm3_64" not in script and "WATCHED_CATEGORIES" not in script
assert "vise.native.call, COLLECTABLE_GET_NUM_FOUND_ID, \"u32->i32\", key" in script

# The exact function bodies are used verbatim, removing only the Luau
# declaration annotations of the two small serialization helpers.
constants = script[script.index("local TELEMETRY_INTERVAL_S"):script.index("type TrackerState")]
scan_state = cut("-- BEGIN EXACT POLL STATE", "-- END EXACT POLL STATE")
impl = cut("-- BEGIN EXACT POLL IMPLEMENTATION", "-- END EXACT POLL IMPLEMENTATION")
hexfn = script[script.index("local function format_hex32"):script.index("local function current_ts_ms")].replace("format_hex32(val: number): string", "format_hex32(val)")
serial = script[script.index("local function serialize_progress_update"):script.index("local function get_player_ped")].replace(
    "serialize_progress_update(category: string, item_hash_hex: string, native_id_hex: string): string",
    "serialize_progress_update(category, item_hash_hex, native_id_hex)")

offline = script[script.index("local function mark_offline()"):script.index("local function emit_telemetry()")].strip()
unload = script[script.index("vise.on_unload(function("):script.index('vise.log("auto_tracker: loaded')].replace(
    'reason: "reload" | "removed" | "shutdown"', "reason")

fixture = r"""
local now, available, calls, reports, last, callback, logs = 0, true, {}, {}, nil, nil, 0
local state={online=true,x=11,y=22,z=33,zone_hash=0,progress_events=0,last_progress_json=""}
local stored={enabled=true,telemetry_json="previous telemetry"}
local write_attempts, storage_frozen, fail_storage, throw_storage = 0,false,false,false
local unload_callback
local failure_logs=0
local enabled=true
local responses={}
local default_count=0
local function current_ts_ms() return now end
local function sanitize_num(v) return v end
local vise={
    native={
        available=function()return available end,
        call=function(id,sig,key)
            assert(id=="0xB2C37E9607C2C225" and sig=="u32->i32")
            calls[#calls+1]=key
            local val=responses[key]
            if val=="ERR" then error("native unavailable") end
            if val=="NIL" then return nil end
            if val==nil then return default_count end
            return val
        end
    },
    storage={set=function(k,v)
        assert(k=="last_progress_json")
        write_attempts=write_attempts+1
        if throw_storage then error("storage error") end
        if storage_frozen or fail_storage then return false end
        last=v;stored[k]=v;return true
    end},
    on_unload=function(f) unload_callback=f end,
    events={
        on=function(k,f)assert(k=="auto_tracker:pickup_hook");callback=f end,
        emit=function(k,p)
            assert(k=="auto_tracker:progress_update")
            assert(p.native_id=="0xB2C37E9607C2C225" and p.category=="collectibles" and p.source=="runtime_hook")
            assert(p.ts==now and p.item_hash:match("^0x%x%x%x%x%x%x%x%x$"))
            reports[#reports+1]=p
        end
    },
    log=function(msg)
        logs=logs+1
        if msg:find("could not invalidate stored progress",1,true) then failure_logs=failure_logs+1 end
    end
}
"""
tests=r"""
local function step()
    now=now+150
    local nc,nr=#calls,#reports
    poll_collectables()
    assert(#calls-nc<=32 and #reports-nr<=8)
end
local function clear()
    calls,reports,responses,last,logs={}, {},{},nil,0
    now,available,enabled,state.online=0,true,true,true
    default_count=0
    storage_frozen,fail_storage,throw_storage=false,false,false
    failure_logs=0
    state.last_progress_json=""
    stored.last_progress_json=nil
    reset_collectible_scan()
end
-- Zero-only complete sweep, no generated or missing item IDs.
for i=1,math.ceil(#WATCHED_ITEMS/32) do step() end
local seen={}
for _,k in ipairs(calls)do assert(KNOWN_ITEMS[k]);seen[k]=true end
for _,k in ipairs(WATCHED_ITEMS)do assert(seen[k]) end
assert(#reports==0)
-- Incomplete and malformed native responses must never be treated as acquisition.
clear()
local invalid={-1,1.5,math.huge,-math.huge,0/0,"1",true,"NIL",2147483648,{}}
for i,v in ipairs(invalid)do responses[WATCHED_ITEMS[i]]=v end
responses[WATCHED_ITEMS[#invalid+1]]=1
step()
assert(#reports==1 and reports[1].item_hash==format_hex32(WATCHED_ITEMS[#invalid+1]))
assert(last:find(reports[1].item_hash,1,true))
print(last)
-- Fresh positive resync only after 30 seconds; real zero clears local positive.
clear()
local key=WATCHED_ITEMS[1]
local function hint(value)
    callback({item_hash=value,category="bogus",source="bogus",native_id="0x0"})
end
responses[key]=1
step()
assert(#reports==1)
hint(format_hex32(key))
step()
assert(#reports==1)
now=30000
hint(format_hex32(key))
step()
assert(#reports==2)
responses[key]=0
hint(format_hex32(key))
step()
responses[key]=2
hint(format_hex32(key))
step()
assert(#reports==3)
-- Third party input is only a bounded native-query hint.
clear()
callback(nil)
callback({item_name="anything"})
hint("0x0123456789ABCDEF")
hint("invalid")
hint("0x00000000")
assert(pending_item==nil and #calls==0 and #reports==0)
local remote=WATCHED_ITEMS[#WATCHED_ITEMS]
hint(format_hex32(remote))
assert(pending_item==remote and #calls==0)
step()
assert(calls[1]==remote and #reports==0)
responses[remote]=1
for i=1,100 do hint(format_hex32(remote)) end
step()
assert(#reports==1 and reports[1].item_hash==format_hex32(remote))
-- Native fault backoff and unavailable/disabled gating.
clear()
responses[WATCHED_ITEMS[1]]="ERR"
step()
assert(#calls==1 and logs==1 and #reports==0)
for i=1,9 do step() end
assert(#calls==1)
available=false
step()
assert(#calls==1)
available=true
enabled=false
step()
assert(#calls==1)
enabled=true
state.online=false
step()
assert(#calls==1)
state.online=true
responses[WATCHED_ITEMS[1]]=1
step()
assert(#reports==1)
-- A clock rollback does not replay a cached value: it reads the current state.
responses[WATCHED_ITEMS[1]]=0
now=0
step()
assert(#reports==1)
responses[WATCHED_ITEMS[1]]=1
hint(format_hex32(WATCHED_ITEMS[1]))
step()
assert(#reports==2)
-- Fully positive 1508-item warm-start must remain bounded and complete.
clear()
default_count=1
for i=1,math.ceil(#WATCHED_ITEMS/8) do step() end
assert(#reports==#WATCHED_ITEMS)
seen={}
for _,p in ipairs(reports)do assert(not seen[p.item_hash]);seen[p.item_hash]=true end
for _,k in ipairs(WATCHED_ITEMS)do assert(seen[format_hex32(k)])end
-- Run the real production offline function and registered unload callback.
-- Preserve preferences/other storage, and never emit from cleanup.
local function positive_fixture()
    clear()
    responses[WATCHED_ITEMS[1]]=1
    step()
    assert(#reports==1 and stored.last_progress_json~="" and state.last_progress_json==stored.last_progress_json)
end
positive_fixture()
mark_offline()
assert(not state.online and state.last_progress_json=="" and stored.last_progress_json=="")
assert(#reports==1 and stored.enabled==true and stored.telemetry_json=="previous telemetry")
for _,reason in ipairs({"removed","shutdown"})do
    positive_fixture()
    unload_callback(reason)
    assert(stored.last_progress_json=="", reason..": stale positive progress survived unload")
    assert(not state.online and state.last_progress_json=="" and next(sent_at)==nil)
    assert(#reports==1 and stored.enabled==true and stored.telemetry_json=="previous telemetry")
    local call_count=#calls
    step()
    assert(#calls==call_count and #reports==1 and failure_logs==0)
end
-- Reload owner has already initialized. Old script must not touch the new file.
positive_fixture()
stored.last_progress_json="new owner value"
storage_frozen=true
local before=write_attempts
unload_callback("reload")
assert(stored.last_progress_json=="new owner value" and write_attempts==before)
assert(not state.online and #reports==1)
-- A stale on-disk value must still be retried if the offline state no longer
-- has an in-memory positive; storage failure/exception must not emit anything.
positive_fixture()
fail_storage=true
mark_offline()
assert(stored.last_progress_json~="")
fail_storage=false
unload_callback("removed")
assert(stored.last_progress_json=="" and #reports==1)
for _,throws in ipairs({false,true})do
    positive_fixture()
    fail_storage=not throws;throw_storage=throws
    local before_logs=failure_logs
    assert(pcall(unload_callback,"shutdown"))
    assert(not state.online and state.last_progress_json=="" and #reports==1)
    assert(stored.last_progress_json~="" and failure_logs==before_logs+1)
end
print("PASS: exact registry, 1508 IDs, bounds, negative/malformed, fresh positive/resync/zero, hook, backoff, offline/clock reset, unload/reload/storage failures")
"""
luajit = shutil.which("luajit") or shutil.which("luajit.exe")
if not luajit:
    raise RuntimeError("LuaJIT required for isolated regression")
result = subprocess.run([luajit, "-"], input="\n".join([fixture, constants, scan_state, hexfn, serial, offline, impl, unload, tests]),
    encoding="utf-8", capture_output=True)
if result.returncode:
    raise RuntimeError(result.stderr)
sample, summary = result.stdout.strip().splitlines()
event = json.loads(sample)
assert event["category"] == "collectibles" and event["source"] == "runtime_hook" and event["native_id"] == native["hash"]
assert event["item_hash"].lower().removeprefix("0x") in {k.lower() for k in keys}
assert event["pos"] == {"x":11,"y":22,"z":33}
assert set(event) == {"type", "ts", "source", "native_id", "item_hash", "category", "pos", "zone_hash"}
print(summary)
