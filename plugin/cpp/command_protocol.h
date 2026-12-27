#pragma once

// Strict, bounded subset of JSON for the four local UDP command schemas.
// Accept the complete message or nothing; an incomplete overlay array must
// never silently become a destructive "clear all" update.
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>
#include <type_traits>
#include <utility>

namespace lootgoblin {

struct OverlayBlipSpec {
    int32_t x = 0;
    int32_t y = 0;
    int32_t z = 20;
    uint32_t style_hash = 0;

    bool operator==(const OverlayBlipSpec& o) const noexcept {
        return x == o.x && y == o.y && style_hash == o.style_hash;
    }
};

inline uint32_t overlay_style_for_kind(int kind) noexcept {
    switch (kind) {
        case 1: return 0xFAAB68A9u;
        case 2: return 0x63351D54u;
        case 3: return 0x7D199FA6u;
        default: return 0x3EE98B8Eu;
    }
}

namespace command_detail {
class Cursor {
public:
    explicit Cursor(std::string_view input) : input_(input) {}
    void ws() {
        while (!input_.empty() && (input_.front() == ' ' || input_.front() == '\t' ||
               input_.front() == '\r' || input_.front() == '\n')) input_.remove_prefix(1);
    }
    bool take(char c) {
        ws();
        if (input_.empty() || input_.front() != c) return false;
        input_.remove_prefix(1);
        return true;
    }
    bool end() { ws(); return input_.empty(); }
    bool literal(std::string_view& out) {
        if (!take('"')) return false;
        const auto n = input_.find('"');
        if (n == std::string_view::npos) return false;
        out = input_.substr(0, n);
        for (const char c : out) if (static_cast<unsigned char>(c) < 0x20 || c == '\\') return false;
        input_.remove_prefix(n+1);
        return true;
    }
    template<typename Number> bool number(Number& out) {
        ws();
        if (input_.empty()) return false;
        auto start = input_.data(), end = start + input_.size();
        auto p = start;
        if (*p == '-') ++p;
        if (p == end) return false;
        auto digit = [](char c){ return c >= '0' && c <= '9'; };
        if (*p == '0') ++p;
        else {
            if (*p < '1' || *p > '9') return false;
            while (p < end && digit(*p)) ++p;
        }
        if (p < end && *p == '.') {
            ++p; const auto first = p;
            while (p < end && digit(*p)) ++p;
            if (p == first) return false;
        }
        if (p < end && (*p == 'e' || *p == 'E')) {
            ++p;
            if (p < end && (*p == '+' || *p == '-')) ++p;
            const auto first = p;
            while (p < end && digit(*p)) ++p;
            if (p == first) return false;
        }
        auto result = std::from_chars(start, p, out);
        if (result.ec != std::errc{} || result.ptr != p) return false;
        if constexpr (std::is_floating_point_v<Number>) if (!std::isfinite(out)) return false;
        input_.remove_prefix(static_cast<std::size_t>(p-start));
        return true;
    }
private:
    std::string_view input_;
};
}  // namespace command_detail

struct NativeCommand {
    enum class Kind { None, SetWaypoint, ClearWaypoint, SetBlips, ClearBlips };
    Kind kind = Kind::None;
    float x = 0, y = 0, z = 20, scale = 1;
    bool targeted_clear = false;
    std::vector<OverlayBlipSpec> blips;
};

inline bool parse_native_command(std::string_view text, NativeCommand& out, std::size_t max_blips = 120) {
    using Kind = NativeCommand::Kind;
    NativeCommand cmd;
    command_detail::Cursor cur(text);
    constexpr unsigned C=1, X=2, Y=4, Z=8, S=16, B=32;
    unsigned seen=0;
    if (!cur.take('{')) return false;
    do {
        std::string_view key;
        if (!cur.literal(key) || !cur.take(':')) return false;
        unsigned field=0;
        if (key == "cmd") {
            field = C;
            std::string_view name;
            if (!cur.literal(name)) return false;
            if (name == "set_waypoint") cmd.kind = Kind::SetWaypoint;
            else if (name == "clear_waypoint") cmd.kind = Kind::ClearWaypoint;
            else if (name == "set_overlay_blips") cmd.kind = Kind::SetBlips;
            else if (name == "clear_overlay_blips") cmd.kind = Kind::ClearBlips;
            else return false;
        } else if (key == "x") { field=X; if (!cur.number(cmd.x)) return false; }
        else if (key == "y") { field=Y; if (!cur.number(cmd.y)) return false; }
        else if (key == "z") { field=Z; if (!cur.number(cmd.z)) return false; }
        else if (key == "scale") { field=S; if (!cur.number(cmd.scale)) return false; }
        else if (key == "blips") {
            field=B;
            if (!cur.take('[')) return false;
            if (!cur.take(']')) {
                do {
                    int32_t x=0, y=0, kind=0;
                    if (!cur.take('[') || !cur.number(x) || !cur.take(',') || !cur.number(y)) return false;
                    if (cur.take(',')) { if (!cur.number(kind)) return false; }
                    if (!cur.take(']')) return false;
                    if (cmd.blips.size() < max_blips) cmd.blips.push_back({x,y,20,overlay_style_for_kind(kind)});
                } while (cur.take(','));
                if (!cur.take(']')) return false;
            }
        } else return false;
        if (seen & field) return false;
        seen |= field;
    } while (cur.take(','));
    if (!cur.take('}') || !cur.end() || !(seen&C)) return false;
    switch (cmd.kind) {
        case Kind::SetWaypoint:
            if ((seen&(X|Y)) != (X|Y) || (seen&~(C|X|Y|Z))) return false;
            break;
        case Kind::ClearWaypoint:
            if ((seen&~(C|X|Y|Z)) || ((seen&(X|Y)) != 0 && (seen&(X|Y)) != (X|Y))) return false;
            cmd.targeted_clear = (seen&(X|Y)) != 0;
            if (!cmd.targeted_clear && (seen&Z)) return false;
            break;
        case Kind::SetBlips:
            if (!(seen&B) || (seen&~(C|S|B))) return false;
            cmd.scale = (std::max)(0.5f,(std::min)(1.8f,cmd.scale));
            break;
        case Kind::ClearBlips:
            if (seen != C) return false;
            break;
        default:
            return false;
    }
    out = std::move(cmd);
    return true;
}

// Keep the host-independent API used by fixtures, sharing the production parser.
inline bool parse_overlay_blips_command(const std::string& json, bool& out_clear, float& out_scale,
                                        std::vector<OverlayBlipSpec>& out_blips, std::size_t max_blips=48) {
    NativeCommand cmd;
    if (!parse_native_command(json, cmd, max_blips)) return false;
    if (cmd.kind != NativeCommand::Kind::SetBlips && cmd.kind != NativeCommand::Kind::ClearBlips) return false;
    out_clear = cmd.kind == NativeCommand::Kind::ClearBlips;
    out_scale = cmd.scale;
    out_blips = std::move(cmd.blips);
    return true;
}

}  // namespace lootgoblin