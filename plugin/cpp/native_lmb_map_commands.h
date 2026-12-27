#pragma once
#include "telemetry_core.h"
#include <array>
#include <initializer_list>
#include <cmath>
#include <optional>
#include <algorithm>

namespace lootgoblin {
// Tagged VISE 1.1.0, docs/game-ui-framework.md and
// docs/re-deep/cam-hud-streaming-1.0.2.1.md. This adapter does NOT use
// SHVI native_call (its zero-filled fallback does not communicate errors).
namespace lmb_map {
inline constexpr uint64_t set_waypoint=0x43D5F41AED047FF0ULL;
inline constexpr uint64_t waypoint_active=0x3954A11BDFD4E440ULL;
inline constexpr uint64_t waypoint_coords=0x3C0878C4D64CF2F8ULL;
inline constexpr uint64_t waypoint_off=0xFDF2CBC60573BE17ULL;
inline constexpr uint64_t add_blip=0x09692FFDAAB262ACULL;
inline constexpr uint64_t has_blip=0xBF7F4C4E327D05E8ULL;
inline constexpr uint64_t remove_blip=0xB8555AB50D3C3625ULL;
inline constexpr uint64_t scale_blip=0x84D05DA82C78BBE9ULL;
// The separate CLEAR_GPS_PLAYER_WAYPOINT and _CLEAR_BLIP natives are
// deliberately not used. SET_WAYPOINT_OFF already clears the route, and
// REMOVE_BLIP uses an exact 4-byte out-reference rather than retrying another API.
struct Reply { bool ok=false; size_t count=0; std::array<uint64_t,2> cells{}; };
struct Gate {
    // Must be supplied by a verified game-thread owner AND actual story/offline
    // state check. Absence or failure means no read or write native invocation.
    std::function<bool()> ready;
    std::function<bool(uint64_t)> bound;
    // Direct VISE status-bearing call, not SHVI. expected is exact return cells.
    std::function<Reply(uint64_t,const uint64_t*,size_t,size_t)> invoke;
    bool supports(std::initializer_list<uint64_t> hashes) const {
        return ready && bound && invoke && ready() &&
            std::all_of(hashes.begin(),hashes.end(),[&](uint64_t h){return bound(h);});
    }
    std::optional<Reply> call(uint64_t h,std::initializer_list<uint64_t> a,size_t expected) const {
        if(!supports({h})) return {};
        auto r=invoke(h,a.begin(),a.size(),expected);
        if(!r.ok||r.count!=expected) return {};
        return r;
    }
};
inline bool gps_supported(const Gate& g){return g.supports({set_waypoint,waypoint_active,waypoint_coords,waypoint_off});}
inline bool blips_supported(const Gate& g){return g.supports({add_blip,has_blip,remove_blip,scale_blip});}
inline bool finite(Vec3 p){return std::isfinite(p.x)&&std::isfinite(p.y)&&std::isfinite(p.z);}
inline bool same_xy(Vec3 a,Vec3 b){return std::hypot(a.x-b.x,a.y-b.y)<=1.0f;}
inline std::optional<bool> as_bool(const std::optional<Reply>& r){
    if(!r || r->cells[0]>1) return {};
    return r->cells[0]==1;
}
struct WaypointState { bool active=false; Vec3 pos{}; };
inline std::optional<WaypointState> read_waypoint(const Gate& g){
    if(!gps_supported(g))return {};
    auto active=as_bool(g.call(waypoint_active,{},1));
    if(!active)return {};
    if(!*active)return WaypointState{};
    auto coords=g.call(waypoint_coords,{},2);
    if(!coords)return {};
    auto p=unpack_vec3_slots(coords->cells.data());
    if(!finite(p))return {};
    return WaypointState{true,p};
}
class Waypoint {
    std::optional<Vec3> owned_;
public:
    std::optional<Vec3> owned()const{return owned_;}
    bool set(const Gate& g,Vec3 p){
        if(!finite(p)||!gps_supported(g)||!read_waypoint(g))return false;
        // Explicit set can replace the player's waypoint. Never retry a write.
        owned_.reset();
        if(!g.call(set_waypoint,{float_to_bits(p.x),float_to_bits(p.y),float_to_bits(p.z),0},0))return false;
        auto s=read_waypoint(g);
        if(!s||!s->active||!same_xy(s->pos,p))return false;
        owned_=s->pos;return true;
    }
    bool clear(const Gate& g){
        if(!owned_||!gps_supported(g))return false;
        auto s=read_waypoint(g);
        if(!s)return false; // Failure is not proof of an inactive waypoint.
        if(!s->active){owned_.reset();return true;}
        if(!same_xy(*owned_,s->pos)){owned_.reset();return false;}
        if(!g.call(waypoint_off,{},0))return false;
        auto after=read_waypoint(g);
        if(!after)return false;
        if(!after->active){owned_.reset();return true;}
        if(!same_xy(*owned_,after->pos))owned_.reset();
        return false;
    }
};
class Blips {
    std::vector<int32_t> owned_;
    static constexpr size_t max_owned=120;
    static uint64_t handle_cell(int32_t h){return static_cast<uint64_t>(static_cast<int64_t>(h));}
    bool owned(int32_t h)const{return std::find(owned_.begin(),owned_.end(),h)!=owned_.end();}
public:
    size_t count()const{return owned_.size();}
    const std::vector<int32_t>& handles()const{return owned_;}
    std::optional<int32_t> spawn(const Gate& g,uint32_t style,Vec3 p){
        if(!style||!finite(p)||owned_.size()>=max_owned||!blips_supported(g))return {};
        auto v=pack_vec3_slots(p);
        auto r=g.call(add_blip,{style,v.xy,v.zw},1);
        if(!r)return {};
        auto h=static_cast<int32_t>(r->cells[0]&0xffffffffu);
        if(!h||owned(h))return {};
        // Preserve the returned handle even if confirmation fails, so a later
        // same-owner cleanup may remove it; never issue a speculative retry.
        owned_.push_back(h);
        auto exists=as_bool(g.call(has_blip,{handle_cell(h)},1));
        if(!exists||!*exists)return {};
        return h;
    }
    bool scale(const Gate& g,int32_t h,float value){
        if(!owned(h)||!std::isfinite(value)||value<0.5f||value>1.8f||!blips_supported(g))return false;
        auto known=as_bool(g.call(has_blip,{handle_cell(h)},1));
        if(!known||!*known)return false;
        auto r=as_bool(g.call(scale_blip,{handle_cell(h),float_to_bits(value)},1));
        return r&&*r;
    }
    bool remove(const Gate& g,int32_t h){
        if(!owned(h)||!blips_supported(g))return false;
        auto present=as_bool(g.call(has_blip,{handle_cell(h)},1));
        if(!present)return false;
        if(*present){
            // Official VISE native ABI documents exactly i32* out-ref; local
            // scoped stack storage, no raw game memory. Confirm zero AND absence.
            int32_t slot=h;
            if(!g.call(remove_blip,{reinterpret_cast<uintptr_t>(&slot)},0)||slot!=0)return false;
            auto after=as_bool(g.call(has_blip,{handle_cell(h)},1));
            if(!after||*after)return false;
        }
        owned_.erase(std::find(owned_.begin(),owned_.end(),h));return true;
    }
};
} // namespace lmb_map
} // namespace lootgoblin
