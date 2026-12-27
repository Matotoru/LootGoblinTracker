// Production checklist UDP regression with independent packed StatId native mock.
#include "../cpp/auto_tracker.cpp"
#include <map>
#include <tuple>
namespace {
unsigned checks=0,nargs=0;
uint64_t wanted=0,args[2]{},ret[2]{};
using Key=std::tuple<uint32_t,uint32_t,uint32_t>;
std::map<Key,uint32_t> rows;
std::vector<std::string> packets;
void check(bool yes){++checks;if(!yes){std::fprintf(stderr,"checklist ABI check failed %u\n",checks);std::exit(1);}}
void native_init(uint64_t h){wanted=h;nargs=0;}
void native_push(uint64_t value){if(nargs<2)args[nargs]=value;++nargs;}
int native_exists(uint64_t h){
    return h==shvi_engine_hash("STAT_ID_IS_VALID")||h==kStatIdIsValid||
           h==shvi_engine_hash("STAT_ID_GET_INT")||h==kStatIdGetInt;
}
int owner(){return SHVI_OK;}
int blocked(){return 0;}
uint64_t* native_call(){
    ret[0]=ret[1]=0;
    if(!nargs)return ret;
    uint32_t sid[3]{};
    // Actual original PE constructor and getter wrappers expect 3 DWORDs.
    std::memcpy(sid,reinterpret_cast<const void*>(args[0]),sizeof sid);
    const auto it=rows.find({sid[0],sid[1],sid[2]});
    if(it==rows.end())return ret;
    if(wanted==shvi_engine_hash("STAT_ID_IS_VALID")||wanted==kStatIdIsValid){ret[0]=1;return ret;}
    if(nargs==2&&(wanted==shvi_engine_hash("STAT_ID_GET_INT")||wanted==kStatIdGetInt)){
        std::memcpy(reinterpret_cast<void*>(args[1]),&it->second,4);ret[0]=1;
    }
    return ret;
}
bool contains(const std::string& str){
    return std::any_of(packets.begin(),packets.end(),[&](const std::string& p){return p.find(str)!=std::string::npos;});
}
}
int main(int argc,char** argv){
    const bool before=argc==2&&std::string(argv[1])=="--before";
    shvi_api api{};api.size=sizeof api;api.native_init=native_init;api.native_push64=native_push;
    api.native_call=native_call;api.native_exists=native_exists;api.script_owner_tick=owner;api.is_blocked=blocked;
    g_api=&api;g_udp.set_test_sink([](const std::string& p){packets.push_back(p);return true;});
    reset_plugin_state();
    constexpr uint32_t challengeBase=0xA1A4B648u;
    rows[{challengeBase,0,kStatOwnerStory000}]=7;
    rows[{0x2494118Au,0,kStatOwnerStory000}]=2;
    const uint32_t counts[]{1,0,2,0,1,0,0,3};
    for(size_t i=0;i<kChallengeCategorySpecCount;++i){
        const auto& spec=kChallengeCategorySpecs[i];rows[{spec.base,spec.qual,spec.owner}]=counts[i];
    }
    // Actual scanner and production packet, not a reconstruction.
    scan_extended_progress({30,40,5,0},1760000005000ULL,5000);
    check(contains("\"optionaltasks\":2"));
    if(before){
        check(contains("\"challenges\":7"));
        for(const auto& spec:kChallengeCategorySpecs)check(contains("\""+std::string(spec.key)+"\":7"));
    } else {
        check(!contains("\"challenges\":"));
        for(const auto& spec:kChallengeCategorySpecs)check(!contains("\""+std::string(spec.key)+"\":"));
    }
    if(before)for(const auto& p:packets)if(p.find("checklist_update")!=std::string::npos)std::printf("BEFORE: %s\n",p.c_str());
    std::printf("Checklist challenge ABI regression (%s): %u checks PASS\n",before?"before":"after",checks);
}

