#pragma once
#include <algorithm>
#include <cstdint>
namespace lootgoblin_overlay {
inline bool mapSnapshotFresh(std::uint64_t stamp, std::uint64_t now) noexcept {
    return stamp && (stamp > now ? stamp-now <= 10000ULL : now-stamp < 500000ULL);
}
inline bool mapWindowOwner(std::uint32_t expected, std::uint32_t actual) noexcept {
    return expected && expected==actual;
}
struct MapHudRect {
    float left, top, right, bottom;
    bool contains(float x,float y) const noexcept {
        return x>=left && x<=right && y>=top && y<=bottom;
    }
};
inline MapHudRect mapHudRect(float w,float h,float scale) noexcept {
    return {0.f,68.f*scale,w,(std::min)(h,(std::max)(80.f*scale,h-56.f*scale))};
}
class MapKeyboardNeutralGate {
    bool ready_=false;
public:
    void reset() noexcept { ready_=false; }
    bool update(bool anyDown) noexcept {
        if(!anyDown) ready_=true;
        return ready_;
    }
};
}
