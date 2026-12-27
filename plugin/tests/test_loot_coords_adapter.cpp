// Offline adapter regression: drive the actual scan with an in-process fake
// native table. No loader, game process, socket setup or save paths.
#include "../cpp/auto_tracker.cpp"
#include <limits>
namespace {
enum class Reply { Valid, Missing, BadFloat, Exception };
Reply reply = Reply::Valid;
uint64_t wanted, slots[2], entity=10;
unsigned reads=0, checks=0;
bool looted=false;
bool handoffMode=false, oldMissing=false, oldLooted=false, newLooted=false;
bool missingState=false;
uint32_t oldModel=0xc0323ac3, newModel=0xc0323ac3;
float oldX=30,oldY=40,oldZ=5;
uint64_t arg0=0; unsigned nargs=0;
void init_fake(uint64_t h){wanted=h;nargs=0;}
void push_fake(uint64_t v){if(nargs++==0)arg0=v;}
uint64_t* call_fake(){
    slots[0]=slots[1]=0;
    if(wanted==shvi_engine_hash("GET_LOOTING_PICKUP_TARGET_ENTITY")) slots[0]=entity;
    if(wanted==shvi_engine_hash("GET_ENTITY_COORDS")){
        ++reads;
        if(reply==Reply::Missing) return nullptr;
        if(reply==Reply::Exception) RaiseException(0xE0000123,0,0,nullptr);
        float coords[4]={30,40,5,0};
        if(handoffMode){
            if(arg0==10){if(oldMissing)return nullptr;coords[0]=oldX;coords[1]=oldY;coords[2]=oldZ;}
            else {coords[0]=31;coords[1]=40;coords[2]=5;}
        }
        if(reply==Reply::BadFloat) coords[2]=std::numeric_limits<float>::quiet_NaN();
        std::memcpy(slots,coords,sizeof coords);
    }
    if(wanted==shvi_engine_hash("_IS_ENTITY_FULLY_LOOTED")){
        if(missingState)return nullptr;
        slots[0]=handoffMode?(arg0==10?oldLooted:newLooted):looted;
    }
    if(wanted==shvi_engine_hash("GET_ENTITY_MODEL"))slots[0]=handoffMode?(arg0==10?oldModel:newModel):0xc0323ac3;
    return slots;
}
void check_fake(bool ok){++checks;if(!ok){std::fprintf(stderr,"adapter check failed: %u\n",checks);std::exit(1);}}
}
int main(){
    shvi_api api{};api.native_init=init_fake;api.native_push64=push_fake;api.native_call=call_fake;
    g_api=&api;
    auto scan=[](uint64_t t){scan_looting_entity({7,8},{30,40,5,0},t);};
    scan(10);check_fake(g_loot_tracker.has_active());
    reply=Reply::Missing; scan(20);check_fake(!g_loot_tracker.has_active()&&!g_loot_hook_disabled);
    entity=0;looted=true;scan(30);check_fake(!g_loot_tracker.has_active());
    entity=11;reply=Reply::BadFloat;scan(40);check_fake(!g_loot_tracker.has_active()&&!g_loot_hook_disabled);
    reply=Reply::Valid;looted=false;scan(50);check_fake(g_loot_tracker.active_lo()==11);
    looted=true;scan(60);
    // Production remembers this confirmed entity, not the invalid old one.
    LootCompletionEvent ev{};
    g_loot_tracker.update(61,{30,40,5},false,0,0,{},false,false,ev);
    check_fake(!g_loot_tracker.update(62,{30,40,5},true,11,0,{30,40,5},true,true,ev));
    check_fake(g_loot_tracker.update(63,{30,40,5},true,10,0,{30,40,5},true,true,ev));
    entity=12;reply=Reply::Exception;scan(70);check_fake(g_loot_hook_disabled&&!g_loot_tracker.has_active());
    const auto at=reads;reply=Reply::Valid;scan(80);check_fake(reads==at);
    // Exercise actual packet output through a mock sink, never a game socket.
    std::vector<std::string> packets;g_udp.set_test_sink([&](const std::string& p){packets.push_back(p);return true;});
    auto setup=[&](){
        g_loot_hook_disabled=false;g_loot_tracker.reset();packets.clear();
        handoffMode=true;entity=10;reply=Reply::Valid;oldMissing=false;oldLooted=newLooted=false;
        oldModel=newModel=0xc0323ac3;oldX=30;oldY=40;oldZ=5;
    };
    auto hasPacket=[&](const char* coords){return packets.size()==1&&packets[0].find(coords)!=std::string::npos;};
    setup();scan(100);scan(101);check_fake(packets.empty());
    entity=11;oldLooted=true;oldX=30.25f;scan(102);
    check_fake(hasPacket("\"x\":30.2500,\"y\":40.0000,\"z\":5.0000")); // fresh stationary handoff
    scan(103);check_fake(packets.size()==1);
    setup();scan(110);entity=11;oldLooted=true;oldX=80;oldY=90;oldZ=20;scan(111);
    check_fake(packets.empty()); // old reference moved elsewhere
    newLooted=true;scan(112);check_fake(hasPacket("\"x\":31.0000,\"y\":40.0000,\"z\":5.0000"));
    setup();scan(120);entity=0;oldLooted=true;oldMissing=true;scan(121);check_fake(packets.empty());
    setup();scan(130);entity=0;oldLooted=true;oldModel=0x75b22870;scan(131);check_fake(packets.empty());
    setup();scan(140);entity=0;oldLooted=true;oldZ=8;scan(141);check_fake(packets.empty());
    setup();scan(150);oldLooted=true;oldX=33;oldZ=6;scan(151);
    check_fake(hasPacket("\"x\":33.0000,\"y\":40.0000,\"z\":6.0000")); // same ref uses current XYZ
    setup();scan(160);oldLooted=true;oldModel=0;scan(161);check_fake(packets.empty());
    oldModel=0xc0323ac3;scan(162);check_fake(hasPacket("\"model\":3224517315"));
    setup();oldModel=0;scan(170);entity=0;oldModel=0xc0323ac3;oldLooted=true;scan(171);
    check_fake(packets.empty()); // previous identity never confirmed
    // Re-arm the same ref only after an explicit negative, never a failed read.
    setup();oldLooted=true;scan(180);
    missingState=true;scan(181);missingState=false;scan(182);
    oldModel=0;scan(183);oldModel=0xc0323ac3;scan(184);check_fake(packets.size()==1);
    oldLooted=false;scan(185);oldLooted=true;scan(186);scan(187);check_fake(packets.size()==2);

    api.size=sizeof(api);
    api.world_get_all=[](uint32_t,shvi_entity_ref*,int){return 0;};
    g_nearby_objects=[](float,float,float,shvi_entity_ref* refs,int){refs[0]={10,0};return 1;};
    auto sweep=[](uint64_t t){scan_nearby_loot_objects({30,40,5,0},t,t);};
    setup();sweep(1000);check_fake(packets.empty());
    oldLooted=true;oldX=38;sweep(2300);check_fake(hasPacket("object_already_looted"));
    packets.clear();sweep(12301);check_fake(hasPacket("object_already_looted"));
    packets.clear();oldLooted=false;sweep(13600);oldZ+=3;oldLooted=true;sweep(14900);
    check_fake(hasPacket("object_already_looted"));
    check_fake(hasPacket("\"not_looted\":[[38.0000,40.0000,5.0000]]"));
    packets.clear();oldLooted=false;sweep(16200);oldModel=0x75b22870;oldLooted=true;sweep(17500);
    check_fake(hasPacket("object_already_looted"));
    packets.clear();oldLooted=false;sweep(18800);oldLooted=true;sweep(20100);
    check_fake(hasPacket("object_looted"));
    setup();g_nearby_loot_objects.clear();oldLooted=true;oldModel=0;sweep(21400);
    check_fake(packets.empty());oldModel=0xc0323ac3;sweep(22700);check_fake(hasPacket("object_already_looted"));
    // The competing negative comes last, in the next 256-object chunk.
    setup();g_nearby_loot_objects.clear();newLooted=true;
    g_nearby_objects=[](float,float,float,shvi_entity_ref* refs,int){
        refs[0]={11,0};for(int i=1;i<256;++i)refs[i]={};refs[256]={10,0};return 257;
    };
    sweep(24000);check_fake(packets.empty());sweep(24100);
    check_fake(hasPacket("\"not_looted\":[[30.0000,40.0000,5.0000]]"));
    packets.clear();oldMissing=true;sweep(35000);sweep(35100);
    check_fake(hasPacket("\"not_looted\":[[30.0000,40.0000,5.0000]]")); // retry after stream-out
    packets.clear();oldMissing=false;oldModel=0x75b22870;g_nearby_loot_objects.clear();
    sweep(36300);sweep(36400);
    check_fake(hasPacket("object_already_looted")&&packets[0].find("not_looted")==std::string::npos);
    packets.clear();g_nearby_loot_objects.clear();missingState=true;sweep(38000);sweep(38100);
    check_fake(packets.empty());missingState=false;
    sweep(39400);invalidate_player_sample(39401);newLooted=false;sweep(40700);sweep(40800);
    check_fake(packets.empty());
    // A dense sweep must not evict its own retry guards. The first object
    // reports false once and streams out before the second enumeration.
    setup();g_nearby_loot_objects.clear();newLooted=true;
    static int population=1024;
    g_nearby_objects=[](float,float,float,shvi_entity_ref* refs,int cap){
        for(int i=0;i<population&&i<cap;++i)refs[i]={uint64_t(i+10),0};
        return population;
    };
    auto dense=[&](uint64_t t){for(int i=0;i<4;++i)sweep(t+i*30);};
    dense(42000);check_fake(packets.size()==1023);
    packets.clear();oldMissing=true;dense(43200);check_fake(packets.empty());
    dense(52800);check_fake(packets.size()==1023);
    for(const auto& packet:packets)if(packet.find("not_looted")==std::string::npos)check_fake(false);
    check_fake(g_nearby_loot_objects.size()==1024);
    // SDK reports more objects than it can return. No partial enumeration
    // may become positive evidence, even when every visible ref looks looted.
    population=4097;packets.clear();g_nearby_loot_objects.clear();
    for(int i=0;i<16;++i)sweep(54000+i*30);
    check_fake(packets.empty()&&g_obj_scan_cursor==0&&g_nearby_loot_objects.size()==0);
    population=1;oldMissing=false;oldLooted=true;sweep(55200);
    check_fake(hasPacket("object_already_looted"));
    // Many exact duplicates must retain a single veto. A 15 m offset is
    // outside a pre-looted overlap but still inside the transition overlap.
    setup();g_nearby_loot_objects.clear();
    g_nearby_objects=[](float,float,float,shvi_entity_ref* refs,int){
        refs[0]={11,0};for(int i=1;i<=64;++i)refs[i]={10,0};return 65;
    };
    oldX=46;newLooted=true;sweep(56500);
    check_fake(hasPacket("object_already_looted")&&packets[0].find("not_looted")==std::string::npos);
    packets.clear();newLooted=false;sweep(57800);newLooted=true;sweep(59100);
    check_fake(hasPacket("\"not_looted\":[[46.0000,40.0000,5.0000]]"));
    packets.clear();g_nearby_loot_objects.clear();oldX=39.5f;sweep(60400);
    check_fake(hasPacket("\"not_looted\":[[39.5000,40.0000,5.0000]]"));
    g_udp.set_test_sink({});
    std::printf("Actual native adapter: %u/%u checks passed\n",checks,checks);
    return 0;
}
