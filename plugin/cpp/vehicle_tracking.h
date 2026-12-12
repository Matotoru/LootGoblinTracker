#pragma once

#include "murmurhash3.h"
#include "progress_hashes.h"
#include "telemetry_core.h"
#include <shvi/shvi.h>
#include <cstdio>
#include <unordered_set>

namespace lootgoblin {

inline uint32_t vehicle_compendium_key(uint64_t model) {
    if (!model) return 0;
    for (const auto& entry : kVehicleHashes) {
        if (murmurhash3_64_model(entry.name) == model) return entry.hash;
    }
    return 0;
}

// ScriptHook VI uses two cells per entity and a full 64-bit model key.
inline uint64_t driven_model(const shvi_api& api, EntityRef ped) {
    if (!ped.is_valid() || !SHVI_API_HAS(&api, native_exists) || !api.native_exists) return 0;
    const auto resolve = [&](const char* name, uint64_t id) {
        const auto engine = shvi_engine_hash(name);
        return api.native_exists(engine) ? engine : (api.native_exists(id) ? id : uint64_t{0});
    };
    const auto vehicle = resolve("GET_VEHICLE_PED_IS_USING", natives1021::kGetVehiclePedIsUsing);
    const auto seat = resolve("GET_PED_IN_VEHICLE_SEAT", 0x8F49AC9944BF22DDULL);
    const auto model = resolve("GET_ENTITY_MODEL", 0x6DEF2C9A2589560CULL);
    if (!vehicle || !seat || !model) return 0;
    api.native_init(vehicle);
    api.native_push64(ped.lo);
    api.native_push64(ped.hi);
    api.native_push64(0); // current vehicle only
    const auto* ref = api.native_call();
    if (!ref) return 0;
    const EntityRef car{ref[0], ref[1]};
    if (!car.is_valid()) return 0;
    api.native_init(seat);
    api.native_push64(car.lo);
    api.native_push64(car.hi);
    api.native_push64(0xFFFFFFFFu); // driver seat
    const auto* driver = api.native_call();
    if (!driver || EntityRef{driver[0], driver[1]} != ped) return 0;
    api.native_init(model);
    api.native_push64(car.lo);
    api.native_push64(car.hi);
    const auto* key = api.native_call();
    return key ? key[0] : 0;
}

template <typename Emit>
inline void scan_driven_vehicle(const shvi_api& api, EntityRef ped, const TelemetrySample& sample,
                                std::unordered_set<uint32_t>& reported, Emit emit) {
    if (!sample.in_vehicle) return;
    const uint64_t model = driven_model(api, ped);
    const uint32_t hash = vehicle_compendium_key(model);
    if (!hash || !reported.insert(hash).second) return;
    ProgressUpdateEvent ev{};
    ev.ts_ms = sample.ts_ms;
    ev.native_id = 0x6DEF2C9A2589560CULL;
    ev.source = "vehicle_driven";
    ev.category = "vehicles";
    ev.item_hash = hash;
    ev.pos = sample.pos;
    ev.zone_hash = sample.zone_hash;
    emit(ev);
    if (api.log) {
        char msg[128];
        std::snprintf(msg, sizeof(msg), "auto_tracker: driver model 0x%016llX -> vehicle 0x%08X",
                      static_cast<unsigned long long>(model), hash);
        api.log(msg);
    }
}

}  // namespace lootgoblin
