#pragma once
#include "collectible_hashes.h"
#include <array>

namespace lootgoblin {

// Six telemetry ticks per pass. Recheck even reported keys so a previous
// session cannot replay a pickup that the game no longer reports.
struct CollectibleScan {
    size_t cursor = 0;
    std::array<uint64_t, kCollectibleHashCount> sent{};
    std::array<bool, kCollectibleHashCount> absent{};

    template<class Read, class Emit>
    void step(uint64_t now, Read read, Emit emit) {
        constexpr size_t batch = (kCollectibleHashCount + 5) / 6;
        for (size_t n = 0; n < batch && cursor < kCollectibleHashCount; ++n, ++cursor) {
            const auto key = kCollectibleHashes[cursor].hash;
            const auto count = read(key);
            auto& last = sent[cursor];
            if (count == 0) {
                last = 0;
                absent[cursor] = true;
            }
            if (count > 0 && (!last || now - last >= 30000)) {
                last = now;
                emit(key, absent[cursor]);
                absent[cursor] = false;
            }
        }
        if (cursor == kCollectibleHashCount) cursor = 0;
    }
};
} // namespace lootgoblin
