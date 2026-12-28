#pragma once
#include <algorithm>
#include <cstdint>
#include <cmath>
namespace lootgoblin_overlay {
inline bool mapSnapshotFresh(std::uint64_t stamp, std::uint64_t now) noexcept {
    return stamp && (stamp > now ? stamp-now <= 10000ULL : now-stamp < 500000ULL);
}
inline bool mapWindowOwner(std::uint32_t expected, std::uint32_t actual) noexcept {
    return expected && expected==actual;
}
struct MapHudRect {
    float left, top, right, bottom;
    bool valid() const noexcept { return left<right && top<bottom; }
    bool contains(float x,float y) const noexcept {
        return valid() && x>=left && x<=right && y>=top && y<=bottom;
    }
    bool hit(float x,float y,float px,float py,float radius,float* distance=nullptr) const noexcept {
        if (!contains(x,y) || !contains(px,py)) return false;
        const float d=std::hypot(px-x,py-y);
        if (!(d<radius)) return false;
        if (distance) *distance=d;
        return true;
    }
    MapHudRect placeCard(float x,float y,float w,float h,float gap) const noexcept {
        // Keep the stroke inside the clip. Omit a card that cannot fit.
        constexpr float inset=3.f;
        if (!contains(x,y) || w+2*inset>right-left || h+2*inset>bottom-top) return {};
        float cx, cy=std::clamp(y-h*.5f,top+inset,bottom-inset-h);
        if (x+gap+w<=right-inset) cx=x+gap;
        else if (x-gap-w>=left+inset) cx=x-gap-w;
        else {
            cx=std::clamp(x-w*.5f,left+inset,right-inset-w);
            if (y+gap+h<=bottom-inset) cy=y+gap;
            else if (y-gap-h>=top+inset) cy=y-gap-h;
            else return {};
        }
        return {cx,cy,cx+w,cy+h};
    }
};
inline MapHudRect mapHudRect(float w,float h,float scale,float drawerRight=0.f) noexcept {
    // The tracked drawer has measurable bounds. No game legend width is exposed.
    return {std::clamp(drawerRight,0.f,w),68.f*scale,w,
            (std::min)(h,(std::max)(80.f*scale,h-56.f*scale))};
}

// Local to one pause-map visit. Never change presets, progress or game GPS.
struct PausePinLayer {
    std::uint32_t owner=0;
    bool hidden=false;
    void observe(bool fresh,std::uint32_t pid,bool open) noexcept {
        if (!fresh || !pid) return;
        if (!open || owner!=pid) hidden=false;
        owner=open ? pid : 0;
    }
    MapHudRect clip(MapHudRect area) const noexcept {
        return hidden ? MapHudRect{} : area;
    }
};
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
