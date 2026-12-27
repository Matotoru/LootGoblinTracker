#pragma once
#include "telemetry_core.h"
#include "vise_sdk/vise.h"
#include <array>
#include <cmath>
#include <cstring>
#include <string_view>

namespace lootgoblin::native_vise {

// Exact official VISE v1.1.0 build profile. The raw trampoline returns
// FOUR slots even for one/two semantic cells. Never interpret unused cells
// as return values, and never conflate VISE error/short output with zero.
struct ReadBinding { const char* canonical; uint64_t hash; uint32_t argc; uint32_t cells; };
inline constexpr std::array<ReadBinding,4> kReads{{
    {"PLAYER::GET_PLAYER_PED",natives1021::kGetPlayerPed,1,2},
    {"ENTITY::GET_ENTITY_COORDS",natives1021::kGetEntityCoords,3,2},
    {"ENTITY::GET_ENTITY_HEADING",natives1021::kGetEntityHeading,2,1},
    {"PED::IS_PED_IN_ANY_VEHICLE",natives1021::kIsPedInAnyVehicle,5,1},
}};
inline vise_str_view_t view(const char* s) noexcept { return {s,std::strlen(s)}; }
inline bool capability(const vise_host_api_v1& api,const char* name) noexcept {
    int32_t present=0;
    return api.query_capability(api.ctx,view(name),&present)==VISE_OK && present==1;
}

// Do not advertise capabilities merely because a particular native exists.
// In the actual tagged compatibility shim is_blocked() is a constant false,
// and no authoritative story/online-session guard was found in the SDK/profile.
// The direct route currently has only position; raw camera, progress, GPS,
// blips and hooks have NOT been established on converted NativeDirect.
inline constexpr uint32_t kCurrentCapabilities=RuntimePosition;
inline bool valid_host(const vise_host_api_v1* api,uint64_t nativeBase) noexcept {
    if (!nativeBase || !vise_host_compatible(api) || !api->ctx ||
        !api->query_capability || !api->invoke_native || !api->resolve_native_name ||
        !api->target_image || !api->register_tick || !api->unregister_tick) return false;
    if (!capability(*api,"natives") || !capability(*api,"target_image")) return false;
    vise_target_image_info_v1 info{};
    info.size=sizeof info;
    if (api->target_image(api->ctx,&info)!=VISE_OK || info.size!=sizeof info ||
        info.base_address!=nativeBase || !info.image_size || !info.build.data ||
        info.build.len!=7 || std::memcmp(info.build.data,"1.0.2.1",7)!=0) return false;
    for(const auto& b:kReads) {
        uint64_t bound=0;
        if(api->resolve_native_name(api->ctx,view(b.canonical),&bound)!=VISE_OK || bound!=b.hash) return false;
    }
    return true;
}

class PositionReader {
public:
    bool bind(const vise_host_api_v1* api,uint64_t nativeBase) noexcept {
        reset();
        if (!valid_host(api,nativeBase)) return false;
        api_=api;return true;
    }
    void reset() noexcept { api_=nullptr; }
    bool capture(uint64_t ms,TelemetrySample& sample) const noexcept {
        if(!api_) return false;
        uint64_t ret[2]{};
        const uint64_t localIndex[1]{0};
        if(!read(kReads[0],localIndex,ret))return false;
        const EntityRef ped{ret[0],ret[1]};
        if(!ped.is_valid())return false;
        const uint64_t coordsArgs[]{ped.lo,ped.hi,1};
        if(!read(kReads[1],coordsArgs,ret))return false;
        const auto pos=unpack_vec3_slots(ret);
        if(!std::isfinite(pos.x)||!std::isfinite(pos.y)||!std::isfinite(pos.z)||
            (pos.x==0.0f&&pos.y==0.0f&&pos.z==0.0f))return false;
        const uint64_t headingArgs[]{ped.lo,ped.hi};
        if(!read(kReads[2],headingArgs,ret))return false;
        const float h=bits_to_float(static_cast<uint32_t>(ret[0]));
        if(!std::isfinite(h))return false;
        const uint64_t vehicleArgs[]{ped.lo,ped.hi,0,0,0};
        if(!read(kReads[3],vehicleArgs,ret) || ret[0]>1)return false;
        // Only publish a complete successful sample. No partial zero defaults.
        TelemetrySample out{};
        out.ts_ms=ms;out.pos=pos;out.heading_rad=h;out.in_vehicle=ret[0]==1;
        out.runtime_profile=RuntimeProfile::LmbNative;
        out.runtime_capabilities=kCurrentCapabilities;
        sample=out;
        return true;
    }
private:
    bool read(const ReadBinding& b,const uint64_t* args,uint64_t (&ret)[2])const noexcept {
        // This method is private: no general-purpose arbitrary native bridge.
        vise_native_ctx_v1 call{};
        call.size=sizeof call;call.arg_count=b.argc;
        for(uint32_t i=0;i<b.argc;++i)call.args[i]=args[i];
        if(api_->invoke_native(api_->ctx,b.hash,&call)!=VISE_OK ||
           call.return_count!=VISE_NATIVE_MAX_RETURNS) return false;
        ret[0]=call.returns[0];ret[1]=b.cells==2?call.returns[1]:0;
        return true;
    }
    const vise_host_api_v1* api_=nullptr;
};
} // namespace lootgoblin::native_vise

