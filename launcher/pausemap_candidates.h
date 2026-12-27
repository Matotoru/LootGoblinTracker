#pragma once
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <limits>
#include <vector>

namespace lootgoblin_overlay {

// The caller invalidates when immutable filtered catalog changes. Query a
// padded rectangle and reuse its candidate indices until bounds leave it.
// Exact per-frame bounds and projection are still applied by the renderer.
class PauseMapCandidates {
    std::vector<std::size_t> indices_;
    double left_=0, top_=0, right_=0, bottom_=0;
    bool valid_=false;
public:
    void reset() noexcept { valid_=false; }
    template<class Pins>
    const std::vector<std::size_t>& nearby(const Pins& pins, double left, double top,
                                          double right, double bottom) {
        if (valid_ && left >= left_ && right <= right_ && top >= top_ && bottom <= bottom_ &&
            right_-left_ <= (std::max)(360.0,3.0*(right-left)) &&
            bottom_-top_ <= (std::max)(360.0,3.0*(bottom-top)))
            return indices_;
        const double mx=(std::max)(90.0,(right-left)*0.25);
        const double my=(std::max)(90.0,(bottom-top)*0.25);
        left_=left-mx; right_=right+mx; top_=top-my; bottom_=bottom+my;
        valid_=true; indices_.clear();
        for (std::size_t i=0;i<pins.size();++i) {
            const auto* p=pins[i].pin;
            // Deliberately identical exclusion logic to exact renderer,
            // including nonfinite coordinates and inclusive boundary.
            if (p->wx < left_ || p->wx > right_ || p->wy < top_ || p->wy > bottom_) continue;
            indices_.push_back(i);
        }
        return indices_;
    }
};
}
