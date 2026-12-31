#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include "../cpp/native_lmb_capabilities.h"
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <string>
using namespace lootgoblin;
#if defined(LGT_SYNTHETIC_NATIVE)
#pragma section(".nvitest",read)
__declspec(allocate(".nvitest")) volatile const unsigned char marker=7;
#endif
namespace {
unsigned checks=0;
void check(bool v,const char* why){++checks;if(!v){std::fprintf(stderr,"FAIL %u: %s\n",checks,why);std::exit(1);}}
struct Mock {
    uint32_t timestamp=0x6AF783D4u;
    const char* build="1.0.2.1";
    uint64_t base=reinterpret_cast<uint64_t>(GetModuleHandleW(nullptr));
    bool caps=true,wrongHash=false,owner=false,shortReturn=false,zeroPed=false,zeroPos=false,nanHeading=false,badBool=false;
    int failAt=-1, calls=0, registered=0, unregistered=0;
    vise_tick_fn tick=nullptr;void* tickUser=nullptr;
};
vise_status_t VISE_CALL query(void* p,vise_str_view_t name,int32_t* present){
    auto& m=*static_cast<Mock*>(p);
    const auto n=std::string_view(name.data,name.len);
    check(n=="natives"||n=="target_image","unsupported capability probed");
    *present=m.caps?1:0;return VISE_OK;
}
vise_status_t VISE_CALL target(void* p,vise_target_image_info_v1* info){
    auto& m=*static_cast<Mock*>(p);
    info->size=sizeof *info;info->base_address=m.base;info->image_size=190074880;info->coff_timestamp=m.timestamp;
    info->build=native_vise::view(m.build);return VISE_OK;
}
vise_status_t VISE_CALL resolve(void* p,vise_str_view_t name,uint64_t* out){
    auto& m=*static_cast<Mock*>(p);
    for(const auto& b:native_vise::kReads) if(std::string_view(name.data,name.len)==b.canonical){
        *out=b.hash+(m.wrongHash?1:0);return VISE_OK;
    }
    check(false,"unreviewed name");return VISE_ERR_NOT_FOUND;
}
vise_status_t VISE_CALL invoke(void* p,uint64_t hash,vise_native_ctx_v1* ctx){
    auto& m=*static_cast<Mock*>(p);
    const int idx=m.calls++%4;
    if(!m.owner||m.failAt==idx)return VISE_ERR_UNAVAILABLE;
    const auto& b=native_vise::kReads[static_cast<size_t>(idx)];
    check(hash==b.hash&&ctx->arg_count==b.argc&&ctx->size==sizeof(*ctx)&&ctx->flags==0,"exact raw binding and args");
    const auto& a=ctx->args;
    if(idx==0){check(a[0]==0,"local player index");ctx->returns[0]=m.zeroPed?0:10;ctx->returns[1]=m.zeroPed?0:20;}
    else {
        check(a[0]==10&&a[1]==20,"same observed ped");
        if(idx==1){
            check(a[2]==1,"coords alive");
            const auto v=pack_vec3_slots(m.zeroPos?Vec3{}:Vec3{30,40,5,0});
            ctx->returns[0]=v.xy;ctx->returns[1]=v.zw;
        }else if(idx==2){ctx->returns[0]=float_to_bits(m.nanHeading?std::numeric_limits<float>::quiet_NaN():1.0f);}
        else {check(!a[2]&&!a[3]&&!a[4],"vehicle boolean args");ctx->returns[0]=m.badBool?2:1;}
    }
    ctx->returns[2]=0x1234;ctx->returns[3]=0xdeadbeef;
    ctx->return_count=m.shortReturn?2:4;return VISE_OK;
}
vise_status_t VISE_CALL reg(void* p,vise_tick_fn fn,void* user,vise_handle_t* h){
    auto& m=*static_cast<Mock*>(p);++m.registered;m.tick=fn;m.tickUser=user;*h={1,1};return VISE_OK;
}
vise_status_t VISE_CALL unreg(void* p,vise_handle_t h){
    auto& m=*static_cast<Mock*>(p);check(h.id==1&&h.generation==1,"owned callback handle");++m.unregistered;return VISE_OK;
}
vise_host_api_v1 host(Mock& m){
    vise_host_api_v1 a{};a.size=sizeof a;a.abi_major=VISE_ABI_MAJOR;a.abi_minor=VISE_ABI_MINOR;a.ctx=&m;
    a.query_capability=query;a.target_image=target;a.resolve_native_name=resolve;a.invoke_native=invoke;
    a.register_tick=reg;a.unregister_tick=unreg;return a;
}
}
int main(int argc,char** argv){
    Mock m;auto api=host(m);native_vise::PositionReader r;
    check(!r.bind(&api,0),"non-native base refused");
    m.caps=false;check(!r.bind(&api,m.base),"missing host capability");m.caps=true;
    m.wrongHash=true;check(!r.bind(&api,m.base),"wrong exact canonical hash");m.wrongHash=false;
    m.build="new";check(!r.bind(&api,m.base),"wrong build");m.build="1.0.2.1";
    check(!r.bind(&api,m.base+1),"host image not current native main");
    auto truncated=api;--truncated.size;check(!r.bind(&truncated,m.base),"truncated vtable");
    check(r.bind(&api,m.base),"exact binding");
    TelemetrySample s{};s.ts_ms=42;
    check(!r.capture(100,s)&&s.ts_ms==42,"outside owner callback never publishes");
    m.owner=true;m.calls=0;
    for(int k=0;k<4;k++){m.failAt=k;m.calls=0;check(!r.capture(100,s)&&s.ts_ms==42,"error suppresses entire sample");}
    m.failAt=-1;m.calls=0;m.shortReturn=true;check(!r.capture(100,s)&&s.ts_ms==42,"unexpected raw count refused");m.shortReturn=false;
    m.calls=0;m.zeroPed=true;check(!r.capture(100,s),"zero ped invalid");m.zeroPed=false;
    m.calls=0;m.zeroPos=true;check(!r.capture(100,s),"zero coords invalid");m.zeroPos=false;
    m.calls=0;m.nanHeading=true;check(!r.capture(100,s),"NaN heading invalid");m.nanHeading=false;
    m.calls=0;m.badBool=true;check(!r.capture(100,s),"invalid boolean not accepted");m.badBool=false;
    m.calls=0;check(r.capture(100,s)&&m.calls==4&&s.ts_ms==100,"complete status-bearing sample");
    check(s.pos.x==30&&s.pos.y==40&&s.pos.z==5&&s.heading_rad==1&&s.in_vehicle,"decoded semantic cells");
    check(s.runtime_profile==RuntimeProfile::LmbNative&&s.runtime_capabilities==RuntimePosition,"no speculative feature bits");
    UdpTelemetrySender stream;std::string packet;
    stream.set_test_sink([&](const std::string& p){packet=p;return true;});
    check(stream.begin_stream()&&stream.send_telemetry(s),"wire packet");
    check(packet.find("\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":1")!=std::string::npos&&
          packet.find("\"sender_id\":\"")!=std::string::npos&&packet.find("\"sender_seq\":1}")!=std::string::npos,"scoped wire + identity");
    r.reset();check(!r.capture(100,s),"reset invalidates reader");
    if(argc==2){
        const HMODULE dll=LoadLibraryA(argv[1]);check(dll!=nullptr,"load separate direct plugin");
        const auto init=reinterpret_cast<vise_plugin_entry_fn>(GetProcAddress(dll,"vise_plugin_init"));
        const auto shutdown=reinterpret_cast<vise_plugin_shutdown_fn>(GetProcAddress(dll,"vise_plugin_shutdown"));
        check(init&&shutdown&&!GetProcAddress(dll,"shvi_plugin_load"),"distinct ABI exports only");
        vise_plugin_info_v1 info{};
        check(init(nullptr,&info)==VISE_ERR_INVALID_ARG && init(&api,nullptr)==VISE_ERR_INVALID_ARG,"reject null arguments");
        m.calls=0;m.registered=0;m.unregistered=0;m.owner=false;
#if defined(LGT_SYNTHETIC_NATIVE)
        check(marker==7,"synthetic PE section linked");
#ifdef LGT_POSITION_ONLY
        check(init(&api,&info)==VISE_ERR_NOT_SUPPORTED,"older host rejected");
        api.abi_minor=11;m.timestamp=0;
        check(init(&api,&info)==VISE_ERR_NOT_SUPPORTED,"wrong title timestamp rejected");
        m.timestamp=0x6AF783D4u;m.wrongHash=true;
        check(init(&api,&info)==VISE_ERR_NOT_SUPPORTED,"bad native binding rejected");
        m.wrongHash=false;
#endif
        WSADATA wsa{};check(WSAStartup(MAKEWORD(2,2),&wsa)==0,"loopback socket startup");
        const SOCKET socket=::socket(AF_INET,SOCK_DGRAM,IPPROTO_UDP);check(socket!=INVALID_SOCKET,"test receive socket");
        BOOL exclusive=TRUE;check(setsockopt(socket,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<char*>(&exclusive),sizeof exclusive)==0,"exclusive test receiver");
        DWORD timeout=1500;setsockopt(socket,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<char*>(&timeout),sizeof timeout);
        sockaddr_in addr{};addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);addr.sin_port=htons(UdpTelemetrySender::kDefaultPort);
        check(bind(socket,reinterpret_cast<sockaddr*>(&addr),sizeof addr)==0,"isolated UDP receiver (no user service may own it)");
        info={};
        check(init(&api,&info)==VISE_OK&&m.registered==1&&m.tick,"actual export registered owner callback");
        check(info.size==sizeof(info)&&info.abi_major==VISE_ABI_MAJOR&&info.abi_minor==VISE_ABI_MINOR&&
              info.name.data&&info.name.len&&info.version.data&&info.version.len&&info.author.data&&info.author.len,"output metadata");
        check(m.calls==0,"no speculative native call during init");
        m.owner=true;m.tick(m.tickUser,0.1);
        char buf[2048]{};const int n=recv(socket,buf,sizeof(buf),0);
        check(n>0&&m.calls==4,"actual direct DLL loopback output");
        const std::string actual(buf,static_cast<size_t>(n));
        check(actual.find("\"runtime_profile\":\"lmb_native\",\"runtime_capabilities\":1")!=std::string::npos&&actual.find("\"sender_seq\":1}")!=std::string::npos,"actual wire capability and stream");
#ifdef LGT_POSITION_ONLY
        std::printf("Position packet: %s\n",actual.c_str());
        Sleep(120);m.timestamp=0;m.tick(m.tickUser,0.12);
        check(m.calls==4,"stale title no longer read");
#endif
        shutdown(&api);check(m.unregistered==1,"unregistered actual callback");
        const int before=m.calls;m.tick(m.tickUser,0.1);check(m.calls==before,"stale callback after shutdown does nothing");
        closesocket(socket);WSACleanup();
#else
        check(init(&api,&info)==VISE_ERR_NOT_SUPPORTED&&m.registered==0&&m.calls==0,"actual ordinary host rejected before callback");
#endif
        FreeLibrary(dll);
    }
    std::printf("Native VISE direct status-bearing adapter: %u checks PASS\n",checks);
}

