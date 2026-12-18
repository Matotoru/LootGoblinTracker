#pragma once

#include "telemetry_core.h"
#include <shvi/shvi.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <vector>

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
    // Verified GTA VI 1.0.2.1 openrage BLIP_STYLE hashes
    switch (kind) {
        case 1: return 0xFAAB68A9u;  // standout vehicle (blip_style_friendly)
        case 2: return 0x63351D54u;  // unique weapon (blip_style_pickup_weapon)
        case 3: return 0x7D199FA6u;  // other / street art (blip_style_pickup_object)
        case 0:
        default:
            return 0x3EE98B8Eu;     // collectibles (blip_style_loot_objective)
    }
}

inline bool parse_overlay_blips_command(
    const std::string& json,
    bool& out_clear,
    float& out_scale,
    std::vector<OverlayBlipSpec>& out_blips,
    size_t max_blips = 48) {
    out_clear = false;
    out_scale = 1.0f;
    out_blips.clear();

    if (json.find("\"clear_overlay_blips\"") != std::string::npos) {
        out_clear = true;
        return true;
    }
    if (json.find("\"set_overlay_blips\"") == std::string::npos) {
        return false;
    }

    const size_t scale_pos = json.find("\"scale\"");
    if (scale_pos != std::string::npos) {
        const size_t colon = json.find(':', scale_pos + 7);
        if (colon != std::string::npos) {
            char* end = nullptr;
            const float s = std::strtof(json.c_str() + colon + 1, &end);
            if (end != json.c_str() + colon + 1 && std::isfinite(s)) {
                out_scale = (std::max)(0.5f, (std::min)(1.8f, s));
            }
        }
    }

    const size_t arr_key = json.find("\"blips\"");
    if (arr_key == std::string::npos) return true;
    const size_t arr_start = json.find('[', arr_key + 7);
    if (arr_start == std::string::npos) return true;

    size_t i = arr_start + 1;
    const size_t n = json.size();
    while (i < n && out_blips.size() < max_blips) {
        while (i < n && json[i] != '[' && json[i] != ']') ++i;
        if (i >= n || json[i] == ']') break;
        ++i;  // inside [x, y, kind]
        const char* p = json.c_str() + i;
        char* end1 = nullptr;
        const long vx = std::strtol(p, &end1, 10);
        if (end1 == p) {
            while (i < n && json[i] != ']') ++i;
            if (i < n) ++i;
            continue;
        }
        while (*end1 == ' ' || *end1 == ',') ++end1;
        char* end2 = nullptr;
        const long vy = std::strtol(end1, &end2, 10);
        if (end2 == end1) {
            while (i < n && json[i] != ']') ++i;
            if (i < n) ++i;
            continue;
        }
        int kind = 0;
        while (*end2 == ' ' || *end2 == ',') ++end2;
        if (*end2 == '-' || (*end2 >= '0' && *end2 <= '9')) {
            char* end3 = nullptr;
            kind = static_cast<int>(std::strtol(end2, &end3, 10));
            end2 = end3;
        }
        out_blips.push_back(OverlayBlipSpec{
            static_cast<int32_t>(vx),
            static_cast<int32_t>(vy),
            20,
            overlay_style_for_kind(kind),
        });
        i = static_cast<size_t>(end2 - json.c_str());
        while (i < n && json[i] != ']') ++i;
        if (i < n && json[i] == ']') ++i;
    }
    return true;
}

class NativeBlipManager {
public:
    static constexpr size_t kMaxBlips = 120;

    struct ActiveBlip {
        OverlayBlipSpec spec{};
        int32_t handle = 0;
    };

    size_t count() const noexcept { return active_.size(); }
    const std::vector<ActiveBlip>& active() const noexcept { return active_; }

    static bool has_spawn_native(const shvi_api& api) {
        return bound(api, shvi_engine_hash("BLIP_ADD_FOR_COORDS"));
    }

    size_t apply_desired(
        const shvi_api& api,
        const std::vector<OverlayBlipSpec>& desired_in,
        float scale = 1.0f) {
        const size_t cap = (std::min)(desired_in.size(), kMaxBlips);
        std::vector<OverlayBlipSpec> desired(desired_in.begin(), desired_in.begin() + static_cast<std::ptrdiff_t>(cap));
        const float clamped_scale = (std::max)(0.5f, (std::min)(1.8f, scale));
        const bool scale_changed = std::fabs(clamped_scale - last_scale_) > 0.02f;
        const uint64_t h_scale = shvi_engine_hash("SET_BLIP_SCALE");
        const bool has_scale = bound(api, h_scale);

        // 1. Keep active blips that are still desired and valid; remove stale ones cleanly
        std::vector<ActiveBlip> kept;
        kept.reserve(active_.size());
        for (const auto& entry : active_) {
            const bool still_wanted = std::find(desired.begin(), desired.end(), entry.spec) != desired.end();
            const bool exists = blip_exists(api, entry.handle);
            if (still_wanted && exists) {
                if (scale_changed && has_scale) {
                    api.native_init(h_scale);
                    api.native_push64(static_cast<uint64_t>(static_cast<int64_t>(entry.handle)));
                    api.native_push64(static_cast<uint64_t>(shvi_f2u(clamped_scale)));
                    api.native_call();
                }
                kept.push_back(entry);
            } else if (entry.handle != 0) {
                remove_blip(api, entry.handle);
            }
        }
        active_ = std::move(kept);

        // 2. Spawn missing desired blips up to kMaxBlips (apply scale if configured)
        const uint64_t h_add = shvi_engine_hash("BLIP_ADD_FOR_COORDS");
        if (!bound(api, h_add)) return active_.size();

        for (const auto& spec : desired) {
            if (active_.size() >= kMaxBlips) break;
            const bool already = std::any_of(active_.begin(), active_.end(), [&](const ActiveBlip& a) {
                return a.spec == spec;
            });
            if (already) continue;

            const Vec3 pos{
                static_cast<float>(spec.x),
                static_cast<float>(spec.y),
                static_cast<float>(spec.z),
                0.0f};
            const Vec3Slots slots = pack_vec3_slots(pos);
            api.native_init(h_add);
            api.native_push64(static_cast<uint64_t>(spec.style_hash));
            api.native_push64(slots.xy);
            api.native_push64(slots.zw);
            const uint64_t* r = api.native_call();
            const int32_t handle = r ? static_cast<int32_t>((*r) & 0xFFFFFFFFULL) : 0;
            if (handle != 0) {
                if (has_scale && std::fabs(clamped_scale - 1.0f) > 0.02f) {
                    api.native_init(h_scale);
                    api.native_push64(static_cast<uint64_t>(static_cast<int64_t>(handle)));
                    api.native_push64(static_cast<uint64_t>(shvi_f2u(clamped_scale)));
                    api.native_call();
                }
                active_.push_back(ActiveBlip{spec, handle});
            }
        }
        last_scale_ = clamped_scale;
        return active_.size();
    }

    void clear_all(const shvi_api& api) {
        for (const auto& entry : active_) {
            if (entry.handle != 0) {
                remove_blip(api, entry.handle);
            }
        }
        active_.clear();
        last_scale_ = 1.0f;
    }

    bool prune_missing(const shvi_api& api) {
        if (active_.empty()) return false;
        const size_t before = active_.size();
        std::vector<ActiveBlip> kept;
        kept.reserve(before);
        for (const auto& entry : active_) {
            if (entry.handle != 0 && blip_exists(api, entry.handle)) {
                kept.push_back(entry);
            }
        }
        if (kept.size() == before) return false;
        active_ = std::move(kept);
        return true;
    }

private:
    std::vector<ActiveBlip> active_;
    float last_scale_ = 1.0f;

    static bool bound(const shvi_api& api, uint64_t hash) {
        return SHVI_API_HAS(&api, native_exists) && api.native_exists && api.native_exists(hash);
    }

    static bool blip_exists(const shvi_api& api, int32_t handle) {
        if (handle == 0) return false;
        const uint64_t h_ex = shvi_engine_hash("DOES_BLIP_EXIST");
        if (!bound(api, h_ex)) return true;
        api.native_init(h_ex);
        api.native_push64(static_cast<uint64_t>(static_cast<int64_t>(handle)));
        const uint64_t* r = api.native_call();
        return r && ((*r) & 0xFFULL) != 0ULL;
    }

    static void remove_blip(const shvi_api& api, int32_t handle) {
        if (handle == 0) return;
        const uint64_t h_rem = shvi_engine_hash("REMOVE_BLIP");
        if (bound(api, h_rem)) {
            int64_t slot = static_cast<int64_t>(handle);
            api.native_init(h_rem);
            api.native_push64(reinterpret_cast<uint64_t>(&slot));
            api.native_call();
        }
        const uint64_t h_clr = shvi_engine_hash("_CLEAR_BLIP");
        if (bound(api, h_clr) && blip_exists(api, handle)) {
            api.native_init(h_clr);
            api.native_push64(static_cast<uint64_t>(static_cast<int64_t>(handle)));
            api.native_call();
        }
    }
};

}  // namespace lootgoblin
