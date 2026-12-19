#pragma once

#include <shvi/shvi.h>
#include "telemetry_core.h"

namespace lootgoblin {

// Some phone mods run script-only code inside PLAYER_PED_ID. A null entity
// during loading is normal and must not trigger that detour as a retry.
inline EntityRef read_local_player_ped(const shvi_api& api) {
    const auto resolve = [&](const char* name, uint64_t raw) -> uint64_t {
        const auto engine = shvi_engine_hash(name);
        if (!SHVI_API_HAS(&api, native_exists) || !api.native_exists || api.native_exists(engine)) return engine;
        return api.native_exists(raw) ? raw : 0;
    };
    const auto indexed = resolve("GET_PLAYER_PED", natives1021::kGetPlayerPed);
    const auto target = indexed ? indexed : resolve("PLAYER_PED_ID", natives1021::kPlayerPedId);
    if (!target) return {};
    api.native_init(target);
    if (indexed) api.native_push64(0);
    const auto* slots = api.native_call();
    return slots ? EntityRef{slots[0],slots[1]} : EntityRef{};
}

} // namespace lootgoblin
