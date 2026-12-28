#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <cassert>
#include "native_overlay.h"

namespace lootgoblin_overlay {
struct NativeOverlayTransportFixture {
    static void run() {
        {
            NativeOverlayHost ui;
            auto& st=ui.state_;
            st.isNativeMode=true;
            st.shmMapActive=true;
            st.pausePins.observe(true,42,true);
            st.preset="flamingos";
            st.showMinimapIcons=true;
            st.hasWaypoint=true;
            constexpr int action=NativeOverlayHost::kPausePinsAction;
            ui.drawerButtons_.push_back({Gdiplus::RectF(134,466,116,23),action});
            ui.DispatchDrawerAction(action);
            assert(!st.pausePins.hidden);
            ui.drawerOpen_=true;
            ui.HandleDrawerClick(160,470);
            assert(st.pausePins.hidden && ui.drawerGeneration_==1);
            assert(st.hasWaypoint && st.showMinimapIcons && st.preset=="flamingos");
            ui.DispatchDrawerAction(action);
            assert(!st.pausePins.hidden && ui.drawerGeneration_==2);
            st.shmMapActive=false;
            ui.DispatchDrawerAction(action);
            assert(!st.pausePins.hidden);
        }
        WSADATA ws{}; assert(WSAStartup(MAKEWORD(2,2),&ws)==0);
        const SOCKET listener=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);
        assert(listener!=INVALID_SOCKET);
        sockaddr_in address{}; address.sin_family=AF_INET; address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
        assert(bind(listener,reinterpret_cast<sockaddr*>(&address),sizeof(address))==0);
        int size=sizeof(address);
        assert(getsockname(listener,reinterpret_cast<sockaddr*>(&address),&size)==0);
        assert(listen(listener,4)==0);
        constexpr int transactions=16;
        HANDLE accepted[transactions], release[transactions];
        for(int i=0;i<transactions;i++){accepted[i]=CreateEventW(nullptr,TRUE,FALSE,nullptr);release[i]=CreateEventW(nullptr,TRUE,FALSE,nullptr);assert(accepted[i]&&release[i]);}
        std::thread fakeServer([&]{
            const std::string replies[]={
                R"({"ok":true,"count":1,"pins":[{"id":"stale","wx":1,"wy":2,"f":0}]})",
                R"({"ok":true,"count":1,"pins":[{"id":"fresh","wx":3,"wy":4,"f":1}]})",
                R"({"ok":true,"count":2,"pins":[{"id":"partial","wx":5,"wy":6})",
                R"({"ok":true,"count":1,"pins":[{"id":"post-stop","wx":7,"wy":8,"f":0}]})",
                R"({"ok":true})",
                R"({"ok":true,"count":2,"profile":"a","slot":"s1","gameSync":true,"scopeVersion":"rev1","pins":[{"id":"random-event-001","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"confirmed","encounterGroupSize":2},{"id":"random-event-002","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"confirmed","encounterGroupSize":2}]})",
                R"({"error":"Profile or save changed"})",
                R"({"ok":true,"count":2,"profile":"a","slot":"s1","gameSync":true,"scopeVersion":"rev3","pins":[{"id":"random-event-001","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"confirmed","encounterGroupSize":2},{"id":"random-event-002","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"confirmed","encounterGroupSize":2}]})",
                R"({"ok":true,"id":"random-event-001","encounterStatus":0,"found":false})",
                R"({"ok":true,"count":2,"profile":"a","slot":"s1","gameSync":true,"scopeVersion":"rev3","pins":[{"id":"random-event-001","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"confirmed","encounterGroupSize":2},{"id":"random-event-002","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"confirmed","encounterGroupSize":2}]})",
                R"({"ok":true,"count":1,"pins":[{"id":"yellow-loot-box-221","c":"yellow-loot-boxes","wx":1,"wy":2,"f":0}]})",
                R"({"ok":true,"count":1,"profile":"main","slot":"slot-a","gameSync":true,"scopeVersion":"a","pins":[{"id":"yellow-loot-box-221","c":"yellow-loot-boxes","wx":1,"wy":2,"f":0}]})",
                R"({"error":"Manual scope changed"})",
                R"({"ok":true,"count":1,"profile":"main","slot":"slot-b","gameSync":true,"scopeVersion":"b","pins":[{"id":"yellow-loot-box-221","c":"yellow-loot-boxes","wx":1,"wy":2,"f":0}]})",
                R"({"ok":true,"id":"yellow-loot-box-221","found":true,"scopeVersion":"b"})",
                R"({"ok":true,"count":1,"profile":"main","slot":"slot-b","gameSync":true,"scopeVersion":"b","pins":[{"id":"yellow-loot-box-221","c":"yellow-loot-boxes","wx":1,"wy":2,"f":1}]})"
            };
            for(int i=0;i<transactions;i++){
                SOCKET client=accept(listener,nullptr,nullptr); assert(client!=INVALID_SOCKET);
                DWORD timeout=5000;
                setsockopt(client,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<const char*>(&timeout),sizeof(timeout));
                std::string request;
                char buf[2048];
                while(request.find("\r\n\r\n")==std::string::npos){
                    int n=recv(client,buf,sizeof(buf),0);assert(n>0);request.append(buf,static_cast<std::size_t>(n));
                }
                const bool mark=i==6||i==8||i==12||i==14;
                assert(request.find(i==4?"POST /api/fixture ":mark?"POST /api/overlay/pin-toggle ":"GET /api/overlay/pins?full=1 ")!=std::string::npos);
                if (mark) {
                    const std::string expected=i==6?
                        R"({"id":"random-event-002","encounterStatus":1,"found":false,"profile":"a","slot":"s1","gameSync":true,"scopeVersion":"rev1"})":
                        i==8?R"({"id":"random-event-001","encounterStatus":0,"found":false,"profile":"a","slot":"s1","gameSync":true,"scopeVersion":"rev3"})":
                        i==12?R"({"id":"yellow-loot-box-221","found":true,"profile":"main","slot":"slot-a","gameSync":true,"scopeVersion":"a"})":
                        R"({"id":"yellow-loot-box-221","found":true,"profile":"main","slot":"slot-b","gameSync":true,"scopeVersion":"b"})";
                    const auto headerEnd=request.find("\r\n\r\n")+4;
                    while (request.size()-headerEnd<expected.size()) {
                        int n=recv(client,buf,sizeof(buf),0);assert(n>0);request.append(buf,static_cast<std::size_t>(n));
                    }
                    assert(request.substr(headerEnd)==expected);
                }
                SetEvent(accepted[i]); assert(WaitForSingleObject(release[i],5000)==WAIT_OBJECT_0);
                if(i==3||i==4) Sleep(3000);
                // Third connection is a real interrupted HTTP response with
                // one apparently valid pin followed by premature disconnect.
                const std::string header=std::string(i==6||i==12?"HTTP/1.1 409 Conflict":"HTTP/1.1 200 OK")+"\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: "+
                    std::to_string(replies[i].size()+(i==2?100:0))+"\r\n\r\n";
                const std::string wire=header+replies[i];
                const auto sent=send(client,wire.data(),static_cast<int>(wire.size()),0);
                if(i<3) assert(sent==static_cast<int>(wire.size()));
                shutdown(client,SD_SEND);closesocket(client);
            }
        });
        NativeOverlayHost host;
        host.running_.store(true);
        host.port_=ntohs(address.sin_port);
        auto initial=std::make_shared<std::vector<OverlayPin>>();
        OverlayPin live;live.id="live";live.found=false;initial->push_back(live);
        host.pinsSnapshot_=initial;
        auto check=[&](const std::string& id,bool found){
            std::lock_guard<std::mutex> lk(host.mu_);
            assert(host.pinsSnapshot_ && host.pinsSnapshot_->size()==1);
            assert(host.pinsSnapshot_->front().id==id && host.pinsSnapshot_->front().found==found);
        };
        auto waitIdle=[&]{
            for(int i=0;i<500&&host.activeWorkers_.load();i++) Sleep(10);
            assert(host.activeWorkers_.load()==0);
        };
        assert(!host.ApplyPinsDeltaJson(R"({"items":[{"id":"live","found":true,"encounterStatus":2}]})"));
        check("live",false);
        host.FetchPinsAsync();
        assert(WaitForSingleObject(accepted[0],5000)==WAIT_OBJECT_0);
        host.HandleSseEvent("overlay_pins_delta",R"({"items":[{"id":"live","found":true}]})");
        host.HandleSseEvent("overlay_pins_refresh","{}");
        check("live",true);
        SetEvent(release[0]);
        assert(WaitForSingleObject(accepted[1],5000)==WAIT_OBJECT_0);
        // The stale HTTP request has ended, but the live delta is preserved
        // until the coalesced request returns current authoritative data.
        check("live",true);
        SetEvent(release[1]);waitIdle();check("fresh",true);
        host.FetchPinsAsync();
        assert(WaitForSingleObject(accepted[2],5000)==WAIT_OBJECT_0);
        SetEvent(release[2]);waitIdle();check("fresh",true);
        host.FetchPinsAsync();
        assert(WaitForSingleObject(accepted[3],5000)==WAIT_OBJECT_0);
        SetEvent(release[3]);
        // Stop must not allow a detached HTTP worker to outlive its host.
        host.Stop();
        assert(host.activeWorkers_.load()==0);
        check("fresh",true);
        NativeOverlayHost postHost;
        postHost.running_.store(true);
        postHost.port_=ntohs(address.sin_port);
        postHost.PostHttpJsonAsync(L"/api/fixture","{}");
        assert(WaitForSingleObject(accepted[4],5000)==WAIT_OBJECT_0);
        SetEvent(release[4]);
        postHost.Stop();
        assert(postHost.activeWorkers_.load()==0);
        // No worker may be created after shutdown.
        postHost.PostHttpJsonAsync(L"/api/fixture","{}");
        assert(postHost.activeWorkers_.load()==0);
        // The native encounter path must use the authoritative scope, not a
        // stale frame. A rejected write leaves the old pin untouched until GET.
        NativeOverlayHost events;
        events.running_.store(true);
        events.port_=ntohs(address.sin_port);
        auto idleEvents=[&]{
            for(int i=0;i<500&&events.activeWorkers_.load();i++) Sleep(10);
            assert(events.activeWorkers_.load()==0);
        };
        auto scoped=[&](const std::string& version,int status){
            std::lock_guard<std::mutex> lock(events.mu_);
            assert(events.pinsScope_.valid && events.pinsScope_.profile=="a" && events.pinsScope_.scopeVersion==version);
            assert(events.pinsSnapshot_ && events.pinsSnapshot_->size()==2);
            OverlayProgressCounter progress;
            for (const auto& pin:*events.pinsSnapshot_) {
                assert(pin.encounterStatus==status && pin.found==(status==2));
                assert(pin.encounterGroupId=="confirmed"&&pin.encounterGroupSize==2);
                progress.add(pin);
            }
            assert(progress.total()==1&&progress.found()==(status==2?1:0));
            return events.pinsSnapshot_;
        };
        events.FetchPinsAsync();
        assert(WaitForSingleObject(accepted[5],5000)==WAIT_OBJECT_0);
        SetEvent(release[5]);idleEvents();
        const auto a=scoped("rev1",0);
        assert(!events.ApplyPinsDeltaJson(R"({"items":[{"id":"random-event-001","found":true}]})"));
        scoped("rev1",0);
        events.TogglePinFromSnapshot(a,a->back());
        assert(WaitForSingleObject(accepted[6],5000)==WAIT_OBJECT_0);
        scoped("rev1",0);
        // Same pending status cannot be submitted twice, and no optimism.
        events.TogglePinFromSnapshot(a,a->front());
        assert(events.activeWorkers_.load()==1);
        SetEvent(release[6]);
        assert(WaitForSingleObject(accepted[7],5000)==WAIT_OBJECT_0);
        SetEvent(release[7]);idleEvents();
        // Simulates A -> B -> A while the write was held: the visible trio
        // is the same, but revision rev3 must replace rev1 before any new edit.
        const auto b=scoped("rev3",2);
        // A rendered stale frame is not allowed to start another request.
        events.TogglePinFromSnapshot(a,a->front());
        assert(events.activeWorkers_.load()==0);
        events.TogglePinFromSnapshot(b,b->front());
        assert(WaitForSingleObject(accepted[8],5000)==WAIT_OBJECT_0);
        scoped("rev3",2);
        SetEvent(release[8]);
        assert(WaitForSingleObject(accepted[9],5000)==WAIT_OBJECT_0);
        SetEvent(release[9]);idleEvents();scoped("rev3",0);
        events.Stop();

        // Exercise the same keyboard/gamepad action method used by the
        // ordinary pin path against actual WinHTTP and a delayed 409.
        NativeOverlayHost ordinary;
        ordinary.running_.store(true);
        ordinary.port_=ntohs(address.sin_port);
        auto idleOrdinary=[&]{
            for(int i=0;i<500&&ordinary.activeWorkers_.load();i++) Sleep(10);
            assert(ordinary.activeWorkers_.load()==0);
        };
        auto regular=[&](const std::string& version,bool found){
            std::lock_guard<std::mutex> lock(ordinary.mu_);
            assert(ordinary.pinsScope_.valid==!version.empty() && ordinary.pinsScope_.scopeVersion==version);
            assert(ordinary.pinsSnapshot_ && ordinary.pinsSnapshot_->size()==1);
            const auto& pin=ordinary.pinsSnapshot_->front();
            assert(pin.id=="yellow-loot-box-221" && pin.found==found && !IsRandomEncounter(pin));
            return ordinary.pinsSnapshot_;
        };
        auto releaseOrdinary=[&](int i){
            assert(WaitForSingleObject(accepted[i],5000)==WAIT_OBJECT_0);
            SetEvent(release[i]);idleOrdinary();
        };
        ordinary.FetchPinsAsync();
        releaseOrdinary(10);
        const auto unscoped=regular("",false);
        ordinary.TogglePinFromSnapshot(unscoped,unscoped->front());
        assert(ordinary.activeWorkers_.load()==0); // legacy GET remains read-only
        ordinary.FetchPinsAsync();
        releaseOrdinary(11);
        const auto oldSlot=regular("a",false);
        ordinary.TogglePinFromSnapshot(oldSlot,oldSlot->front());
        assert(WaitForSingleObject(accepted[12],5000)==WAIT_OBJECT_0);
        regular("a",false); // no optimistic credit while a mark is in flight
        ordinary.TogglePinFromSnapshot(oldSlot,oldSlot->front());
        assert(ordinary.activeWorkers_.load()==1);
        SetEvent(release[12]);releaseOrdinary(13);
        const auto newSlot=regular("b",false);
        ordinary.TogglePinFromSnapshot(oldSlot,oldSlot->front());
        assert(ordinary.activeWorkers_.load()==0); // render generation is stale
        ordinary.TogglePinFromSnapshot(newSlot,newSlot->front());
        assert(WaitForSingleObject(accepted[14],5000)==WAIT_OBJECT_0);
        regular("b",false);
        SetEvent(release[14]);releaseOrdinary(15);regular("b",true);
        ordinary.Stop();
        fakeServer.join();
        for(int i=0;i<transactions;i++){CloseHandle(accepted[i]);CloseHandle(release[i]);}
        closesocket(listener);WSACleanup();
        std::puts("Actual WinHTTP overlay: delayed refresh, SSE delta, truncated response, GET/POST shutdown, scoped encounter and ordinary marks, 409/readback, stale frame and legacy read-only passed");
    }
};
}
int main(){lootgoblin_overlay::NativeOverlayTransportFixture::run();}
