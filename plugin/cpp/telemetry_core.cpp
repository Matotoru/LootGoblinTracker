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

    char buf[256];
    std::snprintf(
        buf,
        sizeof(buf),
        "{\"type\":\"telemetry\",\"ts\":%llu,\"pos\":{\"x\":%.4f,\"y\":%.4f,\"z\":%.4f},"
        "\"heading_rad\":%.6f,\"in_vehicle\":%s,\"zone_hash\":\"0x%08X\"}",
        static_cast<unsigned long long>(sample.ts_ms),
        static_cast<double>(x),
        static_cast<double>(y),
        static_cast<double>(z),
        static_cast<double>(h),
        sample.in_vehicle ? "true" : "false",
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

}  // namespace lootgoblin
