#pragma once

#include "telemetry_core.h"
#include <shvi/shvi.h>

#include <cmath>
#include <optional>

namespace lootgoblin {

struct PendingWaypointCmd {
    enum class Kind { None, Set, Clear };
    Kind kind = Kind::None;
    float x = 0.0f;
    float y = 0.0f;
    float z = 20.0f;
    uint32_t wait_ticks = 0;

    // A close target can be reached before the script owner processes its set.
    bool matches_clear(float tx, float ty, std::optional<Vec3> active) const {
        if (kind == Kind::Set) return std::hypot(x - tx, y - ty) <= 1.0f;
        return active && std::hypot(active->x - tx, active->y - ty) <= 1.0f;
    }
};

class TrackerWaypoint {
public:
    struct Result {
        bool ok = false;
        bool active = false;
        bool bound = false;
        Vec3 coords{};
    };

    Result set(const shvi_api& api, Vec3 target, bool allow_wait = true) {
        owned_.reset();
        Result result;
        auto setter = shvi_engine_hash("_0x43D5F41AED047FF0");
        if (!bound(api, setter)) setter = shvi_engine_hash("_SET_NEW_WAYPOINT_AT_COORD");
        result.bound = bound(api, setter);
        if (!result.bound || !can_read(api)) return result;

        // VI 1.0.2.1 uses three separate float cells and the default type.
        // A delayed acknowledgement must never cause a second waypoint write.
        api.native_init(setter);
        api.native_push64(shvi_f2u(target.x));
        api.native_push64(shvi_f2u(target.y));
        api.native_push64(shvi_f2u(target.z));
        api.native_push64(0);
        api.native_call();

        for (int attempt = 0; attempt < (allow_wait && api.script_wait ? kReadAttempts : 1); ++attempt) {
            if (attempt && api.script_wait) api.script_wait(kReadIntervalMs);
            if (read(api, result) && result.active && same_xy(target, result.coords)) {
                owned_ = result.coords;
                result.ok = true;
                break;
            }
        }
        return result;
    }

    std::optional<Vec3> target() const { return owned_; }

    Result clear(const shvi_api& api, bool allow_wait = true) {
        Result result;
        if (!read(api, result)) return result;
        if (result.active) {
            if (!retain_if_matching(result.coords)) return result;
            const auto off = shvi_engine_hash("SET_WAYPOINT_OFF");
            if (!bound(api, off)) return result;
            api.native_init(off);
            api.native_call();
            for (int attempt = 0; attempt < (allow_wait && api.script_wait ? kReadAttempts : 1); ++attempt) {
                if (attempt && api.script_wait) api.script_wait(kReadIntervalMs);
                if (!read(api, result)) return result;
                if (!result.active) break;
                if (!retain_if_matching(result.coords)) return result;
            }
            if (result.active) return result;
        }
        release_route(api);
        result.ok = true;
        return result;
    }

    // The player can remove or replace the pin without a dashboard command.
    bool observe(const shvi_api& api) {
        if (!owned_) return false;
        Result result;
        if (!read(api, result)) return false;
        if (result.active) {
            return !retain_if_matching(result.coords);
        }
        release_route(api);
        return true;
    }

private:
    static constexpr int kReadAttempts = 3;
    static constexpr uint32_t kReadIntervalMs = 50;
    std::optional<Vec3> owned_;

    static bool bound(const shvi_api& api, uint64_t hash) {
        return SHVI_API_HAS(&api, native_exists) && api.native_exists && api.native_exists(hash);
    }

    static bool can_read(const shvi_api& api) {
        return bound(api, shvi_engine_hash("IS_WAYPOINT_ACTIVE")) &&
               bound(api, shvi_engine_hash("_GET_WAYPOINT_COORDS"));
    }

    static bool read(const shvi_api& api, Result& result) {
        if (!can_read(api)) return false;
        api.native_init(shvi_engine_hash("IS_WAYPOINT_ACTIVE"));
        const auto* active = api.native_call();
        if (!active) return false;
        result.active = (*active & 0xff) != 0;
        result.coords = {};
        if (!result.active) return true;
        api.native_init(shvi_engine_hash("_GET_WAYPOINT_COORDS"));
        const auto* coords = api.native_call();
        if (!coords) return false;
        result.coords = unpack_vec3_slots(coords);
        return true;
    }

    static bool same_xy(Vec3 a, Vec3 b) {
        // The game can resolve ground height independently of the requested Z.
        constexpr float tolerance = 1.0f;
        return std::hypot(a.x - b.x, a.y - b.y) <= tolerance;
    }

    bool retain_if_matching(Vec3 current) {
        if (owned_ && !same_xy(*owned_, current)) owned_.reset();
        return owned_.has_value();
    }

    void release_route(const shvi_api& api) {
        if (!owned_) return;
        owned_.reset();
        const auto release = shvi_engine_hash("_0xACE77ABDA781F87A");
        if (bound(api, release)) {
            api.native_init(release);
            api.native_call();
        }
    }
};

}  // namespace lootgoblin
