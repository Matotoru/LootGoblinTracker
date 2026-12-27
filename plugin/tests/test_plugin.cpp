// Unit tests for GTA VI (1.0.2.1 / VODKA) 100% Auto-Tracker C++ plugin core.
// Linked directly against vendor/gta6-modding-sdk/runtime/src/mock_backend.c.

#include "murmurhash3.h"
#include "native_hooks.h"
#include "telemetry_core.h"
#include "waypoint.h"
#include "../../launcher/sony_pad.h"
#include "native_blips.h"
#include "native_map_cam.h"
#include "vehicle_tracking.h"
#include "player_ped.h"
#include "collectible_scan.h"
#include "positive_cache.h"
#include "inventory_tracking.h"

#include <gta6mod/gta6mod.h>

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#endif

namespace {

using namespace lootgoblin;

int g_passed = 0;
int g_failed = 0;

#define CHECK(cond)                                                                              \
    do {                                                                                         \
        if (!(cond)) {                                                                           \
            std::fprintf(stderr, "  [FAIL] %s:%d: %s\n", __FILE__, __LINE__, #cond);             \
            ++g_failed;                                                                          \
            return;                                                                              \
        }                                                                                        \
    } while (0)

#define RUN_TEST(fn)                                                                             \
    do {                                                                                         \
        const int before = g_failed;                                                             \
        std::printf("[RUN ] %s\n", #fn);                                                         \
        fn();                                                                                    \
        if (g_failed == before) {                                                                \
            std::printf("[PASS] %s\n", #fn);                                                     \
            ++g_passed;                                                                          \
        }                                                                                        \
    } while (0)

bool approx(float a, float b, float eps = 1e-4f) {
    return std::fabs(a - b) <= eps;
}

// Record all non-query calls, including any accidental script blip creation.
struct WaypointHost {
    struct Write {
        uint64_t hash;
        std::vector<uint64_t> args;
        bool operator==(const Write&) const = default;
    };
    shvi_api api{};
    Write current{};
    std::vector<Write> writes;
    uint64_t slots[2]{};
    Vec3 position{-123.5f, 456.25f, 14.5f};
    bool active = true;
    bool allow_set = true;
    bool allow_off = true;
    int waits_before_activation = 0;
    int waits_before_removal = 0;
    bool confirmed = false;
    inline static WaypointHost* host = nullptr;

    WaypointHost() {
        host = this;
        api.size = sizeof(api);
        api.native_exists = [](uint64_t h) -> int {
            if (h == shvi_engine_hash("_0x43D5F41AED047FF0")) return host->allow_set;
            return h != shvi_engine_hash("_SET_NEW_WAYPOINT_AT_COORD") &&
                   h != shvi_engine_hash("SET_NEW_WAYPOINT");
        };
        api.native_init = [](uint64_t h) { host->current = {h, {}}; };
        api.native_push64 = [](uint64_t value) { host->current.args.push_back(value); };
        api.native_call = []() { return host->call(); };
        api.script_wait = [](uint32_t) {
            if (host->waits_before_activation > 0) --host->waits_before_activation;
            if (host->waits_before_removal > 0 && --host->waits_before_removal == 0) host->active = false;
        };
    }
    ~WaypointHost() { host = nullptr; }

    uint64_t* call() {
        if (current.hash == shvi_engine_hash("IS_WAYPOINT_ACTIVE")) {
            slots[0] = active && waits_before_activation == 0;
            confirmed = slots[0] != 0;
        } else if (current.hash == shvi_engine_hash("_GET_WAYPOINT_COORDS")) {
            const auto packed = pack_vec3_slots(confirmed ? position : Vec3{});
            slots[0] = packed.xy;
            slots[1] = packed.zw;
        } else {
            writes.push_back(current);
            if (current.hash == shvi_engine_hash("SET_WAYPOINT_OFF") && allow_off && !waits_before_removal) active = false;
        }
        return slots;
    }
};

void test_waypoint_delayed_activation_only_writes_once() {
    WaypointHost game;
    TrackerWaypoint gps;
    game.waits_before_activation = 2;
    const auto result = gps.set(game.api, game.position);
    const std::vector<WaypointHost::Write> expected{
        {shvi_engine_hash("_0x43D5F41AED047FF0"), {shvi_f2u(-123.5f), shvi_f2u(456.25f), shvi_f2u(14.5f), 0}}
    };
    CHECK(game.writes == expected);
    CHECK(game.confirmed);
    CHECK(result.ok && result.active);
}

void test_waypoint_tick_only_never_fakes_wait() {
    WaypointHost game;
    TrackerWaypoint gps;
    game.waits_before_activation=2;
    CHECK(!gps.set(game.api, game.position, false).ok);
    CHECK(game.waits_before_activation==2);
    CHECK(game.writes.size()==1);
}

void test_waypoint_timeout_does_not_retry_or_claim_later_pin() {
    WaypointHost game;
    TrackerWaypoint gps;
    game.active = false;
    CHECK(!gps.set(game.api, game.position).ok);
    CHECK(game.writes.size() == 1);
    CHECK(game.writes.front().hash == shvi_engine_hash("_0x43D5F41AED047FF0"));
    game.active = true;
    gps.clear(game.api);
    CHECK(game.writes.size() == 1);
}

void test_waypoint_stale_active_coordinates_do_not_confirm_set() {
    WaypointHost game;
    TrackerWaypoint gps;
    auto requested = game.position;
    requested.y += 120;
    CHECK(!gps.set(game.api, requested).ok);
    CHECK(game.writes.size() == 1);
    gps.clear(game.api);
    CHECK(game.writes.size() == 1);
}

void test_waypoint_observer_forgets_replaced_target() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    game.writes.clear();
    game.position.y += 120;
    CHECK(gps.observe(game.api));
    game.active = false;
    CHECK(!gps.observe(game.api));
    CHECK(game.writes.empty());
}

void test_waypoint_manual_removal_releases_route_once() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    CHECK(game.writes.size() == 1);
    game.writes.clear();
    game.active = false;
    gps.observe(game.api);
    gps.observe(game.api);
    const std::vector<WaypointHost::Write> expected{{shvi_engine_hash("_0xACE77ABDA781F87A"), {}}};
    CHECK(game.writes == expected);
}

void test_waypoint_clear_preserves_player_replacement() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    game.writes.clear();
    game.position.x += 120;
    const auto result = gps.clear(game.api);
    CHECK(!result.ok && result.active);
    CHECK(game.active);
    CHECK(game.writes.empty());
}

void test_waypoint_failed_retarget_forgets_previous_pin() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    CHECK(!gps.set(game.api, {11, 22, 33}).ok);
    game.writes.clear();
    CHECK(!gps.clear(game.api).ok);
    CHECK(game.active && game.writes.empty());
}

void test_waypoint_delayed_removal_only_writes_once() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    game.writes.clear();
    game.waits_before_removal = 2;
    const auto result = gps.clear(game.api);
    CHECK(result.ok && !result.active);
    const std::vector<WaypointHost::Write> expected{
        {shvi_engine_hash("SET_WAYPOINT_OFF"), {}}, {shvi_engine_hash("_0xACE77ABDA781F87A"), {}}
    };
    CHECK(game.writes == expected);
}

void test_waypoint_clear_from_dashboard() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    game.writes.clear();
    CHECK(gps.clear(game.api).ok);
    CHECK(!game.active);
    gps.observe(game.api);
    const std::vector<WaypointHost::Write> expected{
        {shvi_engine_hash("SET_WAYPOINT_OFF"), {}}, {shvi_engine_hash("_0xACE77ABDA781F87A"), {}}
    };
    CHECK(game.writes == expected);
}

void test_waypoint_missing_native_never_claims_existing_pin() {
    WaypointHost game;
    TrackerWaypoint gps;
    game.allow_set = false;
    CHECK(!gps.set(game.api, game.position).ok);
    gps.clear(game.api);
    CHECK(game.writes.empty());
}

void test_waypoint_failed_clear_is_not_success() {
    WaypointHost game;
    TrackerWaypoint gps;
    CHECK(gps.set(game.api, game.position).ok);
    game.allow_off = false;
    CHECK(!gps.clear(game.api).ok);
}

void test_entity_ref_layout() {
    static_assert(sizeof(EntityRef) == 16);
    static_assert(sizeof(EntityRef) == sizeof(g6_entity));

    EntityRef empty{};
    CHECK(!empty.is_valid());

    EntityRef ped{0x1122334455667788ULL, 0x99AABBCCDDEEFF01ULL};
    CHECK(ped.is_valid());

    g6_entity g6e = g6_entity_make(ped.lo, ped.hi);
    CHECK(g6_entity_valid(g6e) != 0);
    CHECK(g6e.lo == ped.lo);
    CHECK(g6e.hi == ped.hi);
}

void test_vec3_two_slot_packing() {
    static_assert(sizeof(Vec3) == 16);
    static_assert(sizeof(Vec3Slots) == 16);

    const Vec3 original{-1234.5f, 5678.25f, 42.75f, 0.0f};
    const Vec3Slots packed = pack_vec3_slots(original);

    // Cross-check against gta6-modding-sdk's verified 1.0.2.1 packing helpers.
    uint64_t g6_slots[2] = {};
    g6_arg_vec3_packed(g6_slots, g6_vec3{original.x, original.y, original.z});
    CHECK(packed.xy == g6_slots[0]);
    CHECK(packed.zw == g6_slots[1]);

    const Vec3 unpacked = unpack_vec3_slots(packed);
    CHECK(approx(unpacked.x, original.x));
    CHECK(approx(unpacked.y, original.y));
    CHECK(approx(unpacked.z, original.z));
}

void test_murmurhash3_64() {
    // Empty string with seed=0 hashes to 0 in MurmurHash3_x64_128.
    CHECK(murmurhash3_64_model("") == 0ULL);
    CHECK(murmurhash3_64_raw("") == 0ULL);

    // Binary-verified GTA VI 1.0.2.1 model key test vector from gta6mod.h:
    // "enduro" -> 0xC63881012176A9D4
    constexpr uint64_t kEnduro = murmurhash3_64_model("enduro");
    static_assert(kEnduro == 0xC63881012176A9D4ULL);
    CHECK(kEnduro == 0xC63881012176A9D4ULL);

    // Case-insensitivity & backslash normalization.
    CHECK(murmurhash3_64_model("ENDURO") == kEnduro);
    CHECK(murmurhash3_64_model("EnDuRo") == kEnduro);
    CHECK(murmurhash3_64_model("props\\collectible_01") == murmurhash3_64_model("PROPS/COLLECTIBLE_01"));

    // Cross-check all lengths 1..40 (covering tails 1..15 and multi-block >16 bytes)
    // against gta6-modding-sdk's g6_model_key().
    std::string s;
    for (int len = 1; len <= 40; ++len) {
        s.push_back(static_cast<char>('a' + (len % 26)));
        const uint64_t ours = murmurhash3_64_model(s);
        const uint64_t ref = g6_model_key(s.c_str());
        CHECK(ours == ref);
        // Raw lower-64 must also match for already-lowercase strings.
        CHECK(murmurhash3_64_raw(s) == ref);
    }

    // Verify joaat32 matches g6_joaat for WORLD zone hash.
    CHECK(joaat32("WORLD") == natives1021::kZoneTypeWorld);
    CHECK(joaat32("WORLD") == g6_joaat("WORLD"));
}

void test_telemetry_json_schema() {
    TelemetrySample s{};
    s.ts_ms = 1733948018123ULL;
    s.pos = Vec3{123.45f, -456.78f, 12.34f, 0.0f};
    s.heading_rad = 1.570796f;
    s.in_vehicle = true;
    s.zone_hash = 0x9099ABE4u;

    const std::string json = serialize_telemetry_json(s);
    const std::string expected =
        "{\"type\":\"telemetry\",\"ts\":1733948018123,"
        "\"pos\":{\"x\":123.4500,\"y\":-456.7800,\"z\":12.3400},"
        "\"heading_rad\":1.570796,\"in_vehicle\":true,\"map_open\":false,\"zone_hash\":\"0x9099ABE4\"}";
    CHECK(json == expected);
    s.runtime_profile=RuntimeProfile::LmbNative;
    s.runtime_capabilities=RuntimePosition;
    CHECK(serialize_telemetry_json(s)==expected.substr(0,expected.size()-1)+
        ",\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":1}");
    s.runtime_capabilities=0xffffffffu;
    CHECK(serialize_telemetry_json(s)==expected.substr(0,expected.size()-1)+
        ",\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":31}");
    s.runtime_profile=RuntimeProfile::Legacy;
    CHECK(serialize_telemetry_json(s)==expected);

    // Non-finite floats must be sanitized to 0.0 so JSON remains valid.
    TelemetrySample bad{};
    bad.ts_ms = 42;
    bad.pos = Vec3{std::numeric_limits<float>::quiet_NaN(), std::numeric_limits<float>::infinity(), -0.0f, 0.0f};
    bad.heading_rad = -std::numeric_limits<float>::infinity();
    bad.in_vehicle = false;
    bad.zone_hash = 0u;
    const std::string bad_json = serialize_telemetry_json(bad);
    CHECK(bad_json.find("nan") == std::string::npos);
    CHECK(bad_json.find("inf") == std::string::npos);
    CHECK(bad_json.find("\"in_vehicle\":false") != std::string::npos);
    CHECK(bad_json.find("\"zone_hash\":\"0x00000000\"") != std::string::npos);
}

void test_pickup_config_ini_and_json() {
    PickupHookManager mgr_ini;
    const std::string ini_text =
        "# comment\n"
        "[pickup_natives]\n"
        "0x102D596C28D54642 = collectible,-1,COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM,0\n"
        "0x848A876352892F16 = stash,0,COLLECTABLE::COLLECTABLE_INCREMENT_NUM_TURNED_IN,0\n";
    CHECK(mgr_ini.load_ini_text(ini_text));
    CHECK(mgr_ini.binding_count() == 2);

    const auto* b1 = mgr_ini.find_binding(0x102D596C28D54642ULL);
    CHECK(b1 != nullptr);
    CHECK(b1->category == "collectible");
    CHECK(b1->item_arg_index == -1);
    CHECK(b1->name == "COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM");

    PickupHookManager mgr_json;
    const std::string json_text = R"({
      "schema_version": 1,
      "natives": [
        {
          "native_id": "0x102D596C28D54642",
          "name": "COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM",
          "category": "collectible",
          "item_arg_index": -1,
          "arg_is_string": false
        },
        {
          "native_id": "0xAABBCCDDEEFF0011",
          "name": "CUSTOM_STRING_PICKUP",
          "category": "letter_scrap",
          "item_arg_index": 0,
          "arg_is_string": true
        }
      ]
    })";
    CHECK(mgr_json.load_json_text(json_text));
    CHECK(mgr_json.binding_count() == 2);
    const auto* b2 = mgr_json.find_binding(0xAABBCCDDEEFF0011ULL);
    CHECK(b2 != nullptr);
    CHECK(b2->category == "letter_scrap");
    CHECK(b2->arg_is_string == true);
}

void test_pickup_hook_dispatch_and_dedup() {
    PickupHookManager mgr(500);
    PickupNativeBinding b_ret{};
    b_ret.native_id = natives1021::kCollectableGetPickupItem;
    b_ret.category = "collectible";
    b_ret.item_arg_index = -1;
    mgr.add_binding(b_ret);

    PickupNativeBinding b_str{};
    b_str.native_id = 0xDEADBEEFCAFEBABEULL;
    b_str.category = "hidden_package";
    b_str.item_arg_index = 0;
    b_str.arg_is_string = true;
    mgr.add_binding(b_str);

    // Verify bind_all installs hooks for every registered binding.
    const std::size_t installed = mgr.bind_all([](const PickupNativeBinding&) { return true; });
    CHECK(installed == 2);
    CHECK(mgr.bound_count() == 2);
    CHECK(mgr.is_bound(natives1021::kCollectableGetPickupItem));

    std::vector<std::string> packets;
    UdpTelemetrySender sender;
    sender.set_test_sink([&](const std::string& p) {
        packets.push_back(p);
        return true;
    });

    const Vec3 pos{10.0f, 20.0f, 3.0f, 0.0f};
    const uint64_t ret_slots[1] = {0xC63881012176A9D4ULL};

    // First call emits progress_update with source="runtime_hook".
    CHECK(mgr.on_native_invoked(
        natives1021::kCollectableGetPickupItem, nullptr, 0, ret_slots, 1, pos, 0x9099ABE4u, 1000, sender));
    CHECK(packets.size() == 1);
    CHECK(packets[0].find("\"type\":\"progress_update\"") != std::string::npos);
    CHECK(packets[0].find("\"source\":\"runtime_hook\"") != std::string::npos);
    CHECK(packets[0].find("\"native_id\":\"0x102D596C28D54642\"") != std::string::npos);
    CHECK(packets[0].find("\"item_hash\":\"0xC63881012176A9D4\"") != std::string::npos);

    // Duplicate call within 500 ms dedup window is suppressed.
    CHECK(!mgr.on_native_invoked(
        natives1021::kCollectableGetPickupItem, nullptr, 0, ret_slots, 1, pos, 0x9099ABE4u, 1200, sender));
    CHECK(packets.size() == 1);

    // Call after dedup window emits again.
    CHECK(mgr.on_native_invoked(
        natives1021::kCollectableGetPickupItem, nullptr, 0, ret_slots, 1, pos, 0x9099ABE4u, 1600, sender));
    CHECK(packets.size() == 2);

    // String argument hook hashes string with MurmurHash3_x64_128 (low 64 bits).
    const char* item_name = "enduro";
    const uint64_t str_args[1] = {reinterpret_cast<uint64_t>(item_name)};
    ProgressUpdateEvent ev{};
    CHECK(mgr.on_native_invoked(
        0xDEADBEEFCAFEBABEULL, str_args, 1, nullptr, 0, pos, 0x12345678u, 2000, sender, &ev));
    CHECK(ev.item_hash == 0xC63881012176A9D4ULL);
    CHECK(ev.source == "runtime_hook");
    CHECK(packets.size() == 3);
    // A membership query is not positive collectible evidence on false /
    // missing return. An empty pickup result is not an item either.
    PickupNativeBinding membership{};
    membership.native_id = 0xCE80C3D0540CAD29ULL;
    membership.category = "collectible";
    membership.item_arg_index = 1;
    mgr.add_binding(membership);
    const uint64_t args[2] = {123, 456};
    const uint64_t no = 0, yes = 1;
    CHECK(!mgr.on_native_invoked(membership.native_id, args, 2, &no, 1, pos, 0, 3000, sender));
    CHECK(!mgr.on_native_invoked(membership.native_id, args, 2, nullptr, 0, pos, 0, 3001, sender));
    CHECK(!mgr.on_native_invoked(natives1021::kCollectableGetPickupItem, nullptr, 0, &no, 1, pos, 0, 3002, sender));
    CHECK(!mgr.on_native_invoked(membership.native_id, args, 1, &yes, 1, pos, 0, 3003, sender));
    CHECK(packets.size() == 3);
    CHECK(mgr.on_native_invoked(membership.native_id, args, 2, &yes, 1, pos, 0, 3004, sender));
    CHECK(packets.size() == 4);
}

void test_udp_loopback_send_recv() {
#if defined(_WIN32)
    WSADATA wsa{};
    CHECK(WSAStartup(MAKEWORD(2, 2), &wsa) == 0);

    SOCKET rx = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    CHECK(rx != INVALID_SOCKET);

    sockaddr_in bind_addr{};
    bind_addr.sin_family = AF_INET;
    bind_addr.sin_port = 0;  // ephemeral port
    CHECK(inet_pton(AF_INET, "127.0.0.1", &bind_addr.sin_addr) == 1);
    CHECK(::bind(rx, reinterpret_cast<const sockaddr*>(&bind_addr), sizeof(bind_addr)) == 0);

    sockaddr_in actual_addr{};
    int addr_len = sizeof(actual_addr);
    CHECK(::getsockname(rx, reinterpret_cast<sockaddr*>(&actual_addr), &addr_len) == 0);
    const uint16_t port = ntohs(actual_addr.sin_port);
    CHECK(port != 0);

    DWORD timeout_ms = 500;
    ::setsockopt(rx, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout_ms), sizeof(timeout_ms));

    UdpTelemetrySender tx;
    CHECK(tx.open("127.0.0.1", port));

    TelemetrySample sample{};
    sample.ts_ms = 999999;
    sample.pos = Vec3{100.5f, -200.25f, 15.0f, 0.0f};
    sample.heading_rad = 0.785398f;
    sample.in_vehicle = false;
    sample.zone_hash = 0xABCDEF01u;

    const std::string expected = serialize_telemetry_json(sample);
    CHECK(tx.send_telemetry(sample));

    char recv_buf[512] = {};
    const int n = ::recv(rx, recv_buf, static_cast<int>(sizeof(recv_buf) - 1), 0);
    CHECK(n == static_cast<int>(expected.size()));
    CHECK(std::string(recv_buf, static_cast<std::size_t>(n)) == expected);

    // The production sender orders all three paths even at identical times.
    auto packet = [&]() {
        const int size = ::recv(rx, recv_buf, sizeof(recv_buf), 0);
        return size > 0 ? std::string(recv_buf, size) : std::string{};
    };
    CHECK(tx.begin_stream());
    CHECK(tx.send_telemetry(sample));
    const auto first = packet();
    const std::string prefix = expected.substr(0, expected.size()-1) + ",\"sender_id\":\"";
    CHECK(first.starts_with(prefix));
    const auto id = first.substr(prefix.size(), 32);
    CHECK(id.size()==32 && id.find_first_not_of("0123456789abcdef")==std::string::npos);
    CHECK(first==prefix+id+"\",\"sender_seq\":1}");
    ProgressUpdateEvent event{};
    event.ts_ms=sample.ts_ms;
    event.category="stunts";
    event.item_hash=0xf8008cf3;
    event.native_id=0x37fd10c1898043d5ULL;
    event.completion_state=1;
    CHECK(tx.send_progress_update(event));
    auto expectedEvent=serialize_progress_update_json(event);
    expectedEvent.pop_back();
    CHECK(packet()==expectedEvent+",\"sender_id\":\""+id+"\",\"sender_seq\":2}");
    CHECK(tx.send(R"({"type":"live_action_pickup","ts":999999})"));
    CHECK(packet()=="{\"type\":\"live_action_pickup\",\"ts\":999999,\"sender_id\":\""+id+"\",\"sender_seq\":3}");
    CHECK(tx.begin_stream());
    CHECK(tx.send_telemetry(sample));
    const auto next = packet();
    CHECK(next.starts_with(prefix) && next.substr(prefix.size(),32)!=id && next.ends_with("\"sender_seq\":1}"));

    tx.close();
    closesocket(rx);
    WSACleanup();
#endif
}

struct MockWorldState {
    const g6_host_api* host = nullptr;
    EntityRef player_ped{0xCAFE000000000001ULL, 0x0000000000000042ULL};
    Vec3 player_pos{350.0f, -1200.5f, 22.25f, 0.0f};
    float heading_rad = 2.356194f;
    bool in_vehicle = true;
    uint32_t zone_hash = 0x55AA1234u;
    TelemetryCadence cadence{150};
    UdpTelemetrySender sender;
    std::vector<std::string> emitted;
};

void G6_CALL mock_player_ped_id(g6_native_call* call, void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    call->ret[0] = st->player_ped.lo;
    call->ret[1] = st->player_ped.hi;
}

void G6_CALL mock_get_entity_coords(g6_native_call* call, void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    // Verify 16-byte entity ref arrived intact in slots 0 and 1.
    if (call->argc >= 2 && call->args[0] == st->player_ped.lo && call->args[1] == st->player_ped.hi) {
        g6_set_vec3_packed(call->ret, g6_vec3{st->player_pos.x, st->player_pos.y, st->player_pos.z});
    }
}

void G6_CALL mock_get_entity_heading(g6_native_call* call, void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    if (call->argc >= 2 && call->args[0] == st->player_ped.lo && call->args[1] == st->player_ped.hi) {
        call->ret[0] = g6_arg_float(st->heading_rad);
    }
}

void G6_CALL mock_is_ped_in_any_vehicle(g6_native_call* call, void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    if (call->argc >= 2 && call->args[0] == st->player_ped.lo && call->args[1] == st->player_ped.hi) {
        call->ret[0] = g6_arg_bool(st->in_vehicle ? 1 : 0);
    }
}

void G6_CALL mock_get_zones_at_coord(g6_native_call* call, void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    if (call->argc >= 4) {
        const g6_vec3 v = g6_slots_vec3_packed(call->args);
        if (approx(v.x, st->player_pos.x) && approx(v.y, st->player_pos.y) && approx(v.z, st->player_pos.z)) {
            auto* arr = reinterpret_cast<uint64_t*>(static_cast<uintptr_t>(call->args[3]));
            if (arr && arr[0] >= 1) {
                arr[1] = static_cast<uint64_t>(st->zone_hash);
            }
        }
    }
}

void G6_CALL mock_tracker_tick(void* user) {
    auto* st = static_cast<MockWorldState*>(user);
    const uint64_t now = st->host->game_time_ms();
    if (!st->cadence.should_emit(now)) return;

    // 1. PLAYER_PED_ID -> 16-byte EntityRef
    g6_native_call c{};
    c.size = sizeof(c);
    c.argc = 0;
    if (st->host->native_invoke_hash(natives1021::kPlayerPedId, &c) != G6_OK) return;
    EntityRef ped{c.ret[0], c.ret[1]};
    if (!ped.is_valid()) return;

    // 2. GET_ENTITY_COORDS -> 2-slot Vector3
    std::memset(&c, 0, sizeof(c));
    c.size = sizeof(c);
    c.argc = 3;
    c.args[0] = ped.lo;
    c.args[1] = ped.hi;
    c.args[2] = 1;
    st->host->native_invoke_hash(natives1021::kGetEntityCoords, &c);
    const Vec3 pos = unpack_vec3_slots(c.ret);

    // 3. GET_ENTITY_HEADING -> radians
    std::memset(&c, 0, sizeof(c));
    c.size = sizeof(c);
    c.argc = 2;
    c.args[0] = ped.lo;
    c.args[1] = ped.hi;
    st->host->native_invoke_hash(natives1021::kGetEntityHeading, &c);
    const float heading_rad = g6_ret_float(c.ret[0]);

    // 4. IS_PED_IN_ANY_VEHICLE -> bool
    std::memset(&c, 0, sizeof(c));
    c.size = sizeof(c);
    c.argc = 3;
    c.args[0] = ped.lo;
    c.args[1] = ped.hi;
    c.args[2] = 0;
    st->host->native_invoke_hash(natives1021::kIsPedInAnyVehicle, &c);
    const bool in_veh = (c.ret[0] & 0xFFULL) != 0;

    // 5. MAP::_GET_ALL_ZONES_OF_TYPE_AT_COORD -> packed 2-slot Vector3 + zoneType + array
    uint64_t zone_arr[17] = {};
    zone_arr[0] = 16;
    const Vec3Slots packed = pack_vec3_slots(pos);
    std::memset(&c, 0, sizeof(c));
    c.size = sizeof(c);
    c.argc = 4;
    c.args[0] = packed.xy;
    c.args[1] = packed.zw;
    c.args[2] = natives1021::kZoneTypeWorld;
    c.args[3] = g6_arg_ptr(zone_arr);
    st->host->native_invoke_hash(natives1021::kGetAllZonesOfTypeAtCoord, &c);
    const uint32_t zone_hash = static_cast<uint32_t>(zone_arr[1] & 0xFFFFFFFFULL);

    TelemetrySample sample{};
    sample.ts_ms = now;
    sample.pos = pos;
    sample.heading_rad = heading_rad;
    sample.in_vehicle = in_veh;
    sample.zone_hash = zone_hash;
    st->sender.send_telemetry(sample);
}

void test_player_ped_avoids_phone_detour() {
    WaypointHost mock;
    mock.api.native_call = []() {
        auto* host = WaypointHost::host;
        host->writes.push_back(host->current);
        return host->slots;
    };
    mock.slots[0] = 17;
    mock.slots[1] = 42;
    const auto ped = read_local_player_ped(mock.api);
    CHECK(ped.lo == 17 && ped.hi == 42);
    CHECK(mock.current.hash == shvi_engine_hash("GET_PLAYER_PED"));
    CHECK(mock.current.args.size() == 1 && mock.current.args[0] == 0);
    mock.slots[0] = mock.slots[1] = 0;
    CHECK(!read_local_player_ped(mock.api).is_valid());
    CHECK(mock.writes.size() == 2 && mock.current.hash == shvi_engine_hash("GET_PLAYER_PED"));
    mock.api.native_exists = [](uint64_t h)->int {return h == natives1021::kGetPlayerPed;};
    read_local_player_ped(mock.api);
    CHECK(mock.current.hash == natives1021::kGetPlayerPed && mock.current.args.size() == 1);
    mock.api.native_exists = [](uint64_t h)->int {return h == natives1021::kPlayerPedId;};
    read_local_player_ped(mock.api);
    CHECK(mock.current.hash == natives1021::kPlayerPedId && mock.current.args.empty());
    mock.api.native_exists = [](uint64_t)->int {return 0;};
    CHECK(!read_local_player_ped(mock.api).is_valid() && mock.writes.size() == 4);
}

void test_mock_backend_end_to_end_tick() {
    const g6_host_api* host = g6_get_host_api();
    CHECK(host != nullptr);

    MockWorldState world{};
    world.host = host;
    world.sender.set_test_sink([&](const std::string& payload) {
        world.emitted.push_back(payload);
        return true;
    });

    CHECK(g6_mock_register_native(natives1021::kPlayerPedId, mock_player_ped_id, &world) == G6_OK);
    CHECK(g6_mock_register_native(natives1021::kGetEntityCoords, mock_get_entity_coords, &world) == G6_OK);
    CHECK(g6_mock_register_native(natives1021::kGetEntityHeading, mock_get_entity_heading, &world) == G6_OK);
    CHECK(g6_mock_register_native(natives1021::kIsPedInAnyVehicle, mock_is_ped_in_any_vehicle, &world) == G6_OK);
    CHECK(g6_mock_register_native(natives1021::kGetAllZonesOfTypeAtCoord, mock_get_zones_at_coord, &world) == G6_OK);

    g6_script_desc desc{};
    desc.size = sizeof(desc);
    desc.name = "lootgoblin_auto_tracker_test";
    desc.tick = mock_tracker_tick;
    desc.user = &world;

    g6_script_id sid = 0;
    CHECK(host->script_register(&desc, &sid) == G6_OK);

    // Step 1: tick runs at t=0 (emits immediately), then advances mock clock to t=50 ms.
    CHECK(g6_mock_step(50) == G6_OK);
    CHECK(world.emitted.size() == 1);
    CHECK(world.emitted[0].find("\"x\":350.0000") != std::string::npos);
    CHECK(world.emitted[0].find("\"y\":-1200.5000") != std::string::npos);
    CHECK(world.emitted[0].find("\"z\":22.2500") != std::string::npos);
    CHECK(world.emitted[0].find("\"heading_rad\":2.356194") != std::string::npos);
    CHECK(world.emitted[0].find("\"in_vehicle\":true") != std::string::npos);
    CHECK(world.emitted[0].find("\"zone_hash\":\"0x55AA1234\"") != std::string::npos);

    // Step 2: tick runs at t=50 ms (50 < 150 -> rate-limited), then advances mock clock to t=150 ms.
    CHECK(g6_mock_step(100) == G6_OK);
    CHECK(world.emitted.size() == 1);

    // Step 3: tick runs at t=150 ms (150 >= 150 -> emits second packet with updated state).
    world.in_vehicle = false;
    world.player_pos.x = 400.0f;
    CHECK(g6_mock_step(150) == G6_OK);
    CHECK(world.emitted.size() == 2);
    CHECK(world.emitted[1].find("\"x\":400.0000") != std::string::npos);
    CHECK(world.emitted[1].find("\"in_vehicle\":false") != std::string::npos);

    CHECK(host->script_unregister(sid) == G6_OK);
}

void test_pending_waypoint_arrival() {
    PendingWaypointCmd cmd{PendingWaypointCmd::Kind::Set, 10, 20};
    CHECK(cmd.matches_clear(10, 20, std::nullopt));
    CHECK(!cmd.matches_clear(12, 20, Vec3{12, 20, 0}));
    cmd = {};
    CHECK(cmd.matches_clear(12, 20, Vec3{12, 20, 0}));
    CHECK(!cmd.matches_clear(10, 20, std::nullopt));
}

void test_shop_preview_and_inventory_acquisition() {
    WaypointHost game;
    static uint64_t owned;
    game.api.native_call = []() -> uint64_t* {
        const auto& call = WaypointHost::host->current;
        static uint64_t zero = 0, visible = 1;
        if (call.hash == shvi_engine_hash("UNLOCK_IS_VISIBLE") ||
            call.hash == shvi_engine_hash("UNLOCK_IS_UNLOCKED")) return &visible;
        if (call.hash == 100 && call.args == std::vector<uint64_t>{4, 17, 0}) return &owned;
        return &zero;
    };
    const int32_t ids[] = {3, 4};
    owned = 0;
    CHECK(!inventory_owns_kit(game.api, {1, 2}, 17, 100, 200, ids, 2));
    owned = 1;
    CHECK(inventory_owns_kit(game.api, {1, 2}, 17, 100, 200, ids, 2));
    CHECK(!inventory_owns_kit(game.api, {1, 2}, 18, 100, 200, ids, 2));
}

void test_live_collection_cycle() {
    CollectibleScan scan;
    std::unordered_set<uint32_t> visited;
    std::vector<uint32_t> reports;
    const auto first = kCollectibleHashes[0].hash;
    const auto last = kCollectibleHashes[kCollectibleHashCount - 1].hash;
    bool picked = false;
    size_t calls = 0;
    auto read = [&](uint32_t key) {
        ++calls;
        visited.insert(key);
        return key == first ? 1 : (key == last ? (picked ? 2 : 0) : -1);
    };
    std::vector<uint32_t> pickups;
    auto emit = [&](uint32_t key, bool fresh) {
        reports.push_back(key);
        if (fresh) pickups.push_back(key);
    };
    auto step = [&](uint64_t time) {
        calls = 0;
        scan.step(time, read, emit);
        return calls <= 300;
    };
    for (int tick = 0; tick < 6; ++tick) CHECK(step(1000 + tick * 150));
    CHECK(visited.size() == 1508);
    CHECK(visited.count(0x94CD88A2u) == 0);
    for (auto key : {0xB74F8002u, 0x62D8E946u, 0xBDDB04F2u, 0x01832C64u}) CHECK(visited.count(key));
    CHECK(reports == std::vector<uint32_t>{first});
    picked = true;
    for (int tick = 0; tick < 12; ++tick) CHECK(step(1900 + tick * 150));
    CHECK(reports.size() == 2 && reports.back() == last);
    for (int tick = 0; tick < 12; ++tick) CHECK(step(32000 + tick * 150));
    CHECK(reports.size() == 4 && reports[2] == first && reports[3] == last);
    CHECK(pickups == std::vector<uint32_t>{last});
}

void test_vehicle_driver_seat() {
    WaypointHost game;
    static bool passenger;
    game.api.native_call = []() -> uint64_t* {
        auto& current = WaypointHost::host->current;
        static uint64_t slots[2];
        if (current.hash == shvi_engine_hash("GET_VEHICLE_PED_IS_USING") &&
            current.args == std::vector<uint64_t>{1, 2, 0}) {
            slots[0] = 3; slots[1] = 4;
        } else if (current.hash == shvi_engine_hash("GET_PED_IN_VEHICLE_SEAT") &&
                   current.args == std::vector<uint64_t>{3, 4, 0xFFFFFFFFu}) {
            slots[0] = 1; slots[1] = passenger ? 5 : 2;
        } else if (current.hash == shvi_engine_hash("GET_ENTITY_MODEL") &&
                   current.args == std::vector<uint64_t>{3, 4}) {
            slots[0] = 0x4892BE1F9E76DE37ULL;
        } else return nullptr;
        return slots;
    };
    std::unordered_set<uint32_t> reported;
    std::vector<std::string> packets;
    UdpTelemetrySender sender;
    sender.set_test_sink([&](const std::string& payload) {
        packets.push_back(payload);
        return true;
    });
    TelemetrySample sample{};
    sample.in_vehicle = true;
    auto scan = [&]() {
        scan_driven_vehicle(game.api, {1, 2}, sample, reported,
                            [&](const ProgressUpdateEvent& ev) { sender.send_progress_update(ev); });
    };
    passenger = true;
    scan();
    CHECK(packets.empty());
    passenger = false;
    scan();
    scan();
    CHECK(packets.size() == 1);
    CHECK(packets.front().find("\"category\":\"vehicles\"") != std::string::npos);
    CHECK(packets.front().find("\"source\":\"vehicle_driven\"") != std::string::npos);
    CHECK(packets.front().find("\"item_hash\":\"0x00000000C1E908D2\"") != std::string::npos);
}

void test_vehicle_compendium_model_keys() {
    CHECK(vehicle_compendium_key(0x4892BE1F9E76DE37ULL) == 0xC1E908D2u); // Banshee
    CHECK(vehicle_compendium_key(0x10880FEC5B245C35ULL) == 0xE54C8BCFu); // airgator -> airboat
    CHECK(vehicle_compendium_key(0x9E76DE37ULL) == 0u);
    CHECK(vehicle_compendium_key(0ULL) == 0u);
}

void test_sony_pad_reports() {
    using namespace lootgoblin_overlay;
    unsigned char usb[64]={1};
    usb[1]=usb[2]=128; usb[6]=200; usb[8]=0x81;
    SonyPadState s{};
    CHECK(decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s));
    CHECK(s.buttons==0x8009 && s.rt==200 && !s.moved);
    usb[8]=8;
    CHECK(decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s) && !s.buttons && s.rt==200);
    usb[6]=0; usb[8]=0x88;
    CHECK(decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s) && s.buttons==0x8000 && !s.rt);
    usb[8]=6;
    CHECK(decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s) && s.buttons==4 && !s.rt);
    usb[8]=0x28;
    CHECK(decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s) && !s.buttons);
    usb[0]=0x32;
    CHECK(!decodeSonyPad(0x054c,0x0ce6,usb,sizeof usb,s));
    usb[0]=1;
    unsigned char bt[78]={0x31};
    bt[2]=255; bt[3]=128; bt[7]=180; bt[9]=0x88;
    CHECK(decodeSonyPad(0x054c,0x0df2,bt,sizeof bt,s));
    CHECK(s.buttons==0x8000 && s.rt==180 && s.moved);
    unsigned char basic[10]={1,128,128,0,0,0x85,0,0,0,141};
    CHECK(decodeSonyPad(0x054c,0x0ce6,basic,sizeof basic,s));
    CHECK(s.buttons==0x8006 && s.rt==141);
    unsigned char padded[78]={};
    std::memcpy(padded,basic,sizeof basic);
    CHECK(decodeSonyPad(0x054c,0x0ce6,padded,sizeof padded,s) && s.buttons==0x8006 && s.rt==141);
    basic[5]=8; basic[9]=0;
    CHECK(decodeSonyPad(0x054c,0x0ce6,basic,sizeof basic,s) && !s.buttons && !s.rt);
    CHECK(!decodeSonyPad(1,0x0ce6,usb,sizeof usb,s));
    CHECK(!decodeSonyPad(0x054c,1,usb,sizeof usb,s));
    CHECK(!decodeSonyPad(0x054c,0x0ce6,bt,9,s));
    CHECK(!decodeSonyPad(0x054c,0x0ce6,usb,12,s));
}

void test_resync_reads_current_slot_not_positive_cache() {
    std::unordered_set<uint32_t> cache;
    size_t added = 0, reads = 0;
    int sample = 1; // 0 = absent, -1 = unavailable
    auto current = [&]{ ++reads; return sample > 0; };
    CHECK(report_current_positive(cache, 42, false, added, current));
    CHECK(!report_current_positive(cache, 42, false, added, current));
    CHECK(added==1 && reads==1);
    CHECK(report_current_positive(cache, 42, true, added, current));
    CHECK(added==1 && reads==2);
    sample=0; // slot B has no such item
    CHECK(!report_current_positive(cache, 42, true, added, current));
    CHECK(cache.empty());
    sample=1;
    CHECK(report_current_positive(cache, 42, false, added, current));
    sample=-1;
    CHECK(!report_current_positive(cache, 42, true, added, current));
    CHECK(cache.empty() && reads==5);
}

void test_loot_container_tracker() {
    LootContainerTracker tracker;
    LootCompletionEvent ev{};
    const Vec3 ppos{100.0f, 200.0f, 5.0f, 0.0f};
    const Vec3 bpos{102.0f, 201.5f, 5.0f, 0.0f};

    // Walking past without target never emits
    CHECK(!tracker.update(1000, ppos, false, 0, 0, Vec3{}, true, false, ev));
    CHECK(!tracker.update(1600, ppos, false, 0, 0, Vec3{}, false, false, ev));

    // Reject zero coords or > 12m away
    CHECK(!tracker.update(2000, ppos, true, 11, 0, Vec3{0.0f, 0.0f, 0.0f, 0.0f}, true, true, ev));
    CHECK(!tracker.update(2100, ppos, true, 12, 0, Vec3{125.0f, 200.0f, 5.0f, 0.0f}, true, true, ev));

    // Active target transitioning false -> true emits once with exact entity coords
    CHECK(!tracker.update(3000, ppos, true, 101, 202, bpos, true, false, ev));
    CHECK(tracker.update(3400, ppos, true, 101, 202, bpos, true, true, ev));
    CHECK(ev.pos.x == bpos.x && ev.pos.y == bpos.y);
    CHECK(ev.confirmed && ev.lo==101 && ev.hi==202);
    CHECK(!tracker.update(3600, ppos, true, 101, 202, bpos, true, true, ev));

    // Brief flicker (< 400ms) with native present never emits
    CHECK(!tracker.update(5000, ppos, true, 303, 0, Vec3{108.0f, 200.0f, 5.0f, 0.0f}, true, false, ev));
    CHECK(!tracker.update(5200, ppos, false, 0, 0, Vec3{}, true, false, ev));

    // An animation ending at the box is not a confirmed pickup.
    CHECK(!tracker.update(6000, ppos, true, 304, 0, bpos, true, false, ev));
    CHECK(!tracker.update(6500, ppos, false, 0, 0, Vec3{}, true, false, ev));
    CHECK(tracker.update(6700, ppos, true, 304, 0, bpos, true, true, ev));

    // prev_is_fully_looted == true emits immediately even if < 400ms
    CHECK(!tracker.update(9000, ppos, true, 305, 0, Vec3{108.0f, 200.0f, 5.0f, 0.0f}, true, false, ev));
    CHECK(tracker.update(9150, ppos, false, 0, 0, Vec3{}, true, false, ev, true));
    CHECK(ev.confirmed && ev.lo==305);
    CHECK(ev.pos.x == 108.0f && ev.pos.y == 200.0f);

    // No native confirmation: neither holding, clearing nor switching awards A.
    CHECK(!tracker.update(10000,ppos,true,501,0,bpos,false,false,ev));
    CHECK(!tracker.update(10500,ppos,true,502,0,ppos,false,false,ev));
    CHECK(!tracker.update(11000,ppos,false,0,0,Vec3{},false,false,ev));
    // A canceled target cannot mask a one-frame confirmed B on a direct handoff.
    CHECK(!tracker.update(12000,ppos,true,503,0,bpos,true,false,ev));
    CHECK(tracker.update(12500,ppos,true,504,0,bpos,true,true,ev));
    CHECK(ev.confirmed && ev.lo==504);
    CHECK(tracker.update(12600,ppos,true,505,0,bpos,true,true,ev));
    CHECK(ev.confirmed && ev.lo==505);
    CHECK(!tracker.update(12700,ppos,true,504,0,bpos,true,true,ev));

    CHECK(!tracker.update(27000,ppos,true,601,71,bpos,true,false,ev));
    CHECK(tracker.update(27100,ppos,true,602,72,ppos,true,false,ev,true));
    CHECK(ev.confirmed && ev.lo==601 && ev.hi==71 && ev.pos.x==bpos.x);

    // Reset clears remembered entity dedup
    tracker.reset();
    CHECK(tracker.update(30000, ppos, true, 101, 202, bpos, true, true, ev));
}

void test_native_blip_manager_and_parser() {
    // 1. Parser test: clear and set commands with 48-blip cap
    bool is_clear = false;
    float scale = 1.0f;
    std::vector<OverlayBlipSpec> parsed;
    CHECK(parse_overlay_blips_command(R"({"cmd":"clear_overlay_blips"})", is_clear, scale, parsed));
    CHECK(is_clear);
    CHECK(parsed.empty());

    std::string big = R"({"cmd":"set_overlay_blips","scale":1.25,"blips":[)";
    for (int i = 0; i < 140; ++i) {
        if (i) big += ',';
        big += "[" + std::to_string(i * 10) + "," + std::to_string(-i * 5) + "," + std::to_string(i % 4) + "]";
    }
    big += "]}";
    CHECK(parse_overlay_blips_command(big, is_clear, scale, parsed, NativeBlipManager::kMaxBlips));
    CHECK(!is_clear);
    CHECK(std::fabs(scale - 1.25f) < 0.01f);
    CHECK(parsed.size() == NativeBlipManager::kMaxBlips);
    CHECK(parsed[0].x == 0 && parsed[0].y == 0 && parsed[0].style_hash == overlay_style_for_kind(0));
    CHECK(parsed[1].x == 10 && parsed[1].y == -5 && parsed[1].style_hash == overlay_style_for_kind(1));
    CHECK(parsed[2].x == 20 && parsed[2].y == -10 && parsed[2].style_hash == overlay_style_for_kind(2));

    // Malformed command bodies must never be treated as destructive updates.
    for (const auto* invalid : {
        R"({"cmd":"unrelated","note":"clear_overlay_blips"})",
        R"({"cmd":"set_overlay_blips"})",
        R"({"cmd":"set_overlay_blips","blips":[[1,2,0],[3]]})",
        R"({"cmd":"set_overlay_blips","blips":[[99999999999999999,2,0]]})",
        R"({"cmd":"clear_overlay_blips"} trailing)",
        R"({"cmd":"clear_overlay_blips","cmd":"set_waypoint"})"
    }) {
        CHECK(!parse_overlay_blips_command(invalid, is_clear, scale, parsed));
    }

    // 2. NativeBlipManager diff reconciliation + cleanup
    struct MockState {
        uint64_t op = 0;
        std::vector<uint64_t> args;
        uint64_t ret[2]{};
        int32_t next_handle = 100;
        int adds = 0;
        int removes = 0;
        int scales = 0;
        bool bad_args = false;
        std::vector<int32_t> alive;
    };
    static MockState* s_mock = nullptr;
    MockState st;
    s_mock = &st;

    shvi_api api{};
    api.size = sizeof(api);
    api.abi_major = SHVI_ABI_MAJOR;
    api.abi_minor = SHVI_ABI_MINOR;
    api.native_exists = [](uint64_t) -> int { return 1; };
    api.native_init = [](uint64_t h) { s_mock->op = h; s_mock->args.clear(); };
    api.native_push64 = [](uint64_t v) { s_mock->args.push_back(v); };
    api.native_call = []() -> uint64_t* {
        s_mock->ret[0] = s_mock->ret[1] = 0;
        if (s_mock->op == shvi_engine_hash("BLIP_ADD_FOR_COORDS")) {
            if (s_mock->args.size() != 3) s_mock->bad_args = true;
            const int32_t h = s_mock->next_handle++;
            s_mock->alive.push_back(h);
            ++s_mock->adds;
            s_mock->ret[0] = static_cast<uint64_t>(h);
        } else if (s_mock->op == shvi_engine_hash("REMOVE_BLIP")) {
            if (s_mock->args.size() != 1) s_mock->bad_args = true;
            const auto* slot = reinterpret_cast<const int64_t*>(s_mock->args[0]);
            const int32_t h = static_cast<int32_t>(*slot);
            auto it = std::find(s_mock->alive.begin(), s_mock->alive.end(), h);
            if (it != s_mock->alive.end()) s_mock->alive.erase(it);
            ++s_mock->removes;
        } else if (s_mock->op == shvi_engine_hash("DOES_BLIP_EXIST")) {
            const int32_t h = static_cast<int32_t>(s_mock->args[0]);
            const bool alive = std::find(s_mock->alive.begin(), s_mock->alive.end(), h) != s_mock->alive.end();
            s_mock->ret[0] = alive ? 1ULL : 0ULL;
        } else if (s_mock->op == shvi_engine_hash("SET_BLIP_SCALE")) {
            ++s_mock->scales;
            s_mock->ret[0] = 1ULL;
        }
        return s_mock->ret;
    };

    NativeBlipManager mgr;
    std::vector<OverlayBlipSpec> batch1 = {
        {100, 200, 20, overlay_style_for_kind(0)},
        {300, 400, 20, overlay_style_for_kind(2)},
    };
    CHECK(mgr.apply_desired(api, batch1, 1.0f) == 2);
    CHECK(!st.bad_args && st.adds == 2 && st.removes == 0 && st.alive.size() == 2);

    // Update: keep (100,200), remove (300,400), add (500,600), and rescale to 1.3
    std::vector<OverlayBlipSpec> batch2 = {
        {100, 200, 20, overlay_style_for_kind(0)},
        {500, 600, 20, overlay_style_for_kind(1)},
    };
    CHECK(mgr.apply_desired(api, batch2, 1.3f) == 2);
    CHECK(!st.bad_args && st.adds == 3 && st.removes == 1 && st.alive.size() == 2 && st.scales == 2);

    mgr.clear_all(api);
    CHECK(mgr.count() == 0 && st.removes == 3 && st.alive.empty());
    s_mock = nullptr;
}

void test_native_map_cam_projection_and_unproject() {
    using namespace lootgoblin_map;
    NativeMapSnapshot snap{};
    snap.supportedBuild = true;
    snap.mapMgrOpen = true;
    snap.active = true;
    snap.vpW = 1920.0f;
    snap.vpH = 1080.0f;
    snap.zPlane = 20.0f;
    snap.camCenterX = 500.0f;
    snap.camCenterY = -300.0f;
    snap.camZoom = 2.0f;

    // Orthographic/planar composite mapping centered at (500, -300) -> (960, 540)
    // cx = x * 0.5 + (960 - 250), cy = -y * 0.5 + (540 - 150), cw = 1
    snap.fullComposite.c[0][0] = 0.5f;
    snap.fullComposite.c[3][0] = 710.0f;
    snap.fullComposite.c[1][1] = -0.5f;
    snap.fullComposite.c[3][1] = 390.0f;
    snap.fullComposite.c[3][3] = 1.0f;

    float sx = 0.0f, sy = 0.0f;
    CHECK(snap.projectWorldToDip(500.0, -300.0, 1920.0f, 1080.0f, sx, sy));
    CHECK(std::fabs(sx - 960.0f) < 0.05f && std::fabs(sy - 540.0f) < 0.05f);

    double uwx = 0.0, uwy = 0.0;
    CHECK(snap.unprojectNormToWorld(0.5f, 0.5f, uwx, uwy));
    CHECK(std::fabs(uwx - 500.0) < 0.05 && std::fabs(uwy - (-300.0)) < 0.05);

    double minWx = 0.0, minWy = 0.0, maxWx = 0.0, maxWy = 0.0;
    CHECK(snap.visibleWorldRect(1920.0f, 1080.0f, 0.0f, minWx, minWy, maxWx, maxWy));
    CHECK(minWx < 500.0 && maxWx > 500.0 && minWy < -300.0 && maxWy > -300.0);

    // Check VODKA ultrawide extent resolution when vpW differs from center projection
    snap.vpW = 2560.0f;
    snap.vpH = 1080.0f;
    CHECK(snap.resolveProjectionExtent(1920.0f, 1080.0f));
    CHECK(std::fabs(snap.vpW - 1920.0f) < 1.0f && std::fabs(snap.vpH - 1080.0f) < 1.0f);
}

void test_camera_sync_buffer_and_auto_delay() {
    using namespace lootgoblin_map;
    CameraSyncBuffer buf;
    NativeMapSnapshot s1{};
    s1.active = true;
    s1.vpW = 1920.0f;
    s1.vpH = 1080.0f;
    s1.camCenterX = 0.0f;
    s1.fullComposite.c[3][0] = 0.0f;
    s1.fullComposite.c[3][3] = 1.0f;

    NativeMapSnapshot s2 = s1;
    s2.camCenterX = 100.0f;
    s2.fullComposite.c[3][0] = 100.0f;

    buf.push(1.000, s1);
    buf.push(1.020, s2);
    CHECK(buf.size() == 2);

    NativeMapSnapshot out{};
    CHECK(buf.sample(1.030, 20, out));  // targetT = 1.010 -> halfway between s1 and s2
    CHECK(std::fabs(out.camCenterX - 50.0f) < 1.0f);

    CHECK(AutoSyncDelay::target(0.01667, false) == 13);
    CHECK(AutoSyncDelay::target(0.01667, true) == 25);
    CHECK(AutoSyncDelay::target(0.050, true) == 87);
}

void test_shared_map_cam_seqlock() {
    using namespace lootgoblin_map;
    SharedMapCamBlock blk{};
    NativeMapSnapshot src{};
    src.supportedBuild = true;
    src.mapMgrOpen = true;
    src.active = true;
    src.inInterior = false;
    src.frameGen = true;
    src.vpW = 2560.0f;
    src.vpH = 1440.0f;
    src.zPlane = 32.5f;
    src.camCenterX = 123.4f;
    src.camCenterY = -456.7f;
    src.camZoom = 3.25f;
    src.cursorX = 1280.0f;
    src.cursorY = 720.0f;
    src.fullComposite.c[0][0] = 1.5f;
    src.fullComposite.c[3][3] = 1.0f;

    write_shared_map_cam(&blk, src, 4242u, 0x123456ULL, 987654ULL);
    CHECK((blk.seq & 1L) == 0L);

    NativeMapSnapshot dst{};
    uint32_t pid = 0;
    uint64_t hwnd = 0;
    uint64_t ts = 0;
    CHECK(read_shared_map_cam(&blk, dst, pid, hwnd, ts));
    CHECK(pid == 4242u && hwnd == 0x123456ULL && ts == 987654ULL);
    CHECK(dst.supportedBuild && dst.mapMgrOpen && dst.active && dst.frameGen);
    CHECK(std::fabs(dst.vpW - 2560.0f) < 0.01f && std::fabs(dst.camCenterY - (-456.7f)) < 0.01f);
    CHECK(std::fabs(dst.fullComposite.c[0][0] - 1.5f) < 0.001f);
}

void test_minimap_snapshot_and_shm_v2() {
    using namespace lootgoblin_map;
    MinimapSnapshot mm{};
    mm.active = true;
    mm.hasCrop = true;
    mm.vpW = 994.0f;
    mm.vpH = 624.0f;
    mm.cropX = 94.0f;
    mm.cropY = 64.0f;
    mm.cropW = 794.0f;
    mm.cropH = 496.0f;
    mm.zPlane = 12.0f;
    mm.zScale = 0.5f;
    mm.playerWx = 100.0f;
    mm.playerWy = 200.0f;
    mm.playerWz = 30.0f;
    mm.fullComposite.c[0][0] = 1.0f;
    mm.fullComposite.c[1][1] = 1.0f;
    mm.fullComposite.c[2][2] = 1.0f;
    mm.fullComposite.c[3][3] = 1.0f;
    mm.fullComposite.c[3][0] = 397.0f;
    mm.fullComposite.c[3][1] = 248.0f;

    CHECK(std::fabs(mm.projZ(30.0) - 15.0) < 0.001);
    mm.zScale = -1.0f;
    CHECK(std::fabs(mm.projZ(30.0) - 12.0) < 0.001);
    mm.zScale = 0.5f;

    float nx = 0.0f, ny = 0.0f;
    CHECK(mm.projectWorldToNorm(100.0, 64.0, mm.projZ(30.0), nx, ny));
    CHECK(std::fabs(nx - (497.0f / 994.0f)) < 0.001f);
    CHECK(std::fabs(ny - (312.0f / 624.0f)) < 0.001f);

    float cx = 0.0f, cy = 0.0f;
    CHECK(mm.projectWorldToCropNorm(100.0, 64.0, mm.projZ(30.0), cx, cy));
    CHECK(std::fabs(cx - ((497.0f - 94.0f) / 794.0f)) < 0.001f);
    CHECK(std::fabs(cy - ((312.0f - 64.0f) / 496.0f)) < 0.001f);

    SharedMapCamBlock blk{};
    NativeMapSnapshot mapSrc{};
    mapSrc.supportedBuild = true;
    mapSrc.mapMgrOpen = false;
    write_shared_map_cam(&blk, mapSrc, 777u, 0xABCDULL, 12345ULL, &mm);
    CHECK(blk.version == kMapCamShmVersion && kMapCamShmVersion == 2u);
    CHECK((blk.seq & 1L) == 0L);

    NativeMapSnapshot mapDst{};
    MinimapSnapshot mmDst{};
    uint32_t pid = 0;
    uint64_t hwnd = 0, ts = 0;
    CHECK(read_shared_map_cam(&blk, mapDst, pid, hwnd, ts, &mmDst));
    CHECK(!mapDst.mapMgrOpen && mmDst.active && mmDst.hasCrop);
    CHECK(std::fabs(mmDst.vpW - 994.0f) < 0.01f && std::fabs(mmDst.cropW - 794.0f) < 0.01f);
    CHECK(std::fabs(mmDst.playerWx - 100.0f) < 0.01f && std::fabs(mmDst.playerWy - 200.0f) < 0.01f);
    CHECK(std::fabs(mmDst.zScale - 0.5f) < 0.001f);
    CHECK(std::fabs(mmDst.fullComposite.c[3][0] - 397.0f) < 0.001f);
}

void test_nearby_loot_object_tracker() {
    CHECK(std::string_view(loot_scan_categories(0xC0323AC3u)) == R"("yellow-loot-boxes")");
    CHECK(std::string_view(loot_scan_categories(0x75B22870u)) == R"("scoops")");
    CHECK(std::string_view(loot_scan_categories(0)).find("hidden-packages") != std::string_view::npos);
    NearbyLootObjectTracker tracker;
    LootCompletionEvent ev{};

    // Pre-looted object seen for the first time MUST NOT emit
    CHECK(!tracker.observe(1000, 0x1111ULL, {100.0f, 200.0f, 10.0f}, true, ev));
    CHECK(!tracker.observe(1500, 0x1111ULL, {100.0f, 200.0f, 10.0f}, true, ev));

    // Unlooted object seen -> transitions to looted -> MUST emit exactly once
    CHECK(!tracker.observe(2000, 0x2222ULL, {150.0f, 250.0f, 12.0f}, false, ev));
    CHECK(tracker.observe(2400, 0x2222ULL, {150.0f, 250.0f, 12.0f}, true, ev));
    CHECK(std::fabs(ev.pos.x - 150.0f) < 0.01f && std::fabs(ev.pos.y - 250.0f) < 0.01f);
    // Repeated looted observation MUST NOT double-emit
    CHECK(!tracker.observe(2800, 0x2222ULL, {150.0f, 250.0f, 12.0f}, true, ev));

    // Pruning removes stale entries after >15s
    CHECK(tracker.size() == 2);
    tracker.prune(18001);
    CHECK(tracker.size() == 0);
}

void test_nearby_loot_object_tracker_prelooted() {
    NearbyLootObjectTracker tracker;
    LootCompletionEvent ev{};

    // Retry silent observations after packet loss, but never on each sweep.
    CHECK(tracker.observe_ex(1000, 0xAAAAULL, {200.0f, 300.0f, 10.0f}, true, ev) == LootObserveKind::PreLooted);
    CHECK(std::fabs(ev.pos.x - 200.0f) < 0.01f && std::fabs(ev.pos.y - 300.0f) < 0.01f);
    CHECK(tracker.observe_ex(1500, 0xAAAAULL, {200.0f, 300.0f, 10.0f}, true, ev) == LootObserveKind::None);

    // First sight unlooted -> None, then looted -> TransitionLooted
    CHECK(tracker.observe_ex(2000, 0xBBBBULL, {250.0f, 350.0f, 12.0f}, false, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(2400, 0xBBBBULL, {250.0f, 350.0f, 12.0f}, true, ev) == LootObserveKind::TransitionLooted);
    CHECK(tracker.observe_ex(2800, 0xBBBBULL, {250.0f, 350.0f, 12.0f}, true, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(11000, 0xAAAAULL, {200.0f, 300.0f, 10.0f}, true, ev) == LootObserveKind::PreLooted);
    CHECK(tracker.observe_ex(11100, 0xAAAAULL, {200.0f, 300.0f, 10.0f}, true, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12399, 0xBBBBULL, {250.0f, 350.0f, 12.0f}, true, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12400, 0xBBBBULL, {250.0f, 350.0f, 12.0f}, true, ev) == LootObserveKind::TransitionRetry);
    CHECK(ev.ts_ms == 12400 && ev.pos.x == 250.0f);
    // A distinct box at the same XY (different floor) gets its own transition
    // and silent retry even inside the former blanket 2.5 m/5 s cooldown.
    CHECK(tracker.observe_ex(12500, 0xCCCC, {250,350,15}, false, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12600, 0xDDDD, {250,350,12}, false, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12700, 0xCCCC, {250,350,15}, true, ev) == LootObserveKind::TransitionLooted);
    CHECK(tracker.observe_ex(12800, 0xDDDD, {250,350,12}, true, ev) == LootObserveKind::TransitionLooted);
    CHECK(tracker.observe_ex(12810, 0xDDDD, {250,350,12}, true, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12820, 0xDDDD, {250,350,12}, false, ev) == LootObserveKind::None);
    CHECK(tracker.observe_ex(12830, 0xDDDD, {250,350,12}, true, ev) == LootObserveKind::TransitionLooted);
    CHECK(tracker.observe_ex(22830, 0xDDDD, {250,350,12}, true, ev) == LootObserveKind::TransitionRetry);
}

void test_world_cluster_grid_pan_invariance_and_hysteresis() {
    using namespace lootgoblin_map;

    auto makeOrthoSnap = [](float camX, float camY, float pxPerMeter) {
        NativeMapSnapshot s{};
        s.active = true;
        s.vpW = 1920.0f;
        s.vpH = 1080.0f;
        s.zPlane = 0.0f;
        s.camCenterX = camX;
        s.camCenterY = camY;
        s.fullComposite.c[0][0] = pxPerMeter;
        s.fullComposite.c[1][1] = -pxPerMeter;
        s.fullComposite.c[3][0] = (s.vpW * 0.5f) - pxPerMeter * camX;
        s.fullComposite.c[3][1] = (s.vpH * 0.5f) + pxPerMeter * camY;
        s.fullComposite.c[3][3] = 1.0f;
        return s;
    };

    // Scale = 1.0 px/m -> 1.0 m/px; verify pan invariance across camera X/Y
    const NativeMapSnapshot panA = makeOrthoSnap(100.0f, -200.0f, 1.0f);
    const NativeMapSnapshot panB = makeOrthoSnap(543.2f, 819.7f, 1.0f);
    const double mppA = compute_world_meters_per_px(panA, 1920.0f, 1080.0f);
    const double mppB = compute_world_meters_per_px(panB, 1920.0f, 1080.0f);
    CHECK(std::fabs(mppA - 1.0) < 0.01);
    CHECK(std::fabs(mppB - 1.0) < 0.01);

    // World cell keys depend only on world coords, never camera pan
    const uint64_t k1 = WorldClusterGrid::worldCellKey(260.0, -140.0, 128.0);
    const uint64_t k2 = WorldClusterGrid::worldCellKey(310.0, -135.0, 128.0);
    const uint64_t k3 = WorldClusterGrid::worldCellKey(400.0, -135.0, 128.0);
    CHECK(k1 == k2);
    CHECK(k1 != k3);

    WorldClusterGrid grid;
    double cellMeters = 0.0;
    // Dense dataset (> 600 pins) uses larger cells (~96px -> ~128m at 1.0 m/px)
    CHECK(grid.update(1.0, 1.0f, 2000, 300, true, cellMeters));
    CHECK(cellMeters >= 64.0 && cellMeters <= 256.0);
    const double initialCell = cellMeters;

    // Small zoom wobble stays locked to initialCell due to hysteresis
    CHECK(grid.update(1.12, 1.0f, 2000, 310, true, cellMeters));
    CHECK(cellMeters == initialCell);
    CHECK(grid.update(0.88, 1.0f, 2000, 290, true, cellMeters));
    CHECK(cellMeters == initialCell);

    // Zooming far in turns clustering off when under hysteresis threshold
    CHECK(!grid.update(0.15, 1.0f, 2000, 20, true, cellMeters));
    CHECK(cellMeters == 0.0);

    // Slight zoom-out stays off until dense threshold (0.30) is crossed
    CHECK(!grid.update(0.25, 1.0f, 2000, 50, true, cellMeters));
}

}  // namespace

#include "../cpp/minimap_visibility.h"

static void test_minimap_camera_transitions() {
    MinimapVisibility camera;
    CHECK(!camera.hidden(false, false, false));
    CHECK(!camera.hidden(false, true, false));
    CHECK(camera.hidden(true, false, false));
    CHECK(!camera.hidden(false, true, true));
    CHECK(camera.hidden(false, true, false));
    CHECK(!camera.hidden(false, false, false));
    CHECK(camera.hidden(true, true, true));
    CHECK(!camera.hidden(false, true, true));
}

int main() {
    RUN_TEST(test_minimap_camera_transitions);
    RUN_TEST(test_pending_waypoint_arrival);
    RUN_TEST(test_shop_preview_and_inventory_acquisition);
    RUN_TEST(test_live_collection_cycle);
    RUN_TEST(test_vehicle_driver_seat);
    RUN_TEST(test_vehicle_compendium_model_keys);
    RUN_TEST(test_sony_pad_reports);
    RUN_TEST(test_resync_reads_current_slot_not_positive_cache);
    RUN_TEST(test_loot_container_tracker);
    RUN_TEST(test_native_blip_manager_and_parser);
    RUN_TEST(test_native_map_cam_projection_and_unproject);
    RUN_TEST(test_camera_sync_buffer_and_auto_delay);
    RUN_TEST(test_shared_map_cam_seqlock);
    RUN_TEST(test_minimap_snapshot_and_shm_v2);
    RUN_TEST(test_nearby_loot_object_tracker);
    RUN_TEST(test_nearby_loot_object_tracker_prelooted);
    RUN_TEST(test_world_cluster_grid_pan_invariance_and_hysteresis);
    RUN_TEST(test_waypoint_delayed_activation_only_writes_once);
    RUN_TEST(test_waypoint_tick_only_never_fakes_wait);
    RUN_TEST(test_waypoint_timeout_does_not_retry_or_claim_later_pin);
    RUN_TEST(test_waypoint_stale_active_coordinates_do_not_confirm_set);
    RUN_TEST(test_waypoint_observer_forgets_replaced_target);
    RUN_TEST(test_waypoint_manual_removal_releases_route_once);
    RUN_TEST(test_waypoint_clear_preserves_player_replacement);
    RUN_TEST(test_waypoint_failed_retarget_forgets_previous_pin);
    RUN_TEST(test_waypoint_delayed_removal_only_writes_once);
    RUN_TEST(test_waypoint_clear_from_dashboard);
    RUN_TEST(test_waypoint_missing_native_never_claims_existing_pin);
    RUN_TEST(test_waypoint_failed_clear_is_not_success);
    RUN_TEST(test_entity_ref_layout);
    RUN_TEST(test_vec3_two_slot_packing);
    RUN_TEST(test_murmurhash3_64);
    RUN_TEST(test_telemetry_json_schema);
    RUN_TEST(test_pickup_config_ini_and_json);
    RUN_TEST(test_pickup_hook_dispatch_and_dedup);
    RUN_TEST(test_udp_loopback_send_recv);
    RUN_TEST(test_player_ped_avoids_phone_detour);
    RUN_TEST(test_mock_backend_end_to_end_tick);

    std::printf("\nSummary: %d passed, %d failed\n", g_passed, g_failed);
    return g_failed == 0 ? 0 : 1;
}
