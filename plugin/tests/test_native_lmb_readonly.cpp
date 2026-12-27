#include "../cpp/auto_tracker.cpp"
#include <array>
#include <cstdlib>
#include <limits>
namespace {
unsigned checks=0,calls=0,packets=0;
uint64_t current=0, slots[2]{};
bool blocked=false,ready=true,havePed=true,validCoords=true;
std::string lastPacket;
void check(bool value){++checks;if(!value){std::fprintf(stderr,"Native LMB read-only check failed: %u\n",checks);std::exit(1);}}
int is_blocked(){return blocked?1:0;}
int owner(){return ready?SHVI_OK:SHVI_E_NOT_READY;}
int native_exists(uint64_t h){
    if(h==shvi_engine_hash("GET_PLAYER_PED"))return havePed?1:0;
    return h==shvi_engine_hash("GET_ENTITY_COORDS")||h==shvi_engine_hash("GET_ENTITY_HEADING")||h==shvi_engine_hash("IS_PED_IN_ANY_VEHICLE");
}
void native_init(uint64_t h){current=h;}
void native_push(uint64_t){}
uint64_t* native_call(){
    ++calls;slots[0]=slots[1]=0;
    if(current==shvi_engine_hash("GET_PLAYER_PED")){slots[0]=7;slots[1]=8;}
    else if(current==shvi_engine_hash("GET_ENTITY_COORDS")){
        float coords[4]={30,40,5,0};if(!validCoords)coords[1]=std::numeric_limits<float>::quiet_NaN();
        std::memcpy(slots,coords,sizeof coords);
    }else if(current==shvi_engine_hash("GET_ENTITY_HEADING"))slots[0]=shvi_f2u(1.0f);
    else if(current==shvi_engine_hash("IS_PED_IN_ANY_VEHICLE"))slots[0]=1;
    else check(false); // Any live progress, GPS/blip or arbitrary native is a failure.
    return slots;
}
std::array<uint8_t,512> pe(){
    std::array<uint8_t,512> b{};
    auto u16=[&](size_t o,uint16_t n){std::memcpy(b.data()+o,&n,2);};
    auto u32=[&](size_t o,uint32_t n){std::memcpy(b.data()+o,&n,4);};
    b[0]='M';b[1]='Z';u32(0x3c,64);u32(64,0x4550);u16(68,0x8664);u16(70,1);u16(84,0xF0);u16(88,0x20b);
    std::memcpy(b.data()+328,".nviimp",7);return b;
}
}
int main(int argc,char** argv){
    auto valid=pe();
    check(is_native_lmb_pe(valid.data(),valid.size()));
    check(!is_native_lmb_pe(valid.data(),350)); // section table incomplete
    check(!is_native_lmb_pe(nullptr,0));
    auto a=valid;std::memcpy(a.data()+328,".text",5);check(!is_native_lmb_pe(a.data(),a.size()));
    a=valid;a[68]=0;check(!is_native_lmb_pe(a.data(),a.size()));
    a=valid;a[88]=0;check(!is_native_lmb_pe(a.data(),a.size()));
    a=valid;a[60]=0xff;check(!is_native_lmb_pe(a.data(),a.size()));
    a=valid;a[70]=0xff;check(!is_native_lmb_pe(a.data(),a.size()));
    shvi_api api{};api.size=sizeof api;api.abi_major=SHVI_ABI_MAJOR;api.native_init=native_init;api.native_push64=native_push;api.native_call=native_call;
    api.native_exists=native_exists;api.is_blocked=is_blocked;api.script_owner_tick=owner;
    if(argc==2){
        // Load exact staged artifact using its opt-in name, in this ordinary
        // synthetic host (no .nvi marker). The real exported entry point must
        // reject before any registration or command/raw camera startup.
        const auto module=LoadLibraryA(argv[1]);check(module!=nullptr);
        using Load=int(*)(const shvi_api*);
        const auto load=reinterpret_cast<Load>(GetProcAddress(module,"shvi_plugin_load"));check(load!=nullptr);
        api.module_unregister=[](void*){};
        api.tick_register=[](void*,shvi_tick_fn,void*)->int{check(false);return SHVI_E_FAILED;};
        check(load(&api)==SHVI_E_UNSUPPORTED);
        FreeLibrary(module);
    }
    g_api=&api;g_stopping=false;g_native_lmb_readonly=true;
    g_udp.set_test_sink([](const std::string& msg){lastPacket=msg;++packets;return true;});
    start_map_cam_worker();check(!g_map_cam_thread.joinable()&&!g_map_cam_supported);
    check(!open_command_socket());check(g_cmd_sock==INVALID_SOCKET);
    for(auto raw:{R"({"cmd":"set_waypoint","x":1,"y":2})",R"({"cmd":"clear_waypoint"})",R"({"cmd":"set_overlay_blips","blips":[[1,2]]})",R"({"cmd":"clear_overlay_blips"})"})
        check(!accept_command_datagram(raw,1));
    check(g_pending_waypoint.kind==PendingWaypointCmd::Kind::None&&!g_pending_blips_dirty);
    set_tracker_waypoint(1,2,3);clear_tracker_waypoint();process_pending_waypoint_cmd(5);process_pending_overlay_blips(5);
    check(calls==0&&packets==0);
    tracker_step_at(1000,1000);
    check(calls==4&&packets==1&&lastPacket.find("\"type\":\"telemetry\"")!=std::string::npos);
    check(lastPacket.find("30")!=std::string::npos&&lastPacket.find("40")!=std::string::npos);
    check(lastPacket.find("\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":1")!=std::string::npos);
    // No sample usable by the optional pickup hook in read-only mode.
    check(!g_has_last_pos&&!g_player_pos_ms);
    check(!lootgoblin_notify_native_hook(natives1021::kCollectableGetPickupItem,nullptr,0,nullptr,0));
    tracker_step_at(1001,1001);check(calls==4&&packets==1);
    ready=false;tracker_step_at(1200,1200);check(calls==4&&packets==1);
    ready=true;havePed=false;tracker_step_at(1300,1300);check(calls==4&&packets==1); // no PLAYER_PED_ID fallback
    havePed=true;validCoords=false;tracker_step_at(1500,1500);check(calls==6&&packets==1);
    validCoords=true;tracker_step_at(1700,1700);check(calls==10&&packets==2);
    blocked=true;tracker_step_at(1800,1800);check(g_stopping&&calls==10&&packets==2);
    check(!lootgoblin_notify_native_hook(natives1021::kCollectableGetPickupItem,nullptr,0,nullptr,0));
    g_api=nullptr;g_native_lmb_readonly=false;
    std::printf("Actual Native LMB read-only adapter: %u/%u checks passed\n",checks,checks);
}
