#pragma once
// Mock-only integration surface for reviewed candidates. This cannot be
// included by a shipping ASI. No available production story/session guard
// has been proven on VISE NativeDirect.
#ifndef LGT_NATIVE_VISE_MOCK_ONLY
#error Candidate integrations are disabled in production until real session ownership is established.
#endif
#include "native_lmb_capabilities.h"
#include "native_vise_progress.h"
#include "native_lmb_map_commands.h"
#include <functional>

namespace lootgoblin::native_vise::candidate {
inline constexpr std::array<ReadBinding,12> bindings{{
    {"COLLECTABLE::_COLLECTABLE_GET_NUM_FOUND",native_vise_progress::kCollectableFound,1,1},
    {"STATS::STAT_ID_GET_BOOL",native_vise_progress::kStatBool,2,1},
    {"STATS::STAT_ID_GET_INT",native_vise_progress::kStatInt,2,1},
    {"STATS::STAT_ID_IS_VALID",native_vise_progress::kStatValid,1,1},
    {"HUD::_SET_NEW_WAYPOINT_AT_COORD",lmb_map::set_waypoint,4,0},
    {"MAP::IS_WAYPOINT_ACTIVE",lmb_map::waypoint_active,0,1},
    {"MAP::_GET_WAYPOINT_COORDS",lmb_map::waypoint_coords,0,2},
    {"MAP::SET_WAYPOINT_OFF",lmb_map::waypoint_off,0,0},
    {"MAP::BLIP_ADD_FOR_COORDS",lmb_map::add_blip,3,1},
    {"MAP::DOES_BLIP_EXIST",lmb_map::has_blip,1,1},
    {"MAP::REMOVE_BLIP",lmb_map::remove_blip,1,0},
    {"HUD::SET_BLIP_SCALE",lmb_map::scale_blip,2,1},
}};
class Adapter {
public:
    Adapter(const vise_host_api_v1& api,std::function<bool()> mockOwnerAndStory):api_(api),ready_(std::move(mockOwnerAndStory)){}
    bool ready()const{return ready_&&ready_();}
    bool bound(uint64_t hash)const{
        if(!ready()||!api_.resolve_native_name)return false;
        for(const auto& b:bindings)if(b.hash==hash){
            uint64_t raw=0;return api_.resolve_native_name(api_.ctx,view(b.canonical),&raw)==VISE_OK&&raw==hash;
        }
        return false;
    }
    bool invoke(uint64_t hash,const uint64_t* args,size_t argc,uint64_t* out,size_t count)const{
        if(!api_.invoke_native||!bound(hash)||(argc&&!args)||(count&&!out))return false;
        for(const auto& b:bindings)if(b.hash==hash){
            if(argc!=b.argc||count!=b.cells)return false;
            vise_native_ctx_v1 call{};call.size=sizeof call;call.arg_count=static_cast<uint32_t>(argc);
            for(size_t i=0;i<argc;++i)call.args[i]=args[i];
            if(!ready()||api_.invoke_native(api_.ctx,hash,&call)!=VISE_OK||
                call.return_count!=VISE_NATIVE_MAX_RETURNS||!ready())return false;
            for(size_t i=0;i<count;++i)out[i]=call.returns[i];
            return true;
        }
        return false;
    }
    auto progress()const{return [this](uint64_t h,const uint64_t* a,size_t n,uint64_t* out,size_t c){
        // No map command through the progress surface.
        return (h==native_vise_progress::kCollectableFound||h==native_vise_progress::kStatBool||
            h==native_vise_progress::kStatInt||h==native_vise_progress::kStatValid)&&invoke(h,a,n,out,c);
    };}
    lmb_map::Gate map()const{
        return {[this]{return ready();},[this](uint64_t hash){return bound(hash);},
            [this](uint64_t h,const uint64_t* a,size_t n,size_t c){
                lmb_map::Reply r{};
                // Only map-gate reviewed hashes; never raw arbitrary invocation.
                for(size_t i=4;i<bindings.size();++i)if(bindings[i].hash==h){
                    if(c<=r.cells.size()&&invoke(h,a,n,r.cells.data(),c)){r.ok=true;r.count=c;}
                    break;
                }
                return r;
            }};
    }
private:
    const vise_host_api_v1& api_;
    std::function<bool()> ready_;
};
} // namespace lootgoblin::native_vise::candidate

