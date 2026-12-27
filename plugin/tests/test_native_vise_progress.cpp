#include "native_vise_progress.h"
#include <cassert>
#include <cstdio>
#include <cstring>
using namespace lootgoblin::native_vise_progress;
struct Mock {
    Specification spec{};
    uint32_t qual=0,value=1;
    int calls=0;
    bool controlTrue=false,invalidControlStatus=false,invalidTarget=false,targetStatus=false;
    bool getterError=false,noWrite=false,wideWrite=false,badReturn=false,zeroOnFailure=false;
    bool collectError=false;
    uint64_t count=1;
    bool operator()(uint64_t hash,const uint64_t* args,size_t argc,uint64_t* out,size_t retc){
        ++calls;
        assert(retc==1);
        if(hash==kCollectableFound){assert(argc==1);*out=count;return !collectError;}
        assert(argc==(hash==kStatValid?1u:2u));
        // Independent byte-level contract, not cast to production StatId or
        // reusing its builder. Correct base@0 qualifier@4 owner@8 required.
        uint32_t sid[3];
        std::memcpy(sid,reinterpret_cast<const void*>(args[0]),12);
        const bool accepted=sid[0]==spec.base&&sid[1]==qual&&sid[2]==kStoryOwner;
        const bool control=sid[0]==spec.base&&((sid[1]==qual&&sid[2]==0xffffffffu)||
                                             (sid[1]==0xffffffffu&&sid[2]==kStoryOwner));
        assert(accepted||control);
        if(hash==kStatValid){
            if((control&&invalidControlStatus)||(accepted&&targetStatus))return false;
            *out=(accepted&&!invalidTarget)||(control&&controlTrue)?1u:0u;return true;
        }
        assert(hash==spec.getter&&accepted);
        if(getterError)return false;
        *out=badReturn?2:zeroOnFailure?0:1;
        if(!noWrite){
            const uint32_t observed=zeroOnFailure?0:value;
            if(wideWrite){const uint64_t wide=observed;std::memcpy(reinterpret_cast<void*>(args[1]),&wide,8);}
            else if(hash==kStatBool){const uint8_t byte=static_cast<uint8_t>(observed);std::memcpy(reinterpret_cast<void*>(args[1]),&byte,1);}
            else std::memcpy(reinterpret_cast<void*>(args[1]),&observed,4);
        }
        return true;
    }
};
int main(){
    unsigned n=0;
    auto check=[&](bool yes){assert(yes);++n;};
    Mock c;
    const auto key=lootgoblin::kCollectibleHashes[0].hash;
    check(read_collectible_count(c,key)==1u);
    c.count=0;check(!read_collectible_count(c,key));
    c.count=2;check(read_collectible_count(c,key)==2u);
    c.count=0x80000000u;check(!read_collectible_count(c,key));
    c.count=0x100000001ull;check(!read_collectible_count(c,key));
    c.count=1;c.collectError=true;check(!read_collectible_count(c,key));
    const auto pre=c.calls;
    check(!read_collectible_count(c,0xffffffffu)&&c.calls==pre);
    for(const auto& item:lootgoblin::kCollectibleHashes)if(std::string_view(item.name).starts_with("Collectible 0x")){
        check(!read_collectible_count(c,item.hash)&&c.calls==pre);break;
    }
    for(unsigned i=0;i<100;i++){
        Mock m;m.qual=hoop_qualifier(i);m.spec=specification(Activity::Hoop,m.qual);StoryStatReader r;
        check(r.read_positive(m,Activity::Hoop,m.qual)==1u);
        m.value=0;check(!r.read_positive(m,Activity::Hoop,m.qual));
        m.value=1;m.invalidControlStatus=true;check(!r.read_positive(m,Activity::Hoop,m.qual));
    }
    for(int failure=0;failure<9;failure++){
        Mock m;m.qual=hoop_qualifier(0);m.spec=specification(Activity::Hoop,m.qual);StoryStatReader r;
        switch(failure){
            case 0:m.invalidTarget=true;break;
            case 1:m.controlTrue=true;break;
            case 2:m.invalidControlStatus=true;break;
            case 3:m.targetStatus=true;break;
            case 4:m.getterError=true;break;
            case 5:m.noWrite=true;break;
            case 6:m.wideWrite=true;break;
            case 7:m.badReturn=true;break;
            case 8:m.zeroOnFailure=true;break;
        }
        check(!r.read_positive(m,Activity::Hoop,m.qual));
    }
    for(auto pair:{std::pair{Activity::Stunt,lootgoblin::kStuntHashes[0]},
                   std::pair{Activity::Stunt,lootgoblin::kStuntHashes[lootgoblin::kGroundStuntHashCount]},
                   std::pair{Activity::Medal,kTrialQualifiers[0]},
                   std::pair{Activity::Meditation,0x64A7F37Au}}){
        Mock m;m.qual=pair.second;m.spec=specification(pair.first,m.qual);StoryStatReader r;
        m.value=pair.first==Activity::Medal?2:1;
        check(r.read_positive(m,pair.first,m.qual)==m.value);
        m.value=3;
        const bool good=pair.first==Activity::Medal||(pair.first==Activity::Stunt&&!m.spec.aerial);
        check(bool(r.read_positive(m,pair.first,m.qual))==good);
        m.value=0;check(!r.read_positive(m,pair.first,m.qual));
        m.value=0xffffffffu;check(!r.read_positive(m,pair.first,m.qual));
        r.reset();m.value=1;
        check(bool(r.read_positive(m,pair.first,m.qual))==(pair.first!=Activity::Medal));
    }
    Mock m;StoryStatReader r;
    check(!r.read_positive(m,Activity::Meditation,0x2EEB9DDDu)&&m.calls==0);
    check(!r.read_positive(m,Activity::Hoop,0xdeadbeefu)&&m.calls==0);
    std::printf("PASS %u mock exact collectible and activity proof checks; helpers disconnected from live host\n",n);
}
