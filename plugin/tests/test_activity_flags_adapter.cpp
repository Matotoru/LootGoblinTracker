// Production activity scanner + synthetic native table and packet sink.
// No game, actual saves, DLL loading, or sockets.
#include "../cpp/auto_tracker.cpp"
#include <map>
#include <tuple>
namespace {
enum class Mode { Valid, WrongFieldOrder, IgnoreOwner, IgnoreQualifier, NullControls,
                  MissingValidity, MissingGetter, Fault, BadValidityReturn, BadGetterReturn,
                  NoWrite, WideWrite, FailureWritesZero, FailureWritesPositive };
Mode mode=Mode::Valid;
bool sawExactHoopTuple=false;
bool ownerReady=true,onlineBlocked=false;
int owner_fake(){return ownerReady?SHVI_OK:SHVI_E_NOT_READY;}
int blocked_fake(){return onlineBlocked?1:0;}
uint64_t wanted=0,args[2]{},ret[2]{};
unsigned nargs=0, calls=0, checks=0, validcalls=0;
using Key=std::tuple<uint32_t,uint32_t,uint32_t>;
std::map<Key,uint64_t> rows;
std::vector<std::string> packets;
void init_fake(uint64_t h){wanted=h;nargs=0;}
void push_fake(uint64_t v){if(nargs<2)args[nargs]=v;++nargs;}
int exists_fake(uint64_t h){
    if(mode==Mode::MissingValidity && (h==shvi_engine_hash("STAT_ID_IS_VALID")||h==kStatIdIsValid))return 0;
    return h==shvi_engine_hash("STAT_ID_IS_VALID")||h==kStatIdIsValid||
           h==shvi_engine_hash("STAT_ID_GET_BOOL")||h==kStatIdGetBool||
           h==shvi_engine_hash("STAT_ID_GET_INT")||h==kStatIdGetInt;
}
bool is_bool_base(uint32_t b){return b==kStatBaseHoopScored||b==kStatBaseMeditation||b==kStatBaseOwnedNow||b==kStatBaseRegionVisited;}
// Decode exactly 12 bytes independent of production's tuple construction.
// Static original PE constructor 001807D0 writes DWORD @0,+4,+8; common
// 00CA35D0 reads those same fields. Wrong legacy u64 padding cannot pass.
Key decode(const void* s){
    uint32_t fields[3]{};
    std::memcpy(fields,s,sizeof fields);
    return {fields[0],fields[1],fields[2]};
}
std::map<Key,uint64_t>::iterator lookup(const void* s){
    auto [base,qual,owner]=decode(s);
    if(mode==Mode::WrongFieldOrder)std::swap(qual,owner);
    if(mode==Mode::IgnoreOwner)owner=kStatOwnerStory000;
    if(mode==Mode::IgnoreQualifier && qual==0xffffffffu) {
        for(auto it=rows.begin();it!=rows.end();++it)
            if(std::get<0>(it->first)==base&&std::get<2>(it->first)==owner)return it;
    }
    return rows.find({base,qual,owner});
}
uint64_t* call_fake(){
    ++calls;ret[0]=ret[1]=0;
    if(!nargs)return ret;
    auto* sid=reinterpret_cast<const void*>(args[0]);
    const bool valid=wanted==shvi_engine_hash("STAT_ID_IS_VALID")||wanted==kStatIdIsValid;
    const auto [b,q,o]=decode(sid);
    // Exact first hoop = 28 4D F1 41 69 76 B4 4B FE EF 5E 5B.
    const uint8_t expected[]{0x28,0x4D,0xF1,0x41,0x69,0x76,0xB4,0x4B,0xFE,0xEF,0x5E,0x5B};
    if(std::memcmp(sid,expected,sizeof expected)==0)sawExactHoopTuple=true;
    if(valid){
        ++validcalls;
        if(mode==Mode::Fault && b==kStatBaseHoopScored)RaiseException(0xE0000123,0,0,nullptr);
        if(mode==Mode::NullControls&&(q==0xffffffffu||o==0xffffffffu))return nullptr;
        ret[0]=lookup(sid)!=rows.end();
        if(mode==Mode::BadValidityReturn&&ret[0])ret[0]=2;
        return ret;
    }
    if(mode==Mode::MissingGetter)return nullptr;
    auto row=lookup(sid);
    const bool getter_bool=wanted==shvi_engine_hash("STAT_ID_GET_BOOL")||wanted==kStatIdGetBool;
    const bool getter_int=wanted==shvi_engine_hash("STAT_ID_GET_INT")||wanted==kStatIdGetInt;
    if(nargs==2 && (getter_bool||getter_int) && row!=rows.end() && getter_bool==is_bool_base(std::get<0>(row->first))) {
        const auto value=mode==Mode::FailureWritesZero?0ull:row->second;
        if(mode==Mode::WideWrite)std::memcpy(reinterpret_cast<void*>(args[1]),&value,8);
        else if(mode!=Mode::NoWrite){
            if(getter_bool) {
                const auto v=static_cast<uint8_t>(value);
                std::memcpy(reinterpret_cast<void*>(args[1]),&v,1);
            } else {
                const auto v=static_cast<uint32_t>(value);
                std::memcpy(reinterpret_cast<void*>(args[1]),&v,4);
            }
        }
        ret[0]=mode==Mode::BadGetterReturn?2:mode==Mode::FailureWritesZero||mode==Mode::FailureWritesPositive?0:1;
    }
    return ret;
}
void check_fake(bool ok){++checks;if(!ok){std::fprintf(stderr,"activity flags check failed %u\n",checks);std::exit(1);}}
void seed(uint32_t base,uint32_t qual,uint64_t value,uint32_t owner=kStatOwnerStory000){rows[{base,qual,owner}]=value;}
void reset_fake(Mode m=Mode::Valid){
    mode=m;rows.clear();packets.clear();calls=validcalls=0;sawExactHoopTuple=false;ownerReady=true;onlineBlocked=false;
    reset_plugin_state();
    g_last_ext_resync_ms=1000;
}
void scan(uint64_t t=5000){scan_extended_progress({30,40,5,0},1760000000000ULL+t,t);}
void scanStats(uint64_t t=5000){scan_found_stats({30,40,5,0},1760000000000ULL+t,t);}
std::string hash_text(uint32_t hash){char b[16];std::snprintf(b,sizeof b,"%08X",hash);return b;}
unsigned matching_text(const char* type,const std::string& value){
    unsigned count=0;
    for(const auto& p:packets)if(p.find(type)!=std::string::npos&&p.find(value)!=std::string::npos)++count;
    return count;
}
unsigned matching(const char* type,uint32_t hash){return matching_text(type,hash_text(hash));}
}
int main(){
    shvi_api api{};api.size=sizeof api;api.native_init=init_fake;api.native_push64=push_fake;
    api.native_call=call_fake;api.native_exists=exists_fake;api.script_owner_tick=owner_fake;api.is_blocked=blocked_fake;g_api=&api;
    g_udp.set_test_sink([](const std::string& p){packets.push_back(p);return true;});
    {
        reset_fake();
        seed(kStatBaseHoopScored,kHoopScoreHashes[0],1);
        seed(kStatBaseHoopScored,kHoopScoreHashes[1],0);
        seed(kStatBaseHoopScored,kHoopScoreHashes[2],2);
        seed(kStatBaseHoopScored,kHoopScoreHashes[3],1,0x12345678);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[0],2);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[1],3);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[2],4);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[3],1);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[4],0);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[5],5);
        seed(kStatBaseCompletionState,kStuntHashes[0],1);
        seed(kStatBaseCompletionState,kStuntHashes[1],3);
        seed(kStatBaseCompletionState,kStuntHashes[2],2);
        seed(kStatBaseCompletionState,kStuntHashes[3],0xFFFFFFFFULL);
        seed(kStatBaseCompletionState,kStuntHashes[kGroundStuntHashCount],1);
        seed(kStatBaseCompletionState,kStuntHashes[kGroundStuntHashCount+1],3);
        seed(kStatBaseCompletionState,kStuntHashes[kGroundStuntHashCount+2],2);
        seed(kStatBaseCompletionState,kStuntHashes[kStuntHashCount-1],1);
        seed(kStatBaseCompletionState,kStuntHashes[kGroundStuntHashCount+3],0);
        seed(kStatBaseMeditation,kMeditationHashes[0],1);
        seed(kStatBaseMeditation,kMeditationHashes[1],0xffffffffULL);
        scan();
        check_fake(sawExactHoopTuple);
        check_fake(matching("hoop_score_update",kHoopScoreHashes[0])==1);
        check_fake(matching("hoop_score_update",kHoopScoreHashes[1])==0&&matching("hoop_score_update",kHoopScoreHashes[2])==0&&matching("hoop_score_update",kHoopScoreHashes[3])==0);
        for(unsigned n=0;n<3;++n)check_fake(matching("\"category\":\"raceTrials\"",kRaceTrialHashes[n])==1);
        for(unsigned n=3;n<6;++n)check_fake(matching("\"category\":\"raceTrials\"",kRaceTrialHashes[n])==0);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[0])==1&&matching("\"category\":\"stunts\"",kStuntHashes[1])==1);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[2])==0&&matching("\"category\":\"stunts\"",kStuntHashes[3])==0);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kGroundStuntHashCount])==1);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kGroundStuntHashCount+1])==0);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kGroundStuntHashCount+2])==0);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kGroundStuntHashCount+3])==0);
        check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kStuntHashCount-1])==1);
        for(const auto& p:packets)if(p.find("\"category\":\"stunts\"")!=std::string::npos){
            const auto v=(p.find(hash_text(kStuntHashes[1]))!=std::string::npos)?3:1;
            check_fake(p.find("\"completion_state\":"+std::to_string(v))!=std::string::npos);
        }
        check_fake(matching("\"category\":\"meditations\"",kMeditationHashes[0])==1&&matching("\"category\":\"meditations\"",kMeditationHashes[1])==0);
        check_fake(packets[2].size()>0);
        bool typed=false;
        for(const auto& p:packets)if(p.find("hoop_score_update")!=std::string::npos)
            typed=p.find("\"owner_hash\":\"0x5B5EEFFE\"")!=std::string::npos && p.find("\"native_id\":\"0x518C0B70EE4A192D\"")!=std::string::npos && p.find("\"scored\":true")!=std::string::npos;
        check_fake(typed);
        packets.clear();scan(10000);check_fake(packets.empty());
        // An unsupported previous aerial state was not cached; a real
        // subsequent positive is emitted immediately, without waiting resync.
        seed(kStatBaseCompletionState,kStuntHashes[kGroundStuntHashCount+1],1);
        scan(11000);check_fake(matching("\"category\":\"stunts\"",kStuntHashes[kGroundStuntHashCount+1])==1);
        packets.clear();
        // Reconfirm current state before resync; false is never replayed.
        seed(kStatBaseHoopScored,kHoopScoreHashes[0],0);
        scan(40000);
        check_fake(matching("hoop_score_update",kHoopScoreHashes[0])==0);
        packets.clear();seed(kStatBaseHoopScored,kHoopScoreHashes[0],1);
        scan(45000);check_fake(matching("hoop_score_update",kHoopScoreHashes[0])==1);
    }
    // False/unknown controls, incorrect identity, status or output width cannot emit.
    for(const auto m:{Mode::WrongFieldOrder,Mode::IgnoreOwner,Mode::IgnoreQualifier,Mode::NullControls,Mode::MissingValidity,Mode::MissingGetter,Mode::Fault,
                     Mode::BadValidityReturn,Mode::BadGetterReturn,Mode::NoWrite,Mode::WideWrite,Mode::FailureWritesZero,Mode::FailureWritesPositive}){
        reset_fake(m);
        seed(kStatBaseHoopScored,kHoopScoreHashes[0],1);
        seed(kStatBaseHighestMedal,kRaceTrialHashes[0],2);
        scan();check_fake(matching("hoop_score_update",kHoopScoreHashes[0])==0);
        if(m!=Mode::Fault)check_fake(matching("\"category\":\"raceTrials\"",kRaceTrialHashes[0])==0);
        if(m==Mode::Fault)check_fake(g_story_hoops.disabled);
    }
    // A sparse game can leave its first rows uninitialized; bounded probe
    // budget rotates the scan without accidentally using a missing row.
    reset_fake();seed(kStatBaseHoopScored,kHoopScoreHashes[12],1);
    scan();check_fake(matching("hoop_score_update",kHoopScoreHashes[12])==0);
    scan(10000);check_fake(matching("hoop_score_update",kHoopScoreHashes[12])==1);
    // Exact 175 robbery qualifiers, 52 regions, and 217 confirmed
    // vehicle model/spec keys, with other 66 held-back/likely/ungraded rows
    // seeded positive to verify they cannot create a strict OwnedNow credit.
    reset_fake();
    for(unsigned n=0;n<kRobberyHashCount;++n)
        seed(kStatBaseRobbed,kRobberyHashes[n].hash,n%2==0?1:0);
    for(unsigned n=0;n<kVehicleHashCount;++n)
        seed(kStatBaseOwnedNow,kVehicleHashes[n].spec_hash,1);
    for(unsigned n=0;n<kRegionHashCount;++n)
        seed(kStatBaseRegionVisited,kRegionHashes[n].hash,n%2==0?1:0);
    scanStats();scan();
    unsigned confirmed=0;
    for(unsigned n=0;n<kRobberyHashCount;++n)
        check_fake(matching("\"category\":\"robberies\"",kRobberyHashes[n].hash)==(n%2==0?1u:0u));
    for(unsigned n=0;n<kVehicleHashCount;++n){
        const auto& v=kVehicleHashes[n];const bool exact=verified_owned_now_pair(v.hash,v.spec_hash);
        if(exact)++confirmed;
        check_fake(matching("\"category\":\"vehicles\"",v.hash)==(exact?1u:0u));
    }
    check_fake(confirmed==217);
    for(unsigned n=0;n<kRegionHashCount;++n)
        check_fake(matching_text("region_update","\"slug\":\""+std::string(kRegionHashes[n].slug)+"\"")== (n%2==0?1u:0u));

    const auto& robber=kRobberyHashes[0];const auto& region=kRegionHashes[0];
    const auto vehicle=std::find_if(kVehicleHashes,kVehicleHashes+kVehicleHashCount,[](const auto& v){
        return verified_owned_now_pair(v.hash,v.spec_hash);
    });
    check_fake(vehicle!=kVehicleHashes+kVehicleHashCount);
    for(auto m:{Mode::WrongFieldOrder,Mode::IgnoreOwner,Mode::IgnoreQualifier,Mode::NullControls,Mode::MissingValidity,
              Mode::MissingGetter,Mode::BadValidityReturn,Mode::BadGetterReturn,Mode::NoWrite,Mode::WideWrite,
              Mode::FailureWritesZero,Mode::FailureWritesPositive}){
        reset_fake(m);
        seed(kStatBaseRobbed,robber.hash,1);seed(kStatBaseOwnedNow,vehicle->spec_hash,1);
        seed(kStatBaseRegionVisited,region.hash,1);
        scanStats();scan();
        check_fake(!matching("\"category\":\"robberies\"",robber.hash));
        check_fake(!matching("\"category\":\"vehicles\"",vehicle->hash));
        check_fake(!matching_text("region_update","\"slug\":\""+std::string(region.slug)+"\""));
    }
    for(int condition=0;condition<4;++condition){
        reset_fake();
        const uint32_t owner=condition==0?0x12345678:kStatOwnerStory000;
        seed(kStatBaseRobbed,robber.hash,condition==1?0x80000000u:1u,owner);
        seed(kStatBaseOwnedNow,vehicle->spec_hash,condition==1?2:1,owner);
        seed(kStatBaseRegionVisited,region.hash,condition==1?2:1,owner);
        // The real int64 date cannot substitute for explicit OwnedNow.
        seed(0x2B48C234u,vehicle->spec_hash,0x100000001ull);
        if(condition==2)ownerReady=false;
        if(condition==3)onlineBlocked=true;
        scanStats();scan();
        check_fake(!matching("\"category\":\"robberies\"",robber.hash));
        check_fake(!matching("\"category\":\"vehicles\"",vehicle->hash));
        check_fake(!matching_text("region_update","\"slug\":\""+std::string(region.slug)+"\""));
    }
    // Exercise every actual packed bool tuple; alternating valid true/false.
    reset_fake();
    for(unsigned n=0;n<100;++n)seed(kStatBaseHoopScored,kHoopScoreHashes[n],(n%2)==0?1:0);
    scan();
    for(unsigned n=0;n<100;++n){
        check_fake(kHoopScoreHashes[n]==joaat_ascii(("basketballhoop"+std::to_string(n)).c_str()));
        check_fake(matching("hoop_score_update",kHoopScoreHashes[n])==((n%2)==0?1u:0u));
    }
    std::printf("activity flags adapter: %u checks PASS\n",checks);
    return 0;
}