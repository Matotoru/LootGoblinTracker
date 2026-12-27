#include "telemetry_core.h"

#include <algorithm>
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
#  include <objbase.h>
#  pragma comment(lib, "ole32.lib")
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
    std::string json(buf);
    if (sample.runtime_profile == RuntimeProfile::LmbNative && !json.empty() && json.back()=='}') {
        json.pop_back();
        json += ",\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":" +
            std::to_string(sample.runtime_capabilities & kRuntimeCapabilityMask) + "}";
    }
    return json;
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
    std::string json(buf);
    if (ev.completion_state >= 0 && ev.category == "stunts" && !json.empty() && json.back()=='}') {
        json.pop_back();
        json += ",\"completion_state\":" + std::to_string(ev.completion_state) + "}";
    }
    return json;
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

bool UdpTelemetrySender::begin_stream() {
    stream_prefix_.clear();
    stream_sequence_ = 0;
#if defined(_WIN32)
    GUID id{};
    if (FAILED(CoCreateGuid(&id))) return false;
    constexpr char digits[] = "0123456789abcdef";
    stream_prefix_ = ",\"sender_id\":\"";
    const auto* bytes = reinterpret_cast<const unsigned char*>(&id);
    for (size_t i = 0; i < sizeof(id); ++i) {
        stream_prefix_ += digits[bytes[i] >> 4];
        stream_prefix_ += digits[bytes[i] & 15];
    }
    stream_prefix_ += "\",\"sender_seq\":";
    return true;
#else
    return false;
#endif
}

bool UdpTelemetrySender::send(std::string payload) {
    if (payload.empty()) return false;
    if (!stream_prefix_.empty() && payload.starts_with("{\"type\":") && payload.back() == '}') {
        payload.pop_back();
        payload += stream_prefix_;
        payload += std::to_string(++stream_sequence_);
        payload += '}';
    }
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
    active_model_ = 0;
    active_emitted_ = false;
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
    // Distinct containers can be adjacent or stacked. Deduplicate by entity, not XY.
    remember_entity(lo, hi);
    out_ev.lo = lo;
    out_ev.hi = hi;
    out_ev.confirmed = true;
    out_ev.pos = Vec3{sanitize_float(pos.x), sanitize_float(pos.y), sanitize_float(pos.z), 0.0f};
    out_ev.ts_ms = now_ms;
    return true;
}

bool LootContainerTracker::revalidate_active_identity(const Vec3& pos, uint32_t model) noexcept {
    if (!has_active_ || !model || model != active_model_ || !valid_world_pos(pos) ||
        std::hypot(pos.x-active_pos_.x,pos.y-active_pos_.y,pos.z-active_pos_.z) > 1.0f) return false;
    active_pos_ = pos; // publish the fresh coordinates, not the last tick's location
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
    bool prev_is_fully_looted,
    uint32_t target_model) noexcept {
    const bool target_valid = has_target && (target_lo != 0ULL || target_hi != 0ULL) &&
                              valid_world_pos(target_pos) &&
                              (!valid_world_pos(player_pos) || hypot2d(target_pos, player_pos) <= 12.0f);

    if (!target_valid) {
        bool emitted = false;
        if (has_active_ && !active_emitted_ && has_fully_looted_native && prev_is_fully_looted) {
            emitted = try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
        }
        has_active_ = false;
        active_lo_ = 0;
        active_hi_ = 0;
        active_model_ = 0;
        active_emitted_ = false;
        return emitted;
    }

    if (!has_active_ || active_lo_ != target_lo || active_hi_ != target_hi) {
        bool handoff_emitted = false;
        if (has_active_ && !active_emitted_ && has_fully_looted_native && prev_is_fully_looted) {
            handoff_emitted = try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
        }
        has_active_ = true;
        active_lo_ = target_lo;
        active_hi_ = target_hi;
        active_pos_ = target_pos;
        active_model_ = target_model;
        active_emitted_ = false;
        if (handoff_emitted) {
            return true;
        }
    } else {
        active_pos_ = target_pos;
        active_model_ = target_model;
    }

    if (has_fully_looted_native && target_model && !is_fully_looted) {
        // A fresh negative from this identified target re-arms only its own ref.
        // Missing reads, a lost target or a missing model must not clear dedup.
        active_emitted_ = false;
        for (size_t i = 0; i < emitted_count_; ++i) {
            if (emitted_lo_[i] == target_lo && emitted_hi_[i] == target_hi) {
                emitted_lo_[i] = emitted_hi_[i] = 0;
                break;
            }
        }
    }
    if (has_fully_looted_native && is_fully_looted && !active_emitted_) {
        active_emitted_ = true;
        return try_emit(now_ms, active_lo_, active_hi_, active_pos_, out_ev);
    }
    return false;
}

void NearbyLootObjectTracker::clear() noexcept {
    entries_.clear();
}

void NearbyLootObjectTracker::prune(uint64_t now_ms) noexcept {
    for (auto it = entries_.begin(); it != entries_.end();) {
        if (now_ms >= it->second.last_seen_ms && (now_ms - it->second.last_seen_ms) > kStaleMs) {
            it = entries_.erase(it);
        } else {
            ++it;
        }
    }
    if (entries_.size() > kMaxTracked) {
        // Select overflow once instead of rescanning the entire table per eviction.
        std::vector<std::pair<uint64_t,uint64_t>> age;
        age.reserve(entries_.size());
        for (const auto& [key,entry] : entries_) age.emplace_back(entry.last_seen_ms,key);
        const auto keep = age.end() - kMaxTracked;
        std::nth_element(age.begin(),keep,age.end());
        for (auto it=age.begin(); it!=keep; ++it) entries_.erase(it->second);
    }
}

LootObserveKind NearbyLootObjectTracker::observe_ex(
    uint64_t now_ms,
    uint64_t entity_key,
    const Vec3& obj_pos,
    bool is_looted,
    LootCompletionEvent& out_ev,
    uint32_t model,
    uint64_t ref_hi,
    const std::vector<Vec3>& negatives,
    double negative_axis_gap) noexcept {
    if (entity_key == 0ULL || !valid_world_pos(obj_pos)) return LootObserveKind::None;

    auto it = entries_.find(entity_key);
    Vec3 previous_closed{};
    bool displaced_closed = false;
    if (it != entries_.end()) {
        // The mixed key alone neither proves a stable handle nor a stable
        // placement. Never promote another object's first sighting to a transition.
        const auto& old = it->second;
        const bool expired = now_ms < old.last_seen_ms || now_ms - old.last_seen_ms > kStaleMs;
        if (old.ref_hi != ref_hi || old.model != model || expired ||
            std::hypot(obj_pos.x-old.anchor.x, obj_pos.y-old.anchor.y, obj_pos.z-old.anchor.z) > 1.0f) {
            // A replacement may still be inside the 4 m pre-looted radius.
            displaced_closed = !expired && is_looted && !old.emitted && old.seen_unlooted &&
                old.model == model && std::hypot(obj_pos.x-old.anchor.x,obj_pos.y-old.anchor.y) <= 8.5f;
            previous_closed = old.anchor;
            entries_.erase(it);
            it = entries_.end();
        }
    }
    if (it == entries_.end()) {
        it = entries_.emplace(entity_key, Entry{false, false, now_ms, 0, obj_pos, model, ref_hi, {}}).first;
    }
    auto& entry = it->second;
    if (displaced_closed) entry.not_looted.push_back(previous_closed);
    entry.last_seen_ms = now_ms;
    if (!is_looted) {
        entry.seen_unlooted = true;
        entry.emitted = false;
        entry.last_report_ms = 0;
        entry.not_looted.clear();
        return LootObserveKind::None;
    }
    // Keep competing evidence for this observation's retries. A neighbour
    // streaming out of the scan is not evidence that it has been looted.
    const double limit = entry.seen_unlooted ? 24.5 : 8.5; // 2 * matching radius + tie margin
    // The nearest edge is a lower bound only. Inside it, still test each exact site.
    if (negative_axis_gap <= limit) for (const auto& pos : negatives) {
        if (entry.not_looted.size() > 8) break;
        const double dx = pos.x-obj_pos.x, dy = pos.y-obj_pos.y;
        if (dx*dx + dy*dy > limit*limit) continue;
        bool duplicate = false;
        for (const auto& p : entry.not_looted)
            if (p.x==pos.x && p.y==pos.y && p.z==pos.z) { duplicate=true; break; }
        if (!duplicate) entry.not_looted.push_back(pos);
    }
    if (entry.not_looted.size() > 8) return LootObserveKind::None; // never truncate competing evidence
    if (entry.emitted && now_ms - entry.last_report_ms < 10000ULL) return LootObserveKind::None;
    const auto kind = !entry.seen_unlooted ? LootObserveKind::PreLooted :
        entry.emitted ? LootObserveKind::TransitionRetry : LootObserveKind::TransitionLooted;
    entry.emitted = true;
    entry.last_report_ms = now_ms;
    out_ev.ts_ms = now_ms;
    out_ev.pos = obj_pos;
    out_ev.not_looted = entry.not_looted;
    return kind;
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
