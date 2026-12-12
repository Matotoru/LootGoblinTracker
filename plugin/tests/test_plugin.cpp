// Unit tests for GTA VI (1.0.2.1 / VODKA) 100% Auto-Tracker C++ plugin core.
// Linked directly against vendor/gta6-modding-sdk/runtime/src/mock_backend.c.

#include "murmurhash3.h"
#include "native_hooks.h"
#include "telemetry_core.h"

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
        "\"heading_rad\":1.570796,\"in_vehicle\":true,\"zone_hash\":\"0x9099ABE4\"}";
    CHECK(json == expected);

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

}  // namespace

int main() {
    RUN_TEST(test_entity_ref_layout);
    RUN_TEST(test_vec3_two_slot_packing);
    RUN_TEST(test_murmurhash3_64);
    RUN_TEST(test_telemetry_json_schema);
    RUN_TEST(test_pickup_config_ini_and_json);
    RUN_TEST(test_pickup_hook_dispatch_and_dedup);
    RUN_TEST(test_udp_loopback_send_recv);
    RUN_TEST(test_mock_backend_end_to_end_tick);

    std::printf("\nSummary: %d passed, %d failed\n", g_passed, g_failed);
    return g_failed == 0 ? 0 : 1;
}
