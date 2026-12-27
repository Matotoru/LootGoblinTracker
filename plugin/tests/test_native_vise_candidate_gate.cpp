#define LGT_NATIVE_VISE_MOCK_ONLY
#include "../cpp/native_vise_candidate_gate.h"
#include <cstdio>
#include <cstdlib>
using namespace lootgoblin;
namespace {
int checks=0;
void check(bool v){++checks;if(!v){std::fprintf(stderr,"FAIL candidate integration %d\n",checks);std::exit(1);}}
struct Mock {
    bool ready=false,wrongHash=false,fail=false,shortCount=false,loseOwner=false,active=false;
    bool failGetter=false,shortGetter=false,loseOwnerGetter=false,invalidControlStatus=false,controlTrue=false;
    bool nativeGetterFailure=false,noWrite=false,wideBool=false;
    uint32_t statBase=0,statQual=0,statValue=1;
    int calls=0;Vec3 pos{};
};
vise_status_t VISE_CALL resolve(void* ctx,vise_str_view_t name,uint64_t* out) {
    auto& m=*static_cast<Mock*>(ctx);
    for(const auto& b:native_vise::candidate::bindings)if(std::string_view(name.data,name.len)==b.canonical){
        *out=b.hash+(m.wrongHash?1:0);return VISE_OK;
    }
    return VISE_ERR_NOT_FOUND;
}
vise_status_t VISE_CALL invoke(void* ctx,uint64_t hash,vise_native_ctx_v1* call) {
    auto& m=*static_cast<Mock*>(ctx);++m.calls;
    check(m.ready);
    if(m.fail){call->returns[0]=1;return VISE_ERR_UNAVAILABLE;}
    call->return_count=m.shortCount?1:4;
    if(hash==native_vise_progress::kCollectableFound){check(call->arg_count==1);call->returns[0]=1;}
    else if(hash==native_vise_progress::kStatValid||hash==native_vise_progress::kStatBool||hash==native_vise_progress::kStatInt){
        const bool valid=hash==native_vise_progress::kStatValid;
        check(call->arg_count==(valid?1u:2u));
        // Independent ABI assertion: read exactly three consecutive uint32s
        // from the actual wrapper pointer, no use of production StatId type.
        uint32_t sid[3];
        std::memcpy(sid,reinterpret_cast<const void*>(call->args[0]),12);
        const bool target=sid[0]==m.statBase&&sid[1]==m.statQual&&sid[2]==0x5b5eeffeu;
        const bool control=sid[0]==m.statBase&&((sid[1]==m.statQual&&sid[2]==0xffffffffu)||
                         (sid[1]==0xffffffffu&&sid[2]==0x5b5eeffeu));
        check(target||control);
        if(valid){
            if(control&&m.invalidControlStatus)return VISE_ERR_UNAVAILABLE;
            call->returns[0]=(target||(control&&m.controlTrue))?1u:0u;
        }else{
            check(target);
            if(!m.noWrite){
                const uint32_t value=m.nativeGetterFailure?0:m.statValue;
                if(hash==native_vise_progress::kStatBool&&!m.wideBool){
                    const uint8_t byte=static_cast<uint8_t>(value);
                    std::memcpy(reinterpret_cast<void*>(call->args[1]),&byte,1);
                }else std::memcpy(reinterpret_cast<void*>(call->args[1]),&value,4);
            }
            call->returns[0]=m.nativeGetterFailure?0u:1u;
            if(m.shortGetter)call->return_count=1;
            if(m.loseOwnerGetter)m.ready=false;
            if(m.failGetter)return VISE_ERR_UNAVAILABLE;
        }
    }
    else if(hash==lmb_map::waypoint_active){check(call->arg_count==0);call->returns[0]=m.active?1:0;}
    else if(hash==lmb_map::set_waypoint){check(call->arg_count==4);m.active=true;
        m.pos={bits_to_float(static_cast<uint32_t>(call->args[0])),bits_to_float(static_cast<uint32_t>(call->args[1])),bits_to_float(static_cast<uint32_t>(call->args[2])),0};}
    else if(hash==lmb_map::waypoint_coords){check(call->arg_count==0);auto p=pack_vec3_slots(m.pos);call->returns[0]=p.xy;call->returns[1]=p.zw;}
    else if(hash==lmb_map::waypoint_off){check(call->arg_count==0);m.active=false;}
    else {check(false);}
    if(m.loseOwner)m.ready=false;
    return VISE_OK;
}
}
int main(){
    Mock m;vise_host_api_v1 api{};api.ctx=&m;api.resolve_native_name=resolve;api.invoke_native=invoke;
    native_vise::candidate::Adapter a(api,[&]{return m.ready;});
    auto progress=a.progress();auto map=a.map();lmb_map::Waypoint wp;
    uint64_t out=999;const uint64_t arg=1;
    const auto key=kCollectibleHashes[0].hash;
    check(!native_vise_progress::read_collectible_count(progress,key)&&m.calls==0);
    check(!wp.set(map,{1,2,3,0})&&m.calls==0);
    m.ready=true;m.wrongHash=true;check(!native_vise_progress::read_collectible_count(progress,key)&&m.calls==0);
    m.wrongHash=false;check(!a.invoke(0xffffffff,&arg,1,&out,1)&&m.calls==0&&out==999);
    check(!a.invoke(native_vise_progress::kCollectableFound,&arg,1,&out,2)&&m.calls==0);
    m.fail=true;check(!native_vise_progress::read_collectible_count(progress,key)&&out==999);
    m.fail=false;m.shortCount=true;check(!native_vise_progress::read_collectible_count(progress,key));
    m.shortCount=false;m.loseOwner=true;check(!native_vise_progress::read_collectible_count(progress,key));check(!m.ready);
    m.loseOwner=false;m.ready=true;check(native_vise_progress::read_collectible_count(progress,key)==1u);
    // Mock-only real candidate adapter: exact packed StatId, raw four-cell
    // VISE response gate and exact native BOOL success/byte width.
    using native_vise_progress::Activity;
    native_vise_progress::StoryStatReader stat;
    m.statBase=native_vise_progress::kHoopBase;m.statQual=native_vise_progress::hoop_qualifier(0);m.statValue=1;
    check(stat.read_positive(progress,Activity::Hoop,m.statQual)==1u);
    m.statValue=0;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.statValue=1;
    m.failGetter=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.failGetter=false;
    m.nativeGetterFailure=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.nativeGetterFailure=false;
    m.shortGetter=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.shortGetter=false;
    m.loseOwnerGetter=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual)&&!m.ready);
    m.loseOwnerGetter=false;m.ready=true;
    m.invalidControlStatus=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.invalidControlStatus=false;
    m.controlTrue=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.controlTrue=false;
    m.noWrite=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.noWrite=false;
    m.wideBool=true;check(!stat.read_positive(progress,Activity::Hoop,m.statQual));m.wideBool=false;
    m.statBase=native_vise_progress::kMedalBase;m.statQual=native_vise_progress::kTrialQualifiers[0];m.statValue=3;
    check(stat.read_positive(progress,Activity::Medal,m.statQual)==3u);
    m.nativeGetterFailure=true;check(!stat.read_positive(progress,Activity::Medal,m.statQual));m.nativeGetterFailure=false;
    m.statValue=1;check(!stat.read_positive(progress,Activity::Medal,m.statQual));
    check(wp.set(map,{1,2,3,0})&&wp.owned()&&m.active);
    m.ready=false;check(!wp.clear(map)&&m.active);m.ready=true;
    check(wp.clear(map)&&!m.active&&!wp.owned());
    check(native_vise::kCurrentCapabilities==RuntimePosition);
    std::printf("Mock-only VISE candidate bridge: %d checks PASS; never enabled in shipping ASI\n",checks);
}

