#include "telemetry_core.h"

#include <chrono>
#include <cmath>
#include <cstdio>
#include <utility>

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  pragma comment(lib, "ws2_32.lib")
#endif

namespace lootgoblin {

float sanitize_float(float v) noexcept {
    if (!std::isfinite(v)) return 0.0f;
    // Normalize -0.0f to +0.0f for clean JSON output.
    return (v == 0.0f) ? 0.0f : v;
}

std::string format_hex32(uint32_t v) {
    char buf[16];
    std::snprintf(buf, sizeof(buf), "0x%08X", v);
    return std::string(buf);
}

std::string format_hex64(uint64_t v) {
    char buf[24];
    std::snprintf(buf, sizeof(buf), "0x%016llX", static_cast<unsigned long long>(v));
    return std::string(buf);
}

std::string json_escape(std::string_view s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20u) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04X", static_cast<unsigned>(c));
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
                break;
        }
    }
    return out;
}

std::string serialize_telemetry_json(const TelemetrySample& sample) {
    const float x = sanitize_float(sample.pos.x);
    const float y = sanitize_float(sample.pos.y);
    const float z = sanitize_float(sample.pos.z);
    const float h = sanitize_float(sample.heading_rad);

    char buf[288];
    std::snprintf(
        buf,
        sizeof(buf),
        "{\"type\":\"telemetry\",\"ts\":%llu,\"pos\":{\"x\":%.4f,\"y\":%.4f,\"z\":%.4f},"
        "\"heading_rad\":%.6f,\"in_vehicle\":%s,\"map_open\":%s,\"zone_hash\":\"0x%08X\"}",
        static_cast<unsigned long long>(sample.ts_ms),
        static_cast<double>(x),
        static_cast<double>(y),
        static_cast<double>(z),
        static_cast<double>(h),
        sample.in_vehicle ? "true" : "false",
        sample.map_open ? "true" : "false",
        sample.zone_hash);
    return std::string(buf);
}

std::string serialize_progress_update_json(const ProgressUpdateEvent& ev) {
    const float x = sanitize_float(ev.pos.x);
    const float y = sanitize_float(ev.pos.y);
    const float z = sanitize_float(ev.pos.z);
    const std::string esc_source = json_escape(ev.source.empty() ? "runtime_hook" : ev.source);
    const std::string esc_cat = json_escape(ev.category.empty() ? "collectible" : ev.category);

    char buf[512];
    std::snprintf(
        buf,
        sizeof(buf),
        "{\"type\":\"progress_update\",\"ts\":%llu,\"source\":\"%s\","
        "\"native_id\":\"0x%016llX\",\"item_hash\":\"0x%016llX\",\"category\":\"%s\","
        "\"pos\":{\"x\":%.4f,\"y\":%.4f,\"z\":%.4f},\"zone_hash\":\"0x%08X\"}",
        static_cast<unsigned long long>(ev.ts_ms),
        esc_source.c_str(),
        static_cast<unsigned long long>(ev.native_id),
        static_cast<unsigned long long>(ev.item_hash),
        esc_cat.c_str(),
        static_cast<double>(x),
        static_cast<double>(y),
        static_cast<double>(z),
        ev.zone_hash);
    return std::string(buf);
}

uint64_t now_epoch_ms() noexcept {
    using namespace std::chrono;
    return static_cast<uint64_t>(
        duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count());
}

TelemetryCadence::TelemetryCadence(uint64_t interval_ms) noexcept {
    set_interval_ms(interval_ms);
}

void TelemetryCadence::set_interval_ms(uint64_t interval_ms) noexcept {
    if (interval_ms < 50) interval_ms = 50;
    if (interval_ms > 5000) interval_ms = 5000;
    interval_ms_ = interval_ms;
}

bool TelemetryCadence::should_emit(uint64_t now_ms) noexcept {
    if (!has_emitted_) {
        has_emitted_ = true;
        last_emit_ms_ = now_ms;
        return true;
    }
    if (now_ms >= last_emit_ms_ && (now_ms - last_emit_ms_) >= interval_ms_) {
        last_emit_ms_ = now_ms;
        return true;
    }
    return false;
}

UdpTelemetrySender::~UdpTelemetrySender() {
    close();
}

void UdpTelemetrySender::set_test_sink(SinkFn sink) {
    sink_ = std::move(sink);
}

bool UdpTelemetrySender::open(const std::string& host, uint16_t port) {
    close();
    host_ = host.empty() ? std::string(kDefaultHost) : host;
    port_ = (port == 0) ? kDefaultPort : port;

    if (sink_) {
        return true;
    }

#if defined(_WIN32)
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        return false;
    }
    wsa_initialized_ = true;

    SOCKET s = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == INVALID_SOCKET) {
        WSACleanup();
        wsa_initialized_ = false;
        return false;
    }

    u_long non_blocking = 1;
    ioctlsocket(s, FIONBIO, &non_blocking);

    // Enlarge UDP send buffer (512 KB) so 100% save resync bursts never hit WSAEWOULDBLOCK
    int snd_buf = 512 * 1024;
    ::setsockopt(s, SOL_SOCKET, SO_SNDBUF, reinterpret_cast<const char*>(&snd_buf), sizeof(snd_buf));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port_);
    if (inet_pton(AF_INET, host_.c_str(), &addr.sin_addr) != 1) {
        closesocket(s);
        WSACleanup();
        wsa_initialized_ = false;
        return false;
    }

    // Connect UDP socket to peer so send() avoids per-packet route lookup.
    if (::connect(s, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)) != 0) {
        closesocket(s);
        WSACleanup();
        wsa_initialized_ = false;
        return false;
    }

    sock_ = static_cast<uintptr_t>(s);
    return true;
#else
    return false;
#endif
}

void UdpTelemetrySender::close() noexcept {
#if defined(_WIN32)
    if (sock_ != ~static_cast<uintptr_t>(0)) {
        closesocket(static_cast<SOCKET>(sock_));
        sock_ = ~static_cast<uintptr_t>(0);
    }
    if (wsa_initialized_) {
        WSACleanup();
        wsa_initialized_ = false;
    }
#endif
}

bool UdpTelemetrySender::is_open() const noexcept {
    if (sink_) return true;
    return sock_ != ~static_cast<uintptr_t>(0);
}

bool UdpTelemetrySender::send(const std::string& payload) {
    if (payload.empty()) return false;
    if (sink_) {
        return sink_(payload);
    }
#if defined(_WIN32)
    if (sock_ == ~static_cast<uintptr_t>(0)) return false;
    const int sent = ::send(
        static_cast<SOCKET>(sock_),
        payload.data(),
        static_cast<int>(payload.size()),
        0);
    return sent == static_cast<int>(payload.size());
#else
    return false;
#endif
}

bool UdpTelemetrySender::send_telemetry(const TelemetrySample& sample) {
    return send(serialize_telemetry_json(sample));
}

bool UdpTelemetrySender::send_progress_update(const ProgressUpdateEvent& ev) {
    return send(serialize_progress_update_json(ev));
}

namespace {

float hypot2d(const Vec3& a, const Vec3& b) noexcept {
    const float dx = sanitize_float(a.x) - sanitize_float(b.x);
    const float dy = sanitize_float(a.y) - sanitize_float(b.y);
    return std::sqrt(dx * dx + dy * dy);
}

bool valid_world_pos(const Vec3& p) noexcept {
    const float x = sanitize_float(p.x);
    const float y = sanitize_float(p.y);
    return std::hypot(x, y) >= 1.0f;
}

}  // namespace

void LootContainerTracker::reset() noexcept {
    has_active_ = false;
    active_lo_ = 0;
    active_hi_ = 0;
    active_pos_ = {};
    active_since_ms_ = 0;
    active_emitted_ = false;
    last_emit_ms_ = 0;
    last_emit_pos_ = {};
    has_last_emit_ = false;
    emitted_cursor_ = 0;
    emitted_count_ = 0;
}

bool LootContainerTracker::was_entity_emitted(uint64_t lo, uint64_t hi) const noexcept {
    for (size_t i = 0; i < emitted_count_; ++i) {
        if (emitted_lo_[i] == lo && emitted_hi_[i] == hi) {
            return true;
        }
    }
    return false;
}

void LootContainerTracker::remember_entity(uint64_t lo, uint64_t hi) noexcept {
    emitted_lo_[emitted_cursor_] = lo;
    emitted_hi_[emitted_cursor_] = hi;
    emitted_cursor_ = (emitted_cursor_ + 1) % kMaxRememberedEntities;
    if (emitted_count_ < kMaxRememberedEntities) {
        ++emitted_count_;
    }
}

bool LootContainerTracker::try_emit(
    uint64_t now_ms,
    uint64_t lo,
    uint64_t hi,
    const Vec3& pos,
    LootCompletionEvent& out_ev) noexcept {
    if ((lo == 0ULL && hi == 0ULL) || !valid_world_pos(pos)) return false;
    if (was_entity_emitted(lo, hi)) return false;
    if (has_last_emit_ && now_ms >= last_emit_ms_ && (now_ms - last_emit_ms_) < 5000ULL &&
        hypot2d(pos, last_emit_pos_) < 2.5f) {
        return false;
    }

    remember_entity(lo, hi);
    has_last_emit_ = true;
    last_emit_ms_ = now_ms;
    last_emit_pos_ = pos;
    out_ev.pos = Vec3{sanitize_float(pos.x), sanitize_float(pos.y), sanitize_float(pos.z), 0.0f};
    out_ev.ts_ms = now_ms;
    return true;
}

bool LootContainerTracker::update(
    uint64_t now_ms,
    const Vec3& player_pos,
    bool has_target,
    uint64_t target_lo,
    uint64_t target_hi,
    const Vec3& target_pos,
    bool has_fully_looted_native,
    bool is_fully_looted,
    LootCompletionEvent& out_ev,
    bool prev_is_fully_looted) noexcept {
    const bool target_valid = has_target && (target_lo != 0ULL || target_hi != 0ULL) &&
                              valid_world_pos(target_pos) &&
                              (!valid_world_pos(player_pos) || hypot2d(target_pos, player_pos) <= 12.0f);

    if (!target_valid) {
        bool emitted = false;
        if (has_active_ && !active_emitted_ &&
            (prev_is_fully_looted ||
             (now_ms >= active_since_ms_ && (now_ms - active_since_ms_) >= 400ULL &&
              (!valid_world_pos(player_pos) || hypot2d(active_pos_, player_pos) <= 8.0f)))) {
            emitted = try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
        }
        has_active_ = false;
        active_lo_ = 0;
        active_hi_ = 0;
        active_emitted_ = false;
        return emitted;
    }

    if (!has_active_ || active_lo_ != target_lo || active_hi_ != target_hi) {
        bool handoff_emitted = false;
        if (has_active_ && !active_emitted_ &&
            (prev_is_fully_looted ||
             (now_ms >= active_since_ms_ && (now_ms - active_since_ms_) >= 400ULL &&
              (!valid_world_pos(player_pos) || hypot2d(active_pos_, player_pos) <= 8.0f)))) {
            handoff_emitted = try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
        }
        has_active_ = true;
        active_lo_ = target_lo;
        active_hi_ = target_hi;
        active_pos_ = target_pos;
        active_since_ms_ = now_ms;
        active_emitted_ = false;
        if (handoff_emitted) {
            return true;
        }
    } else {
        active_pos_ = target_pos;
    }

    if (has_fully_looted_native && is_fully_looted && !active_emitted_) {
        active_emitted_ = true;
        return try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
    }
    return false;
}

void NearbyLootObjectTracker::clear() noexcept {
    entries_.clear();
    last_emit_ms_ = 0;
    last_emit_pos_ = {};
    has_last_emit_ = false;
}

void NearbyLootObjectTracker::prune(uint64_t now_ms) noexcept {
    for (auto it = entries_.begin(); it != entries_.end();) {
        if (now_ms >= it->second.last_seen_ms && (now_ms - it->second.last_seen_ms) > kStaleMs) {
            it = entries_.erase(it);
        } else {
            ++it;
        }
    }
    while (entries_.size() > kMaxTracked) {
        auto oldest = entries_.begin();
        for (auto it = entries_.begin(); it != entries_.end(); ++it) {
            if (it->second.last_seen_ms < oldest->second.last_seen_ms) {
                oldest = it;
            }
        }
        entries_.erase(oldest);
    }
}

LootObserveKind NearbyLootObjectTracker::observe_ex(
    uint64_t now_ms,
    uint64_t entity_key,
    const Vec3& obj_pos,
    bool is_looted,
    LootCompletionEvent& out_ev) noexcept {
    if (entity_key == 0ULL || !valid_world_pos(obj_pos)) return LootObserveKind::None;

    auto it = entries_.find(entity_key);
    if (it == entries_.end()) {
        if (!is_looted) {
            entries_.emplace(entity_key, Entry{true, false, now_ms});
            return LootObserveKind::None;
        }
        entries_.emplace(entity_key, Entry{false, true, now_ms, now_ms});
        out_ev.ts_ms = now_ms;
        out_ev.pos = obj_pos;
        return LootObserveKind::PreLooted;
    }

    it->second.last_seen_ms = now_ms;
    if (is_looted && it->second.emitted && it->second.last_report_ms && now_ms >= it->second.last_report_ms &&
        now_ms - it->second.last_report_ms >= 10000ULL) {
        it->second.last_report_ms = now_ms;
        out_ev.ts_ms = now_ms;
        out_ev.pos = obj_pos;
        return it->second.seen_unlooted ? LootObserveKind::TransitionRetry : LootObserveKind::PreLooted;
    }
    if (!it->second.seen_unlooted) {
        if (!is_looted) {
            it->second.seen_unlooted = true;
            it->second.emitted = false;
        }
        return LootObserveKind::None;
    }

    if (it->second.emitted || !is_looted) {
        return LootObserveKind::None;
    }

    it->second.emitted = true;
    it->second.last_report_ms = 0;
    if (has_last_emit_ && now_ms >= last_emit_ms_ && (now_ms - last_emit_ms_) < kRepeatCooldownMs &&
        hypot2d(obj_pos, last_emit_pos_) < kRepeatRadiusM) {
        return LootObserveKind::None;
    }

    it->second.last_report_ms = now_ms;
    has_last_emit_ = true;
    last_emit_ms_ = now_ms;
    last_emit_pos_ = obj_pos;
    out_ev.ts_ms = now_ms;
    out_ev.pos = obj_pos;
    return LootObserveKind::TransitionLooted;
}

bool NearbyLootObjectTracker::observe(
    uint64_t now_ms,
    uint64_t entity_key,
    const Vec3& obj_pos,
    bool is_looted,
    LootCompletionEvent& out_ev) noexcept {
    return observe_ex(now_ms, entity_key, obj_pos, is_looted, out_ev) == LootObserveKind::TransitionLooted;
}

}  // namespace lootgoblin
