// Drive the production tick implementation with fake natives and a packet
// sink. Never register the ASI, open sockets, or read a game save.
#include "../cpp/auto_tracker.cpp"
#include <limits>
namespace {
enum class Reply { Valid, Missing, BadFloat, Zero, MissingPed };
Reply mode=Reply::Valid;
uint64_t wanted, slots[2], target=10, arg=0;
bool acquired=false; std::string lastPacket;
unsigned collectReads=0, packets=0, checks=0, lootReads=0;
void init_fake(uint64_t h){wanted=h;}
void push_fake(uint64_t value){arg=value;}
bool is_native(const char* name){return wanted==shvi_engine_hash(name);}
int exists_fake(uint64_t h) {
    return h==shvi_engine_hash("GET_PLAYER_PED") ||
           h==shvi_engine_hash("GET_ENTITY_COORDS") ||
           h==shvi_engine_hash("_COLLECTABLE_GET_NUM_FOUND") ||
           h==shvi_engine_hash("GET_LOOTING_PICKUP_TARGET_ENTITY") ||
           h==shvi_engine_hash("_IS_ENTITY_FULLY_LOOTED");
}
uint64_t* call_fake(){
    slots[0]=slots[1]=0;
    if(is_native("GET_PLAYER_PED")){
        if(mode==Reply::MissingPed) return nullptr;
        slots[0]=7; slots[1]=8;
    } else if(is_native("GET_ENTITY_COORDS")){
        if(mode==Reply::Missing)return nullptr;
        float coords[4]={30,40,5,0};
        if(mode==Reply::BadFloat)coords[1]=std::numeric_limits<float>::quiet_NaN();
        if(mode==Reply::Zero)std::memset(coords,0,sizeof coords);
        std::memcpy(slots,coords,sizeof coords);
    } else if(is_native("_COLLECTABLE_GET_NUM_FOUND")) {
        ++collectReads; if(acquired && arg==kCollectibleHashes[0].hash)slots[0]=1;
    } else if(is_native("GET_LOOTING_PICKUP_TARGET_ENTITY")){
        ++lootReads; slots[0]=target;
    }
    return slots;
}
void check_fake(bool ok){++checks;if(!ok){std::fprintf(stderr,"player tick check failed: %u\n",checks);std::exit(1);}}
}
int main(){
    shvi_api api{};api.size=sizeof api;api.native_init=init_fake;api.native_push64=push_fake;
    api.native_call=call_fake;api.native_exists=exists_fake;
    g_api=&api;g_stopping=false;g_map_cam_supported=true;g_map_cam_open=false;
    g_udp.set_test_sink([](const std::string& msg){lastPacket=msg;++packets;return true;});
    // Starting paused must not publish the never-sampled zero position.
    g_map_cam_open=true;tracker_step_at(9500,500);check_fake(packets==0);
    g_map_cam_open=false;
    // Normal tick: sends telemetry and acquires the unconfirmed target.
    tracker_step_at(10000,1000);
    check_fake(packets==1 && collectReads>0 && lootReads==1);
    check_fake(g_player_pos_ms==1000 && g_loot_tracker.has_active());
    const unsigned before=collectReads;
    mode=Reply::Missing;
    tracker_step_at(10150,1150);
    check_fake(!g_player_pos_ms && !g_loot_tracker.has_active());
    check_fake(packets==1 && collectReads==before && lootReads==1);
    for(auto invalid:{Reply::BadFloat,Reply::Zero,Reply::MissingPed}){
        static uint64_t t=1300;
        mode=invalid;tracker_step_at(10000+t,t);t+=150;
        check_fake(!g_player_pos_ms && packets==1 && collectReads==before && lootReads==1);
    }
    // Wall clock now jumps backwards. Monotonic cadence still emits;
    // a tick under the interval remains suppressed.
    mode=Reply::Valid;target=11;tracker_step_at(500,1750);
    check_fake(packets==2 && collectReads>before && lootReads==2);
    check_fake(g_player_pos_ms==1750 && g_loot_tracker.active_lo()==11);
    tracker_step_at(510,1760);check_fake(packets==2);
    // Pause cancels pending interaction and immediately invalidates minimap
    // positions; normal pause-map message still emitted at the cadence.
    g_map_cam_open=true;tracker_step_at(520,1761);
    check_fake(!g_player_pos_ms && !g_loot_tracker.has_active() && packets==2);
    tracker_step_at(650,1900);check_fake(packets==3);
    g_map_cam_open=false;tracker_step_at(800,2050);
    check_fake(packets==4 && g_player_pos_ms==2050 && lootReads==3);
    // Confirmed exact collectible is resent on the monotonic 30 s
    // reconciliation deadline even if wall time goes backwards.
    acquired=true; g_collectible_scan.cursor=0;
    scan_found_collectibles({30,40,5},50000,3000);
    check_fake(packets==5 && g_collectible_scan.sent[0]==3000 && lastPacket.find("50000")!=std::string::npos);
    g_collectible_scan.cursor=0;scan_found_collectibles({30,40,5},10000,32999);
    check_fake(packets==5);
    g_collectible_scan.cursor=0;scan_found_collectibles({30,40,5},9000,33000);
    check_fake(packets==6 && g_collectible_scan.sent[0]==33000 && lastPacket.find("9000")!=std::string::npos);
    std::printf("Actual player tick adapter: %u/%u checks passed\n",checks,checks);
}
