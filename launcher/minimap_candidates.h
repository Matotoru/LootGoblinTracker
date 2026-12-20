#pragma once

#include "overlay_state.h"
#include <cmath>
#include <memory>
#include <vector>

namespace lootgoblin_overlay {

// The square includes every pin reachable within the display radius until
// the player moves beyond the margin on either axis. Preserve catalog order
// for equal-distance pins. Apply the exact radius and filters every frame.
class MinimapCandidates {
    using Pins = std::vector<OverlayPin>;
    std::weak_ptr<const Pins> source_;
    std::vector<size_t> indices_;
    double x_ = 0, y_ = 0;
public:
    static constexpr double radius = 360.0;
    const std::vector<size_t>& nearby(const std::shared_ptr<const Pins>& pins, double x, double y) {
        constexpr double margin = 90.0;
        if (!pins || !std::isfinite(x) || !std::isfinite(y)) {
            source_.reset();
            indices_.clear();
            return indices_;
        }
        if (source_.lock() == pins && std::abs(x-x_) <= margin && std::abs(y-y_) <= margin)
            return indices_;
        source_ = pins;
        x_ = x;
        y_ = y;
        indices_.clear();
        for (size_t i = 0; i < pins->size(); ++i) {
            const auto& p = (*pins)[i];
            if (std::abs(p.wx-x) <= radius+margin && std::abs(p.wy-y) <= radius+margin)
                indices_.push_back(i);
        }
        return indices_;
    }
};

} // namespace lootgoblin_overlay
