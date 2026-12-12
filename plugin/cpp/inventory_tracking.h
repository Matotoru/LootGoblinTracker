#pragma once

#include "telemetry_core.h"
#include <shvi/shvi.h>
#include <cstddef>

namespace lootgoblin {

// Store visibility and compendium discovery are not evidence of acquisition.
inline bool inventory_owns_kit(const shvi_api& api, EntityRef ped, uint32_t kit,
                               uint64_t count_items, uint64_t has_item,
                               const int32_t* inventories, size_t count) {
    for (size_t i = 0; count_items && i < count; ++i) {
        api.native_init(count_items);
        api.native_push64(static_cast<uint32_t>(inventories[i]));
        api.native_push64(kit);
        api.native_push64(0);
        const auto* result = api.native_call();
        if (result && static_cast<int32_t>(result[0]) > 0) return true;
    }
    if (!has_item || !ped.is_valid()) return false;
    api.native_init(has_item);
    api.native_push64(ped.lo);
    api.native_push64(ped.hi);
    api.native_push64(kit);
    api.native_push64(0);
    api.native_push64(0);
    const auto* result = api.native_call();
    return result && (result[0] & 0xFFu) == 1;
}

}  // namespace lootgoblin
