#ifdef LITE_TEST
// Executed before creating game windows or binding sockets.
public:
int SelfTest(const std::wstring& root,const std::wstring& scratch) {
    rootDir_=root;
    auto begin=GetTickCount64();
    if (!ReadLite(scratch)) return 1;
    std::ofstream("catalog-ms.txt")<<GetTickCount64()-begin;
    wchar_t compareFile[32768]{};
    if(GetEnvironmentVariableW(L"LITE_COMPARE_FILE",compareFile,32768)){
        try{
            auto bytes=liteio::read(LatestStory(compareFile));
            liteio::Progress p;p.parse(bytes);
            if(bytes.substr(0,4)=="ASAV"&&liteio::word(bytes,16)==0x180){
                bytes[0x170]^=1;
                try{liteio::Progress damaged;damaged.parse(bytes);return 92;}
                catch(liteio::Invalid&){}
            }
            auto ids=Resolve(p);
            std::ofstream out("comparison.txt");
            for(auto& row:*pinsSnapshot_)if(ids.count(row.id))out<<row.id<<'\n';
            if(!out)return 89;
            return 0;
        }catch(liteio::Encrypted&){return 87;}catch(liteio::Invalid&){return 88;}catch(winrt::hresult_error&){return 90;}catch(...){return 91;}
    }
    lootgoblin_map::NativeMapSnapshot interior{};
    interior.active=true;interior.inInterior=true;interior.vpW=1920;interior.vpH=1080;
    if(!CanRenderMap(interior))return 96;
    interior.openingAnim=true;if(CanRenderMap(interior))return 97;
    interior.openingAnim=false;interior.active=false;if(CanRenderMap(interior))return 98;
    if(liteio::StoryReader{}.select(L""))return 101;
    pointerInside_=true;ClearPointer();if(pointerInside_)return 99;
    if(DrawerWndProc(nullptr,WM_SETCURSOR,0,0)!=TRUE)return 100;
    auto count=pinsSnapshot_->size();
    if(count<10000 || cats.size()<80) return 2;
    std::ifstream fixture("action-tests.txt");
    std::string cat,expected;double x,y;size_t checked=0;
    double eventZ;unsigned eventModel;std::string action;
    while(fixture>>cat>>x>>y>>eventZ>>eventModel>>action>>expected){
        auto hit=Match(Keys{cat},x,y,eventZ,eventModel,action,16);
        if((hit.empty()?"-":hit)!=expected)return 60;
        ++checked;
    }
    if(!fixture.eof()||checked!=rules.size()*4)return 61;
    liteio::Progress direct;
    direct.parse(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183","00000001"],"stateFlags":[5,0]}}}]})");
    if(Resolve(direct)!=Keys{"hidden-package-063"})return 62;
    std::string section=R"({"$0x7a47cb05":{"$0xe4fcc5fa":{"$0xbc515b02":{"$0x2c99b768":{"$data":["87726183","00000002","00000003"]},"$0xcab27d5f":{"$data":[5,1,7]}}}}})";
    uint32_t table[]={0x5641534a,1,1,0,0xe4fcc5fa,0,0,36,uint32_t(section.size())};
    std::string blob(reinterpret_cast<char*>(table),sizeof(table));blob+=section;
    liteio::Progress indexed;indexed.parse(blob);
    if(indexed.items!=Keys{"87726183","00000003"})return 63;
    try{liteio::Progress broken;broken.parse(blob.substr(0,blob.size()-1));return 64;}catch(liteio::Invalid&){}
    if(liteio::inflate(std::string_view("\x32""abc\x03\x00",6),9)!="abcabcabc")return 65;
    std::string packed(0x170,'\0');
    auto setWord=[&](size_t at,uint32_t v){memcpy(&packed[at],&v,4);};
    packed.replace(0,4,"ASAV");setWord(8,1);setWord(12,3);setWord(20,0x170);
    setWord(28,uint32_t(0x170+blob.size()));
    packed.push_back('\xf0');packed.push_back(char(blob.size()-15));packed+=blob;
    setWord(24,uint32_t(packed.size()));
    liteio::Progress uncompressed;uncompressed.parse(packed);
    if(uncompressed.items!=indexed.items)return 77;
    setWord(16,128);
    try{liteio::Progress encrypted;encrypted.parse(packed);return 78;}catch(liteio::Invalid&){}
    if(!Configure(L"F9 F10 M")||Configure(L"F8 F8 N")||KeysText()!=L"F9 F10 M")return 66;
    if(!Configure(L"F6 F8 N"))return 67;
    Query(L"fLaMinGo");if(VisibleSites().size()<125)return 68;Query(L"");
    const auto pin=pinsSnapshot_->front();
    if(!MatchesOverlayFilters(pin,state_)) return 3;
    TriggerDrawerAction(32);
    if(MatchesOverlayFilters(pin,state_)) return 4;
    TriggerDrawerAction(100);
    auto chosen=state_.activeCategories;
    if(chosen!=Keys{cats[0]})return 43;
    TriggerDrawerAction(60);
    TriggerDrawerAction(31);
    if(state_.activeCategories.size()!=cats.size())return 31;
    TriggerDrawerAction(13);
    TriggerDrawerAction(50);
    if(state_.hideFound)return 32;
    if(state_.activeCategories.size()!=1 || chosen!=state_.activeCategories) return 5;
    TriggerDrawerAction(13);
    auto hidden=pin; hidden.found=true;
    if(!state_.hideFound || MatchesOverlayFilters(hidden,state_)) return 6;
    const std::string id="hidden-package-063", hash="87726183";
    const std::string pickup=R"({"type":"progress_update","category":"collectible","item_hash":"0x0000000087726183"})";
    Receive(R"({"type":"progress_update","category":"collectible","item_hash":"0xd6e3c981"})");
    Receive("{\"type\":\"progress_update\",\"category\":\"encounters\",\"item_hash\":\"0x00000000"+hash+"\"}");
    if(!found.empty()) return 8;
    Receive(pickup);
    if(!found.count(id)||!pinsSnapshot_->front().found||pinsSnapshot_->front().id!=id) return 9;
    SetFound(id,false);
    Receive(pickup);
    if(found.count(id)||pinsSnapshot_->front().found) return 10;
    NativeOverlayHost isolate;
    isolate.rootDir_=root;
    if(!isolate.ReadLite(scratch+L".empty") || !isolate.found.empty() || isolate.state_.hideFound) return 14;
    auto previous=isolate.pinsSnapshot_;
    isolate.ApplyBurst(Keys{previous->at(0).id,previous->at(1).id,previous->at(2).id});
    if(isolate.revision!=1||isolate.found.size()!=3||previous->at(0).found||!isolate.pinsSnapshot_->at(2).found)return 44;
    isolate.ApplyBurst(Keys{previous->at(0).id});
    if(isolate.revision!=1)return 45;
    DeleteFileW(isolate.profile.c_str());
    std::wstring sample=scratch+L".jsav";
    {std::ofstream out(sample,std::ios::binary);out<<blob;}
    Stamp applied=(Stamp::min)();
    NativeOverlayHost synced;synced.rootDir_=root;
    if(!synced.ReadLite(scratch+L".watch")||!synced.Refresh(sample,applied)||!synced.found.count(id))return 69;
    if(!synced.Refresh(sample,applied)||synced.revision!=1)return 70;
    synced.SetFound(id,false);
    applied=(Stamp::min)();
    if(!synced.Refresh(sample,applied)||synced.found.count(id))return 71;
    {std::ofstream out(sample,std::ios::binary);
     out<<R"({"CodeSaveBlocks":[{"Name":"dbf71c51","Data":{"DiscoverableMemoryData":[{"DiscoverableType":3,"NameHashes":["218a42c8"],"Flags":[1]}]}}]})";}
    synced.Watch(sample,L"",(Stamp::min)());
    for(int attempt=0;attempt<50&&!synced.WatchError();attempt++){
        Sleep(10);
        std::lock_guard<std::mutex> guard(synced.mu_);if(synced.found.count("standout-vehicle-001"))break;
    }
    synced.StopWatch();
    if(synced.found!=Keys{"standout-vehicle-001"})return 95;
    synced.SetFound("standout-vehicle-001",false);
    DeleteFileW(sample.c_str());DeleteFileW(synced.profile.c_str());
    if(synced.Refresh(sample,applied))return 72;
    liteio::Progress ownership;
    ownership.parse(R"({"CodeSaveBlocks":[{"Name":"dbf71c51","Data":{"DiscoverableMemoryData":[{"DiscoverableType":3,"NameHashes":["218a42c8"],"Flags":[1]},{"DiscoverableType":5,"NameHashes":["2c65966e"],"Flags":[1]}]}}]})");
    if(Resolve(ownership)!=Keys{"standout-vehicle-001"})return 73;
    ownership.parse(R"({"CodeSaveBlocks":[{"Name":"d3f59a5e","Data":{"$0x789bdd41":[{"$0x3e226822":3221225474,"$0xfc8f2620":{"$0xbe8e255c":{"$data":["2c65966e"]}}}]}}]})");
    if(Resolve(ownership)!=Keys{"standout-vehicle-001","unique-weapon-074"})return 74;
    synced.Receive(R"({"type":"progress_update","category":"weapons","source":"runtime_hook","item_hash":"0x2c65966e"})");
    if(!synced.found.empty())return 75;
    synced.Receive(R"({"type":"live_action_pickup","action":"object_looted","subcats":["scoops"],"x":-3484.202,"y":7552.329,"z":73.144,"model":1974610032})");
    if(synced.found!=Keys{"6d086w"})return 76;
    DeleteFileW(synced.profile.c_str());
    NativeOverlayHost suppressed;
    suppressed.rootDir_=root;
    if(!suppressed.ReadLite(scratch)) return 15;
    suppressed.Receive(pickup);
    if(!suppressed.found.empty()) return 16;
    SetFound(id,true);
    RememberWatch(scratch+L" folder");
    NativeOverlayHost reload;
    reload.rootDir_=root;
    if(!reload.ReadLite(scratch) || !reload.found.count(id) || !reload.state_.hideFound ||
        reload.state_.activeCategories!=state_.activeCategories || reload.presets[0]!=presets[0]) return 11;
    if(reload.watchSource!=scratch+L" folder")return 93;
    RememberWatch(L"");
    if(!reload.saved[0]||std::none_of(reload.pinsSnapshot_->begin(),reload.pinsSnapshot_->end(),
        [&](const auto& p){return p.id==id&&p.found;}))return 46;
    reload.TriggerDrawerAction(31);
    reload.TriggerDrawerAction(50);
    if(reload.state_.activeCategories!=chosen||reload.state_.hideFound)return 47;
    Receive(R"({"type":"telemetry","pos":{"x":23.25,"y":-15.5},"map_open":true})");
    if(state_.playerX!=23.25 || state_.playerY!=-15.5 || !state_.gameMapOpen) return 12;
    Receive(R"({"type":"live_action_pickup","action":"object_looted","x":12,"y":34,"z":2,"model":0})");
    if(found.size()!=1) return 13;
    auto loot=[&](int model,double z){
        Receive(R"({"type":"live_action_pickup","action":"object_looted","x":-3484.202,"y":7552.329,"z":)"+std::to_string(z)+",\"model\":"+std::to_string(model)+"}");
    };
    loot(99,73.144); loot(1974610032,78.144);
    if(found.size()!=1) return 17;
    loot(1974610032,73.144);
    if(!found.count("6d086w") || found.size()!=2) return 18;
    if(!Bind(0)) return 19;
    sockaddr_in local{}; int len=sizeof(local);
    if(getsockname(sock,(sockaddr*)&local,&len)) return 20;
    commandPort=ntohs(local.sin_port);
    std::string telemetry=R"({"type":"telemetry","pos":{"x":14,"y":-45},"map_open":false})";
    if(sendto(sock,telemetry.data(),int(telemetry.size()),0,(sockaddr*)&local,len)<0) return 26;
    running_=true;
    StartReceiver();
    for(int i=0;i<100;i++){Sleep(10);std::lock_guard<std::mutex> guard(mu_);if(state_.playerX==14)break;}
    running_=false;receiver.join();
    if(state_.playerX!=14 || state_.playerY!=-45 || state_.gameMapOpen) return 27;
    if(!Gps(5.25,-42.5,15,L"Test")) return 21;
    auto msg=Packet();
    if(JsonExtractString(msg,"cmd")!="set_waypoint" || JsonExtractNumber(msg,"x",0)!=5.25 ||
       JsonExtractNumber(msg,"y",0)!=-42.5 || JsonExtractNumber(msg,"z",0)!=15) return 22;
    if(state_.hasWaypoint)return 33;
    const auto ack=R"({"type":"waypoint_ack","action":"set","x":5.25,"y":-42.5,"z":15,"ok":true})";
    Receive(R"({"type":"waypoint_ack","action":"set","x":5.25,"y":-42.5,"z":23,"ok":true})");
    if(state_.hasWaypoint)return 34;
    Receive(ack);
    if(!state_.hasWaypoint)return 35;
    TriggerDrawerAction(40);
    auto clear=Packet();
    if(JsonExtractString(clear,"cmd")!="clear_waypoint" || JsonExtractNumber(clear,"x",0)!=5.25 ||
       JsonExtractNumber(clear,"y",0)!=-42.5) return 23;
    Receive(R"({"type":"waypoint_ack","action":"clear","ok":true})");
    Receive(ack);
    if(state_.hasWaypoint)return 36;
    if(!Gps(5.25,-42.5,15,L"Test"))return 48;
    Packet();
    Receive(R"({"type":"waypoint_ack","action":"set","x":5.25,"y":-42.5,"z":15,"ok":false})");
    if(state_.hasWaypoint)return 49;
    TriggerDrawerAction(500);
    if(detail!=0 || VisibleSites().empty())return 38;
    int index=VisibleSites().front();
    auto marker=(*pinsSnapshot_)[index];
    TriggerDrawerAction(1000+index*2);
    auto point=Packet();
    if(std::abs(JsonExtractNumber(point,"x",0)-marker.wx)>.001)return 39;
    TriggerDrawerAction(1001+index*2);
    if((*pinsSnapshot_)[index].found==marker.found)return 40;
    TriggerDrawerAction(41);
    if(detail!=-1)return 41;
    closesocket(sock);
    for(float scale:{1.f,1.5f}){
        Gdiplus::Bitmap image(int(400*scale),int(610*scale));
        Gdiplus::Graphics g(&image);
        for(int t=0;t<4;t++){
            g.ResetTransform();
            TriggerDrawerAction(70+t%3);
            if(t==3)TriggerDrawerAction(500);
            std::vector<ButtonRect> buttons;
            PaintLite(g,scale,true,-1,buttons);
            if(buttons.size()<7) return 24;
            if(t==3&&std::none_of(buttons.begin(),buttons.end(),[](auto& b){return b.action>=1000;}))return 38;
            for(size_t i=0;i<buttons.size();i++){
                for(size_t j=0;j<i;j++)
                    if(buttons[i].rect.IntersectsWith(buttons[j].rect) || buttons[i].action==buttons[j].action)return 37;
            }
            for(auto& b:buttons) if(b.rect.Width<20 || b.rect.Height<18 || b.rect.X<0 || b.rect.Y<0 || b.rect.GetBottom()>610*scale || b.rect.GetRight()>400*scale) return 25;
        }
    }
    return 0;
}
int Preview(){
    Gdiplus::Bitmap image(1568,596,PixelFormat32bppARGB);
    {
        Gdiplus::Graphics g(&image);
        g.Clear(Gdiplus::Color(255,60,47,72));
        state_.lang="ru";state_.hideFound=false;
        TriggerDrawerAction(35);
        for(int i=0;i<4;i++){
            g.ResetTransform();
            g.TranslateTransform(392.f*i,14.f);
            TriggerDrawerAction(70+i%3);
            if(i==3)TriggerDrawerAction(500);
            std::vector<ButtonRect> buttons;
            PaintLite(g,1,true,-1,buttons);
        }
    }
    CLSID png{0x557cf406,0x1a04,0x11d3,{0x9a,0x73,0,0,0xf8,0x1e,0xf3,0x2e}};
    return image.Save(L"lite-preview.png",&png,nullptr)==Gdiplus::Ok?0:30;
}
private:
#endif
