// Actual native command queue, owner gating and exported failed-load paths,
// without game, real UDP listeners, or worker initialization.
#include "../cpp/auto_tracker.cpp"
namespace {
int owner = SHVI_E_NOT_READY, script_regs=0, tick_regs=0, native_calls=0;
int script_result=SHVI_E_NOT_READY, tick_result=SHVI_E_NOT_READY;
unsigned checks=0;
std::vector<std::string> packets;
void check(bool ok){++checks;if(!ok){std::fprintf(stderr,"command/lifecycle check failed: %u\n",checks);std::exit(1);}}
void native_init_fake(uint64_t){}
void native_push_fake(uint64_t){}
uint64_t* native_call_fake(){++native_calls; static uint64_t value[2]{}; return value;}
int native_exists_fake(uint64_t){return 1;}
int owner_fake(){return owner;}
int script_register_fake(void*,shvi_script_fn,void*){++script_regs;return script_result;}
int tick_register_fake(void*,shvi_tick_fn,void*){++tick_regs;return tick_result;}
void script_wait_fake(uint32_t){}
void unregister_fake(void*){}
}

int main() {
    shvi_api api{};
    api.size=sizeof api;api.abi_major=SHVI_ABI_MAJOR;
    api.native_init=native_init_fake;api.native_push64=native_push_fake;api.native_call=native_call_fake;
    api.native_exists=native_exists_fake;api.script_owner_tick=owner_fake;
    api.script_register=script_register_fake;api.script_wait=script_wait_fake;api.tick_register=tick_register_fake;
    api.module_unregister=unregister_fake;
    check(shvi_plugin_load(&api)==SHVI_E_NOT_READY);
    check(script_regs==1 && tick_regs==0 && !g_api && !g_map_cam_thread.joinable() && g_stopping);
    script_result=SHVI_E_UNSUPPORTED;
    check(shvi_plugin_load(&api)==SHVI_E_NOT_READY);
    check(script_regs==2 && tick_regs==1 && !g_api && !g_map_cam_thread.joinable());
    api.native_call=nullptr;
    check(shvi_plugin_load(&api)==SHVI_E_INVALID_ARG);
    check(script_regs==2 && tick_regs==1 && !g_api);
    api.native_call=native_call_fake;
    g_api=&api;g_stopping=false;
    g_udp.set_test_sink([](const std::string& msg){packets.push_back(msg);return true;});
    check(accept_command_datagram(R"({ "x" : -12.5e1, "cmd" : "set_waypoint", "y" : 8.25 })",100));
    check(g_pending_waypoint.kind==PendingWaypointCmd::Kind::Set && g_pending_waypoint.x==-125 && g_pending_waypoint.y==8.25f && g_pending_waypoint.z==20);
    const auto original=g_pending_waypoint;
    for(const auto* raw : {
        R"({"cmd":"other","msg":"clear_waypoint"})",
        R"({"cmd":"set_waypoint","x":1e999,"y":1})",
        R"({"cmd":"set_waypoint","x":nan,"y":1})",
        R"({"cmd":"set_waypoint","x":12junk,"y":1})",
        R"({"cmd":"clear_waypoint","x":-125})",
        R"({"cmd":"clear_waypoint","x":-125,"y":9.5})",
        R"({"cmd":"set_waypoint","x":1,"x":2,"y":3})",
        R"({"cmd":"set_waypoint","x":1,"y":3,})"
    }) {
        check(!accept_command_datagram(raw,101));
        check(g_pending_waypoint.kind==original.kind && g_pending_waypoint.x==original.x && g_pending_waypoint.y==original.y);
    }
    check(accept_command_datagram(R"({"cmd":"set_overlay_blips","scale":1.2,"blips":[[10,20,1]]})",100));
    check(g_pending_blips_dirty && g_pending_blips.size()==1);
    check(!accept_command_datagram(R"({"cmd":"set_overlay_blips","blips":[[11,22,1],[9]]})",101));
    check(g_pending_blips_dirty && g_pending_blips.size()==1 && g_pending_blips.front().x==10);
    // More than the old 15-frame bypass: no native call until owner ready.
    for(uint64_t t=101;t<140;++t){process_pending_waypoint_cmd(t);process_pending_overlay_blips(t);}
    check(native_calls==0 && g_pending_waypoint.kind==PendingWaypointCmd::Kind::Set && g_pending_blips_dirty);
    process_pending_waypoint_cmd(5100);process_pending_overlay_blips(5100);
    check(native_calls==0 && g_pending_waypoint.kind==PendingWaypointCmd::Kind::None && !g_pending_blips_dirty);
    check(packets.size()==1 && packets.back().find("owner_not_ready")!=std::string::npos);
    check(accept_command_datagram(R"({"cmd":"set_waypoint","x":-125,"y":8.25})",5200));
    check(accept_command_datagram(R"({"cmd":"clear_waypoint","x":-125,"y":8.25,"z":0})",5201));
    check(g_pending_waypoint.kind==PendingWaypointCmd::Kind::Clear);
    // A long gap can end exactly when the owner becomes ready; the old
    // command must expire without any native access in that case as well.
    owner=SHVI_OK;
    process_pending_waypoint_cmd(10400);
    check(native_calls==0 && g_pending_waypoint.kind==PendingWaypointCmd::Kind::None);
    check(accept_command_datagram(R"({"cmd":"set_overlay_blips","blips":[[1,2]]})",10600));
    process_pending_overlay_blips(15600);
    check(native_calls==0 && !g_pending_blips_dirty);
    // Confirm lifecycle and position guard on the actual optional hook export.
    PickupNativeBinding b{};b.native_id=natives1021::kCollectableGetPickupItem;b.item_arg_index=-1;g_hooks.add_binding(b);
    const uint64_t item=444;
    check(!lootgoblin_notify_native_hook(b.native_id,nullptr,0,&item,1));
    g_has_last_pos=true;g_last_pos={30,40,5};g_player_pos_ms=1;g_stopping=true;
    check(!lootgoblin_notify_native_hook(b.native_id,nullptr,0,&item,1));
    g_stopping=false;
    check(!lootgoblin_notify_native_hook(b.native_id,nullptr,0,&item,1));
    g_player_pos_ms=tracker_monotonic_ms();
    check(lootgoblin_notify_native_hook(b.native_id,nullptr,0,&item,1)==1);
    check(packets.size()==3);
    g_stopping=true;g_api=nullptr;
    std::printf("Actual native command/lifecycle adapter: %u/%u checks passed\n",checks,checks);
}