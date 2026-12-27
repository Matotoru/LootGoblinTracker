#pragma once
#include <cstddef>
#include <cstdint>
#include <unordered_set>

namespace lootgoblin {
// A cache suppresses duplicates; it is never evidence. If a reconciliation
// reads false or cannot confirm the value, forget the observation so a later
// confirmed acquisition can be emitted immediately. No negative packet is sent.
template<class Read>
bool report_current_positive(std::unordered_set<uint32_t>& cache, uint32_t key,
                             bool resync, std::size_t& added, Read read) {
    const bool known = cache.contains(key);
    if (known && !resync) return false;
    if (!read()) {
        if (known) cache.erase(key);
        return false;
    }
    if (!known) { cache.insert(key); ++added; }
    return true;
}
} // namespace lootgoblin
