#pragma once

#include <cstdint>
#include <cstring>
#include <functional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace lootgoblin {

// GTA VI 1.0.2.1 16-byte opaque entity reference (two 8-byte script VM slots).
struct EntityRef {
    uint64_t lo = 0;
    uint64_t hi = 0;

    constexpr bool is_valid() const noexcept { return lo != 0 || hi != 0; }
    constexpr bool operator==(const EntityRef& o) const noexcept { return lo == o.lo && hi == o.hi; }
    constexpr bool operator!=(const EntityRef& o) const noexcept { return !(*this == o); }
};
static_assert(sizeof(EntityRef) == 16, "GTA VI entity reference must be exactly 16 bytes (2 slots)");

// GTA VI 1.0.2.1 two-slot packed Vector3 (x, y in first 8-byte slot; z, w in second).
struct Vec3 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
    float w = 0.0f;
};
static_assert(sizeof(Vec3) == 16, "GTA VI packed Vector3 must be 16 bytes (2 slots)");

// 16-byte aligned Vec3 for GTA VI Vector3* out-params (vmovaps).
struct alignas(16) Vec3Aligned {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
    float w = 0.0f;
};
static_assert(sizeof(Vec3Aligned) == 16 && alignof(Vec3Aligned) == 16);

struct Vec3Slots {
    uint64_t xy = 0;  // low 32 bits = x, high 32 bits = y
    uint64_t zw = 0;  // low 32 bits = z, high 32 bits = w (0)
};
static_assert(sizeof(Vec3Slots) == 16, "Vec3Slots must be two 8-byte slots");

inline uint32_t float_to_bits(float f) noexcept {
    uint32_t u = 0;
    std::memcpy(&u, &f, sizeof(u));
    return u;
}

inline float bits_to_float(uint32_t u) noexcept {
    float f = 0.0f;
    std::memcpy(&f, &u, sizeof(f));
    return f;
}

inline Vec3Slots pack_vec3_slots(const Vec3& v) noexcept {
    const uint64_t bx = static_cast<uint64_t>(float_to_bits(v.x));
    const uint64_t by = static_cast<uint64_t>(float_to_bits(v.y));
    const uint64_t bz = static_cast<uint64_t>(float_to_bits(v.z));
    return Vec3Slots{bx | (by << 32u), bz};
}

inline Vec3 unpack_vec3_slots(const uint64_t slots[2]) noexcept {
    Vec3 out{};
    if (!slots) return out;
    out.x = bits_to_float(static_cast<uint32_t>(slots[0] & 0xFFFFFFFFULL));
    out.y = bits_to_float(static_cast<uint32_t>((slots[0] >> 32u) & 0xFFFFFFFFULL));
    out.z = bits_to_float(static_cast<uint32_t>(slots[1] & 0xFFFFFFFFULL));
    out.w = bits_to_float(static_cast<uint32_t>((slots[1] >> 32u) & 0xFFFFFFFFULL));
    return out;
}

inline Vec3 unpack_vec3_slots(const Vec3Slots& s) noexcept {
    const uint64_t arr[2] = {s.xy, s.zw};
    return unpack_vec3_slots(arr);
}

// Verified GTA VI 1.0.2.1 native hashes (game_scarlett_master.exe).
namespace natives1021 {
inline constexpr uint64_t kPlayerPedId = 0x6471F11FF69D8A77ULL;
inline constexpr uint64_t kGetPlayerPed = 0x2DFE46C8D8A0DAA1ULL;
inline constexpr uint64_t kGetEntityCoords = 0x6C660BB25792A0F9ULL;
inline constexpr uint64_t kGetEntityHeading = 0x91D0AAF83DCF226AULL;
inline constexpr uint64_t kGetVehiclePedIsUsing = 0xE5D157829F6B52FEULL;
inline constexpr uint64_t kIsPedInAnyVehicle = 0xE2DA35F466854298ULL;
inline constexpr uint64_t kDoesEntityExist = 0x42D5A5B7B8C5B6E2ULL;
inline constexpr uint64_t kGetAllZonesOfTypeAtCoord = 0x5741C9BD35C97D02ULL;
inline constexpr uint64_t kCollectableGetPickupItem = 0x102D596C28D54642ULL;
inline constexpr uint64_t kCollectableCategoryGetNumCollected = 0x750584A25925483DULL;
inline constexpr uint64_t kCollectableIncrementNumTurnedIn = 0x848A876352892F16ULL;
inline constexpr uint32_t kZoneTypeWorld = 0x9099ABE4u;  // joaat32("WORLD")
}  // namespace natives1021

// Runtime feature capabilities are a wire contract. Ordinary legacy hosts
// omit these fields; explicitly scoped NativeDirect advertises only the
// operations implemented by the current mode.
enum class RuntimeProfile : uint32_t { Legacy = 0, LmbNative = 1 };
enum RuntimeCapability : uint32_t {
    RuntimePosition = 1u, RuntimeLiveProgress = 2u, RuntimeGps = 4u,
    RuntimeNativeMap = 8u, RuntimeNativeBlips = 16u
};
inline constexpr uint32_t kRuntimeCapabilityMask = 31u;

struct TelemetrySample {
    uint64_t ts_ms = 0;
    Vec3 pos{};
    float heading_rad = 0.0f;  // Raw GTA VI radians
    bool in_vehicle = false;
    bool map_open = false;
    uint32_t zone_hash = 0;
    RuntimeProfile runtime_profile = RuntimeProfile::Legacy;
    uint32_t runtime_capabilities = 0;
};

struct LootCompletionEvent {
    uint64_t lo = 0, hi = 0;
    bool confirmed = false;
    Vec3 pos{};
    uint64_t ts_ms = 0;
    std::vector<Vec3> not_looted;
};

// State machine for live looting/opening of world containers & pickups.
// Never emits from proximity alone: requires an active looting target entity
// to finish via _IS_ENTITY_FULLY_LOOTED; a target clearing can also mean cancellation.
class LootContainerTracker {
public:
    static constexpr size_t kMaxRememberedEntities = 128;

    void reset() noexcept;
    bool has_active() const noexcept { return has_active_; }
    uint64_t active_lo() const noexcept { return active_lo_; }
    uint64_t active_hi() const noexcept { return active_hi_; }
    // Reconfirm the previous ref's same known model and current XYZ before a handoff.
    bool revalidate_active_identity(const Vec3& pos, uint32_t model) noexcept;
    bool update(
        uint64_t now_ms,
        const Vec3& player_pos,
        bool has_target,
        uint64_t target_lo,
        uint64_t target_hi,
        const Vec3& target_pos,
        bool has_fully_looted_native,
        bool is_fully_looted,
        LootCompletionEvent& out_ev,
        bool prev_is_fully_looted = false,
        uint32_t target_model = 0) noexcept;

private:
    bool was_entity_emitted(uint64_t lo, uint64_t hi) const noexcept;
    void remember_entity(uint64_t lo, uint64_t hi) noexcept;
    bool try_emit(uint64_t now_ms, uint64_t lo, uint64_t hi, const Vec3& pos, LootCompletionEvent& out_ev) noexcept;

    bool has_active_ = false;
    uint64_t active_lo_ = 0;
    uint64_t active_hi_ = 0;
    Vec3 active_pos_{};
    uint32_t active_model_ = 0;
    bool active_emitted_ = false;


    uint64_t emitted_lo_[kMaxRememberedEntities]{};
    uint64_t emitted_hi_[kMaxRememberedEntities]{};
    size_t emitted_cursor_ = 0;
    size_t emitted_count_ = 0;
};

// GET_ENTITY_MODEL returns the low 32 bits of the saved object model.
inline constexpr const char* loot_scan_categories(uint32_t model) noexcept {
    switch (model) {
        case 0xC0323AC3u: return R"("yellow-loot-boxes")";
        case 0x75B22870u: return R"("scoops")";
        default: return R"("yellow-loot-boxes","scoops","hidden-packages","treasures","clothing-pickups","bottles","playlists","effigies")";
    }
}

enum class LootObserveKind {
    None = 0,
    TransitionLooted = 1,
    PreLooted = 2,
    TransitionRetry = 3,
};

// Tracks nearby world objects (via world_get_all(SHVI_ENTITY_OBJECT) + _IS_ENTITY_FULLY_LOOTED).
// observe() emits only on transitions. observe_ex() retries silent observations
// because the UDP receiver can start later or miss the original datagram.
class NearbyLootObjectTracker {
public:
    static constexpr uint64_t kStaleMs = 15000ULL;
    // Keep at least one full SDK enumeration, including its negative evidence.
    static constexpr size_t kMaxTracked = 4096;

    void clear() noexcept;
    void prune(uint64_t now_ms) noexcept;
    LootObserveKind observe_ex(
        uint64_t now_ms,
        uint64_t entity_key,
        const Vec3& obj_pos,
        bool is_looted,
        LootCompletionEvent& out_ev,
        uint32_t model = 0,
        uint64_t ref_hi = 0,
        const std::vector<Vec3>& negatives = {},
        double negative_axis_gap = 0) noexcept;
    bool observe(
        uint64_t now_ms,
        uint64_t entity_key,
        const Vec3& obj_pos,
        bool is_looted,
        LootCompletionEvent& out_ev) noexcept;
    size_t size() const noexcept { return entries_.size(); }

private:
    struct Entry {
        bool seen_unlooted = false;
        bool emitted = false;
        uint64_t last_seen_ms = 0;
        uint64_t last_report_ms = 0;
        Vec3 anchor{};
        uint32_t model = 0;
        uint64_t ref_hi = 0;
        std::vector<Vec3> not_looted;
    };

    std::unordered_map<uint64_t, Entry> entries_;
};

struct ProgressUpdateEvent {
    uint64_t ts_ms = 0;
    uint64_t native_id = 0;
    uint64_t item_hash = 0;
    std::string category;
    Vec3 pos{};
    uint32_t zone_hash = 0;
    std::string source = "runtime_hook";
    // Optional verified raw enum for individual stunt completion, never a guess.
    int32_t completion_state = -1;
};

// Sanitize non-finite floats to 0.0f so emitted JSON is always RFC 8259 valid.
float sanitize_float(float v) noexcept;

// Format a 32-bit hash as "0x%08X" and a 64-bit hash as "0x%016llX".
std::string format_hex32(uint32_t v);
std::string format_hex64(uint64_t v);

// Escape a UTF-8 string for inclusion inside JSON double quotes.
std::string json_escape(std::string_view s);

// Exact telemetry schema:
// {"type":"telemetry","ts":<ms>,"pos":{"x":<f>,"y":<f>,"z":<f>},"heading_rad":<f>,"in_vehicle":<bool>,"map_open":<bool>,"zone_hash":"0x..."}
std::string serialize_telemetry_json(const TelemetrySample& sample);

// Runtime hook pickup event schema:
// {"type":"progress_update","ts":<ms>,"source":"runtime_hook","native_id":"0x...","item_hash":"0x...","category":"...","pos":{"x":<f>,"y":<f>,"z":<f>},"zone_hash":"0x..."}
std::string serialize_progress_update_json(const ProgressUpdateEvent& ev);

// Wall-clock Unix epoch timestamp in milliseconds.
uint64_t now_epoch_ms() noexcept;

// Rate limiter for 100-200 ms telemetry cadence.
class TelemetryCadence {
public:
    explicit TelemetryCadence(uint64_t interval_ms = 150) noexcept;
    void set_interval_ms(uint64_t interval_ms) noexcept;
    uint64_t interval_ms() const noexcept { return interval_ms_; }
    bool should_emit(uint64_t now_ms) noexcept;
    void reset() noexcept { last_emit_ms_ = 0; has_emitted_ = false; }

private:
    uint64_t interval_ms_ = 150;
    uint64_t last_emit_ms_ = 0;
    bool has_emitted_ = false;
};

// Non-blocking UDP datagram sender (defaults to 127.0.0.1:8766).
// Supports an optional test sink callback to capture packets without sockets.
class UdpTelemetrySender {
public:
    using SinkFn = std::function<bool(const std::string&)>;

    static constexpr const char* kDefaultHost = "127.0.0.1";
    static constexpr uint16_t kDefaultPort = 8766;

    UdpTelemetrySender() = default;
    ~UdpTelemetrySender();

    UdpTelemetrySender(const UdpTelemetrySender&) = delete;
    UdpTelemetrySender& operator=(const UdpTelemetrySender&) = delete;

    bool open(const std::string& host = kDefaultHost, uint16_t port = kDefaultPort);
    void close() noexcept;
    bool is_open() const noexcept;

    // Optional sink for deterministic unit testing (bypasses socket when set).
    void set_test_sink(SinkFn sink);

    // Called once at plugin load, under the same lock as all sends.
    // A stream identifies a sender lifetime, never a game save.
    bool begin_stream();
    bool send(std::string payload);
    bool send_telemetry(const TelemetrySample& sample);
    bool send_progress_update(const ProgressUpdateEvent& ev);

    const std::string& host() const noexcept { return host_; }
    uint16_t port() const noexcept { return port_; }

private:
    std::string stream_prefix_;
    uint64_t stream_sequence_ = 0;
    std::string host_ = kDefaultHost;
    uint16_t port_ = kDefaultPort;
    uintptr_t sock_ = ~static_cast<uintptr_t>(0);
    bool wsa_initialized_ = false;
    SinkFn sink_;
};

}  // namespace lootgoblin
