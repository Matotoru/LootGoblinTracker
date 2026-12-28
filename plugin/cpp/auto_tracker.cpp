// GTA VI (Xbox Series 1.0.2.1 under VODKA) 100% Auto-Tracker — ScriptHook VI .asi Plugin
//
// Streams live player telemetry and runtime collectible pickup events as UDP JSON
// datagrams to 127.0.0.1:8766 every 150 ms.
//
// Drop auto_tracker.asi + pickup_natives.json (or pickup_natives.ini) into:
//   <game>\shvi\plugins\   (ScriptHook VI)
//   or <runner>\mods\      (VODKA compatibility layer)

#include <shvi/shvi.h>

#include "collectible_scan.h"
#include "progress_hashes.h"
#include "verified_owned_now.h"
#include "weapon_hashes.h"
#include "murmurhash3.h"
#include "native_hooks.h"
#include "telemetry_core.h"
#include "positive_cache.h"
#include "waypoint.h"
#include "native_blips.h"
#include "native_map_cam.h"
#include "native_lmb_guard.h"
#include "vehicle_tracking.h"
#include "player_ped.h"
#include "inventory_tracking.h"

#include <algorithm>
#include <atomic>
#include <array>
#include <tuple>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
#endif

#include "minimap_visibility.h"

namespace {

using namespace lootgoblin;

constexpr uint32_t kTelemetryIntervalMs = 150;
constexpr uint64_t kCollectableGetNumFound = 0xB2C37E9607C2C225ULL;
constexpr uint64_t kCollectableCategoryGetNumFound = 0x2FF01EA5AB9E37DEULL;
constexpr uint64_t kInventoryGetItemCount = 0x0368842118780FA2ULL;
constexpr uint64_t kInventoryGetIdFromPed = 0x5C09919CEC2DCB5DULL;
constexpr uint64_t kHasPedGotWeapon = 0x770BD74372134FD0ULL;
constexpr uint64_t kStatIdGetBool = 0x518C0B70EE4A192DULL;
constexpr uint64_t kStatIdGetInt = 0x37FD10C1898043D5ULL;
constexpr uint64_t kStatIdIsValid = 0xE368BC003B701E68ULL;
constexpr uint32_t kStatBaseGangCleared = 0x7B9F9321u;   // ganglocationcleared (bool, per owner)
constexpr uint32_t kStatBaseRobbed = 0x3CC7FBB1u;        // robbed (u32, per robbery location)
constexpr uint32_t kStatOwnerStory000 = 0x5B5EEFFEu;     // story000
constexpr uint32_t kStatBaseHoopScored = 0x41F14D28u;    // hoopscored, BoolData
constexpr uint32_t kStatBaseHighestMedal = 0x88B7A27Fu;  // highestmedal, UInt8Data
// Exact race challenge qualifiers from the independently reviewed 13-row
// GTAVIMap/Save Garage mapping. No aggregate race or medal count.
constexpr uint32_t kRaceTrialHashes[] = {
    0x1DCF1743u, 0x90BFB16Au, 0xDB9CC39Du, 0x5F1C728Du, 0x51FBD5E3u,
    0x83BC934Eu, 0xAC802ADFu, 0xF1CE4060u, 0x4F1F599Eu, 0x751CC590u,
    0xE656DED1u, 0x9CAAE678u, 0x5D16F293u
};
// Joaat of basketballhoop0 ... basketballhoop99. The displayed guide
// number isn't this index; the receiver applies reviewed qualifier links.
constexpr uint32_t kHoopScoreHashes[] = {
  0x4BB47669u, 0x5A4B139Eu, 0x6A4DB3A3u, 0x880FEF27u, 0x94CD88A2u, 0xA292A42Cu, 0xB36945D9u, 0xC129E15Au,
  0xDE631BCCu, 0xEBB63672u, 0x05AD382Bu, 0xF8419D54u, 0x1B20E312u, 0x0D604791u, 0xCEFFCAD9u, 0x00BAAE4Eu,
  0xEFAD0C33u, 0x126F51B7u, 0x9517D70Eu, 0xC60F38F8u, 0x4C5D472Au, 0x74F49858u, 0x2F308CD1u, 0x3986A17Du,
  0x2191F180u, 0x16DFDC1Cu, 0x051F389Bu, 0xDCCDE7F9u, 0x59DB6216u, 0x50154E8Au, 0x0F36C966u, 0xBDF526E4u,
  0xAB878209u, 0xEA81FFFDu, 0x448AB3FDu, 0x61BCEE61u, 0x500A4AFCu, 0xFF33294Bu, 0x7D7625D3u, 0x6AB88058u,
  0x01EAAFEEu, 0xD32F5278u, 0xE434F483u, 0xB7769B07u, 0x1C5364C3u, 0xEF950B47u, 0x00EBADF4u, 0xD21A5052u,
  0x535CD2D9u, 0x6692F945u, 0xA943FB56u, 0x371016F0u, 0x51A14C12u, 0x635CEF89u, 0xBEA9A609u, 0xD8E3DA7Du,
  0xEA0D7CD0u, 0x76F796BAu, 0xF3A71003u, 0x05EBB48Cu, 0x5AB7DF3Bu, 0x68F57BB6u, 0x9B39E03Eu, 0x49703CACu,
  0xFE41A660u, 0xF0878AECu, 0xB7C39965u, 0x2A09FDF0u, 0x45EF35BEu, 0x37211822u, 0x1E65E344u, 0xAEEE0456u,
  0x01A8A9CAu, 0x13824D7Du, 0x7F992599u, 0xA8D3780Du, 0xE3286CB6u, 0x6E848370u, 0x567DD363u, 0x688C7780u,
  0x59F45B80u, 0xEE388402u, 0x360F93B7u, 0x4BA1BEDBu, 0x22F2ED7Au, 0x0CA0C0D6u, 0xFE482425u, 0x6865F877u,
  0xEBBB7F0Cu, 0xD5655260u, 0x8054A47Cu, 0x540B4BEAu, 0x9CA75D21u, 0x6E8D00EDu, 0x22986909u, 0xF77212BDu,
  0x3E112002u, 0x110445E1u, 0xEBF2FBBFu, 0xBC771CC8u
};
constexpr uint32_t kStatBaseOwnedNow = 0x77C40F64u;      // ownednow (bool, per <model>_base_spec)
constexpr uint64_t kGetLootingPickupTargetEntity = 0x1BAF6545A8D34CFDULL;
constexpr uint64_t kIsEntityFullyLooted = 0xFD17A8A9721BE166ULL;
constexpr uint64_t kCollectibleScanIntervalMs = 5000;
constexpr uint64_t kCollectibleResyncIntervalMs = 30000;

const shvi_api* g_api = nullptr;
std::atomic<bool> g_stopping{true};
std::atomic<bool> g_native_lmb_readonly{false}; // experimental VISE-on-NativeDirect: no gameplay writes/progress proof
bool g_tick_only = false;

constexpr uint16_t kCommandUdpPort = 8767;
std::mutex g_udp_mutex;
UdpTelemetrySender g_udp;
PickupHookManager g_hooks{500};
#if defined(_WIN32)
SOCKET g_cmd_sock = INVALID_SOCKET;
bool g_cmd_wsa_ready = false;
#endif
TrackerWaypoint g_waypoint;
PendingWaypointCmd g_pending_waypoint{};
uint64_t g_pending_waypoint_since_ms = 0;
uint64_t g_pending_blips_since_ms = 0;
constexpr uint64_t kOwnerReadyTimeoutMs = 5000;
NativeBlipManager g_native_blips;
bool g_pending_blips_dirty = false;
bool g_pending_blips_clear = false;
float g_pending_blips_scale = 1.0f;
std::vector<OverlayBlipSpec> g_pending_blips;
Vec3 g_last_pos{};
bool g_has_last_pos = false; // protected by g_udp_mutex
uint32_t g_last_zone_hash = 0;
TelemetryCadence g_cadence(kTelemetryIntervalMs);
uint64_t g_last_collectible_scan_ms = 0;
uint64_t g_last_blip_prune_ms = 0;
bool g_started_banner_logged = false;
CollectibleScan g_collectible_scan;
std::unordered_set<uint32_t> g_reported_weapons;
std::unordered_set<uint32_t> g_reported_gang_ops;
std::unordered_set<uint32_t> g_reported_robberies;
std::unordered_set<uint32_t> g_reported_vehicles;
std::unordered_set<uint32_t> g_reported_stunts;
std::unordered_set<uint32_t> g_reported_meditations;
std::unordered_set<uint32_t> g_reported_hoops;
std::unordered_set<uint32_t> g_reported_race_trials;
std::unordered_set<uint32_t> g_reported_regions;
std::unordered_map<uint64_t, uint64_t> g_reported_gang_slots;
std::unordered_map<std::string, int32_t> g_last_checklist_counts;
bool g_logged_initial_scan = false;
bool g_logged_initial_weapon_scan = false;
bool g_logged_initial_stats_scan = false;
bool g_logged_initial_ext_scan = false;
uint64_t g_last_weapon_resync_ms = 10000;
uint64_t g_last_stats_resync_ms = 20000;
uint64_t g_last_ext_resync_ms = 15000;
LootContainerTracker g_loot_tracker;
bool g_loot_hook_disabled = false;
NearbyLootObjectTracker g_nearby_loot_objects;
uint64_t g_last_obj_loot_scan_ms = 0;
uint64_t g_last_obj_scan_log_ms = 0;
bool g_loot_diagnostics = false;
bool g_log_loot_sweep = false;
int g_logged_loot_candidates = 0;
int g_missing_loot_refs = 0;
uint64_t g_obj_retry_after_ms = 0;
std::unordered_map<uint64_t, uint64_t> g_obj_faults;
#if defined(_WIN32)
using NearbyObjectsFn = int (*)(float, float, float, shvi_entity_ref*, int);
NearbyObjectsFn g_nearby_objects = nullptr;
#endif
size_t g_obj_scan_cursor = 0;
int g_obj_scan_count = 0;
int g_obj_sweep_nearby = 0;
int g_obj_sweep_unlooted = 0;
int g_obj_sweep_looted = 0;
uint64_t g_detect_map_last_timer = 0;
uint64_t g_detect_map_last_advance_ms = 0;
bool g_detect_map_timer_init = false;
std::atomic<bool> g_map_cam_supported{false};
std::atomic<bool> g_map_cam_open{false};
std::atomic<bool> g_map_cam_stop{false};
MinimapVisibility g_minimap_visibility;
std::atomic<bool> g_hud_hidden{false};
std::atomic<float> g_player_wx{0.0f};
std::atomic<float> g_player_wy{0.0f};
std::atomic<float> g_player_wz{0.0f};
std::atomic<uint64_t> g_player_pos_ms{0};
std::thread g_map_cam_thread;
#if defined(_WIN32)
HANDLE g_map_cam_shm = nullptr;
lootgoblin_map::SharedMapCamBlock* g_map_cam_view = nullptr;
#endif

void send_progress_locked(const ProgressUpdateEvent& ev) {
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    g_udp.send_progress_update(ev);
}

void send_raw_json_locked(const std::string& payload) {
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    g_udp.send(payload);
}

struct CategoryWatch {
    uint32_t hash;
    const char* subcat;
    int32_t last_count;
    bool initialized;
};

CategoryWatch g_category_watches[] = {
    {0x66D7B9DDu, "flamingos", 0, false},       // destructiblepinkflamingos
    {0x3C1C995Eu, "meteorites", 0, false},      // meteorites
    {0x80644999u, "scoops", 0, false},          // crate / scoop containers
    {0x38CF0A34u, "doubloons", 0, false},       // doubloons / yellow loot boxes
    {0x5AA3E93Du, "kenton", 0, false},          // kentonchartercoins
    {0x3C1FF692u, "underwater", 0, false},      // photoopsexconsunderwaterdiscoveries
    {0x17F10552u, "cards", 0, false},           // collectiblecards
    {0x3854E2D1u, "landmarks", 0, false},       // wainklocations
    {0x3CD8DD9Fu, "stunt-jumps", 0, false},     // stuntjumps
    {0x25370910u, "under-bridges", 0, false},   // underthebridge
    {0xB3591C66u, "knife-flights", 0, false},   // knifeflights
    {0x28D2173Eu, "base-jumps", 0, false},      // basejumps
};

void log_info(const char* msg) {
    if (g_api && g_api->log && msg) {
        g_api->log(msg);
    }
}

bool host_has_native(uint64_t hash) {
    if (!g_api) return false;
    if (SHVI_API_HAS(g_api, native_exists) && g_api->native_exists) {
        return g_api->native_exists(hash) != 0;
    }
    return true;
}

std::string get_plugin_directory() {
#if defined(_WIN32)
    HMODULE mod = nullptr;
    if (GetModuleHandleExA(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            reinterpret_cast<LPCSTR>(SHVI_THIS_MODULE),
            &mod) &&
        mod) {
        char path[MAX_PATH] = {};
        const DWORD n = GetModuleFileNameA(mod, path, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            std::string full(path, n);
            const std::size_t sep = full.find_last_of("\\/");
            if (sep != std::string::npos) {
                return full.substr(0, sep + 1);
            }
        }
    }
#endif
    return "";
}

EntityRef query_player_ped() {
    return g_api ? read_local_player_ped(*g_api) : EntityRef{};
}

bool query_entity_coords(const EntityRef& ped, Vec3& pos) {
    pos = {};
    const uint64_t h_engine = shvi_engine_hash("GET_ENTITY_COORDS");
    const uint64_t h_raw = natives1021::kGetEntityCoords;
    const uint64_t target = host_has_native(h_engine) ? h_engine : (host_has_native(h_raw) ? h_raw : 0);
    if (target == 0) return false;

    g_api->native_init(target);
    g_api->native_push64(ped.lo);
    g_api->native_push64(ped.hi);
    g_api->native_push64(1ULL);  // alive = true
    const uint64_t* r = g_api->native_call();
    if (!r) return false;
    pos = unpack_vec3_slots(r);
    return std::isfinite(pos.x) && std::isfinite(pos.y) && std::isfinite(pos.z) &&
           (pos.x != 0.0f || pos.y != 0.0f || pos.z != 0.0f);
}

float query_entity_heading_rad(const EntityRef& ped) {
    // GTA VI 1.0.2.1 ENTITY::GET_ENTITY_HEADING returns radians directly.
    const uint64_t h_engine = shvi_engine_hash("GET_ENTITY_HEADING");
    const uint64_t h_raw = natives1021::kGetEntityHeading;
    if (host_has_native(h_engine) || host_has_native(h_raw)) {
        const uint64_t target = host_has_native(h_engine) ? h_engine : h_raw;
        g_api->native_init(target);
        g_api->native_push64(ped.lo);
        g_api->native_push64(ped.hi);
        const uint64_t* r = g_api->native_call();
        if (r) {
            return sanitize_float(shvi_u2f(r[0]));
        }
    }

    // Fallback: GET_ENTITY_ROTATION(ped, 2).z (also radians in 1.0.2.1).
    const uint64_t h_rot = shvi_engine_hash("GET_ENTITY_ROTATION");
    if (host_has_native(h_rot)) {
        g_api->native_init(h_rot);
        g_api->native_push64(ped.lo);
        g_api->native_push64(ped.hi);
        g_api->native_push64(2ULL);
        const uint64_t* r = g_api->native_call();
        if (r) {
            const Vec3 rot = unpack_vec3_slots(r);
            return sanitize_float(rot.z);
        }
    }
    return 0.0f;
}

bool query_in_vehicle(const EntityRef& ped) {
    const uint64_t h_is_in = natives1021::kIsPedInAnyVehicle;
    const uint64_t h_is_in_eng = shvi_engine_hash("IS_PED_IN_ANY_VEHICLE");
    if (host_has_native(h_is_in_eng) || host_has_native(h_is_in)) {
        const uint64_t target = host_has_native(h_is_in_eng) ? h_is_in_eng : h_is_in;
        g_api->native_init(target);
        g_api->native_push64(ped.lo);
        g_api->native_push64(ped.hi);
        g_api->native_push64(0ULL);  // arg1
        g_api->native_push64(0ULL);  // arg2
        g_api->native_push64(0ULL);  // atGetIn = false
        const uint64_t* r = g_api->native_call();
        if (r) {
            return (r[0] & 0xFFULL) != 0;
        }
    }

    const uint64_t h_veh = natives1021::kGetVehiclePedIsUsing;
    const uint64_t h_veh_eng = shvi_engine_hash("GET_VEHICLE_PED_IS_USING");
    if (host_has_native(h_veh_eng) || host_has_native(h_veh)) {
        const uint64_t target = host_has_native(h_veh_eng) ? h_veh_eng : h_veh;
        g_api->native_init(target);
        g_api->native_push64(ped.lo);
        g_api->native_push64(ped.hi);
        g_api->native_push64(0ULL);
        const uint64_t* r = g_api->native_call();
        if (r) {
            EntityRef veh{r[0], r[1]};
            return veh.is_valid();
        }
    }
    return false;
}

bool detect_map_open(uint64_t now_ms) {
    if (g_map_cam_supported.load(std::memory_order_acquire)) {
        return g_map_cam_open.load(std::memory_order_acquire);
    }
    if (!g_api) return false;
    for (const char* name : {"IS_PAUSE_MENU_ACTIVE", "IS_ANY_UIAPP_RUNNING"}) {
        const uint64_t h = shvi_engine_hash(name);
        if (host_has_native(h)) {
            g_api->native_init(h);
            const uint64_t* r = g_api->native_call();
            if (r && (r[0] & 0xFFu) != 0) return true;
        }
    }
    const uint64_t h_timer = shvi_engine_hash("GET_GAME_TIMER");
    if (host_has_native(h_timer)) {
        g_api->native_init(h_timer);
        const uint64_t* r = g_api->native_call();
        if (r) {
            const uint64_t cur = static_cast<uint32_t>(r[0] & 0xFFFFFFFFULL);
            if (!g_detect_map_timer_init) {
                g_detect_map_timer_init = true;
                g_detect_map_last_timer = cur;
                g_detect_map_last_advance_ms = now_ms;
            } else if (cur != g_detect_map_last_timer) {
                g_detect_map_last_timer = cur;
                g_detect_map_last_advance_ms = now_ms;
            } else if (now_ms > g_detect_map_last_advance_ms && (now_ms - g_detect_map_last_advance_ms) >= 320ULL) {
                return true;
            }
        }
    }
    return false;
}

uint32_t query_zone_hash(const Vec3& pos) {
    // Keep the transition-sensitive zone query (#3) off for hosted forks
    // and unrecognized cores. Position telemetry does not depend on it.
    static const bool zoneHost = GetModuleHandleW(L"larp.exe") ||
        GetModuleHandleW(L"victory.exe") || GetModuleHandleW(L"suspect.exe");
    if (!zoneHost) return 0u;
    const uint64_t h_zone = natives1021::kGetAllZonesOfTypeAtCoord;
    if (!host_has_native(h_zone)) return 0u;

    uint64_t script_array[17] = {};
    script_array[0] = 16ULL;  // max entries

    const Vec3Slots packed = pack_vec3_slots(pos);
    g_api->native_init(h_zone);
    g_api->native_push64(packed.xy);
    g_api->native_push64(packed.zw);
    g_api->native_push64(static_cast<uint64_t>(natives1021::kZoneTypeWorld));
    g_api->native_push64(shvi_p2u(script_array));
    g_api->native_call();

    return static_cast<uint32_t>(script_array[1] & 0xFFFFFFFFULL);
}

// ---------------------------------------------------------------------------
// Stat access with layout probing.
// Save rows are (base, qualifier, owner). gang ops (base + owner, no qualifier) were proven live with
// sid = {base, owner, 0, 0}. For qualified rows (robbed.<loc>/story000, kitcollected.<kit>/story000,
// ownednow.<model>_base_spec/story000) the slot order is not documented, so every layout is probed
// once with STAT_ID_IS_VALID and the first valid one is cached per stat base.
// ---------------------------------------------------------------------------
struct StatTargets { uint64_t t_bool = 0, t_int = 0, t_valid = 0; bool init = false; };
StatTargets g_stat;

void init_stat_targets() {
    if (g_stat.init) return;
    g_stat.init = true;
    const uint64_t hb = shvi_engine_hash("STAT_ID_GET_BOOL");
    const uint64_t hi = shvi_engine_hash("STAT_ID_GET_INT");
    const uint64_t hv = shvi_engine_hash("STAT_ID_IS_VALID");
    g_stat.t_bool = host_has_native(hb) ? hb : (host_has_native(kStatIdGetBool) ? kStatIdGetBool : 0ULL);
    g_stat.t_int = host_has_native(hi) ? hi : (host_has_native(kStatIdGetInt) ? kStatIdGetInt : 0ULL);
    g_stat.t_valid = host_has_native(hv) ? hv : (host_has_native(kStatIdIsValid) ? kStatIdIsValid : 0ULL);
}

constexpr int kLayoutCount = 5;
void fill_layout(int layout, uint32_t base, uint32_t qual, uint32_t owner, uint64_t sid[4]) {
    sid[0] = base; sid[1] = 0; sid[2] = 0; sid[3] = 0;
    switch (layout) {
        case 0: sid[1] = qual; sid[2] = owner; break;                       // {base, qual, owner}
        case 1: sid[1] = owner; sid[2] = qual; break;                       // {base, owner, qual}
        case 2: sid[1] = qual; break;                                       // {base, qual}
        case 3: sid[1] = (static_cast<uint64_t>(owner) << 32) | qual; break; // packed qual|owner
        default: sid[1] = (static_cast<uint64_t>(qual) << 32) | owner; break; // packed owner|qual
    }
}

bool stat_valid(const uint64_t sid[4]) {
    if (g_stat.t_valid == 0ULL) return true;
    g_api->native_init(g_stat.t_valid);
    g_api->native_push64(shvi_p2u(sid));
    const uint64_t* r = g_api->native_call();
    return r && ((*r) & 0xFFFFFFFFULL) != 0ULL;
}

struct LayoutCache { uint32_t base; int layout; };  // layout -1 = unknown, -2 = none valid
LayoutCache g_layouts[64] = {};
size_t g_layout_n = 0;

int& layout_slot(uint32_t base) {
    for (size_t i = 0; i < g_layout_n; ++i) if (g_layouts[i].base == base) return g_layouts[i].layout;
    if (g_layout_n < 64) { g_layouts[g_layout_n] = {base, -1}; return g_layouts[g_layout_n++].layout; }
    static int dummy = -2; return dummy;
}

// Legacy mixed checklist/gang reader. The GET_INT output is only 4 bytes;
// this route does NOT prove an int64/date or qualified story tuple. Reviewed
// per-item/region story reads use the exact typed reader below.
bool read_stat_raw(uint32_t base, uint32_t qual, uint32_t owner, bool as_bool, uint64_t& out) {
    init_stat_targets();
    const uint64_t target = as_bool ? g_stat.t_bool : g_stat.t_int;
    if (target == 0ULL) return false;
    int& lay = layout_slot(base);
    if (lay == -2) return false;
    uint64_t sid[4];
    auto read_with = [&](int l) -> bool {
        fill_layout(l, base, qual, owner, sid);
        if (!stat_valid(sid)) return false;
        uint64_t v = 0;
        g_api->native_init(target);
        g_api->native_push64(shvi_p2u(sid));
        g_api->native_push64(shvi_p2u(&v));
        const uint64_t* r = g_api->native_call();
        if (!r || ((*r) & 0xFFFFFFFFULL) == 0ULL) return false;
        out = v;
        return true;
    };
    if (lay >= 0) return read_with(lay);
    for (int l = 0; l < kLayoutCount; ++l) {
        if (read_with(l)) {
            lay = l;
            char msg[128];
            std::snprintf(msg, sizeof(msg), "auto_tracker: stat base 0x%08X resolved with layout %d", base, l);
            log_info(msg);
            return true;
        }
    }
    return false;  // stays unknown; retried on next entry (row may simply not exist for this qualifier)
}

void finalize_stat_layout(uint32_t base) {
    int& lay = layout_slot(base);
    if (lay == -1) {
        lay = -2;
        char msg[128];
        std::snprintf(msg, sizeof(msg), "auto_tracker: stat base 0x%08X not valid in host (probe disabled)", base);
        log_info(msg);
    }
}

// Exact StatId ABI established from the original 1.0.2.1 PE:
// constructor 001807D0 writes DWORD at 0/4/8; common 00CA35D0 reads those
// fields. GET_BOOL writes exactly one byte (0447CA34), GET_INT four bytes
// (00CA3580), return cell carries zero-extended BOOL success. Do not use
// speculative legacy u64 layout probing for qualified story completion.
struct StoryStatId { uint32_t base, qualifier, owner; };
static_assert(sizeof(StoryStatId)==12 && offsetof(StoryStatId,base)==0 &&
              offsetof(StoryStatId,qualifier)==4 && offsetof(StoryStatId,owner)==8);
struct StoryCompletionLayout { bool confirmed=false; size_t cursor=0; bool disabled=false; };
// Invalid/missing/fault are distinct; a fault disables only this activity
// family until plugin reinit, not the rest of telemetry.
int story_tuple_valid(const StoryStatId* sid) noexcept {
#if defined(_WIN32)
    __try {
#endif
        g_api->native_init(g_stat.t_valid);
        g_api->native_push64(shvi_p2u(sid));
        const auto* ret=g_api->native_call();
        if (!ret || *ret>1) return -1;
        return static_cast<int>(*ret);
#if defined(_WIN32)
    } __except(EXCEPTION_EXECUTE_HANDLER) { return -2; }
#endif
}
int story_tuple_read(uint64_t target,const StoryStatId* sid,uint64_t* value) noexcept {
#if defined(_WIN32)
    __try {
#endif
        g_api->native_init(target);
        g_api->native_push64(shvi_p2u(sid));
        g_api->native_push64(shvi_p2u(value));
        const auto* ret=g_api->native_call();
        return ret && *ret==1 ? 1 : 0;
#if defined(_WIN32)
    } __except(EXCEPTION_EXECUTE_HANDLER) { return -2; }
#endif
}
// Read only an explicitly scoped tuple. A native failure may write zero,
// so require semantic success plus exactly the expected output width; a
// successful bool false or int zero is data, never a positive by itself.
bool read_exact_story_stat(StoryCompletionLayout& state,uint32_t base,uint32_t qual,
                           bool as_bool,uint64_t& out) {
    const auto target=as_bool?g_stat.t_bool:g_stat.t_int;
    if (!g_api || !target || !g_stat.t_valid || !base || !qual || state.disabled) return false;
    if (SHVI_API_HAS(g_api,script_owner_tick) && g_api->script_owner_tick &&
        g_api->script_owner_tick()!=SHVI_OK) return false;
    if (g_api->is_blocked && g_api->is_blocked()) return false;
    auto valid_tuple=[&](uint32_t q,uint32_t owner) {
        if (state.disabled) return -2;
        const StoryStatId sid{base,q,owner};
        const int valid=story_tuple_valid(&sid);
        if (valid==-2) state.disabled=true;
        return valid;
    };
    if (valid_tuple(qual,kStatOwnerStory000)!=1 ||
        valid_tuple(qual,0xffffffffu)!=0 ||
        valid_tuple(0xffffffffu,kStatOwnerStory000)!=0) return false;
    const StoryStatId sid{base,qual,kStatOwnerStory000};
    constexpr uint64_t sentinel=0x5A5AA5A5FFFFFFFFULL;
    uint64_t value=sentinel;
    const int read=story_tuple_read(target,&sid,&value);
    if (read==-2) state.disabled=true;
    if (read!=1) return false;
    if (as_bool) {
        if ((value>>8)!=(sentinel>>8) || (value&0xffu)>1) return false;
        out=value&0xffu;
    } else {
        if ((value>>32)!=(sentinel>>32) || (value&0xffffffffull)==0xffffffffull) return false;
        out=value&0xffffffffull;
    }
    state.confirmed=true;
    return true;
}
StoryCompletionLayout g_story_stunts, g_story_meditations, g_story_hoops, g_story_trials;
StoryCompletionLayout g_story_robbed, g_story_owned_now, g_story_regions;
enum class CompletionValue { Boolean, Stunt, Medal };
bool read_story_completion(StoryCompletionLayout& state, unsigned& probes_left,
                           uint32_t base, uint32_t qual, CompletionValue kind, uint64_t& out) {
    if (state.disabled) return false;
    if (!state.confirmed) {
        if (!probes_left) return false;
        --probes_left;
    }
    const bool as_bool=kind==CompletionValue::Boolean;
    if (!read_exact_story_stat(state,base,qual,as_bool,out)) return false;
    // Exact typed range rejects unexpected return garbage.
    return out<=(as_bool?1ULL:kind==CompletionValue::Stunt?3ULL:4ULL);
}

bool completed_activity_value(CompletionValue kind,uint64_t value) noexcept {
    switch(kind){
        case CompletionValue::Boolean: return value==1;
        case CompletionValue::Stunt: return value==1 || value==3;
        case CompletionValue::Medal: return value==2 || value==3 || value==4;
    }
    return false;
}
template<class Emit>
void scan_story_completion(StoryCompletionLayout& state, std::unordered_set<uint32_t>& cache,
                           uint32_t base, const uint32_t* keys, size_t count,
                           CompletionValue kind, bool resync, size_t& added, Emit emit) {
    if (!count) return;
    unsigned budget=8;
    const auto start=state.cursor;
    for (size_t i=0;i<count;++i) {
        const auto index=(i+start)%count;
        const auto key=keys[index];
        if (state.disabled || (!state.confirmed && budget==0)) break;
        uint64_t v=0;
        if (report_current_positive(cache,key,resync,added,[&]{
            if (!read_story_completion(state,budget,base,key,kind,v)) return false;
            // The first 130 +25 are jump and BASE keys from exact generated
            // families; the remaining 242 flight keys have only successful
            // state 1 established in game-written saves.
            if (kind==CompletionValue::Stunt && keys==kStuntHashes && index>=kGroundStuntHashCount)
                return v==1;
            return completed_activity_value(kind,v);
        })) emit(key,v);
    }
    // Probe a different segment on a host with sparsely initialized stat rows.
    state.cursor=(start+8)%count;
}
bool exact_story_stat_says_true(StoryCompletionLayout& state,uint32_t base,uint32_t qual) {
    uint64_t v=0;
    return read_exact_story_stat(state,base,qual,true,v) && v==1;
}

void scan_found_collectibles(const Vec3& player_pos, uint64_t now_ms, uint64_t schedule_ms) {
    if (!g_api) return;
    const uint64_t h_engine = shvi_engine_hash("_COLLECTABLE_GET_NUM_FOUND");
    const uint64_t target = host_has_native(h_engine)
        ? h_engine
        : (host_has_native(kCollectableGetNumFound) ? kCollectableGetNumFound : 0ULL);
    if (target == 0ULL) {
        if (!g_logged_initial_scan) {
            g_logged_initial_scan = true;
            log_info("auto_tracker: _COLLECTABLE_GET_NUM_FOUND native not bound in host");
        }
        return;
    }

    g_collectible_scan.step(schedule_ms, [&](uint32_t key) -> int32_t {
        g_api->native_init(target);
        g_api->native_push64(key);
        const uint64_t* ret = g_api->native_call();
        return ret ? static_cast<int32_t>(*ret & 0xFFFFFFFFULL) : -1;
    }, [&](uint32_t key, bool picked_up) {
        ProgressUpdateEvent ev{};
        ev.ts_ms = now_ms;
        ev.native_id = kCollectableGetNumFound;
        ev.source = picked_up ? "collectible_pickup" : "runtime_hook";
        ev.category = "collectibles";
        ev.item_hash = key;
        ev.pos = player_pos;
        ev.zone_hash = g_last_zone_hash;
        send_progress_locked(ev);
    });
    if (!g_logged_initial_scan && !g_collectible_scan.cursor) {
        g_logged_initial_scan = true;
        size_t found = 0;
        for (auto ts : g_collectible_scan.sent) if (ts) ++found;
        char msg[128];
        std::snprintf(msg, sizeof(msg), "auto_tracker: live collectible scan synced %zu of %zu", found, kCollectibleHashCount);
        log_info(msg);
    }
}

void scan_found_weapons(const EntityRef& ped, const Vec3& player_pos, uint64_t now_ms, uint64_t schedule_ms) {
    if (!g_api) return;
    const uint64_t h_inv_eng = shvi_engine_hash("_INVENTORY_GET_INVENTORY_ITEM_COUNT_WITH_ITEMID");
    const uint64_t inv_target = host_has_native(h_inv_eng)
        ? h_inv_eng
        : (host_has_native(kInventoryGetItemCount) ? kInventoryGetItemCount : 0ULL);

    const uint64_t h_weap_eng = shvi_engine_hash("HAS_PED_GOT_WEAPON");
    const uint64_t weap_target = host_has_native(h_weap_eng)
        ? h_weap_eng
        : (host_has_native(kHasPedGotWeapon) ? kHasPedGotWeapon : 0ULL);

    // Collect real SP inventory IDs (active ped + Jason/Lucia character inventories)
    int32_t inv_ids[6]{};
    size_t inv_id_count = 0;
    auto push_inv_id = [&](int32_t id) {
        if (id <= 0) return;
        for (size_t k = 0; k < inv_id_count; ++k) {
            if (inv_ids[k] == id) return;
        }
        if (inv_id_count < 6) inv_ids[inv_id_count++] = id;
    };

    const uint64_t h_inv_from_ped = shvi_engine_hash("_INVENTORY_GET_INVENTORY_ID_FROM_PED");
    const uint64_t inv_ped_target = host_has_native(h_inv_from_ped)
        ? h_inv_from_ped
        : (host_has_native(kInventoryGetIdFromPed) ? kInventoryGetIdFromPed : 0ULL);
    if (inv_ped_target != 0ULL && ped.is_valid()) {
        g_api->native_init(inv_ped_target);
        g_api->native_push64(ped.lo);
        g_api->native_push64(ped.hi);
        const uint64_t* ret = g_api->native_call();
        if (ret) push_inv_id(static_cast<int32_t>((*ret) & 0xFFFFFFFFULL));
    }

    const uint64_t h_char_inv = shvi_engine_hash("_INVENTORY_GET_CHARACTER_INVENTORY_ID");
    if (host_has_native(h_char_inv)) {
        for (int32_t ch = 0; ch <= 2; ++ch) {
            g_api->native_init(h_char_inv);
            g_api->native_push64(static_cast<uint64_t>(ch));
            const uint64_t* ret = g_api->native_call();
            if (ret) push_inv_id(static_cast<int32_t>((*ret) & 0xFFFFFFFFULL));
        }
    }

    const bool do_resync = schedule_ms >= g_last_weapon_resync_ms && (schedule_ms - g_last_weapon_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_weapon_resync_ms = schedule_ms;
    }

    size_t newly_found = 0;

    for (size_t i = 0; i < kWeaponKitHashCount; ++i) {
        const auto& entry = kWeaponKitHashes[i];
        if (report_current_positive(g_reported_weapons, entry.hash, do_resync, newly_found, [&] {
            return inventory_owns_kit(*g_api, ped, entry.hash, inv_target, weap_target, inv_ids, inv_id_count);
        })) {
            ProgressUpdateEvent ev{};
            ev.ts_ms = now_ms;
            ev.native_id = inv_target ? kInventoryGetItemCount : kHasPedGotWeapon;
            ev.source = "weapon_owned";
            ev.category = "weapons";
            ev.item_hash = static_cast<uint64_t>(entry.hash);
            ev.pos = player_pos;
            ev.zone_hash = g_last_zone_hash;
            send_progress_locked(ev);
        }
    }

    if (!g_logged_initial_weapon_scan || newly_found > 0) {
        g_logged_initial_weapon_scan = true;
        char msg[220];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: live weapon scan synced %zu found (%zu new, inventory verified) out of %zu variants",
            g_reported_weapons.size(),
            newly_found,
            kWeaponKitHashCount);
        log_info(msg);
    }
}

bool query_stat_bool_pair(uint64_t target_bool, uint64_t target_valid, uint32_t base_id, uint32_t perm_id) {
    // Try RAGE sStatId { BaseId, PermutationId } and { BaseId, PermutationId, 0 } safely
    uint64_t sid[4] = {static_cast<uint64_t>(base_id), static_cast<uint64_t>(perm_id), 0ULL, 0ULL};
    if (target_valid != 0ULL) {
        g_api->native_init(target_valid);
        g_api->native_push64(shvi_p2u(sid));
        const uint64_t* vr = g_api->native_call();
        if (!vr || ((*vr) & 0xFFFFFFFFULL) == 0ULL) {
            return false;
        }
    }
    uint64_t out_val = 0;
    g_api->native_init(target_bool);
    g_api->native_push64(shvi_p2u(sid));
    g_api->native_push64(shvi_p2u(&out_val));
    const uint64_t* r = g_api->native_call();
    return r && (((*r) & 0xFFFFFFFFULL) != 0ULL) && ((out_val & 0xFFFFFFFFULL) != 0ULL);
}

int32_t query_stat_int_pair(uint64_t target_int, uint64_t target_valid, uint32_t base_id, uint32_t perm_id) {
    uint64_t sid[4] = {static_cast<uint64_t>(base_id), static_cast<uint64_t>(perm_id), 0ULL, 0ULL};
    if (target_valid != 0ULL) {
        g_api->native_init(target_valid);
        g_api->native_push64(shvi_p2u(sid));
        const uint64_t* vr = g_api->native_call();
        if (!vr || ((*vr) & 0xFFFFFFFFULL) == 0ULL) {
            return 0;
        }
    }
    uint64_t out_val = 0;
    g_api->native_init(target_int);
    g_api->native_push64(shvi_p2u(sid));
    g_api->native_push64(shvi_p2u(&out_val));
    const uint64_t* r = g_api->native_call();
    if (!r || ((*r) & 0xFFFFFFFFULL) == 0ULL) return 0;
    return static_cast<int32_t>(out_val & 0xFFFFFFFFULL);
}

void scan_found_stats(const Vec3& player_pos, uint64_t now_ms, uint64_t schedule_ms) {
    if (!g_api) return;
    init_stat_targets();
    const uint64_t h_bool = shvi_engine_hash("STAT_ID_GET_BOOL");
    const uint64_t t_bool = host_has_native(h_bool) ? h_bool : (host_has_native(kStatIdGetBool) ? kStatIdGetBool : 0ULL);

    const uint64_t h_int = shvi_engine_hash("STAT_ID_GET_INT");
    const uint64_t t_int = host_has_native(h_int) ? h_int : (host_has_native(kStatIdGetInt) ? kStatIdGetInt : 0ULL);

    const uint64_t h_valid = shvi_engine_hash("STAT_ID_IS_VALID");
    const uint64_t t_valid = host_has_native(h_valid) ? h_valid : (host_has_native(kStatIdIsValid) ? kStatIdIsValid : 0ULL);



    const bool do_resync = schedule_ms >= g_last_stats_resync_ms && (schedule_ms - g_last_stats_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_stats_resync_ms = schedule_ms;
    }

    auto emit_item = [&](const char* category, uint64_t native_id, uint32_t hash) {
        ProgressUpdateEvent ev{};
        ev.ts_ms = now_ms;
        ev.native_id = native_id;
        ev.source = "runtime_hook";
        ev.category = category;
        ev.item_hash = static_cast<uint64_t>(hash);
        ev.pos = player_pos;
        ev.zone_hash = g_last_zone_hash;
        send_progress_locked(ev);
    };

    size_t new_gangs = 0;
    if (t_bool != 0ULL) {
        for (size_t i = 0; i < kGangOpHashCount; ++i) {
            const uint32_t h = kGangOpHashes[i].hash;
            if (report_current_positive(g_reported_gang_ops, h, do_resync, new_gangs, [&] {
                return query_stat_bool_pair(t_bool, t_valid, kStatBaseGangCleared, h);
            })) {
                emit_item("gang_operations", kStatIdGetBool, h);
            }
        }
    }

    size_t new_robs = 0;
    if (t_int != 0ULL) {
        for (size_t i = 0; i < kRobberyHashCount; ++i) {
            const uint32_t h = kRobberyHashes[i].hash;
            if (report_current_positive(g_reported_robberies, h, do_resync, new_robs, [&] {
                uint64_t robbed = 0;
                // Named exact location qualifier + story000, u32 counter.
                // Sign-negative or ambiguous GET_INT output is not positive.
                return read_exact_story_stat(g_story_robbed,kStatBaseRobbed,h,false,robbed) &&
                       robbed>0 && robbed<=0x7fffffffull;
            })) {
                emit_item("robberies", kStatIdGetInt, h);
            }
        }
    }

    size_t new_vehs = 0;
    {
        for (size_t i = 0; i < kVehicleHashCount; ++i) {
            const auto& vehicle=kVehicleHashes[i];
            const uint32_t h=vehicle.hash;
            // Do not attribute a positive OwnedNow row to a weak/held-back
            // compendium key. LastDrivenDate is int64 in game saves; GET_INT
            // writes just 4 bytes and cannot attest the full date. Actual
            // driver-seat observation and independent save evidence remain.
            if (!verified_owned_now_pair(h,vehicle.spec_hash)) continue;
            if (report_current_positive(g_reported_vehicles,h,do_resync,new_vehs,[&] {
                return exact_story_stat_says_true(g_story_owned_now,kStatBaseOwnedNow,vehicle.spec_hash);
            })) {
                emit_item("vehicles",kStatIdGetBool,h);
            }
        }
    }

    if (!g_logged_initial_stats_scan || new_gangs > 0 || new_robs > 0 || new_vehs > 0) {
        g_logged_initial_stats_scan = true;
        char msg[220];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: live stats scan synced gang_ops=%zu/%zu robberies=%zu/%zu vehicles=%zu/%zu",
            g_reported_gang_ops.size(),
            kGangOpHashCount,
            g_reported_robberies.size(),
            kRobberyHashCount,
            g_reported_vehicles.size(),
            kVehicleHashCount);
        log_info(msg);
    }
}

void scan_extended_progress(const Vec3& player_pos, uint64_t now_ms, uint64_t schedule_ms) {
    if (!g_api) return;
    init_stat_targets();
    if (g_stat.t_bool == 0ULL && g_stat.t_int == 0ULL) return;

    const bool do_resync = schedule_ms >= g_last_ext_resync_ms && (schedule_ms - g_last_ext_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_ext_resync_ms = schedule_ms;
    }

    auto emit_item = [&](const char* category, uint64_t native_id, uint32_t hash, int32_t completion_state = -1) {
        ProgressUpdateEvent ev{};
        ev.ts_ms = now_ms;
        ev.native_id = native_id;
        ev.source = "runtime_hook";
        ev.category = category;
        ev.item_hash = static_cast<uint64_t>(hash);
        ev.completion_state = completion_state;
        ev.pos = player_pos;
        ev.zone_hash = g_last_zone_hash;
        send_progress_locked(ev);
    };

    // 1. Gang Operation 4 Key Valuable slots (Safe, Crowex/Blanc&Giroux/Novak Watch, Custom Weapon/Vehicle)
    size_t gang_slots_active = 0;
    for (size_t i = 0; i < kGangOpHashCount; ++i) {
        const uint32_t owner = kGangOpHashes[i].hash;
        for (uint32_t slot : kGangSlotQuals) {
            uint64_t taken_val = 0;
            uint64_t item_val = 0;
            const bool has_taken = read_stat_raw(kStatBaseGangSlotTaken, slot, owner, true, taken_val);
            const bool has_item = read_stat_raw(kStatBaseGangSlotItem, slot, owner, false, item_val);
            const bool taken = has_taken && ((taken_val & 0xFFFFFFFFULL) != 0ULL);
            const uint32_t item_hash = has_item ? static_cast<uint32_t>(item_val & 0xFFFFFFFFULL) : 0u;
            if (!taken && item_hash == 0u) continue;
            ++gang_slots_active;
            const uint64_t map_key = (static_cast<uint64_t>(owner) << 32) | static_cast<uint64_t>(slot);
            const uint64_t state_val = (static_cast<uint64_t>(taken ? 1u : 0u) << 32) | static_cast<uint64_t>(item_hash);
            auto it = g_reported_gang_slots.find(map_key);
            if (it == g_reported_gang_slots.end() || it->second != state_val || do_resync) {
                g_reported_gang_slots[map_key] = state_val;
                char buf[220];
                std::snprintf(
                    buf,
                    sizeof(buf),
                    "{\"type\":\"gang_slot_update\",\"ts\":%llu,\"owner_hash\":\"0x%08X\",\"slot\":\"0x%08X\",\"item_hash\":\"0x%08X\",\"taken\":%s}",
                    static_cast<unsigned long long>(now_ms),
                    owner,
                    slot,
                    item_hash,
                    taken ? "true" : "false");
                send_raw_json_locked(buf);
            }
        }
    }
    finalize_stat_layout(kStatBaseGangSlotTaken);
    finalize_stat_layout(kStatBaseGangSlotItem);

    // 2. Exact individual stunt completion, not discovery or challenge-only bit.
    size_t new_stunts = 0;
    scan_story_completion(g_story_stunts,g_reported_stunts,kStatBaseCompletionState,
                          kStuntHashes,kStuntHashCount,CompletionValue::Stunt,do_resync,new_stunts,
                          [&](uint32_t h,uint64_t v){emit_item("stunts",kStatIdGetInt,h,static_cast<int32_t>(v));});

    // 3. Exact made-basket stat. Never send these as generic discovery/collection.
    size_t new_hoops = 0;
    scan_story_completion(g_story_hoops,g_reported_hoops,kStatBaseHoopScored,
                          kHoopScoreHashes,sizeof kHoopScoreHashes / sizeof *kHoopScoreHashes,
                          CompletionValue::Boolean,do_resync,new_hoops,[&](uint32_t h,uint64_t){
        char b[220];
        std::snprintf(b,sizeof b,
            "{\"type\":\"hoop_score_update\",\"ts\":%llu,\"owner_hash\":\"0x%08X\",\"qualifier\":\"0x%08X\",\"scored\":true,\"native_id\":\"0x%016llX\"}",
            static_cast<unsigned long long>(now_ms),kStatOwnerStory000,h,
            static_cast<unsigned long long>(kStatIdGetBool));
        send_raw_json_locked(b);
    });

    // 4. Per-character meditation flags; location completion may require
    // both game row identities (receiver handles that with verified save scope).
    size_t new_meditations = 0;
    scan_story_completion(g_story_meditations,g_reported_meditations,kStatBaseMeditation,
                          kMeditationHashes,kMeditationHashCount,CompletionValue::Boolean,do_resync,new_meditations,
                          [&](uint32_t h,uint64_t){emit_item("meditations",kStatIdGetBool,h);});

    // 4b. Race challenges count only bronze/silver/gold (2/3/4).
    size_t new_trials = 0;
    scan_story_completion(g_story_trials,g_reported_race_trials,kStatBaseHighestMedal,
                          kRaceTrialHashes,sizeof kRaceTrialHashes / sizeof *kRaceTrialHashes,
                          CompletionValue::Medal,do_resync,new_trials,
                          [&](uint32_t h,uint64_t){emit_item("raceTrials",kStatIdGetInt,h);});
    // 5. Named Regions Visited (52)
    size_t new_regions = 0;
    if (g_stat.t_bool != 0ULL) {
        for (size_t i = 0; i < kRegionHashCount; ++i) {
            const auto& reg = kRegionHashes[i];
            if (!report_current_positive(g_reported_regions, reg.hash, do_resync, new_regions, [&] {
                return exact_story_stat_says_true(g_story_regions,kStatBaseRegionVisited,reg.hash);
            })) continue;
            std::string json = "{\"type\":\"region_update\",\"ts\":" + std::to_string(now_ms) +
                               ",\"slug\":\"" + json_escape(reg.slug) +
                               "\",\"name\":\"" + json_escape(reg.name) + "\"}";
            send_raw_json_locked(json);
        }
    }

    // 6. Live 100% Checklist Counters (activities, robberies, vaults, optional tasks, vehicles, weapons, animals, categories)
    std::string counts_json;
    bool counts_changed = false;
    auto push_count = [&](const std::string& key, int32_t cur) {
        if (cur < 0) return;
        auto it = g_last_checklist_counts.find(key);
        if (it == g_last_checklist_counts.end() || it->second != cur || do_resync) {
            if (it == g_last_checklist_counts.end() || it->second != cur) counts_changed = true;
            g_last_checklist_counts[key] = cur;
            if (!counts_json.empty()) counts_json += ',';
            counts_json += "\"" + json_escape(key) + "\":" + std::to_string(cur);
        }
    };
    if (g_stat.t_int != 0ULL) {
        for (size_t i = 0; i < kChecklistStatSpecCount; ++i) {
            const auto& sp = kChecklistStatSpecs[i];
            // This base has mixed saved types, and the legacy packed
            // qualifier path can read aggregate 7 for every category.
            // Keep the exact saved checklist authoritative until per-row
            // live types and context are independently verified.
            if (sp.base==0xA1A4B648u) continue;
            uint64_t val = 0;
            if (read_stat_raw(sp.base, sp.qual, sp.owner, false, val)) {
                push_count(sp.key, static_cast<int32_t>(val & 0xFFFFFFFFULL));
            }
        }
        for (size_t i = 0; i < kChecklistStatSpecCount; ++i) {
            if (kChecklistStatSpecs[i].base!=0xA1A4B648u)
                finalize_stat_layout(kChecklistStatSpecs[i].base);
        }
        // The eight challenge_* counters are intentionally save-only;
        // never replace them with a repeated aggregate or renamed ch_*.
    }
    for (const auto& cw : g_category_watches) {
        if (cw.initialized && cw.last_count > 0) {
            push_count(std::string("cat_") + cw.subcat, cw.last_count);
        }
    }
    if ((counts_changed || do_resync) && !counts_json.empty()) {
        std::string payload = "{\"type\":\"checklist_update\",\"ts\":" + std::to_string(now_ms) +
                              ",\"counts\":{" + counts_json + "}}";
        send_raw_json_locked(payload);
    }

    if (!g_logged_initial_ext_scan || new_stunts > 0 || new_meditations > 0 || new_regions > 0) {
        g_logged_initial_ext_scan = true;
        char msg[240];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: extended stats stunts=%zu/%zu meditations=%zu/%zu regions=%zu/%zu gang_slots=%zu",
            g_reported_stunts.size(),
            kStuntHashCount,
            g_reported_meditations.size(),
            kMeditationHashCount,
            g_reported_regions.size(),
            kRegionHashCount,
            gang_slots_active);
        log_info(msg);
    }
}

void scan_category_deltas() {
    if (!g_api) return;
    const uint64_t h_eng = shvi_engine_hash("_COLLECTABLE_CATEGORY_GET_NUM_FOUND");
    const uint64_t target = host_has_native(h_eng)
        ? h_eng
        : (host_has_native(kCollectableCategoryGetNumFound) ? kCollectableCategoryGetNumFound : 0ULL);
    if (target != 0ULL) {
        for (auto& cw : g_category_watches) {
            g_api->native_init(target);
            g_api->native_push64(static_cast<uint64_t>(cw.hash));
            g_api->native_push64(0ULL);
            const uint64_t* ret = g_api->native_call();
            const int32_t cur = ret ? static_cast<int32_t>((*ret) & 0xFFFFFFFFULL) : 0;
            // Only publish counters via checklist_update. A synthetic item hash
            // made from a category and a count does not represent a pickup.
            if (ret && cur >= 0) { cw.initialized = true; cw.last_count = cur; }
        }
    }
}

#if defined(_WIN32)
bool safe_query_looting_target_pod(
    const shvi_api* api,
    uint64_t native_hash,
    uint64_t ped_lo,
    uint64_t ped_hi,
    uint64_t* out_lo,
    uint64_t* out_hi) noexcept {
    __try {
        api->native_init(native_hash);
        api->native_push64(ped_lo);
        api->native_push64(ped_hi);
        const uint64_t* r = api->native_call();
        if (r) {
            *out_lo = r[0];
            *out_hi = r[1];
            return true;
        }
        *out_lo = 0ULL;
        *out_hi = 0ULL;
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_lo = 0ULL;
        *out_hi = 0ULL;
        return false;
    }
}

enum class LootQuery { Ok, Unavailable, Fault };
LootQuery safe_query_entity_fully_looted_pod(
    const shvi_api* api,
    uint64_t native_hash,
    uint64_t ent_lo,
    uint64_t ent_hi,
    bool* out_looted) noexcept {
    __try {
        api->native_init(native_hash);
        api->native_push64(ent_lo);
        api->native_push64(ent_hi);
        const uint64_t* r = api->native_call();
        *out_looted = (r && (r[0] & 0xFFULL) != 0ULL);
        return r ? LootQuery::Ok : LootQuery::Unavailable;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_looted = false;
        return LootQuery::Fault;
    }
}

uint32_t loot_object_model(const shvi_api* api, const shvi_entity_ref& object) noexcept {
    __try {
        const auto hash = shvi_engine_hash("GET_ENTITY_MODEL");
        if (!host_has_native(hash)) return 0;
        api->native_init(hash);
        api->native_push64(object.lo);
        api->native_push64(object.hi);
        const auto* result = api->native_call();
        return result ? static_cast<uint32_t>(result[0]) : 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return 0;
    }
}

LootQuery safe_query_entity_coords_pod(
    const shvi_api* api,
    uint64_t native_hash,
    uint64_t ent_lo,
    uint64_t ent_hi,
    float* out_x,
    float* out_y,
    float* out_z,
    bool alive = true) noexcept {
    __try {
        api->native_init(native_hash);
        api->native_push64(ent_lo);
        api->native_push64(ent_hi);
        api->native_push64(alive ? 1ULL : 0ULL);
        api->native_push64(0ULL); // realCoords, previously zero-filled by the host
        const uint64_t* r = api->native_call();
        if (!r) return LootQuery::Unavailable;
        const Vec3 p = unpack_vec3_slots(r);
        if (!std::isfinite(p.x) || !std::isfinite(p.y) || !std::isfinite(p.z)) return LootQuery::Unavailable;
        *out_x = p.x;
        *out_y = p.y;
        *out_z = p.z;
        return LootQuery::Ok;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return LootQuery::Fault;
    }
}

bool safe_query_bool_noarg_pod(const shvi_api* api, uint64_t native_hash, bool* out_val) noexcept {
    __try {
        api->native_init(native_hash);
        const uint64_t* r = api->native_call();
        if (!r) return false;
        *out_val = (r[0] & 0xFFULL) != 0ULL;
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_val = false;
        return false;
    }
}
#endif

bool query_hud_hidden_state() {
#if defined(_WIN32)
    if (!g_api) return false;
    auto check = [](const char* name) -> bool {
        const uint64_t h = shvi_engine_hash(name);
        if (!host_has_native(h)) return false;
        bool val = false;
        return safe_query_bool_noarg_pod(g_api, h, &val) && val;
    };
    bool gameplay = false;
    const auto camera = shvi_engine_hash("IS_GAMEPLAY_CAM_RENDERING");
    const bool valid = host_has_native(camera) && safe_query_bool_noarg_pod(g_api, camera, &gameplay);
    const bool cinematic = check("IS_SCREEN_FADED_OUT") ||
           check("IS_CINEMATIC_CAM_RENDERING") ||
           check("IS_CINEMATIC_IDLE_CAM_RENDERING");
    return g_minimap_visibility.hidden(cinematic, valid, gameplay);
#else
    return false;
#endif
}

void scan_nearby_loot_objects(const Vec3& player_pos, uint64_t now_ms, uint64_t schedule_ms) {
#if defined(_WIN32)
    if (!g_api || schedule_ms < g_obj_retry_after_ms) return;
    if (!SHVI_API_HAS(g_api, world_get_all) || !g_api->world_get_all) return;

    const uint64_t h_full_eng = shvi_engine_hash("_IS_ENTITY_FULLY_LOOTED");
    const uint64_t t_full = host_has_native(h_full_eng)
        ? h_full_eng
        : (host_has_native(kIsEntityFullyLooted) ? kIsEntityFullyLooted : 0ULL);
    const uint64_t h_coords_eng = shvi_engine_hash("GET_ENTITY_COORDS");
    const uint64_t t_coords = host_has_native(h_coords_eng)
        ? h_coords_eng
        : (host_has_native(natives1021::kGetEntityCoords) ? natives1021::kGetEntityCoords : 0ULL);
    if (t_full == 0ULL || t_coords == 0ULL) return;

    struct Probe {
        uint64_t key, hi, ts, cadence;
        Vec3 pos;
        uint32_t model;
        bool looted;
    };
    static std::vector<Probe> sweep;
    static std::vector<shvi_entity_ref> objs;
    if (g_obj_scan_cursor == 0) {
        sweep.clear(); // also discard an interrupted sweep
        if (g_last_obj_loot_scan_ms != 0 && (schedule_ms - g_last_obj_loot_scan_ms) < 1200ULL) return;
        g_last_obj_loot_scan_ms = schedule_ms;
        if (objs.size() < 2048) objs.resize(2048);
        std::erase_if(g_obj_faults, [schedule_ms](const auto& fault) { return fault.second <= schedule_ms; });
        auto enumerate = [&]() {
            const auto capacity = static_cast<int>(objs.size());
            if (!g_nearby_objects) {
                log_info("auto_tracker: nearby object scan requires updated bundled ScriptHookVI; direct loot tracking remains active");
                g_obj_retry_after_ms = UINT64_MAX;
                return SHVI_E_UNSUPPORTED;
            }
            const int count = g_nearby_objects(player_pos.x, player_pos.y, player_pos.z, objs.data(), capacity);
            if (count == SHVI_E_UNSUPPORTED) {
                log_info("auto_tracker: nearby object scan unsupported on this game build; direct loot tracking remains active");
                g_obj_retry_after_ms = UINT64_MAX;
            }
            return count;
        };
        int n = enumerate();
        if (n < 0) return;
        constexpr int maxRefs = static_cast<int>(NearbyLootObjectTracker::kMaxTracked);
        if (n > static_cast<int>(objs.size()) && objs.size() < maxRefs) {
            objs.resize(maxRefs);
            n = enumerate();
            if (n < 0) return;
        }
        // WorldGetAll returns total live count even when the tail did not fit.
        // An omitted negative could otherwise turn a disputed box into a hit.
        if (n > static_cast<int>(objs.size())) return;
        g_obj_scan_count = n;
        g_obj_sweep_nearby = 0;
        g_obj_sweep_unlooted = 0;
        g_obj_sweep_looted = 0;
        g_log_loot_sweep = g_loot_diagnostics && (!g_last_obj_scan_log_ms || schedule_ms - g_last_obj_scan_log_ms >= 3000);
        g_logged_loot_candidates = 0;
        g_missing_loot_refs = 0;
        if (g_log_loot_sweep) {
            char msg[144];
            std::snprintf(msg, sizeof(msg), "auto_tracker: loot probe player=(%.2f,%.2f,%.2f) candidates=%d",
                          player_pos.x, player_pos.y, player_pos.z, g_obj_scan_count);
            log_info(msg);
        }
    }

    constexpr size_t kObjectsPerTick = 256;
    const size_t total = static_cast<size_t>((g_obj_scan_count > 0) ? g_obj_scan_count : 0);
    const size_t end = ((g_obj_scan_cursor + kObjectsPerTick) < total) ? (g_obj_scan_cursor + kObjectsPerTick) : total;

    for (size_t i = g_obj_scan_cursor; i < end; ++i) {
        if (objs[i].lo == 0ULL && objs[i].hi == 0ULL) {
            ++g_missing_loot_refs;
            continue;
        }
        Vec3 opos{};
        auto readNearby = [&](bool alive) {
            return safe_query_entity_coords_pod(g_api, t_coords, objs[i].lo, objs[i].hi,
                                                &opos.x, &opos.y, &opos.z, alive) == LootQuery::Ok &&
                   std::fabs(opos.x - player_pos.x) <= 18.0f &&
                   std::fabs(opos.y - player_pos.y) <= 18.0f &&
                   std::fabs(opos.z - player_pos.z) <= 8.0f;
        };
        const bool aliveCoords = readNearby(true);
        if (!aliveCoords && !readNearby(false)) continue;
        const uint64_t key = objs[i].lo ^ (objs[i].hi * 0x9E3779B97F4A7C15ULL);
        if (g_obj_faults.contains(key)) continue;
        bool is_looted = false;
        const auto query = safe_query_entity_fully_looted_pod(g_api, t_full, objs[i].lo, objs[i].hi, &is_looted);
        if (query == LootQuery::Unavailable) continue;
        if (query == LootQuery::Fault) {
            g_obj_faults[key] = schedule_ms + 60000;
            if (g_obj_faults.size() >= 4) {
                g_obj_retry_after_ms = schedule_ms + 10000;
                g_obj_scan_cursor = 0;
                log_info("auto_tracker: object scan paused for 10s after repeated loot query exceptions");
                return;
            }
            log_info("auto_tracker: skipping faulting loot object for 60s");
            continue;
        }
        ++g_obj_sweep_nearby;
        if (is_looted) ++g_obj_sweep_looted; else ++g_obj_sweep_unlooted;
        const uint32_t model = loot_object_model(g_api, objs[i]);
        if (g_log_loot_sweep && g_logged_loot_candidates < 20 &&
            std::hypot(opos.x-player_pos.x, opos.y-player_pos.y) <= 8.0f) {
            ++g_logged_loot_candidates;
            char msg[160];
            std::snprintf(msg, sizeof(msg), "auto_tracker: loot probe model=%08X pos=(%.2f,%.2f,%.2f) fully_looted=%d alive_coords=%d",
                          model, opos.x, opos.y, opos.z, is_looted, aliveCoords);
            log_info(msg);
        }
        // An unavailable identity must not consume the first valid report.
        if (model) sweep.push_back({key, objs[i].hi, now_ms, schedule_ms, opos, model, is_looted});
    }
    g_obj_scan_cursor = (end >= total) ? 0 : end;
    if (g_obj_scan_cursor != 0) return;
    // Include negative evidence from the whole enumeration, independent of
    // entity order or the 256-object tick boundary. Never send a negative alone.
    struct NegativeGroup {
        std::vector<Vec3> positions;
        float minX{}, maxX{}, minY{}, maxY{};
        void add(const Vec3& p) {
            if (positions.empty()) {
                minX=maxX=p.x;
                minY=maxY=p.y;
            } else {
                minX=(std::min)(minX,p.x); maxX=(std::max)(maxX,p.x);
                minY=(std::min)(minY,p.y); maxY=(std::max)(maxY,p.y);
            }
            positions.push_back(p);
        }
        double axisGap(const Vec3& p) const {
            return (std::max)({minX-p.x,p.x-maxX,minY-p.y,p.y-maxY,0.f});
        }
    };
    std::unordered_map<uint32_t,NegativeGroup> negativesByModel;
    for (const auto& p : sweep) if (p.looted) negativesByModel.try_emplace(p.model);
    for (const auto& p : sweep) if (!p.looted) {
        const auto group = negativesByModel.find(p.model);
        if (group != negativesByModel.end()) group->second.add(p.pos);
    }
    for (auto& [model,group] : negativesByModel) {
        auto& positions = group.positions;
        if (positions.size() < 32) continue;
        // Collapse exact repetitions once, never merge adjacent floors or sites.
        std::sort(positions.begin(),positions.end(),[](const Vec3& a,const Vec3& b){
            return std::tie(a.x,a.y,a.z)<std::tie(b.x,b.y,b.z);
        });
        positions.erase(std::unique(positions.begin(),positions.end(),[](const Vec3& a,const Vec3& b){
            return a.x==b.x && a.y==b.y && a.z==b.z;
        }),positions.end());
    }
    const std::vector<Vec3> none;
    for (const auto& probe : sweep) {
        LootCompletionEvent ev{};
        const auto* group = probe.looted ? &negativesByModel.at(probe.model) : nullptr;
        const LootObserveKind kind = g_nearby_loot_objects.observe_ex(
            probe.cadence, probe.key, probe.pos, probe.looted, ev, probe.model, probe.hi,
            group ? group->positions : none, group ? group->axisGap(probe.pos) : 0);
        if (kind != LootObserveKind::None) {
            const bool isPreLooted = (kind == LootObserveKind::PreLooted);
            const char* actionName = isPreLooted ? "object_already_looted" : "object_looted";
            const uint32_t model = probe.model;
            const double matchRadius = isPreLooted ? 4.0 : 12.0;
            std::string negatives;
            for (const auto& pos : ev.not_looted) {
                char xyz[96];
                std::snprintf(xyz, sizeof(xyz), "[%.4f,%.4f,%.4f]", pos.x, pos.y, pos.z);
                negatives += negatives.empty() ? ",\"not_looted\":[" : ",";
                negatives += xyz;
            }
            if (!negatives.empty()) negatives += "]";
            char buf[512];
            const float px = sanitize_float(ev.pos.x);
            const float py = sanitize_float(ev.pos.y);
            const float pz = sanitize_float(ev.pos.z);
            std::snprintf(
                buf,
                sizeof(buf),
                "{\"type\":\"live_action_pickup\",\"ts\":%llu,\"action\":\"%s\","
                "\"subcats\":[%s],\"model\":%u,"
                "\"x\":%.4f,\"y\":%.4f,\"z\":%.4f,\"radius\":%.1f,\"count\":0,\"retry\":%s",
                static_cast<unsigned long long>(probe.ts),
                actionName,
                loot_scan_categories(model),
                static_cast<unsigned>(model),
                static_cast<double>(px),
                static_cast<double>(py),
                static_cast<double>(pz),
                matchRadius, kind == LootObserveKind::TransitionRetry ? "true" : "false");
            send_raw_json_locked(buf + negatives + "}");
            if (kind == LootObserveKind::TransitionRetry) continue;
            char logbuf[176];
            std::snprintf(
                logbuf,
                sizeof(logbuf),
                isPreLooted
                    ? "auto_tracker: object_already_looted at (%.1f, %.1f, %.1f)"
                    : "auto_tracker: object_looted transition at (%.1f, %.1f, %.1f)",
                static_cast<double>(px),
                static_cast<double>(py),
                static_cast<double>(pz));
            log_info(logbuf);
        }
    }

    if (g_obj_scan_cursor == 0) {
        g_nearby_loot_objects.prune(schedule_ms);
        if (g_log_loot_sweep || !g_last_obj_scan_log_ms || schedule_ms - g_last_obj_scan_log_ms >= 30000) {
            g_last_obj_scan_log_ms = schedule_ms;
            char msg[192];
            std::snprintf(
                msg,
                sizeof(msg),
                "auto_tracker: object_pool_scan mode=%s total=%d nearby=%d unlooted=%d looted=%d missing_refs=%d",
                g_nearby_objects ? "local" : "all", g_obj_scan_count, g_obj_sweep_nearby,
                g_obj_sweep_unlooted, g_obj_sweep_looted, g_missing_loot_refs);
            log_info(msg);
        }
    }
#else
    (void)player_pos;
    (void)schedule_ms; (void)now_ms;
#endif
}

void scan_looting_entity(const EntityRef& ped, const Vec3& player_pos, uint64_t now_ms) {
#if defined(_WIN32)
    if (!g_api || g_loot_hook_disabled || !ped.is_valid()) return;

    const uint64_t h_loot_eng = shvi_engine_hash("GET_LOOTING_PICKUP_TARGET_ENTITY");
    const uint64_t t_loot = host_has_native(h_loot_eng) ? h_loot_eng : 0ULL;
    if (t_loot == 0ULL) return;

    const uint64_t h_full_eng = shvi_engine_hash("_IS_ENTITY_FULLY_LOOTED");
    const uint64_t t_full = host_has_native(h_full_eng)
        ? h_full_eng
        : (host_has_native(kIsEntityFullyLooted) ? kIsEntityFullyLooted : 0ULL);

    const uint64_t h_coords_eng = shvi_engine_hash("GET_ENTITY_COORDS");
    const uint64_t t_coords = host_has_native(h_coords_eng)
        ? h_coords_eng
        : (host_has_native(natives1021::kGetEntityCoords) ? natives1021::kGetEntityCoords : 0ULL);
    if (t_coords == 0ULL) return;

    uint64_t ent_lo = 0ULL;
    uint64_t ent_hi = 0ULL;
    if (!safe_query_looting_target_pod(g_api, t_loot, ped.lo, ped.hi, &ent_lo, &ent_hi)) {
        g_loot_hook_disabled = true;
        log_info("auto_tracker: GET_LOOTING_PICKUP_TARGET_ENTITY raised SEH exception; disabling loot hook safely");
        return;
    }

    const EntityRef target{ent_lo, ent_hi};
    const bool valid_ent = target.is_valid() && (target != ped);
    Vec3 target_pos{};
    uint32_t target_model = 0;
    bool is_looted = false;

    if (valid_ent) {
        const auto coords = safe_query_entity_coords_pod(g_api, t_coords, target.lo, target.hi,
                                                         &target_pos.x, &target_pos.y, &target_pos.z);
        if (coords != LootQuery::Ok) {
            // A despawn/streaming gap is not a host exception. Forget the incomplete
            // interaction so an old handle cannot become evidence on a later tick.
            LootCompletionEvent ignored{};
            g_loot_tracker.update(now_ms, player_pos, false, 0, 0, {}, false, false, ignored);
            if (coords == LootQuery::Fault) {
                g_loot_hook_disabled = true;
                log_info("auto_tracker: GET_ENTITY_COORDS on loot target raised SEH exception; disabling loot hook");
            }
            return;
        }
        target_model = loot_object_model(g_api, shvi_entity_ref{target.lo, target.hi});
        if (t_full != 0ULL) {
            const auto query = safe_query_entity_fully_looted_pod(g_api, t_full, target.lo, target.hi, &is_looted);
            if (query == LootQuery::Unavailable) return;
            if (query == LootQuery::Fault) {
                g_loot_hook_disabled = true;
                log_info("auto_tracker: _IS_ENTITY_FULLY_LOOTED raised SEH exception; disabling loot hook");
                return;
            }
        }
    }

    bool prev_is_looted = false;
    uint32_t prev_model = 0;
    if (g_loot_tracker.has_active() && t_full != 0ULL &&
        (!valid_ent || target.lo != g_loot_tracker.active_lo() || target.hi != g_loot_tracker.active_hi())) {
        // Positive state from a stale or moved reference cannot credit the old
        // location. On handoff require fresh XYZ and the same known object model.
        const shvi_entity_ref previous{g_loot_tracker.active_lo(),g_loot_tracker.active_hi()};
        if (safe_query_entity_fully_looted_pod(g_api,t_full,previous.lo,previous.hi,&prev_is_looted)==LootQuery::Ok && prev_is_looted) {
            Vec3 fresh{};
            prev_model = loot_object_model(g_api,previous);
            prev_is_looted = prev_model &&
                safe_query_entity_coords_pod(g_api,t_coords,previous.lo,previous.hi,&fresh.x,&fresh.y,&fresh.z)==LootQuery::Ok &&
                g_loot_tracker.revalidate_active_identity(fresh,prev_model);
        } else prev_is_looted = false;
    }

    LootCompletionEvent ev{};
    if (g_loot_tracker.update(
            now_ms,
            player_pos,
            valid_ent,
            target.lo,
            target.hi,
            target_pos,
            t_full != 0ULL,
            is_looted && target_model != 0,
            ev,
            prev_is_looted,
            target_model)) {
        if (!ev.confirmed) return;
        // Publish the model from the same observation as the positive state + XYZ.
        const uint32_t model = valid_ent && ev.lo == target.lo && ev.hi == target.hi ? target_model : prev_model;
        if (!model) return;
        char buf[512];
        const float px = sanitize_float(ev.pos.x);
        const float py = sanitize_float(ev.pos.y);
        const float pz = sanitize_float(ev.pos.z);
        std::snprintf(
            buf,
            sizeof(buf),
            "{\"type\":\"live_action_pickup\",\"ts\":%llu,\"action\":\"object_looted\","
            "\"subcats\":[%s],\"model\":%u,"
            "\"x\":%.4f,\"y\":%.4f,\"z\":%.4f,\"radius\":12.0,\"count\":0}",
            static_cast<unsigned long long>(now_ms),
            loot_scan_categories(model), static_cast<unsigned>(model),
            static_cast<double>(px),
            static_cast<double>(py),
            static_cast<double>(pz));
        send_raw_json_locked(buf);
        char logbuf[160];
        std::snprintf(
            logbuf,
            sizeof(logbuf),
            "auto_tracker: loot_entity completed at (%.1f, %.1f, %.1f)",
            static_cast<double>(px),
            static_cast<double>(py),
            static_cast<double>(pz));
        log_info(logbuf);
    }
#else
    (void)ped;
    (void)player_pos;
    (void)now_ms;
#endif
}

uint64_t tracker_monotonic_ms() noexcept {
    return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count());
}

void reset_plugin_state() {
    g_last_pos = {};
    g_has_last_pos = false;
    g_last_zone_hash = 0;
    g_player_pos_ms.store(0, std::memory_order_release);
    g_collectible_scan = {};
    g_reported_weapons.clear();
    g_reported_gang_ops.clear();
    g_reported_robberies.clear();
    g_reported_vehicles.clear();
    g_reported_stunts.clear();
    g_reported_meditations.clear();
    g_reported_hoops.clear();
    g_reported_race_trials.clear();
    g_story_stunts={}; g_story_meditations={}; g_story_hoops={}; g_story_trials={};
    g_story_robbed={}; g_story_owned_now={}; g_story_regions={};
    g_reported_regions.clear();
    g_reported_gang_slots.clear();
    g_last_checklist_counts.clear();
    g_logged_initial_scan = false;
    g_logged_initial_weapon_scan = false;
    g_logged_initial_stats_scan = false;
    g_logged_initial_ext_scan = false;
    g_stat = {};
    g_layout_n = 0;
    g_waypoint = {};
    g_pending_waypoint = {};
    g_pending_waypoint_since_ms = 0;
    g_pending_blips_since_ms = 0;
    g_native_blips = {};
    g_pending_blips_dirty = false;
    g_pending_blips_clear = false;
    g_pending_blips_scale = 1.0f;
    g_pending_blips.clear();
    // Stagger resync epochs so 100% saves never burst all categories on the same tick
    const uint64_t now_ms = tracker_monotonic_ms();
    g_last_weapon_resync_ms = now_ms + 10000ULL;
    g_last_stats_resync_ms = now_ms + 20000ULL;
    g_last_ext_resync_ms = now_ms + 15000ULL;
    g_loot_tracker.reset();
    g_loot_hook_disabled = false;
    g_nearby_loot_objects.clear();
    g_last_obj_loot_scan_ms = 0;
    g_last_obj_scan_log_ms = 0;
    g_obj_retry_after_ms = 0;
    g_obj_faults.clear();
    g_obj_scan_cursor = 0;
    g_obj_scan_count = 0;
    g_obj_sweep_nearby = 0;
    g_obj_sweep_unlooted = 0;
    g_obj_sweep_looted = 0;
    g_minimap_visibility = {};
    g_hud_hidden.store(false, std::memory_order_release);
    g_detect_map_last_timer = 0;
    g_detect_map_last_advance_ms = 0;
    g_detect_map_timer_init = false;
    g_cadence = TelemetryCadence(kTelemetryIntervalMs);
    g_last_collectible_scan_ms = 0;
    g_last_blip_prune_ms = 0;
    g_started_banner_logged = false;
    for (auto& cw : g_category_watches) {
        cw.initialized = false;
        cw.last_count = 0;
    }
}

void close_command_socket() noexcept {
#if defined(_WIN32)
    if (g_cmd_sock != INVALID_SOCKET) {
        closesocket(g_cmd_sock);
        g_cmd_sock = INVALID_SOCKET;
    }
    if (g_cmd_wsa_ready) {
        WSACleanup();
        g_cmd_wsa_ready = false;
    }
#endif
}

bool open_command_socket() noexcept {
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) return false;
#if defined(_WIN32)
    close_command_socket();
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
    g_cmd_wsa_ready = true;
    SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == INVALID_SOCKET) {
        close_command_socket();
        return false;
    }
    u_long nonblock = 1;
    if (ioctlsocket(s, FIONBIO, &nonblock) != 0) {
        closesocket(s); close_command_socket(); return false;
    }
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(kCommandUdpPort);
    if (bind(s, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)) != 0) {
        closesocket(s);
        close_command_socket();
        return false;
    }
    g_cmd_sock = s;
    return true;
#else
    return false;
#endif
}

[[maybe_unused]] uint32_t joaat_ascii(const char* s) noexcept {
    uint32_t h = 0;
    if (!s) return 0;
    for (const unsigned char* p = reinterpret_cast<const unsigned char*>(s); *p; ++p) {
        unsigned char c = *p;
        if (c >= 'A' && c <= 'Z') c = static_cast<unsigned char>(c + 32);
        h += c;
        h += (h << 10);
        h ^= (h >> 6);
    }
    h += (h << 3);
    h ^= (h >> 11);
    h += (h << 15);
    return h;
}

void clear_tracker_waypoint() {
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) return;
    const auto result = g_waypoint.clear(*g_api, !g_tick_only);
    char ackbuf[192];
    std::snprintf(ackbuf, sizeof(ackbuf),
        "{\"type\":\"waypoint_ack\",\"action\":\"clear\",\"ok\":%s,\"waypoint_active\":%s,\"blip\":0}",
        result.ok ? "true" : "false", result.active ? "true" : "false");
    send_raw_json_locked(ackbuf);
    log_info(result.ok ? "auto_tracker: GPS waypoint cleared"
                       : "auto_tracker: GPS clear unconfirmed or waypoint replaced");
}

void set_tracker_waypoint(float x, float y, float z) {
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) return;
    const auto result = g_waypoint.set(*g_api, {x, y, z}, !g_tick_only);
    if (result.ok && SHVI_API_HAS(g_api, notify) && g_api->notify) {
        g_api->notify("LootGoblin: GPS Waypoint set", 2500);
    }

    char logbuf[256];
    std::snprintf(logbuf, sizeof(logbuf),
        "auto_tracker: GPS single set (%.1f, %.1f, %.1f) bound=%d active=%d confirmed=%d coords=(%.1f, %.1f, %.1f)",
        x, y, z, result.bound, result.active, result.ok, result.coords.x, result.coords.y, result.coords.z);
    log_info(logbuf);

    char ackbuf[384];
    std::snprintf(ackbuf, sizeof(ackbuf),
        "{\"type\":\"waypoint_ack\",\"action\":\"set\",\"ok\":%s,\"waypoint_active\":%s,\"blip\":0,"
        "\"has_wp_native\":%s,\"has_blip_native\":false,\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}",
        result.ok ? "true" : "false", result.active ? "true" : "false", result.bound ? "true" : "false",
        x, y, z);
    send_raw_json_locked(ackbuf);
}

void process_pending_waypoint_cmd(uint64_t cadence_ms) {
    if (!g_api || g_native_lmb_readonly.load(std::memory_order_acquire)) return;
    if (g_pending_waypoint.kind == PendingWaypointCmd::Kind::None) {
        const auto target = g_waypoint.target();
        if (target && g_waypoint.observe(*g_api)) {
            char event[128];
            std::snprintf(event, sizeof(event), "{\"type\":\"waypoint_removed\",\"x\":%.3f,\"y\":%.3f}",
                          target->x, target->y);
            send_raw_json_locked(event);
            log_info("auto_tracker: GPS waypoint removed in game");
        }
        return;
    }
    // Expiration is unconditional, even when the owner finally becomes
    // ready after a long loading/focus gap.
    if (cadence_ms - g_pending_waypoint_since_ms >= kOwnerReadyTimeoutMs) {
        const auto cmd = g_pending_waypoint;
        g_pending_waypoint = {};
        char ack[256];
        if (cmd.kind == PendingWaypointCmd::Kind::Set) {
            std::snprintf(ack,sizeof(ack),
                "{\"type\":\"waypoint_ack\",\"action\":\"set\",\"ok\":false,\"error\":\"owner_not_ready\",\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}",
                cmd.x,cmd.y,cmd.z);
        } else {
            std::snprintf(ack,sizeof(ack),"{\"type\":\"waypoint_ack\",\"action\":\"clear\",\"ok\":false,\"error\":\"owner_not_ready\"}");
        }
        send_raw_json_locked(ack);
        return;
    }
    if (SHVI_API_HAS(g_api, script_owner_tick) && g_api->script_owner_tick &&
        g_api->script_owner_tick() != SHVI_OK) return;

    const PendingWaypointCmd cmd = g_pending_waypoint;
    g_pending_waypoint = {};
    if (cmd.kind == PendingWaypointCmd::Kind::Clear) {
        clear_tracker_waypoint();
    } else if (cmd.kind == PendingWaypointCmd::Kind::Set) {
        set_tracker_waypoint(cmd.x, cmd.y, cmd.z);
    }
}

void process_pending_overlay_blips(uint64_t cadence_ms) {
    if (!g_api || !g_pending_blips_dirty || g_native_lmb_readonly.load(std::memory_order_acquire)) return;
    if (cadence_ms - g_pending_blips_since_ms >= kOwnerReadyTimeoutMs) {
        g_pending_blips_dirty = false;
        g_pending_blips.clear();
        log_info("auto_tracker: overlay command expired (owner not ready)");
        return;
    }
    if (SHVI_API_HAS(g_api, script_owner_tick) && g_api->script_owner_tick &&
        g_api->script_owner_tick() != SHVI_OK) return;

    const bool do_clear = g_pending_blips_clear;
    const float scale = g_pending_blips_scale;
    const std::vector<OverlayBlipSpec> specs = g_pending_blips;
    g_pending_blips_dirty = false;
    g_pending_blips_clear = false;
    g_pending_blips.clear();

    const bool has_native = NativeBlipManager::has_spawn_native(*g_api);
    if (do_clear) {
        g_native_blips.clear_all(*g_api);
        log_info("auto_tracker: cleared native overlay blips");
    } else if (has_native) {
        const size_t n = g_native_blips.apply_desired(*g_api, specs, scale);
        char logbuf[128];
        std::snprintf(logbuf, sizeof(logbuf), "auto_tracker: synced %zu native overlay blips (scale=%.2f)", n, scale);
        log_info(logbuf);
    }

    char ackbuf[128];
    std::snprintf(ackbuf, sizeof(ackbuf),
        "{\"type\":\"overlay_blips_ack\",\"active\":%zu,\"bound\":%s}",
        g_native_blips.count(),
        has_native ? "true" : "false");
    send_raw_json_locked(ackbuf);
}

bool accept_command_datagram(std::string_view text, uint64_t cadence_ms) {
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) return false;
    NativeCommand cmd;
    if (!parse_native_command(text, cmd, NativeBlipManager::kMaxBlips)) return false;
    using Kind = NativeCommand::Kind;
    if (cmd.kind == Kind::ClearBlips || cmd.kind == Kind::SetBlips) {
        g_pending_blips_dirty = true;
        g_pending_blips_since_ms = cadence_ms;
        g_pending_blips_clear = cmd.kind == Kind::ClearBlips;
        g_pending_blips_scale = cmd.scale;
            g_pending_blips = std::move(cmd.blips);
    } else if (cmd.kind == Kind::ClearWaypoint) {
        if (cmd.targeted_clear && !g_pending_waypoint.matches_clear(cmd.x, cmd.y, g_waypoint.target())) return false;
        g_pending_waypoint = {PendingWaypointCmd::Kind::Clear, 0.0f, 0.0f, 20.0f, 0};
        g_pending_waypoint_since_ms = cadence_ms;
    } else if (cmd.kind == Kind::SetWaypoint) {
        g_pending_waypoint = {PendingWaypointCmd::Kind::Set, cmd.x, cmd.y, cmd.z, 0};
        g_pending_waypoint_since_ms = cadence_ms;
    }
    return true;
}

void poll_command_socket(uint64_t cadence_ms) {
#if defined(_WIN32)
    if (g_cmd_sock == INVALID_SOCKET) return;
    char buf[16384];
    for (int iter = 0; iter < 8; ++iter) {
        const int n = recv(g_cmd_sock, buf, static_cast<int>(sizeof(buf)), 0);
        if (n <= 0) break;
        accept_command_datagram(std::string_view(buf, static_cast<std::size_t>(n)), cadence_ms);
    }
#endif
}

void log_startup_banner_once() {
    if (g_started_banner_logged || !g_api) return;
    g_started_banner_logged = true;
    char banner[192];
    std::snprintf(
        banner,
        sizeof(banner),
        "auto_tracker: started on %s build %u -> UDP %s:%u (%zu pickup hooks configured)",
        (g_api->game_name ? g_api->game_name() : "unknown"),
        (g_api->game_build ? g_api->game_build() : 0u),
        UdpTelemetrySender::kDefaultHost,
        static_cast<unsigned>(UdpTelemetrySender::kDefaultPort),
        g_hooks.binding_count());
    log_info(banner);
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) {
        log_info("auto_tracker: LMB Native experimental read-only browser telemetry; native map, progress scans, GPS and blip commands disabled");
        return;
    }

    const uint64_t h_loot_eng = shvi_engine_hash("GET_LOOTING_PICKUP_TARGET_ENTITY");
    const bool has_loot_target = host_has_native(h_loot_eng);
    const uint64_t h_full_eng = shvi_engine_hash("_IS_ENTITY_FULLY_LOOTED");
    const bool has_fully_looted = host_has_native(h_full_eng) || host_has_native(kIsEntityFullyLooted);
    const uint64_t h_cat_eng = shvi_engine_hash("_COLLECTABLE_CATEGORY_GET_NUM_FOUND");
    const bool has_cat_count = host_has_native(h_cat_eng) || host_has_native(kCollectableCategoryGetNumFound);
    char diag[288];
    std::snprintf(
        diag,
        sizeof(diag),
        "auto_tracker: native probes loot_target=%s fully_looted=%s category_count=%s fade_out=%s cin_cam=%s",
        has_loot_target ? "yes" : "no",
        has_fully_looted ? "yes" : "no",
        has_cat_count ? "yes" : "no",
        host_has_native(shvi_engine_hash("IS_SCREEN_FADED_OUT")) ? "yes" : "no",
        host_has_native(shvi_engine_hash("IS_CINEMATIC_CAM_RENDERING")) ? "yes" : "no");
    log_info(diag);
}

void invalidate_player_sample(uint64_t ts) {
    g_player_pos_ms.store(0, std::memory_order_release);
    // Drop an unconfirmed interaction and the current object-sweep references
    // when the game cannot report the player. Keep confirmed duplicate guards.
    LootCompletionEvent ignored{};
    g_loot_tracker.update(ts, {}, false, 0, 0, {}, false, false, ignored);
    g_obj_scan_cursor = 0;
    g_obj_scan_count = 0;
}

// Exact supported SHVI ABI callbacks only. Never invoke raw memory readers,
// arbitrary pickup/stat/ownership hooks, native map or game commands here.
void tracker_step_native_lmb_readonly(uint64_t ts, uint64_t cadence_ms) {
    if (!g_api || !g_api->is_blocked || !SHVI_API_HAS(g_api,native_exists) || !g_api->native_exists ||
        !SHVI_API_HAS(g_api,script_owner_tick) || !g_api->script_owner_tick ||
        g_api->script_owner_tick() != SHVI_OK || !g_cadence.should_emit(cadence_ms)) return;
    // Do not fall back to PLAYER_PED_ID, which NativeDirect transforms and
    // whose hook compatibility was independently reported in VISE #535.
    const auto engine = shvi_engine_hash("GET_PLAYER_PED");
    const auto target = g_api->native_exists(engine) ? engine :
        g_api->native_exists(natives1021::kGetPlayerPed) ? natives1021::kGetPlayerPed : 0;
    if (!target) return;
    g_api->native_init(target);
    g_api->native_push64(0);
    const auto* ret = g_api->native_call();
    const EntityRef ped = ret ? EntityRef{ret[0],ret[1]} : EntityRef{};
    Vec3 pos{};
    if (!ped.is_valid() || !query_entity_coords(ped,pos)) return;
    TelemetrySample sample{};
    sample.ts_ms = ts; sample.pos = pos;
    sample.heading_rad = query_entity_heading_rad(ped);
    sample.in_vehicle = query_in_vehicle(ped);
    sample.runtime_profile=RuntimeProfile::LmbNative;
    sample.runtime_capabilities=RuntimePosition;
    // Map state, zones and native overlay coordinates are not verified.
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    g_udp.send_telemetry(sample);
}

void tracker_step_at(uint64_t ts, uint64_t cadence_ms) {
    if (!g_api || g_stopping.load(std::memory_order_relaxed)) return;
    log_startup_banner_once();

    if (g_api->is_blocked && g_api->is_blocked()) {
        if (!g_native_lmb_readonly.load(std::memory_order_acquire)) g_native_blips.clear_all(*g_api);
        g_stopping.store(true, std::memory_order_relaxed);
        log_info("auto_tracker: online guard latched, halting telemetry");
        return;
    }
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) {
        tracker_step_native_lmb_readonly(ts,cadence_ms);
        return;
    }

    const bool map_open_now = detect_map_open(cadence_ms);
    if (map_open_now) {
        invalidate_player_sample(ts);
        if (g_cadence.should_emit(cadence_ms)) {
            TelemetrySample sample{};
            sample.ts_ms = ts;
            {
                std::lock_guard<std::mutex> lock(g_udp_mutex);
                sample.pos = g_last_pos;
                sample.zone_hash = g_last_zone_hash;
                sample.map_open = true;
                if (g_has_last_pos) g_udp.send_telemetry(sample);
            }
            poll_command_socket(cadence_ms);
        }
        if (g_pending_waypoint.kind != PendingWaypointCmd::Kind::None) {
            process_pending_waypoint_cmd(cadence_ms);
        }
        if (g_pending_blips_dirty) {
            process_pending_overlay_blips(cadence_ms);
        }
        return;
    }
    if (g_cadence.should_emit(cadence_ms)) {
        const EntityRef ped = query_player_ped();
        Vec3 pos{};
        if (ped.is_valid() && query_entity_coords(ped, pos)) {
            TelemetrySample sample{};
            sample.ts_ms = ts;
            sample.pos = pos;
            sample.heading_rad = query_entity_heading_rad(ped);
            sample.in_vehicle = query_in_vehicle(ped);
            sample.map_open = false;
            sample.zone_hash = query_zone_hash(sample.pos);
            scan_driven_vehicle(*g_api, ped, sample, g_reported_vehicles, send_progress_locked);

            g_hud_hidden.store(query_hud_hidden_state(), std::memory_order_release);
            g_player_wx.store(sample.pos.x, std::memory_order_relaxed);
            g_player_wy.store(sample.pos.y, std::memory_order_relaxed);
            g_player_wz.store(sample.pos.z, std::memory_order_relaxed);

            {
                std::lock_guard<std::mutex> lock(g_udp_mutex);
                g_last_pos = sample.pos;
                g_has_last_pos = true;
                g_player_pos_ms.store(cadence_ms, std::memory_order_release);
                g_last_zone_hash = sample.zone_hash;
                g_udp.send_telemetry(sample);
            }

            scan_found_collectibles(sample.pos, ts, cadence_ms);
            if (g_last_collectible_scan_ms == 0 || (cadence_ms - g_last_collectible_scan_ms) >= kCollectibleScanIntervalMs) {
                g_last_collectible_scan_ms = cadence_ms;
                scan_found_weapons(ped, sample.pos, ts, cadence_ms);
                scan_found_stats(sample.pos, ts, cadence_ms);
                scan_extended_progress(sample.pos, ts, cadence_ms);
            }

            scan_category_deltas();
            scan_looting_entity(ped, sample.pos, ts);
            scan_nearby_loot_objects(sample.pos, ts, cadence_ms);
        } else {
            invalidate_player_sample(ts);
        }
        poll_command_socket(cadence_ms);
    }
    process_pending_waypoint_cmd(cadence_ms);
    process_pending_overlay_blips(cadence_ms);
    if (g_native_blips.count() > 0 && (g_last_blip_prune_ms == 0 || (cadence_ms - g_last_blip_prune_ms) >= 2000ULL)) {
        g_last_blip_prune_ms = cadence_ms;
        if (g_native_blips.prune_missing(*g_api)) {
            char ackbuf[128];
            std::snprintf(ackbuf, sizeof(ackbuf),
                "{\"type\":\"overlay_blips_ack\",\"active\":%zu,\"bound\":%s}",
                g_native_blips.count(),
                NativeBlipManager::has_spawn_native(*g_api) ? "true" : "false");
            send_raw_json_locked(ackbuf);
        }
    }
}

void tracker_step() {
    tracker_step_at(now_epoch_ms(), tracker_monotonic_ms());
}

void on_tick(void* /*user*/) {
    tracker_step();
}

void script_main(void* /*user*/) {
    while (!g_stopping.load(std::memory_order_relaxed)) {
        tracker_step();
        if (g_stopping.load(std::memory_order_relaxed)) break;
        g_api->script_wait(kTelemetryIntervalMs);
    }
    if (g_api && !g_native_lmb_readonly.load(std::memory_order_acquire)) {
        g_native_blips.clear_all(*g_api);
    }
}

void load_pickup_configs() {
    const std::string dir = get_plugin_directory();
#if defined(_WIN32)
    g_loot_diagnostics = !dir.empty() && GetFileAttributesA((dir + "loot_probe.on").c_str()) != INVALID_FILE_ATTRIBUTES;
#endif
    bool loaded = false;
    if (!dir.empty()) {
        if (g_hooks.load_json_file(dir + "pickup_natives.json")) loaded = true;
        if (g_hooks.load_ini_file(dir + "pickup_natives.ini")) loaded = true;
    }
    if (!loaded) {
        g_hooks.load_json_file("pickup_natives.json");
        g_hooks.load_ini_file("pickup_natives.ini");
    }
    // Always ensure the verified 1.0.2.1 COLLECTABLE pickup item native is registered.
    if (g_hooks.binding_count() == 0) {
        PickupNativeBinding def{};
        def.native_id = natives1021::kCollectableGetPickupItem;
        def.name = "COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM";
        def.category = "collectible";
        def.item_arg_index = -1;
        g_hooks.add_binding(def);
    }
}

void stop_map_cam_worker() noexcept {
    g_map_cam_stop.store(true, std::memory_order_release);
    if (g_map_cam_thread.joinable()) {
        g_map_cam_thread.join();
    }
    g_map_cam_supported.store(false, std::memory_order_release);
    g_map_cam_open.store(false, std::memory_order_release);
#if defined(_WIN32)
    if (g_map_cam_view) {
        lootgoblin_map::NativeMapSnapshot empty{};
        lootgoblin_map::write_shared_map_cam(g_map_cam_view, empty, 0, 0, 0);
        UnmapViewOfFile(g_map_cam_view);
        g_map_cam_view = nullptr;
    }
    if (g_map_cam_shm) {
        CloseHandle(g_map_cam_shm);
        g_map_cam_shm = nullptr;
    }
#endif
}

void start_map_cam_worker() {
    stop_map_cam_worker();
    if (g_native_lmb_readonly.load(std::memory_order_acquire)) return;
#if defined(_WIN32)
    g_map_cam_shm = CreateFileMappingW(
        INVALID_HANDLE_VALUE,
        nullptr,
        PAGE_READWRITE,
        0,
        static_cast<DWORD>(sizeof(lootgoblin_map::SharedMapCamBlock)),
        lootgoblin_map::kMapCamShmName);
    if (g_map_cam_shm) {
        g_map_cam_view = static_cast<lootgoblin_map::SharedMapCamBlock*>(
            MapViewOfFile(g_map_cam_shm, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(lootgoblin_map::SharedMapCamBlock)));
        if (g_map_cam_view) {
            std::memset(g_map_cam_view, 0, sizeof(lootgoblin_map::SharedMapCamBlock));
        }
    }
    g_map_cam_stop.store(false, std::memory_order_release);
    const uint32_t buildNum = (g_api && SHVI_API_HAS(g_api, game_build) && g_api->game_build) ? g_api->game_build() : 0u;
    g_map_cam_thread = std::thread([buildNum]() {
        lootgoblin_map::NativeMapCamReader reader;
        if (!reader.init(buildNum)) {
            g_map_cam_supported.store(false, std::memory_order_release);
            return;
        }
        g_map_cam_supported.store(true, std::memory_order_release);
        char logbuf[160];
        std::snprintf(logbuf, sizeof(logbuf),
            "auto_tracker: 3D MapCam SHM reader ready (base=0x%llX, build=%u)",
            static_cast<unsigned long long>(reader.imageBase()), buildNum);
        log_info(logbuf);

        lootgoblin_map::MinimapCamReader mmReader;
        mmReader.init(reader.imageBase(), true);

        const uint32_t pid = static_cast<uint32_t>(GetCurrentProcessId());
        uint64_t cachedHwnd = 0;
        uint64_t lastHwndProbeMs = 0;
        while (!g_map_cam_stop.load(std::memory_order_relaxed)) {
            const uint64_t nowMs = tracker_monotonic_ms();
            if (cachedHwnd == 0 || !IsWindow(reinterpret_cast<HWND>(cachedHwnd)) || (nowMs - lastHwndProbeMs) >= 1500ULL) {
                cachedHwnd = lootgoblin_map::find_current_process_game_hwnd();
                lastHwndProbeMs = nowMs;
            }
            lootgoblin_map::NativeMapSnapshot snap{};
            reader.poll(snap);
            g_map_cam_open.store(snap.mapMgrOpen, std::memory_order_release);
            lootgoblin_map::MinimapSnapshot mmSnap{};
            if (!snap.mapMgrOpen && !g_hud_hidden.load(std::memory_order_acquire)) {
                const uint64_t posMs = g_player_pos_ms.load(std::memory_order_acquire);
                if (posMs != 0 && nowMs >= posMs && (nowMs - posMs) < 350ULL) {
                    mmReader.poll(
                        static_cast<double>(g_player_wx.load(std::memory_order_relaxed)),
                        static_cast<double>(g_player_wy.load(std::memory_order_relaxed)),
                        static_cast<double>(g_player_wz.load(std::memory_order_relaxed)),
                        mmSnap);
                }
            }
            if (g_map_cam_view) {
                const auto us = static_cast<uint64_t>(
                    std::chrono::duration_cast<std::chrono::microseconds>(
                        std::chrono::steady_clock::now().time_since_epoch()).count());
                lootgoblin_map::write_shared_map_cam(g_map_cam_view, snap, pid, cachedHwnd, us, &mmSnap);
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(snap.mapMgrOpen ? 4 : (mmSnap.active ? 16 : 65)));
        }
    });
#endif
}

}  // namespace

extern "C" {

// Optional bridge export: external native detour hosts (ViceHook / VODKA) can invoke
// this symbol whenever a watched 64-bit pickup native fires.
SHVI_PLUGIN_EXPORT int lootgoblin_notify_native_hook(
    uint64_t native_id,
    const uint64_t* args,
    uint32_t argc,
    const uint64_t* ret,
    uint32_t retc) {
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    if (g_native_lmb_readonly.load(std::memory_order_acquire) || g_stopping.load(std::memory_order_acquire) || !g_api || !g_has_last_pos) return 0;
    const auto sample_ms = g_player_pos_ms.load(std::memory_order_acquire);
    const auto now_ms = tracker_monotonic_ms();
    if (sample_ms == 0 || now_ms < sample_ms || now_ms - sample_ms >= 350) return 0;
    const bool emitted = g_hooks.on_native_invoked(
        native_id,
        args,
        argc,
        ret,
        retc,
        g_last_pos,
        g_last_zone_hash,
        now_epoch_ms(),
        g_udp);
    return emitted ? 1 : 0;
}

// Inspect only the bounded main image header; no arbitrary process scan or
// execution. NativeDirect converts the original PE and adds .nvi* sections.
static bool is_native_lmb_main_image() noexcept {
#if defined(_WIN32)
    const auto base = GetModuleHandleW(nullptr);
    if (!base) return false;
    std::array<uint8_t,65536> data{};
    SIZE_T got=0;
    if (!ReadProcessMemory(GetCurrentProcess(),base,data.data(),data.size(),&got) && got<4096) {
        got=0;
        if (!ReadProcessMemory(GetCurrentProcess(),base,data.data(),4096,&got)) return false;
    }
    return lootgoblin::is_native_lmb_pe(data.data(),static_cast<size_t>(got));
#else
    return false;
#endif
}

#if defined(_WIN32)
// The opt-in installer gives its ASI a distinct fixed name. Failure to
// identify that module or classify its main image must not fall through
// into the normal raw camera/command/collection route.
static bool native_lmb_own_module_name(bool& experimental) noexcept {
    HMODULE mod = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
          reinterpret_cast<LPCWSTR>(SHVI_THIS_MODULE), &mod)) return false;
    wchar_t path[32768]{};
    const DWORD n = GetModuleFileNameW(mod,path,static_cast<DWORD>(std::size(path)));
    if (!n || n >= std::size(path)) return false;
    const wchar_t* name = path;
    for (const wchar_t* i=path; *i; ++i) if (*i==L'\\' || *i==L'/') name=i+1;
    experimental = _wcsicmp(name,L"LootGoblinNativeLmbReadonly.asi")==0;
    return true;
}
#endif

SHVI_PLUGIN_EXPORT int shvi_plugin_load(const shvi_api* api) {
    if (!api || api->abi_major != SHVI_ABI_MAJOR ||
        api->size < offsetof(shvi_api, native_call) + sizeof(api->native_call)) {
        return SHVI_E_ABI_MISMATCH;
    }

    if (g_api || !api->native_init || !api->native_push64 || !api->native_call || !api->module_unregister) {
        return SHVI_E_INVALID_ARG;
    }
    const bool have_script = api->script_register && api->script_wait;
    const bool have_tick = SHVI_API_HAS(api, tick_register) && api->tick_register;
    if (!have_script && !have_tick) return SHVI_E_UNSUPPORTED;
    const bool nativeLmb = is_native_lmb_main_image();
#if defined(_WIN32)
    bool explicitExperimental = false;
    if (!native_lmb_own_module_name(explicitExperimental) || (explicitExperimental && !nativeLmb))
        return SHVI_E_UNSUPPORTED;
#endif
    // Actual VISE 1.1.0 SHVI compatibility provides these callbacks. Never
    // permit speculative native lookup or missing owner/online guard here.
    if (nativeLmb && (!api->is_blocked || !SHVI_API_HAS(api,native_exists) || !api->native_exists ||
        !SHVI_API_HAS(api,script_owner_tick) || !api->script_owner_tick)) return SHVI_E_UNSUPPORTED;
    g_native_lmb_readonly.store(nativeLmb,std::memory_order_release);
    g_api = api;
#if defined(_WIN32)
    HMODULE core = nullptr;
    g_nearby_objects = nullptr;
    if (!nativeLmb && SHVI_API_HAS(api, world_get_all) && api->world_get_all &&
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           reinterpret_cast<LPCWSTR>(api->world_get_all), &core)) {
        g_nearby_objects = reinterpret_cast<NearbyObjectsFn>(GetProcAddress(core, "lgt_nearby_objects_v1"));
    }
#endif
    // The full script fiber is preferred: SHVI forbids script_wait from a
    // plain tick and its Wait() returns immediately there. The delayed
    // waypoint confirmations need real yields. Tick-only hosts still work
    // with an immediate, conservative confirmation, never a fake wait.
    g_stopping.store(true, std::memory_order_release);
    g_tick_only = !have_script;
    int registration = have_script ? api->script_register(SHVI_THIS_MODULE, script_main, nullptr)
                                   : api->tick_register(SHVI_THIS_MODULE, on_tick, nullptr);
    if (registration == SHVI_E_UNSUPPORTED && have_script && have_tick) {
        g_tick_only = true;
        registration = api->tick_register(SHVI_THIS_MODULE, on_tick, nullptr);
    }
    if (registration != SHVI_OK) {
        g_api = nullptr;
        g_native_lmb_readonly.store(false,std::memory_order_release);
        return registration;
    }

    try {
        {
            std::lock_guard<std::mutex> lock(g_udp_mutex);
            reset_plugin_state();
            g_hooks.clear();
            if (!nativeLmb) load_pickup_configs();
            if (!g_udp.begin_stream()) {
                log_info("auto_tracker: stream identity unavailable, using legacy telemetry");
            }
            if (!g_udp.open(UdpTelemetrySender::kDefaultHost, UdpTelemetrySender::kDefaultPort)) {
                log_info("auto_tracker: warning - failed to open UDP socket 127.0.0.1:8766");
            }
            if (!nativeLmb && !open_command_socket()) {
                log_info("auto_tracker: warning - failed to bind UDP command socket 127.0.0.1:8767");
            }
        }
        if (!nativeLmb) start_map_cam_worker();
        g_stopping.store(false, std::memory_order_release);
        return SHVI_OK;
    } catch (...) {
        g_stopping.store(true, std::memory_order_release);
        stop_map_cam_worker();
        api->module_unregister(SHVI_THIS_MODULE);
        std::lock_guard<std::mutex> lock(g_udp_mutex);
        close_command_socket();
        g_udp.close();
        g_hooks.clear();
        reset_plugin_state();
        g_api = nullptr;
        g_native_lmb_readonly.store(false,std::memory_order_release);
        return SHVI_E_FAILED;
    }
}

SHVI_PLUGIN_EXPORT void shvi_plugin_unload(void) {
    g_stopping.store(true, std::memory_order_relaxed);
    stop_map_cam_worker();
    if (!g_native_lmb_readonly.load(std::memory_order_acquire) && g_api &&
        (!SHVI_API_HAS(g_api, script_owner_tick) || !g_api->script_owner_tick || g_api->script_owner_tick() == SHVI_OK)) {
        g_native_blips.clear_all(*g_api);
    }
    if (g_api && g_api->module_unregister) {
        g_api->module_unregister(SHVI_THIS_MODULE);
    }
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    close_command_socket();
    g_udp.close();
    g_hooks.clear();
    reset_plugin_state();
    g_api = nullptr;
    g_native_lmb_readonly.store(false,std::memory_order_release);
}

}  // extern "C"
