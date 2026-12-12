// GTA VI (Xbox Series 1.0.2.1 under VODKA) 100% Auto-Tracker — ScriptHook VI .asi Plugin
//
// Streams live player telemetry and runtime collectible pickup events as UDP JSON
// datagrams to 127.0.0.1:8766 every 150 ms.
//
// Drop auto_tracker.asi + pickup_natives.json (or pickup_natives.ini) into:
//   <game>\shvi\plugins\   (ScriptHook VI)
//   or <runner>\mods\      (VODKA compatibility layer)

#include <shvi/shvi.h>

#include "collectible_hashes.h"
#include "progress_hashes.h"
#include "weapon_hashes.h"
#include "murmurhash3.h"
#include "native_hooks.h"
#include "telemetry_core.h"

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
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
constexpr uint32_t kStatBaseLastDriven = 0x2B48C234u;    // lastdrivendate (per vehicle)
constexpr uint32_t kStatOwnerStory000 = 0x5B5EEFFEu;     // story000
constexpr uint32_t kStatBaseKitCollected = 0xBB8D6A51u;  // kitcollected (bool, per weapon kit)
constexpr uint32_t kStatBaseOwnedNow = 0x77C40F64u;      // ownednow (bool, per <model>_base_spec)
constexpr uint64_t kCollectibleScanIntervalMs = 5000;
constexpr uint64_t kCollectibleResyncIntervalMs = 30000;

const shvi_api* g_api = nullptr;
std::atomic<bool> g_stopping{false};

constexpr uint16_t kCommandUdpPort = 8767;
constexpr uint64_t kBlipStyleObjective = 0x1857A152ULL;  // blip_style_objective (38/61 game script call sites)
constexpr uint64_t kBlipModifierPulse = 0xD34253F0ULL;   // blip_modifier_pulse_forever
std::mutex g_udp_mutex;
UdpTelemetrySender g_udp;
PickupHookManager g_hooks{500};
#if defined(_WIN32)
SOCKET g_cmd_sock = INVALID_SOCKET;
bool g_cmd_wsa_ready = false;
#endif
int32_t g_tracker_blip = 0;
struct PendingWaypointCmd {
    enum class Kind { None, Set, Clear };
    Kind kind = Kind::None;
    float x = 0.0f;
    float y = 0.0f;
    float z = 20.0f;
    uint32_t wait_ticks = 0;
};
PendingWaypointCmd g_pending_waypoint{};
Vec3 g_last_pos{};
uint32_t g_last_zone_hash = 0;
std::unordered_set<uint32_t> g_reported_collectibles;
std::unordered_set<uint32_t> g_reported_weapons;
std::unordered_set<uint32_t> g_reported_gang_ops;
std::unordered_set<uint32_t> g_reported_robberies;
std::unordered_set<uint32_t> g_reported_vehicles;
std::unordered_set<uint32_t> g_reported_stunts;
std::unordered_set<uint32_t> g_reported_hoops;
std::unordered_set<uint32_t> g_reported_meditations;
std::unordered_set<uint32_t> g_reported_regions;
std::unordered_map<uint64_t, uint64_t> g_reported_gang_slots;
std::unordered_map<std::string, int32_t> g_last_checklist_counts;
bool g_logged_initial_scan = false;
bool g_logged_initial_weapon_scan = false;
bool g_logged_initial_stats_scan = false;
bool g_logged_initial_ext_scan = false;
uint64_t g_last_resync_ms = 0;
uint64_t g_last_weapon_resync_ms = 10000;
uint64_t g_last_stats_resync_ms = 20000;
uint64_t g_last_ext_resync_ms = 15000;
uint64_t g_unlock_native = ~0ULL;
uint64_t g_visible_native = ~0ULL;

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
    {0x69ED6ABBu, "playlists", 0, false},       // musicmixsets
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
    EntityRef ped{};
    const uint64_t h_engine = shvi_engine_hash("PLAYER_PED_ID");
    const uint64_t h_raw = natives1021::kPlayerPedId;
    const uint64_t target = host_has_native(h_engine) ? h_engine : (host_has_native(h_raw) ? h_raw : 0);
    if (target == 0) return ped;

    g_api->native_init(target);
    const uint64_t* r = g_api->native_call();
    if (r) {
        ped.lo = r[0];
        ped.hi = r[1];
    }
    return ped;
}

Vec3 query_entity_coords(const EntityRef& ped) {
    Vec3 pos{};
    const uint64_t h_engine = shvi_engine_hash("GET_ENTITY_COORDS");
    const uint64_t h_raw = natives1021::kGetEntityCoords;
    const uint64_t target = host_has_native(h_engine) ? h_engine : (host_has_native(h_raw) ? h_raw : 0);
    if (target == 0) return pos;

    g_api->native_init(target);
    g_api->native_push64(ped.lo);
    g_api->native_push64(ped.hi);
    g_api->native_push64(1ULL);  // alive = true
    const uint64_t* r = g_api->native_call();
    if (r) {
        pos = unpack_vec3_slots(r);
    }
    return pos;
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

uint32_t query_zone_hash(const Vec3& pos) {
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

// Returns true and the raw 64-bit value when the stat exists (preserves int64 dates).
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

bool stat_says_true(uint32_t base, uint32_t qual) {
    uint64_t v = 0;
    if (read_stat_raw(base, qual, kStatOwnerStory000, true, v) && (v & 0xFFFFFFFFULL) != 0ULL) return true;
    return false;
}

bool query_unlock(uint32_t item_hash) {
    if (g_unlock_native == ~0ULL) {
        const uint64_t h = shvi_engine_hash("UNLOCK_IS_UNLOCKED");
        const uint64_t hv = shvi_engine_hash("UNLOCK_IS_VISIBLE");
        g_unlock_native = host_has_native(h) ? h : (host_has_native(0x49FBF18A3B499F38ULL) ? 0x49FBF18A3B499F38ULL : 0ULL);
        g_visible_native = host_has_native(hv) ? hv : (host_has_native(0x8A50F6947A775EB4ULL) ? 0x8A50F6947A775EB4ULL : 0ULL);
        char msg[144];
        std::snprintf(msg, sizeof(msg), "auto_tracker: unlock natives unlocked=%d visible=%d",
                      g_unlock_native != 0ULL ? 1 : 0, g_visible_native != 0ULL ? 1 : 0);
        log_info(msg);
    }
    if (g_unlock_native == 0ULL) return false;
    g_api->native_init(g_unlock_native);
    g_api->native_push64(static_cast<uint64_t>(item_hash));
    g_api->native_push64(0ULL);
    const uint64_t* r = g_api->native_call();
    if (!r || ((*r) & 0xFFULL) == 0ULL) return false;
    // Owned weapon variants have state 15 (unlocked + visible); unowned bonus editions sit at state 1 (not visible)
    if (g_visible_native != 0ULL) {
        g_api->native_init(g_visible_native);
        g_api->native_push64(static_cast<uint64_t>(item_hash));
        g_api->native_push64(0ULL);
        const uint64_t* rv = g_api->native_call();
        if (!rv || ((*rv) & 0xFFULL) == 0ULL) return false;
    }
    return true;
}

void scan_found_collectibles(const Vec3& player_pos) {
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

    const uint64_t now_ms = now_epoch_ms();
    const bool do_resync = (now_ms - g_last_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_resync_ms = now_ms;
    }

    size_t newly_found = 0;
    for (size_t i = 0; i < kCollectibleHashCount; ++i) {
        const auto& entry = kCollectibleHashes[i];
        const bool already_known = (g_reported_collectibles.find(entry.hash) != g_reported_collectibles.end());
        if (already_known) {
            if (do_resync) {
                ProgressUpdateEvent ev{};
                ev.ts_ms = now_ms;
                ev.native_id = kCollectableGetNumFound;
                ev.source = "runtime_hook";
                ev.category = "collectibles";
                ev.item_hash = static_cast<uint64_t>(entry.hash);
                ev.pos = player_pos;
                ev.zone_hash = g_last_zone_hash;
                send_progress_locked(ev);
            }
            continue;
        }
        g_api->native_init(target);
        g_api->native_push64(static_cast<uint64_t>(entry.hash));
        const uint64_t* ret = g_api->native_call();
        const int32_t count = ret ? static_cast<int32_t>((*ret) & 0xFFFFFFFFULL) : 0;
        if (count > 0) {
            g_reported_collectibles.insert(entry.hash);
            ++newly_found;

            ProgressUpdateEvent ev{};
            ev.ts_ms = now_ms;
            ev.native_id = kCollectableGetNumFound;
            ev.source = "runtime_hook";
            ev.category = "collectibles";
            ev.item_hash = static_cast<uint64_t>(entry.hash);
            ev.pos = player_pos;
            ev.zone_hash = g_last_zone_hash;
            send_progress_locked(ev);
        }
    }

    if (!g_logged_initial_scan || newly_found > 0) {
        g_logged_initial_scan = true;
        char msg[160];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: live collectible scan synced %zu found (%zu new) out of %zu hashes",
            g_reported_collectibles.size(),
            newly_found,
            kCollectibleHashCount);
        log_info(msg);
    }
}

void scan_found_weapons(const EntityRef& ped, const Vec3& player_pos) {
    if (!g_api) return;
    const uint64_t h_inv_eng = shvi_engine_hash("_INVENTORY_GET_INVENTORY_ITEM_COUNT_WITH_ITEMID");
    const uint64_t inv_target = host_has_native(h_inv_eng)
        ? h_inv_eng
        : (host_has_native(kInventoryGetItemCount) ? kInventoryGetItemCount : 0ULL);

    const uint64_t h_weap_eng = shvi_engine_hash("HAS_PED_GOT_WEAPON");
    const uint64_t weap_target = host_has_native(h_weap_eng)
        ? h_weap_eng
        : (host_has_native(kHasPedGotWeapon) ? kHasPedGotWeapon : 0ULL);

    // Collect real SP inventory IDs (active ped + Jason/Lucia character inventories + fallback 1)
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
    push_inv_id(1);
    push_inv_id(2);

    const uint64_t now_ms = now_epoch_ms();
    const bool do_resync = (now_ms - g_last_weapon_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_weapon_resync_ms = now_ms;
    }

    size_t newly_found = 0;
    size_t hits_stat = 0;
    size_t hits_unlock = 0;
    size_t hits_inv = 0;
    for (size_t i = 0; i < kWeaponKitHashCount; ++i) {
        const auto& entry = kWeaponKitHashes[i];
        const bool already_known = (g_reported_weapons.find(entry.hash) != g_reported_weapons.end());
        if (already_known) {
            if (do_resync) {
                ProgressUpdateEvent ev{};
                ev.ts_ms = now_ms;
                ev.native_id = inv_target ? kInventoryGetItemCount : kHasPedGotWeapon;
                ev.source = "runtime_hook";
                ev.category = "weapons";
                ev.item_hash = static_cast<uint64_t>(entry.hash);
                ev.pos = player_pos;
                ev.zone_hash = g_last_zone_hash;
                send_progress_locked(ev);
            }
            continue;
        }

        bool owned = false;
        // 1) Save-backed stat kitcollected.<kit> (GTA VI persists collected weapon kits here)
        if (stat_says_true(kStatBaseKitCollected, entry.hash)) { owned = true; ++hits_stat; }
        // 2) Unlock list state (owned variants are state 15 -> UNLOCK_IS_UNLOCKED + UNLOCK_IS_VISIBLE)
        if (!owned && query_unlock(entry.hash)) { owned = true; ++hits_unlock; }
        if (!owned && inv_target != 0ULL) {
            for (size_t k = 0; k < inv_id_count && !owned; ++k) {
                g_api->native_init(inv_target);
                g_api->native_push64(static_cast<uint64_t>(static_cast<uint32_t>(inv_ids[k])));
                g_api->native_push64(static_cast<uint64_t>(entry.hash));
                g_api->native_push64(0ULL);
                const uint64_t* ret = g_api->native_call();
                const int32_t count = ret ? static_cast<int32_t>((*ret) & 0xFFFFFFFFULL) : 0;
                if (count > 0) { owned = true; ++hits_inv; }
            }
        }
        if (!owned && weap_target != 0ULL && ped.is_valid()) {
            g_api->native_init(weap_target);
            g_api->native_push64(ped.lo);
            g_api->native_push64(ped.hi);
            g_api->native_push64(static_cast<uint64_t>(entry.hash));
            g_api->native_push64(0ULL);
            g_api->native_push64(0ULL);
            const uint64_t* ret = g_api->native_call();
            if (ret && ((*ret) & 0xFFFFFFFFULL) != 0ULL) { owned = true; ++hits_inv; }
        }

        if (owned) {
            g_reported_weapons.insert(entry.hash);
            ++newly_found;

            ProgressUpdateEvent ev{};
            ev.ts_ms = now_ms;
            ev.native_id = inv_target ? kInventoryGetItemCount : kHasPedGotWeapon;
            ev.source = "runtime_hook";
            ev.category = "weapons";
            ev.item_hash = static_cast<uint64_t>(entry.hash);
            ev.pos = player_pos;
            ev.zone_hash = g_last_zone_hash;
            send_progress_locked(ev);
        }
    }
    finalize_stat_layout(kStatBaseKitCollected);

    if (!g_logged_initial_weapon_scan || newly_found > 0) {
        g_logged_initial_weapon_scan = true;
        char msg[220];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: live weapon scan synced %zu found (%zu new: stat=%zu unlock=%zu inv=%zu) out of %zu variants",
            g_reported_weapons.size(),
            newly_found,
            hits_stat,
            hits_unlock,
            hits_inv,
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

void scan_found_stats(const Vec3& player_pos) {
    if (!g_api) return;
    const uint64_t h_bool = shvi_engine_hash("STAT_ID_GET_BOOL");
    const uint64_t t_bool = host_has_native(h_bool) ? h_bool : (host_has_native(kStatIdGetBool) ? kStatIdGetBool : 0ULL);

    const uint64_t h_int = shvi_engine_hash("STAT_ID_GET_INT");
    const uint64_t t_int = host_has_native(h_int) ? h_int : (host_has_native(kStatIdGetInt) ? kStatIdGetInt : 0ULL);

    const uint64_t h_valid = shvi_engine_hash("STAT_ID_IS_VALID");
    const uint64_t t_valid = host_has_native(h_valid) ? h_valid : (host_has_native(kStatIdIsValid) ? kStatIdIsValid : 0ULL);

    if (t_bool == 0ULL && t_int == 0ULL) return;

    const uint64_t now_ms = now_epoch_ms();
    const bool do_resync = (now_ms - g_last_stats_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_stats_resync_ms = now_ms;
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
            if (g_reported_gang_ops.find(h) != g_reported_gang_ops.end()) {
                if (do_resync) emit_item("gang_operations", kStatIdGetBool, h);
                continue;
            }
            if (query_stat_bool_pair(t_bool, t_valid, kStatBaseGangCleared, h)) {
                g_reported_gang_ops.insert(h);
                ++new_gangs;
                emit_item("gang_operations", kStatIdGetBool, h);
            }
        }
    }

    size_t new_robs = 0;
    if (t_int != 0ULL) {
        for (size_t i = 0; i < kRobberyHashCount; ++i) {
            const uint32_t h = kRobberyHashes[i].hash;
            if (g_reported_robberies.find(h) != g_reported_robberies.end()) {
                if (do_resync) emit_item("robberies", kStatIdGetInt, h);
                continue;
            }
            uint64_t robbed = 0;
            if (read_stat_raw(kStatBaseRobbed, h, kStatOwnerStory000, false, robbed) && (robbed & 0xFFFFFFFFULL) > 0ULL) {
                g_reported_robberies.insert(h);
                ++new_robs;
                emit_item("robberies", kStatIdGetInt, h);
            }
        }
    }

    size_t new_vehs = 0;
    if (t_int != 0ULL) {
        for (size_t i = 0; i < kVehicleHashCount; ++i) {
            const uint32_t h = kVehicleHashes[i].hash;
            if (g_reported_vehicles.find(h) != g_reported_vehicles.end()) {
                if (do_resync) emit_item("vehicles", kStatIdGetInt, h);
                continue;
            }
            const uint32_t spec = kVehicleHashes[i].spec_hash;
            uint64_t driven = 0;
            const bool hit = stat_says_true(kStatBaseOwnedNow, spec) ||
                (read_stat_raw(kStatBaseLastDriven, spec, kStatOwnerStory000, false, driven) && driven != 0ULL);
            if (hit) {
                g_reported_vehicles.insert(h);
                ++new_vehs;
                emit_item("vehicles", kStatIdGetInt, h);
            }
        }
    }
    finalize_stat_layout(kStatBaseRobbed);
    finalize_stat_layout(kStatBaseOwnedNow);
    finalize_stat_layout(kStatBaseLastDriven);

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

void scan_extended_progress(const Vec3& player_pos) {
    if (!g_api) return;
    init_stat_targets();
    if (g_stat.t_bool == 0ULL && g_stat.t_int == 0ULL) return;

    const uint64_t now_ms = now_epoch_ms();
    const bool do_resync = (now_ms - g_last_ext_resync_ms) >= kCollectibleResyncIntervalMs;
    if (do_resync) {
        g_last_ext_resync_ms = now_ms;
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

    // 2. Individual Stunts (397)
    size_t new_stunts = 0;
    if (g_stat.t_int != 0ULL) {
        for (size_t i = 0; i < kStuntHashCount; ++i) {
            const uint32_t h = kStuntHashes[i];
            if (g_reported_stunts.count(h)) {
                if (do_resync) emit_item("stunts", kStatIdGetInt, h);
                continue;
            }
            uint64_t st_val = 0;
            if (read_stat_raw(kStatBaseCompletionState, h, kStatOwnerStory000, false, st_val) && (st_val & 0xFFFFFFFFULL) > 0ULL) {
                g_reported_stunts.insert(h);
                ++new_stunts;
                emit_item("stunts", kStatIdGetInt, h);
            }
        }
    }
    finalize_stat_layout(kStatBaseCompletionState);

    // 3. Individual Basketball Hoops (100)
    size_t new_hoops = 0;
    if (g_stat.t_bool != 0ULL) {
        for (size_t i = 0; i < kHoopHashCount; ++i) {
            const uint32_t h = kHoopHashes[i];
            if (g_reported_hoops.count(h)) {
                if (do_resync) emit_item("collectibles", kStatIdGetBool, h);
                continue;
            }
            if (stat_says_true(kStatBaseHoopScored, h)) {
                g_reported_hoops.insert(h);
                ++new_hoops;
                emit_item("collectibles", kStatIdGetBool, h);
            }
        }
    }
    finalize_stat_layout(kStatBaseHoopScored);

    // 4. Individual Meditation Spots (18)
    size_t new_meditations = 0;
    if (g_stat.t_bool != 0ULL) {
        for (size_t i = 0; i < kMeditationHashCount; ++i) {
            const uint32_t h = kMeditationHashes[i];
            if (g_reported_meditations.count(h)) {
                if (do_resync) emit_item("meditations", kStatIdGetBool, h);
                continue;
            }
            if (stat_says_true(kStatBaseMeditation, h)) {
                g_reported_meditations.insert(h);
                ++new_meditations;
                emit_item("meditations", kStatIdGetBool, h);
            }
        }
    }
    finalize_stat_layout(kStatBaseMeditation);

    // 5. Named Regions Visited (Fog of War, 52)
    size_t new_regions = 0;
    if (g_stat.t_bool != 0ULL) {
        for (size_t i = 0; i < kRegionHashCount; ++i) {
            const auto& reg = kRegionHashes[i];
            if (g_reported_regions.count(reg.hash)) {
                if (!do_resync) continue;
            } else if (!stat_says_true(kStatBaseRegionVisited, reg.hash)) {
                continue;
            } else {
                g_reported_regions.insert(reg.hash);
                ++new_regions;
            }
            std::string json = "{\"type\":\"region_update\",\"ts\":" + std::to_string(now_ms) +
                               ",\"slug\":\"" + json_escape(reg.slug) +
                               "\",\"name\":\"" + json_escape(reg.name) + "\"}";
            send_raw_json_locked(json);
        }
    }
    finalize_stat_layout(kStatBaseRegionVisited);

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
            uint64_t val = 0;
            if (read_stat_raw(sp.base, sp.qual, sp.owner, false, val)) {
                push_count(sp.key, static_cast<int32_t>(val & 0xFFFFFFFFULL));
            }
        }
        for (size_t i = 0; i < kChecklistStatSpecCount; ++i) {
            finalize_stat_layout(kChecklistStatSpecs[i].base);
        }
        for (size_t i = 0; i < kChallengeCategorySpecCount; ++i) {
            const auto& sp = kChallengeCategorySpecs[i];
            uint64_t val = 0;
            if (read_stat_raw(sp.base, sp.qual, sp.owner, false, val)) {
                push_count(sp.key, static_cast<int32_t>(val & 0xFFFFFFFFULL));
            }
        }
        for (size_t i = 0; i < kChallengeCategorySpecCount; ++i) {
            finalize_stat_layout(kChallengeCategorySpecs[i].base);
        }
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

    if (!g_logged_initial_ext_scan || new_stunts > 0 || new_hoops > 0 || new_meditations > 0 || new_regions > 0) {
        g_logged_initial_ext_scan = true;
        char msg[240];
        std::snprintf(
            msg,
            sizeof(msg),
            "auto_tracker: extended stats stunts=%zu/%zu hoops=%zu/%zu meditations=%zu/%zu regions=%zu/%zu gang_slots=%zu",
            g_reported_stunts.size(),
            kStuntHashCount,
            g_reported_hoops.size(),
            kHoopHashCount,
            g_reported_meditations.size(),
            kMeditationHashCount,
            g_reported_regions.size(),
            kRegionHashCount,
            gang_slots_active);
        log_info(msg);
    }
}

void scan_category_deltas(const Vec3& player_pos) {
    if (!g_api) return;
    const uint64_t h_eng = shvi_engine_hash("_COLLECTABLE_CATEGORY_GET_NUM_FOUND");
    const uint64_t target = host_has_native(h_eng)
        ? h_eng
        : (host_has_native(kCollectableCategoryGetNumFound) ? kCollectableCategoryGetNumFound : 0ULL);
    if (target == 0ULL) return;

    const uint64_t now_ms = now_epoch_ms();
    for (auto& cw : g_category_watches) {
        g_api->native_init(target);
        g_api->native_push64(static_cast<uint64_t>(cw.hash));
        g_api->native_push64(0ULL);
        const uint64_t* ret = g_api->native_call();
        const int32_t cur = ret ? static_cast<int32_t>((*ret) & 0xFFFFFFFFULL) : 0;
        if (!cw.initialized) {
            cw.initialized = true;
            cw.last_count = cur;
            continue;
        }
        if (cur > cw.last_count) {
            cw.last_count = cur;
            ProgressUpdateEvent ev{};
            ev.ts_ms = now_ms;
            ev.native_id = kCollectableCategoryGetNumFound;
            ev.source = "runtime_hook";
            ev.category = cw.subcat;
            ev.item_hash = (static_cast<uint64_t>(cw.hash) << 32) | static_cast<uint32_t>(cur);
            ev.pos = player_pos;
            ev.zone_hash = g_last_zone_hash;
            send_progress_locked(ev);
        }
    }
}

void reset_plugin_state() {
    g_last_pos = {};
    g_last_zone_hash = 0;
    g_reported_collectibles.clear();
    g_reported_weapons.clear();
    g_reported_gang_ops.clear();
    g_reported_robberies.clear();
    g_reported_vehicles.clear();
    g_reported_stunts.clear();
    g_reported_hoops.clear();
    g_reported_meditations.clear();
    g_reported_regions.clear();
    g_reported_gang_slots.clear();
    g_last_checklist_counts.clear();
    g_logged_initial_scan = false;
    g_logged_initial_weapon_scan = false;
    g_logged_initial_stats_scan = false;
    g_logged_initial_ext_scan = false;
    g_stat = {};
    g_layout_n = 0;
    g_unlock_native = ~0ULL;
    g_visible_native = ~0ULL;
    g_tracker_blip = 0;
    g_pending_waypoint = {};
    // Stagger resync epochs so 100% saves never burst all categories on the same tick
    const uint64_t now_ms = now_epoch_ms();
    g_last_resync_ms = now_ms;
    g_last_weapon_resync_ms = now_ms + 10000ULL;
    g_last_stats_resync_ms = now_ms + 20000ULL;
    g_last_ext_resync_ms = now_ms + 15000ULL;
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
    ioctlsocket(s, FIONBIO, &nonblock);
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

bool extract_json_float(const std::string& json, const char* key, float& out_val) noexcept {
    const std::string pat = std::string("\"") + key + "\":";
    const size_t pos = json.find(pat);
    if (pos == std::string::npos) return false;
    const char* start = json.c_str() + pos + pat.size();
    while (*start == ' ' || *start == '\t') ++start;
    char* end = nullptr;
    const float v = std::strtof(start, &end);
    if (end == start) return false;
    out_val = sanitize_float(v);
    return true;
}

bool query_is_waypoint_active() {
    if (!g_api) return false;
    const uint64_t h_active = shvi_engine_hash("IS_WAYPOINT_ACTIVE");
    if (!host_has_native(h_active)) return false;
    g_api->native_init(h_active);
    const uint64_t* r = g_api->native_call();
    return r && ((*r) & 0xFFULL) != 0;
}

void clear_tracker_waypoint(bool emit_ack = true) {
    if (!g_api) {
        g_tracker_blip = 0;
        return;
    }
    if (g_tracker_blip != 0) {
        const uint64_t h_clear = shvi_engine_hash("_CLEAR_BLIP");
        const uint64_t h_rem = shvi_engine_hash("REMOVE_BLIP");
        if (host_has_native(h_clear)) {
            g_api->native_init(h_clear);
            g_api->native_push64(static_cast<uint64_t>(static_cast<int64_t>(g_tracker_blip)));
            g_api->native_call();
        } else if (host_has_native(h_rem)) {
            int64_t blip_slot = static_cast<int64_t>(g_tracker_blip);
            g_api->native_init(h_rem);
            g_api->native_push64(reinterpret_cast<uint64_t>(&blip_slot));
            g_api->native_call();
        }
        g_tracker_blip = 0;
    }
    const uint64_t h_off = shvi_engine_hash("SET_WAYPOINT_OFF");
    if (host_has_native(h_off)) {
        g_api->native_init(h_off);
        g_api->native_call();
    }
    const uint64_t h_clear_gps = shvi_engine_hash("_0xACE77ABDA781F87A");
    if (host_has_native(h_clear_gps)) {
        g_api->native_init(h_clear_gps);
        g_api->native_call();
    }
    if (emit_ack) {
        const bool wp_active = query_is_waypoint_active();
        char ackbuf[192];
        std::snprintf(
            ackbuf,
            sizeof(ackbuf),
            "{\"type\":\"waypoint_ack\",\"action\":\"clear\",\"ok\":true,\"waypoint_active\":%s,\"blip\":0}",
            wp_active ? "true" : "false");
        send_raw_json_locked(ackbuf);
        log_info("auto_tracker: cleared GPS waypoint via dashboard");
    }
}

void set_tracker_waypoint(float x, float y, float z) {
    if (!g_api) return;
    clear_tracker_waypoint(false);

    // GTA VI 1.0.2.1 _SET_NEW_WAYPOINT_AT_COORD (0x43D5F41AED047FF0, RVA 0x44C3730):
    // 4 scalar slots (float x, float y, float z, int flags). Fall back to named variants if mapped later.
    const uint64_t h_wp_at_coord = shvi_engine_hash("_0x43D5F41AED047FF0");
    const uint64_t h_wp_named = shvi_engine_hash("_SET_NEW_WAYPOINT_AT_COORD");
    const uint64_t h_wp_legacy = shvi_engine_hash("SET_NEW_WAYPOINT");
    const uint64_t h_set_wp = host_has_native(h_wp_at_coord)
        ? h_wp_at_coord
        : (host_has_native(h_wp_named) ? h_wp_named : (host_has_native(h_wp_legacy) ? h_wp_legacy : 0));

    bool has_wp_native = false;
    if (h_set_wp != 0) {
        has_wp_native = true;
        if (h_set_wp == h_wp_legacy) {
            g_api->native_init(h_set_wp);
            g_api->native_push64(static_cast<uint64_t>(float_to_bits(x)));
            g_api->native_push64(static_cast<uint64_t>(float_to_bits(y)));
            g_api->native_call();
        } else {
            g_api->native_init(h_set_wp);
            g_api->native_push64(static_cast<uint64_t>(float_to_bits(x)));
            g_api->native_push64(static_cast<uint64_t>(float_to_bits(y)));
            g_api->native_push64(static_cast<uint64_t>(float_to_bits(z)));
            g_api->native_push64(0ULL);
            g_api->native_call();
            if (!query_is_waypoint_active()) {
                g_api->native_init(h_set_wp);
                g_api->native_push64(static_cast<uint64_t>(float_to_bits(x)));
                g_api->native_push64(static_cast<uint64_t>(float_to_bits(y)));
                g_api->native_push64(static_cast<uint64_t>(float_to_bits(z)));
                g_api->native_push64(1ULL);
                g_api->native_call();
            }
        }
    }

    bool has_blip_native = false;
    int32_t blip = 0;
    const uint64_t h_blip = shvi_engine_hash("BLIP_ADD_FOR_COORDS");
    if (host_has_native(h_blip)) {
        has_blip_native = true;
        const Vec3 target{x, y, z, 0.0f};
        const Vec3Slots packed = pack_vec3_slots(target);
        g_api->native_init(h_blip);
        g_api->native_push64(kBlipStyleObjective);
        g_api->native_push64(packed.xy);
        g_api->native_push64(packed.zw);
        const uint64_t* r = g_api->native_call();
        blip = r ? static_cast<int32_t>((*r) & 0xFFFFFFFFULL) : 0;
        if (blip != 0) {
            g_tracker_blip = blip;
            const uint64_t h_mod = shvi_engine_hash("BLIP_ADD_MODIFIER");
            if (host_has_native(h_mod)) {
                g_api->native_init(h_mod);
                g_api->native_push64(static_cast<uint64_t>(static_cast<int64_t>(blip)));
                g_api->native_push64(kBlipModifierPulse);
                g_api->native_call();
            }
            const uint64_t h_scale = shvi_engine_hash("SET_BLIP_SCALE");
            if (host_has_native(h_scale)) {
                g_api->native_init(h_scale);
                g_api->native_push64(static_cast<uint64_t>(static_cast<int64_t>(blip)));
                g_api->native_push64(static_cast<uint64_t>(float_to_bits(1.15f)));
                g_api->native_call();
            }
        }
    }

    const bool wp_active = query_is_waypoint_active();
    const bool ok = wp_active || blip != 0;
    if (SHVI_API_HAS(g_api, notify) && g_api->notify && ok) {
        g_api->notify("LootGoblin: GPS Waypoint set", 2500);
    }

    char logbuf[224];
    std::snprintf(
        logbuf,
        sizeof(logbuf),
        "auto_tracker: GPS waypoint (%.1f, %.1f, %.1f) set_wp_bound=%d blip_bound=%d wp_active=%d blip=%d",
        x,
        y,
        z,
        has_wp_native ? 1 : 0,
        has_blip_native ? 1 : 0,
        wp_active ? 1 : 0,
        blip);
    log_info(logbuf);

    char ackbuf[256];
    std::snprintf(
        ackbuf,
        sizeof(ackbuf),
        "{\"type\":\"waypoint_ack\",\"action\":\"set\",\"ok\":%s,\"waypoint_active\":%s,\"blip\":%d,\"has_wp_native\":%s,\"has_blip_native\":%s,\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}",
        ok ? "true" : "false",
        wp_active ? "true" : "false",
        blip,
        has_wp_native ? "true" : "false",
        has_blip_native ? "true" : "false",
        x,
        y,
        z);
    send_raw_json_locked(ackbuf);
}

void process_pending_waypoint_cmd() {
    if (!g_api || g_pending_waypoint.kind == PendingWaypointCmd::Kind::None) return;
    bool owner_ready = true;
    if (SHVI_API_HAS(g_api, script_owner_tick) && g_api->script_owner_tick) {
        if (g_api->script_owner_tick() != SHVI_OK && g_pending_waypoint.wait_ticks < 15) {
            ++g_pending_waypoint.wait_ticks;
            owner_ready = false;
        }
    }
    if (!owner_ready) return;

    const PendingWaypointCmd cmd = g_pending_waypoint;
    g_pending_waypoint = {};
    if (cmd.kind == PendingWaypointCmd::Kind::Clear) {
        clear_tracker_waypoint(true);
    } else if (cmd.kind == PendingWaypointCmd::Kind::Set) {
        set_tracker_waypoint(cmd.x, cmd.y, cmd.z);
    }
}

void poll_command_socket() {
#if defined(_WIN32)
    if (g_cmd_sock == INVALID_SOCKET) return;
    char buf[512];
    for (int iter = 0; iter < 8; ++iter) {
        const int n = recv(g_cmd_sock, buf, static_cast<int>(sizeof(buf) - 1), 0);
        if (n <= 0) break;
        buf[n] = '\0';
        const std::string msg(buf, static_cast<size_t>(n));
        if (msg.find("\"clear_waypoint\"") != std::string::npos) {
            g_pending_waypoint = {PendingWaypointCmd::Kind::Clear, 0.0f, 0.0f, 20.0f, 0};
        } else if (msg.find("\"set_waypoint\"") != std::string::npos) {
            float wx = 0.0f;
            float wy = 0.0f;
            float wz = 20.0f;
            if (extract_json_float(msg, "x", wx) && extract_json_float(msg, "y", wy)) {
                extract_json_float(msg, "z", wz);
                g_pending_waypoint = {PendingWaypointCmd::Kind::Set, wx, wy, wz, 0};
            }
        }
    }
#endif
}

void script_main(void* /*user*/) {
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

    TelemetryCadence cadence(kTelemetryIntervalMs);
    uint64_t last_collectible_scan_ms = 0;

    while (!g_stopping.load(std::memory_order_relaxed)) {
        if (g_api->is_blocked && g_api->is_blocked()) {
            log_info("auto_tracker: online guard latched, halting telemetry fiber");
            break;
        }

        const uint64_t ts = now_epoch_ms();
        if (cadence.should_emit(ts)) {
            const EntityRef ped = query_player_ped();
            if (ped.is_valid()) {
                TelemetrySample sample{};
                sample.ts_ms = ts;
                sample.pos = query_entity_coords(ped);
                sample.heading_rad = query_entity_heading_rad(ped);
                sample.in_vehicle = query_in_vehicle(ped);
                sample.zone_hash = query_zone_hash(sample.pos);

                {
                    std::lock_guard<std::mutex> lock(g_udp_mutex);
                    g_last_pos = sample.pos;
                    g_last_zone_hash = sample.zone_hash;
                    g_udp.send_telemetry(sample);
                }

                if (last_collectible_scan_ms == 0 || (ts - last_collectible_scan_ms) >= kCollectibleScanIntervalMs) {
                    last_collectible_scan_ms = ts;
                    scan_found_collectibles(sample.pos);
                    scan_found_weapons(ped, sample.pos);
                    scan_found_stats(sample.pos);
                    scan_extended_progress(sample.pos);
                }

                scan_category_deltas(sample.pos);
            }
            poll_command_socket();
        }
        process_pending_waypoint_cmd();

        g_api->script_wait(kTelemetryIntervalMs);
    }
}

void load_pickup_configs() {
    const std::string dir = get_plugin_directory();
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

SHVI_PLUGIN_EXPORT int shvi_plugin_load(const shvi_api* api) {
    if (!api || api->abi_major != SHVI_ABI_MAJOR ||
        api->size < offsetof(shvi_api, native_call) + sizeof(api->native_call)) {
        return SHVI_E_ABI_MISMATCH;
    }

    g_api = api;
    g_stopping.store(false, std::memory_order_relaxed);

    {
        std::lock_guard<std::mutex> lock(g_udp_mutex);
        reset_plugin_state();
        load_pickup_configs();
        if (!g_udp.open(UdpTelemetrySender::kDefaultHost, UdpTelemetrySender::kDefaultPort)) {
            log_info("auto_tracker: warning - failed to open UDP socket 127.0.0.1:8766");
        }
        if (!open_command_socket()) {
            log_info("auto_tracker: warning - failed to bind UDP command socket 127.0.0.1:8767");
        }
    }

    return api->script_register(SHVI_THIS_MODULE, script_main, nullptr);
}

SHVI_PLUGIN_EXPORT void shvi_plugin_unload(void) {
    g_stopping.store(true, std::memory_order_relaxed);
    if (g_api && g_api->module_unregister) {
        g_api->module_unregister(SHVI_THIS_MODULE);
    }
    std::lock_guard<std::mutex> lock(g_udp_mutex);
    close_command_socket();
    g_udp.close();
    g_hooks.clear();
    reset_plugin_state();
    g_api = nullptr;
}

}  // extern "C"
