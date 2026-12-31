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
            std::ofstream encounterOut("comparison-encounters.txt");
            for(const auto& [id,status]:p.encounterStatuses){
                const auto group=encounterGroups.find(id);
                if(group==encounterGroups.end())continue;
                encounterOut<<id<<' '<<status<<'\n';
                if(status==2)for(const auto i:group->second)ids.insert((*pinsSnapshot_)[i].id);
            }
            std::ofstream out("comparison.txt");
            for(auto& row:*pinsSnapshot_)if(ids.count(row.id))out<<row.id<<'\n';
            if(!out||!encounterOut)return 89;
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
    const Keys hiddenCats{"hidden-packages"};
    if(!Match(hiddenCats,-6089.6,-6499.2,0,0,"loot_entity",16).empty())return 111;
    if(!Match(hiddenCats,-6105.6,-6499.2,0,123,"object_already_looted",4).empty())return 112;
    if(Match(hiddenCats,-2633.531,-2133.908,4.2329,1536636016,"object_looted",12)!="hidden-package-088")return 113;
    if(!Match(hiddenCats,-2633.531,-2133.908,6.2329,1536636016,"object_looted",12).empty())return 114;
    const Keys boxes{"yellow-loot-boxes"},scoops{"scoops"};
    if(Match(scoops,-3484.202,7552.329,74.044,0,"saved_container",1)!="6d086w")return 119;
    for(double z:{74.244,77.134})if(!Match(scoops,-3484.202,7552.329,z,0,"saved_container",1).empty())return 120;
    if(!Match(scoops,-3483.402,7552.329,73.944,0,"saved_container",1).empty())return 121;
    if(!Match(scoops,562.391174,-795.026062,6.929913,0,"category_counter",16).empty())return 115;
    // Independently assert no typed/legacy/save credit at any reserved phone.
    size_t phoneCount=0;
    for(const auto& r:rules)if(ReservedPhone(r.id)){
        ++phoneCount;
        if(!r.needsId||r.verified||r.model)return 501;
        for(auto action:{"object_looted","object_already_looted","saved_container"})
            for(auto model:{0xc0323ac3u,0x0c0407bdu,0u})
                if(!Match(boxes,r.x,r.y,r.z,model,action,4,r.id).empty())return 502;
        if(!Match(boxes,r.x,r.y,r.z+4,0xc0323ac3u,"object_looted",4).empty())return 503;
    }
    if(phoneCount!=149)return 504;
    if(!Match(boxes,-4097.1,7168.5,73.9,0xc0323ac3,"loot_entity",16).empty())return 116;
    if(!Match(boxes,-4097.1,7168.5,73.9,123,"object_looted",12).empty())return 117;
    if(Match(boxes,-4097.1,7168.5,73.9,0xc0323ac3,"object_looted",12)!="yellow-loot-box-790")return 118;
    for(const std::string action:{"object_looted","object_already_looted","saved_container"}){
        const unsigned crate=action=="saved_container"?0u:0xc0323ac3u;
        for(double invalidZ:{double(NAN),double(INFINITY)})
            if(!Match(boxes,-4097.1,7168.5,invalidZ,crate,action,12).empty())return 129;
    }
    if(Match(boxes,-5262,3573,NAN,0xc0323ac3,"object_looted",12)!="yellow-loot-box-9115")return 130;
    NativeOverlayHost floorTest;
    floorTest.rules={{"reviewed-roof","yellow-loot-boxes",100,100,32,true,0xc0323ac3,false},
                     {"unmeasured-neighbour","yellow-loot-boxes",100.8,100,0,false,0xc0323ac3,false}};
    if(!floorTest.Match(boxes,100,100,NAN,0xc0323ac3,"object_looted",12).empty())return 131;
    if(floorTest.Match(boxes,100,100,32,0xc0323ac3,"object_looted",12)!="reviewed-roof")return 132;
    if(floorTest.Match(boxes,100.8,100,NAN,0xc0323ac3,"object_looted",12)!="unmeasured-neighbour")return 133;
    for(const std::string action:{"object_looted","object_already_looted"}){
        for(unsigned unknown:{0u,123u,0x75b22870u})
            if(!Match(boxes,-4097.1,7168.5,73.9,unknown,action,12).empty())return 134;
        if(!Match(boxes,-4097.1,7168.5,76.9,0xc0323ac3,action,12).empty())return 135;
        if(!floorTest.Match(boxes,100,100,37,0xc0323ac3,action,12).empty())return 136;
        if(Match(boxes,-4097.1,7168.5,73.9,0xc0323ac3,action,12)!="yellow-loot-box-790")return 137;
    }
    if(Match(boxes,-4097.1,7168.5,73.9,0,"saved_container",1)!="yellow-loot-box-790")return 138;
    std::ifstream fixture("action-tests.txt");
    std::string cat,expected;double x,y;size_t checked=0;
    double eventZ;unsigned eventModel;std::string action;
    while(fixture>>cat>>x>>y>>eventZ>>eventModel>>action>>expected){
        auto hit=Match(Keys{cat},x,y,eventZ,eventModel,action,16);
        if((hit.empty()?"-":hit)!=expected)return 60;
        ++checked;
    }
    if(!fixture.eof()||checked!=rules.size()*4)return 61;
    // Distinct scored/found base, exact story owner (not always owner index zero),
    // unknown qualifier, false score, a foreign owner, and old raw pickup all isolated.
    liteio::Progress hoop;
    hoop.readStats(winrt::Windows::Data::Json::JsonObject::Parse(LR"({"$0x50983a95":["41f14d28","5fd486e5"],"$0x592f1d24":["f0878aec","6a4db3a3","6e848370","01234567"],"$0xe93457ea":["00000000","5b5eeffe"],"$0x77096582":{"$0x92f37a48":[0,1,0,0,0],"$0x4d20ff5b":[0,1,1,2,3],"$0x46be9d78":[1,1,1,0,1],"$0x450ce2f0":[true,true,false,true,true]}})"));
    hoop.items.insert("6a4db3a3");
    if(scorePin.size()!=100||Resolve(hoop)!=Keys{"basketball-002"})return 122;
    // Strict indexed BoolData vector must have all 100 exact unique flags.
    const auto indexedHoop=[&](size_t count,bool duplicate,bool wrongType){
        std::vector<std::string> keys(liteio::HoopScoreQualifiers().begin(),liteio::HoopScoreQualifiers().end());
        std::sort(keys.begin(),keys.end());
        using namespace winrt::Windows::Data::Json;
        JsonObject doc,group;
        JsonArray bases,quals,owners,bi,qi,oi,values;
        auto number=[](uint32_t n){return JsonValue::CreateNumberValue(n);};
        bases.Append(number(0x41f14d28));owners.Append(number(0x5b5eeffe));
        for(size_t i=0;i<keys.size();i++)quals.Append(number(static_cast<uint32_t>(std::stoul(keys[i],nullptr,16))));
        for(size_t i=0;i<count;i++){
            bi.Append(number(0));qi.Append(number(static_cast<uint32_t>(i)));oi.Append(number(0));
            values.Append(JsonValue::CreateBooleanValue(i==1));
        }
        if(duplicate){bi.Append(number(0));qi.Append(number(0));oi.Append(number(0));values.Append(JsonValue::CreateBooleanValue(false));}
        group.SetNamedValue(L"$0x92f37a48",bi);group.SetNamedValue(L"$0x4d20ff5b",qi);
        group.SetNamedValue(L"$0x46be9d78",oi);group.SetNamedValue(L"$0x450ce2f0",values);
        doc.SetNamedValue(L"$0x50983a95",bases);doc.SetNamedValue(L"$0x592f1d24",quals);doc.SetNamedValue(L"$0xe93457ea",owners);
        doc.SetNamedValue(wrongType?L"$0x456ae73c":L"$0x77096582",group);
        liteio::Progress p;p.readStats(doc,true);return p.scoredHoops.size();
    };
    if(indexedHoop(100,false,false)!=1||indexedHoop(99,false,false)!=0||
       indexedHoop(100,true,false)!=0||indexedHoop(100,false,true)!=0)return 327;

    // Exhaustive coverage of the validated current identity table: positives
    // are typed, while the same numeric keys in the wrong table cannot mark.
    if(reviewedPins.size()!=2127||completionLinks.size()!=2088)return 139;
    // A coherent but outdated Draper permutation is not a valid new map,
    // even when all owner+qualifier claims are unique and the XYZs match.
    {
        auto staleDoc=liteio::JsonObject::Parse(winrt::to_hstring(liteio::read(root+L"pins.json")));
        const auto staleLinks=staleDoc.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"links");
        unsigned changed=0,droneCount=0;
        for(const auto& v:staleLinks){
            auto row=v.GetObject();
            if(row.GetNamedString(L"kind")!=L"drone")continue;
            ++droneCount;
            const auto id=row.GetNamedString(L"id");
            const auto stale=id==L"drone-race-007"?L"89ecee7e":id==L"drone-race-008"?L"1f0298ab":
                id==L"drone-race-009"?L"739ec1e2":L"";
            if(*stale){
                auto droneHashes=row.GetNamedArray(L"hashes");
                droneHashes.SetAt(0,liteio::JsonValue::CreateStringValue(stale));
                ++changed;
            }
        }
        if(droneCount!=42||changed!=3)return 189;
        NativeOverlayHost staleDrone;
        try{staleDrone.LoadReviewed(staleDoc,*pinsSnapshot_);return 190;}catch(liteio::Invalid&){}
    }
    liteio::Progress typed,wrong;
    Keys expectedReviewed;
    for(const auto& row:completionLinks){
        expectedReviewed.insert(row.id);
        if(row.kind=="ordinaryRace"){
            if(!row.resultKey.empty()){
                typed.ordinaryLastResults.insert(row.resultKey);wrong.items.insert(row.resultKey);
                if(row.requiresBasicLoopWin)typed.basicLoopWin=true;
                if(!row.fallbackQualifier.empty()){
                    liteio::Progress resultOnly;resultOnly.ordinaryKnownResults.insert(row.resultKey);
                    liteio::Progress statOnly;statOnly.ordinaryRaceWinStats.insert(row.fallbackQualifier);
                    if(!Resolve(resultOnly).empty()||!Resolve(statOnly).empty())return 325;
                    resultOnly.ordinaryRaceWinStats.insert(row.fallbackQualifier);
                    if(Resolve(resultOnly)!=Keys{row.id})return 326;
                }
                wrong.raceTrials.insert(row.resultKey);
            }else{
                typed.ordinaryRaceResults.insert(row.pool+":"+row.contentId);
                if(row.requiresLongLoopWin)typed.longLoopWin=true;
                wrong.items.insert(row.contentId);
            }
            wrong.locations.insert(row.id);
            continue;
        }
        for(const auto& h:row.hashes){
            if(row.kind=="collection"){
                typed.items.insert(h);wrong.locations.insert(h);
                if(row.category=="kenton"){typed.uniqueCollected.insert(h);wrong.items.insert(h);}
                if(row.category=="playlists"||row.category=="flamingos"||(row.category=="watches"&&FamilyProofIndex().count(row.id))){typed.uniqueFoundOnly.insert(h);wrong.items.insert(h);}
                if(row.category=="meteorites"){typed.infiniteFoundPositive.insert(h);wrong.items.insert(h);}
                if(row.category.rfind("cardset:",0)==0){typed.infiniteCardFound.insert(h);wrong.items.insert(h);}
            }else{
                wrong.items.insert(h);
                if(row.kind=="stunt"){typed.stunts.insert(h);typed.aerialStunts.insert(h);}
                else if(row.kind=="hoop")typed.scoredHoops.insert(h);
                else if(row.kind=="meditation")typed.meditations.insert(h);
                else if(row.kind=="raceTrial")typed.raceTrials.insert(h);
                else if(row.kind=="drone")typed.drones.insert(row.owner+":"+h);
                else if(row.kind=="shootingRange")typed.shootingRanges.insert(row.owner+":"+h);
                else if(row.kind=="bottle")typed.bottlesFound.insert(h);
            }
        }
        wrong.locations.insert(row.id);
    }
    const auto typedResults=Resolve(typed),wrongResults=Resolve(wrong);
    for(const auto& id:reviewedPins){
        if(bool(typedResults.count(id))!=bool(expectedReviewed.count(id))||wrongResults.count(id))return 140;
    }
    {
        auto staleDoc=liteio::JsonObject::Parse(winrt::to_hstring(liteio::read(root+L"pins.json")));
        const auto staleLinks=staleDoc.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"links");
        unsigned ordinaryCount=0;
        for(const auto& v:staleLinks){
            auto row=v.GetObject();
            if(row.GetNamedString(L"kind")!=L"ordinaryRace")continue;
            ++ordinaryCount;
            if(row.GetNamedString(L"id")==L"race-033")
                row.SetNamedValue(L"contentId",liteio::JsonValue::CreateStringValue(L"b4c5250b56b188b6"));
        }
        if(ordinaryCount!=40)return 320;
        NativeOverlayHost staleRace;
        try{staleRace.LoadReviewed(staleDoc,*pinsSnapshot_);return 321;}catch(liteio::Invalid&){}
        auto lastDoc=liteio::JsonObject::Parse(winrt::to_hstring(liteio::read(root+L"pins.json")));
        for(const auto& v:lastDoc.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"links")){
            auto row=v.GetObject();
            if(row.GetNamedString(L"id")==L"race-042")
                row.SetNamedValue(L"resultKey",liteio::JsonValue::CreateStringValue(L"6fcc02f7"));
        }
        NativeOverlayHost staleLast;
        try{staleLast.LoadReviewed(lastDoc,*pinsSnapshot_);return 322;}catch(liteio::Invalid&){}
        auto basicDoc=liteio::JsonObject::Parse(winrt::to_hstring(liteio::read(root+L"pins.json")));
        for(const auto& v:basicDoc.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"links")){
            auto row=v.GetObject();
            if(row.GetNamedString(L"id")==L"race-038")row.GetNamedObject(L"requiredStat").SetNamedValue(
                L"qualifier",liteio::JsonValue::CreateStringValue(L"aad55c3d"));
        }
        NativeOverlayHost staleBasic;
        try{staleBasic.LoadReviewed(basicDoc,*pinsSnapshot_);return 323;}catch(liteio::Invalid&){}
        liteio::Progress timeOnly;timeOnly.ordinaryLastResults.insert("e1ecbfe3");
        liteio::Progress statOnly;statOnly.basicLoopWin=true;
        if(!Resolve(timeOnly).empty()||!Resolve(statOnly).empty())return 324;
        auto fallbackDoc=liteio::JsonObject::Parse(winrt::to_hstring(liteio::read(root+L"pins.json")));
        for(const auto& v:fallbackDoc.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"links")){
            auto row=v.GetObject();
            if(row.GetNamedString(L"id")==L"race-042")row.GetNamedObject(L"fallbackStat").SetNamedValue(
                L"qualifier",liteio::JsonValue::CreateStringValue(L"45ed32eb"));
        }
        NativeOverlayHost staleFallback;
        try{staleFallback.LoadReviewed(fallbackDoc,*pinsSnapshot_);return 327;}catch(liteio::Invalid&){}
    }
    auto rowOf=[&](const std::string& kind,bool multi=false)->const CompletionLink&{
        return *std::find_if(completionLinks.begin(),completionLinks.end(),[&](const auto& r){
            return r.kind==kind&&(!multi||r.hashes.size()==2);
        });
    };
    const auto& med=rowOf("meditation",true);
    liteio::Progress partial;partial.meditations.insert(med.hashes[0]);
    if(Resolve(partial).count(med.id))return 141;
    partial.meditations.insert(med.hashes[1]);
    if(!Resolve(partial).count(med.id))return 142;
    const auto& drone=rowOf("drone"),&trial=rowOf("raceTrial");
    const auto& base=*std::find_if(completionLinks.begin(),completionLinks.end(),[](const auto& r){return r.category=="base-jumps";});
    const auto& hoopRow=rowOf("hoop"),&coll=rowOf("collection");
    auto stats=[&](const std::string& b,const std::string& o,const std::string& q,const std::string& val,
                   const std::string& group,bool duplicate=false){
        const std::string cols=duplicate?"[0,0]":"[0]";
        return winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(
          "{\"$0x50983a95\":[\""+b+"\"],\"$0x592f1d24\":[\""+q+"\"],\"$0xe93457ea\":[\""+o+
          "\"],\""+group+"\":{\"$0x92f37a48\":"+cols+",\"$0x4d20ff5b\":"+cols+",\"$0x46be9d78\":"+cols+
          ",\"$0x450ce2f0\":["+val+(duplicate?",0":"")+"]}}"));
    };
    auto receives=[&](const CompletionLink& row,const std::string& b,const std::string& owner,const std::string& val,
                      const std::string& group,bool dup=false){
        liteio::Progress p;p.readStats(stats(b,owner,row.hashes[0],val,group,dup));
        return Resolve(p).count(row.id)!=0;
    };
    for(const std::string val:{"1","3"})if(!receives(drone,"9164bfef",drone.owner,val,"$0x456ae73c"))return 143;
    for(const std::string val:{"0","2","4","1.5"})if(receives(drone,"9164bfef",drone.owner,val,"$0x456ae73c"))return 144;
    if(receives(drone,"9164bfef","5b5eeffe","1","$0x456ae73c")||
       receives(drone,"9164bfef",drone.owner,"1","$0x085ee24c")||
       receives(drone,"9164bfef",drone.owner,"1","$0x456ae73c",true))return 145;
    for(const std::string val:{"2","3","4"})if(!receives(trial,"88b7a27f","5b5eeffe",val,"$0x456ae73c"))return 146;
    for(const std::string val:{"0","1","5","2.5"})if(receives(trial,"88b7a27f","5b5eeffe",val,"$0x456ae73c"))return 147;
    if(receives(trial,"88b7a27f","00000001","3","$0x456ae73c")||
       receives(trial,"88b7a27f","5b5eeffe","3","$0x085ee24c")||
       receives(trial,"88b7a27f","5b5eeffe","3","$0x456ae73c",true))return 148;
    for(const std::string val:{"1","3"})if(!receives(base,"9164bfef","5b5eeffe",val,"$0x456ae73c"))return 149;
    for(const std::string val:{"0","2","4","1.5"})if(receives(base,"9164bfef","5b5eeffe",val,"$0x456ae73c"))return 150;
    if(!receives(hoopRow,"41f14d28","5b5eeffe","true","$0x77096582")||
       receives(hoopRow,"41f14d28","5b5eeffe","false","$0x77096582")||
       receives(hoopRow,"41f14d28","00000001","true","$0x77096582")||
       receives(hoopRow,"5fd486e5","5b5eeffe","true","$0x77096582")||
       receives(hoopRow,"41f14d28","5b5eeffe","1","$0x456ae73c"))return 151;
    auto live=[&](const CompletionLink& r,const std::string& category,const std::string& source,const std::string& native,
                  const std::string& head="0x00000000",const std::string& extra=""){
        Keys batch;
        Receive("{\"type\":\"progress_update\",\"category\":\""+category+"\",\"source\":\""+source+
                "\",\"native_id\":\""+native+"\",\"item_hash\":\""+head+r.hashes[0]+"\""+extra+"}",&batch);
        return batch;
    };
    if(!live(coll,"collectibles","collectible_pickup","0xB2C37E9607C2C225").count(coll.id)||
       live(coll,"collectibles","runtime_hook","0x0").count(coll.id)||
       live(coll,"collectibles","category_counter","0xB2C37E9607C2C225").count(coll.id)||
       live(coll,"locations","runtime_hook","0xB2C37E9607C2C225").count(coll.id)||
       live(coll,"collectibles","runtime_hook","0xB2C37E9607C2C225","0x12345678").count(coll.id)||
       live(coll,"collectibles","runtime_hook","0xB2C37E9607C2C225","0x00000000",",\"collected\":\"true\"").count(coll.id))return 152;
    if(!live(base,"stunts","runtime_hook","0x37FD10C1898043D5").count(base.id)||
       live(base,"collectibles","runtime_hook","0xB2C37E9607C2C225").count(base.id)||
       live(med,"meditations","runtime_hook","0x518C0B70EE4A192D").count(med.id)||
       live(drone,"stunts","runtime_hook","0x37FD10C1898043D5").count(drone.id))return 153;
    size_t reviewedJumps=0,reviewedAerial=0;
    for(const auto& r:completionLinks){
        const bool aerial=r.category=="knife-flights"||r.category=="under-bridges";
        if(!aerial&&r.category!="stunt-jumps")continue;
        if(aerial)++reviewedAerial;else ++reviewedJumps;
        if(!receives(r,"9164bfef","5b5eeffe","1","$0x456ae73c")||
           receives(r,"9164bfef","5b5eeffe","3","$0x456ae73c")==aerial||
           receives(r,"9164bfef","5b5eeffe","1","$0x456ae73c",true)||
           receives(r,"9164bfef","00000001","1","$0x456ae73c"))return 267;
        if(live(r,"stunts","runtime_hook","0x37FD10C1898043D5").count(r.id)==size_t(aerial)||
           !live(r,"stunts","runtime_hook","0x37FD10C1898043D5","0x00000000",R"(,"completion_state":1)").count(r.id)||
           live(r,"stunts","runtime_hook","0x37FD10C1898043D5","0x00000000",R"(,"completion_state":3)").count(r.id)==size_t(aerial)||
           live(r,"stunts","runtime_hook","0x37FD10C1898043D5","0x00000000",R"(,"completion_state":2)").count(r.id)||
           live(r,"stunts","runtime_hook","0x37FD10C1898043D5","0x00000000",R"(,"completion_state":"1")").count(r.id))return 268;
    }
    if(reviewedJumps!=130||reviewedAerial!=242)return 269;
    // Transport order is not a profile boundary in cumulative Lite.
    Keys streamBatch;
    Receive(R"({"type":"live_action_pickup","ts":1800000000000,"action":"object_already_looted","subcats":["yellow-loot-boxes"],"x":-4069.7,"y":7404.1,"z":27.9,"radius":4,"model":3224517315,"sender_id":"0123456789abcdef0123456789abcdef","sender_seq":8})",&streamBatch);
    Receive(R"({"type":"progress_update","ts":1800000000000,"category":"stunts","native_id":"0x37FD10C1898043D5","source":"runtime_hook","item_hash":"0x00000000F8008CF3","completion_state":1,"sender_id":"0123456789abcdef0123456789abcdef","sender_seq":7})",&streamBatch);
    if(streamBatch!=Keys{"yellow-loot-box-221","gftlqi"})return 270;
    {
        Keys observed;
        Receive(R"({"type":"live_action_pickup","action":"object_already_looted","subcats":["yellow-loot-boxes"],"model":3224517315,"x":-5259,"y":3573,"z":5,"not_looted":[[-5262,3573,5]]})",&observed);
        Receive(R"({"type":"live_action_pickup","action":"object_looted","subcats":["yellow-loot-boxes"],"model":3224517315,"x":-5262,"y":3573,"z":9,"not_looted":[[-5262,3573,5]]})",&observed);
        Receive(R"({"type":"live_action_pickup","action":"object_looted","subcats":["yellow-loot-boxes"],"model":3224517315,"x":-5262,"y":3573,"z":9,"not_looted":[[1,2]]})",&observed);
        if(!observed.empty())return 310;
        Receive(R"({"type":"live_action_pickup","action":"object_looted","subcats":["yellow-loot-boxes"],"model":3224517315,"x":-5262,"y":3573,"z":5,"not_looted":[[-5259,3573,5]]})",&observed);
        Receive(R"({"type":"live_action_pickup","action":"object_already_looted","subcats":["yellow-loot-boxes"],"model":3224517315,"x":-4069.7,"y":7404.1,"z":27.9,"not_looted":[[-4069.7,7404.1,30.9]]})",&observed);
        if(observed!=Keys{"yellow-loot-box-9115","yellow-loot-box-221"})return 311;
        auto original=std::move(rules);
        rules={{"low","yellow-loot-boxes",100,100,10,true,0xc0323ac3,false},
               {"high","yellow-loot-boxes",100,100,20,false,0,false}};
        if(!Match(boxes,100,100,20,0,"saved_container",1).empty())return 312;
        rules[1].verified=true;
        if(Match(boxes,100,100,10,0,"saved_container",1)!="low"||
           Match(boxes,100,100,20,0,"saved_container",1)!="high")return 313;
        rules=std::move(original);
    }
    auto scorePacket=[&](const std::string& owner,const std::string& scored){
        Keys batch;
        Receive("{\"type\":\"hoop_score_update\",\"owner_hash\":\""+owner+"\",\"qualifier\":\""+hoopRow.hashes[0]+
                "\",\"native_id\":\"0x518C0B70EE4A192D\",\"scored\":"+scored+"}",&batch);
        return batch;
    };
    if(!scorePacket("0x5b5eeffe","true").count(hoopRow.id)||scorePacket("0x00000001","true").count(hoopRow.id)||
       scorePacket("0x5b5eeffe","false").count(hoopRow.id)||
       live(hoopRow,"collectibles","runtime_hook","0xB2C37E9607C2C225").count(hoopRow.id))return 154;
    // Plain dump type distinction: flag 1 alone is not collected, while a
    // legacy per-item positive count and game-written flag 5/7 are valid.
    liteio::Progress states;
    states.parse("{\"CodeSaveBlocks\":[{\"Name\":\"e4fcc5fa\",\"Data\":{\"UniqueCollectibles\":{\"keys\":[\""+coll.hashes[0]+
                 "\"],\"stateFlags\":[1]}}}]}");
    if(Resolve(states).count(coll.id))return 155;
    liteio::Progress duplicate;
    try{duplicate.parse(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183","87726183"],"stateFlags":[5,0]}}}]})");return 156;}
    catch(liteio::Invalid&){}
    // A duplicated whole block or an alias of the same table is no proof.
    for(const std::string bad:{
        R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183"],"stateFlags":[5]}}},{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183"],"stateFlags":[0]}}}]})",
        R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183"],"stateFlags":[5]},"bc515b02":{"keys":["87726183"],"stateFlags":[0]}}}]})"}){
        try{liteio::Progress p;p.parse(bad);return 160;}catch(liteio::Invalid&){}
    }
    // Vendor Save Garage documents an actual repeated InfiniteCollectibles key
    // (meteorite #269). Its ambiguous rows cannot credit that item, but must
    // not block the rest of the valid save.
    for(const std::string flags:{"0,0","5,0","0,5","5,5"}){
        liteio::Progress p;
        auto data=winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(
            "{\"InfiniteCollectibles\":{\"keys\":[\"bb37d528\",\"bb37d528\",\""+coll.hashes[0]+"\"],\"stateFlags\":["+flags+",5]}}"));
        p.block("e4fcc5fa",data,true);
        if(!p.recognized||p.items.count("bb37d528")||!Resolve(p).count(coll.id))return 230;
    }
    for(const std::string raw:{
        R"({"InfiniteCollectibles":{"keys":["bb37d528","bb37d528","bb37d528"],"stateFlags":[5,0,0]}})",
        R"({"UniqueCollectibles":{"keys":["bb37d528","bb37d528"],"stateFlags":[5,0]}})",
        R"({"InfiniteCollectibles":{"keys":["11111111","11111111"],"stateFlags":[5,0]}})",
        R"({"UniqueCollectibles":{"keys":["bb37d528"],"stateFlags":[5]},"InfiniteCollectibles":{"keys":["bb37d528"],"stateFlags":[0]}})"}){
        try{liteio::Progress p;p.block("e4fcc5fa",winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(raw)),true);return 231;}
        catch(liteio::Invalid&){}
    }
    // Exact Kenton proof requires explicit positive UniqueCollectibles flag
    // 5/7, playlist scan proof only flag 5. Verify the actual indexed parser,
    // manual-only candidates and the old count-only/Infinite negative cases.
    auto signedString=[](const std::string& value){
        const auto n=uint32_t(std::stoul(value,nullptr,16));
        return std::to_string(n<=INT32_MAX?int64_t(n):int64_t(n)-(1LL<<32));
    };
    auto indexedOne=[](uint32_t sec,const std::string& raw){
        const uint32_t header[]={0x5641534a,1,1,0,sec,0,0,36,uint32_t(raw.size())};
        return std::string(reinterpret_cast<const char*>(header),sizeof(header))+raw;
    };
    struct NativeCollectibleRow{std::string hash,flag,count,turned="0";};
    auto nativeTables=[&](std::vector<NativeCollectibleRow> uniqueRows,std::vector<NativeCollectibleRow> infiniteRows,
                          bool complete=true,bool omitCounts=false,bool omitTurned=false){
        Keys used;
        for(const auto& row:uniqueRows)used.insert(row.hash);
        for(const auto& row:infiniteRows)used.insert(row.hash);
        auto fill=[&](std::vector<NativeCollectibleRow>& rows,size_t limit,uint32_t filler){
            if(!complete)return;
            while(rows.size()<limit){
                auto h=liteio::hex(filler++);
                if(used.insert(h).second)rows.push_back({h,"0","0"});
            }
        };
        fill(uniqueRows,722,0x60000000);fill(infiniteRows,887,0x61000000);
        const auto makeTable=[&](const auto& rows,bool unique){
            std::string keys,flags,times,counts,turned;
            bool comma=false;
            for(const auto& r:rows){
                if(comma){keys+=',';flags+=',';times+=',';counts+=',';turned+=',';}
                comma=true;keys+=signedString(r.hash);flags+=r.flag;times+='0';counts+=r.count;turned+=r.turned;
            }
            std::string out="{\"$0x2c99b768\":{\"$data\":["+keys+"]},\"$0xa7cc5745\":{\"$data\":["+times+
                "]},\"$0xcab27d5f\":{\"$data\":["+flags+"]}";
            if(!unique){
                if(!omitCounts)out+=",\"$0x69e24cfe\":{\"$data\":["+counts+"]}";
                if(!omitTurned)out+=",\"$0x9607f9af\":{\"$data\":["+turned+"]}";
            }
            return out+"}";
        };
        return "{\"$0x7a47cb05\":{\"$0xe4fcc5fa\":{\"$0xbc515b02\":"+makeTable(uniqueRows,true)+
            ",\"$0xa474d047\":"+makeTable(infiniteRows,false)+"}}}";
    };
    auto exactTable=[&](const std::string& h,const std::string& value,bool unique,const std::string& countValue="",bool complete=true,const std::string& turnedValue="0"){
        const std::vector<NativeCollectibleRow> row{{h,value,countValue.empty()?"0":countValue,turnedValue.empty()?"0":turnedValue}},empty;
        const auto raw=nativeTables(unique?row:empty,unique?empty:row,complete,!unique&&countValue.empty(),!unique&&turnedValue.empty());
        try{liteio::Progress p;p.parse(indexedOne(0xe4fcc5fa,raw));return Resolve(p);}
        catch(liteio::Invalid&){return Keys{};}catch(winrt::hresult_error&){return Keys{};}
    };
    // Exercise every typed physical binding together in one native-sized
    // save; focused terminal/negative tests below use one representative
    // each per family, keeping the repeatable selftest affordable.
    std::vector<NativeCollectibleRow> fullUnique,fullInfinite;
    Keys bulkInfiniteKeys;
    for(const auto& row:completionLinks){
        if(row.category=="kenton"||row.category=="flamingos"||row.category=="playlists")
            fullUnique.push_back({row.hashes.front(),"5","0"});
        else if((row.category=="meteorites"||row.category.rfind("cardset:",0)==0)&&bulkInfiniteKeys.insert(row.hashes.front()).second)
            fullInfinite.push_back({row.hashes.front(),"5","1"});
    }
    liteio::Progress strictBulk;strictBulk.parse(indexedOne(0xe4fcc5fa,nativeTables(fullUnique,fullInfinite)));
    const auto bulkStrictResults=Resolve(strictBulk);
    Keys testedFamily;
    size_t kentonRows=0,playlistRows=0,flamingoRows=0,meteoriteRows=0,cardBindings=0;
    Keys cardKeys;
    for(const auto& row:completionLinks){
        const bool card=row.category.rfind("cardset:",0)==0;
        if(!card&&row.category!="kenton"&&row.category!="playlists"&&row.category!="flamingos"&&row.category!="meteorites")continue;
        const bool kenton=row.category=="kenton",meteorite=row.category=="meteorites";
        if(card){++cardBindings;cardKeys.insert(row.hashes.front());}
        else
        if(kenton)++kentonRows;else if(meteorite)++meteoriteRows;
        else if(row.category=="flamingos")++flamingoRows;else ++playlistRows;
        const auto& h=row.hashes.front();
        if(!bulkStrictResults.count(row.id))return 252;
        if(!live(row,"collectibles","runtime_hook","0xB2C37E9607C2C225").count(row.id)||
           live(row,row.category,"runtime_hook","0xB2C37E9607C2C225").count(row.id)||
           live(row,"collectibles","category_counter","0xB2C37E9607C2C225").count(row.id))return 237;
        if(!testedFamily.insert(card?"cards":row.category).second)continue;
        if(exactTable(h,"5",!meteorite&&!card,"1",false).count(row.id))return 253;
        if(card){
            if(!exactTable(h,"5",false,"1",true,"0").count(row.id)||
               !exactTable(h,"7",false,"2",true,"1").count(row.id)||
               exactTable(h,"5",false,"1",true,"").count(row.id)||
               exactTable(h,"5",false,"1",true,"1").count(row.id)||
               exactTable(h,"7",false,"1",true,"0").count(row.id)||
               exactTable(h,"7",false,"1",true,"2").count(row.id)||
               exactTable(h,"5",true,"1").count(row.id)||
               exactTable(h,"5",false,"0").count(row.id)||
               exactTable(h,"5",false,"1.0",true,"0").count(row.id)||
               exactTable(h,"7",false,"2",true,"1.0").count(row.id))return 254;
        }else if(meteorite){
            if(!exactTable(h,"5",false,"1").count(row.id)||!exactTable(h,"5",false,"2").count(row.id)||
                exactTable(h,"5",false).count(row.id)||exactTable(h,"5",true).count(row.id)||
                exactTable(h,"7",false,"1").count(row.id))return 248;
            for(const std::string value:{"0","1.0","1e0","-1","4294967296"})
                if(exactTable(h,"5",false,value).count(row.id))return 249;
            for(const std::string flags:{"0","1","2","3","4","5.0","5e0","6"})
                if(exactTable(h,flags,false,"1").count(row.id))return 250;
        }else{
            if(!exactTable(h,"5",true).count(row.id)||
               bool(exactTable(h,"7",true).count(row.id))!=kenton)return 232;
            for(const std::string value:{"0","1","2","3","4","5.0","5e0","6"})
                if(exactTable(h,value,true).count(row.id))return 233;
            if(exactTable(h,"5",false,"1").count(row.id)||exactTable(h,"7",false,"1").count(row.id))return 234;
        }
        for(const std::string values:{"\"foundCounts\":[1]","\"stateFlags\":[1],\"foundCounts\":[1]"}){
            liteio::Progress p;
            p.parse("{\"CodeSaveBlocks\":[{\"Name\":\"e4fcc5fa\",\"Data\":{\"UniqueCollectibles\":{\"keys\":[\""+
                h+"\"],"+values+"}}}]}");
            if(Resolve(p).count(row.id))return 235;
        }
        // Same raw hash in both plaintext tables is ambiguous even if one
        // has a positive state and the other has a negative state.
        try{
            liteio::Progress conflicting;
            conflicting.parse("{\"CodeSaveBlocks\":[{\"Name\":\"e4fcc5fa\",\"Data\":{\"UniqueCollectibles\":{\"keys\":[\""+
                h+"\"],\"stateFlags\":[5]},\"InfiniteCollectibles\":{\"keys\":[\""+h+"\"],\"stateFlags\":[0]}}}]}");
            return 236; // duplicate authority must reject the entire snapshot
        }catch(liteio::Invalid&){}
    }
    if(kentonRows!=38||playlistRows!=7||flamingoRows!=125||meteoriteRows!=295||cardBindings!=482||cardKeys.size()!=480)return 238;
    auto cardAliases=exactTable("1ef84be7","5",false,"1",true,"0");
    if(!cardAliases.count("1y5jiqk")||cardAliases.count("collectible-card-023"))return 255;
    const auto duplicateCards=exactTable("e1e95d20","7",false,"2",true,"1");
    if(!duplicateCards.count("6ey59a")||!duplicateCards.count("1vqccfl"))return 256;
    // Explicit card counters also required in the supported plaintext path.
    auto plainCard=[&](const std::string& fields){
        liteio::Progress p;
        p.parse("{\"CodeSaveBlocks\":[{\"Name\":\"e4fcc5fa\",\"Data\":{\"InfiniteCollectibles\":{\"keys\":[\"1ef84be7\"],"+fields+"}}}]}");
        return Resolve(p);
    };
    if(!plainCard(R"("stateFlags":[5],"foundCounts":[1],"turnedInCounts":[0])").count("1y5jiqk")||
       !plainCard(R"("stateFlags":[7],"foundCounts":[2],"turnedInCounts":[1])").count("1y5jiqk")||
       plainCard(R"("stateFlags":[5],"foundCounts":[1])").count("1y5jiqk")||
       plainCard(R"("foundCounts":[1],"turnedInCounts":[0])").count("1y5jiqk"))return 257;
    // Plain lexical and alias validation protects generic fallback too.
    const std::string plainPrefix=R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"InfiniteCollectibles":{)";
    const std::string plainSuffix=R"(}}}]})";
    auto plainLegacy=[&](const std::string& fields){liteio::Progress p;p.parse(plainPrefix+fields+plainSuffix);return Resolve(p);};
    for(const std::string raw:{R"("keys":["cd743e73"],"stateFlags":[5.0],"foundCounts":[1])",
        R"("keys":["cd743e73"],"stateFlags":[5],"foundCounts":[1.0])",
        R"("keys":["cd743e73"],"stateFlags":[5],"foundCounts":[1],"turnedInCounts":[0.0])",
        R"("keys":["cd743e73"],"stateFlags":[5],"foundCounts":[4294967296])",
        R"("keys":["cd743e73"],"stateFlags":[5],"foundCounts":[1],"turnedInCounts":[4294967296])",
        R"("keys":["cd743e73"],"stateFlags":[256])",
        R"("keys":["cd743e73"],"stateFlags":[5],"cab27d5f":[0])",
        R"("keys":["cd743e73"],"stateFlags":[5],"timestampsSec":[])"}){
        try{plainLegacy(raw);return 281;}catch(liteio::Invalid&){}
    }
    const auto legacyValid=plainLegacy(R"("keys":[" 0Xcd743e73 "],"stateFlags":[5],"foundCounts":[4294967295])");
    if(!legacyValid.count("story-cd743e73-0"))return 282;
    const auto duplicateMeteorite=plainLegacy(R"("keys":["bb37d528","bb37d528","cd743e73"],"stateFlags":[5,5,5],"foundCounts":[1,1,1])");
    if(!duplicateMeteorite.count("story-cd743e73-0")||duplicateMeteorite.size()!=1)return 283;
    for(const auto& id:{"1gyxzld","c0lnhc","h0tzec"}){
        const auto& r=*std::find_if(completionLinks.begin(),completionLinks.end(),[&](const auto& x){return x.id==id;});
        const auto h=r.hashes.front();
        if(!exactTable(h,"5",true).count(r.id)||exactTable(h,"7",true).count(r.id)||
           exactTable(h,"5",false,"1").count(r.id))return 284;
    }
    // Typed-looking stats copied into a legacy JSON export are not indexed
    // save proof. Preserve the supported collection evidence in that export.
    liteio::Progress plainStats;
    plainStats.parse(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["e2e7de31"],"stateFlags":[5]}}},{"Name":"0635cbd9","Data":{"$0x50983a95":["66593d26","9164bfef"],"$0x592f1d24":["04845f87","32417154"],"$0xe93457ea":["5b5eeffe"],"$0x77096582":{"$0x92f37a48":[0],"$0x4d20ff5b":[0],"$0x46be9d78":[0],"$0x450ce2f0":[true]},"$0x456ae73c":{"$0x92f37a48":[1],"$0x4d20ff5b":[1],"$0x46be9d78":[0],"$0x450ce2f0":[1]}}}]})");
    if(Resolve(plainStats)!=Keys{"13he1jq"})return 285;
    size_t candidates=0;
    for(const auto& [id,candidatePtr]:FamilyProofIndex()){
        const auto& candidate=*candidatePtr;
        if(candidate.automatic)continue;
        ++candidates;
        if(!reviewedPins.count(id)||exactTable(candidate.hash,"5",true).count(id)||
           exactTable(candidate.hash,"7",true).count(id)||exactTable(candidate.hash,"5",false,"1").count(id))return 239;
        Keys batch;
        Receive("{\"type\":\"progress_update\",\"category\":\"collectibles\",\"source\":\"runtime_hook\",\"native_id\":\"0xB2C37E9607C2C225\",\"collected\":true,\"item_hash\":\""+std::string(candidate.hash)+"\"}",&batch);
        if(batch.count(id))return 240;
    }
    if(candidates!=21)return 251;
    // A replacement pins.next containing a candidate's former generic hash,
    // a wrong verified hash, or its missing reservation must fail closed.
    {
        const auto raw=liteio::read(root+L"pins.json");
        auto doc=liteio::JsonObject::Parse(winrt::to_hstring(raw));
        auto physical=*pinsSnapshot_;
        const auto candidate=std::find_if(physical.begin(),physical.end(),[](const auto& p){return p.id=="treasure-028";});
        if(candidate==physical.end())return 241;
        candidate->gameHash="2e399177";
        NativeOverlayHost invalidKenton;
        try{invalidKenton.LoadReviewed(doc,physical);return 242;}catch(liteio::Invalid&){}
        auto stale=liteio::JsonObject::Parse(winrt::to_hstring(raw));
        auto reserved=stale.GetNamedObject(L"reviewedCompletion").GetNamedArray(L"reserved");
        bool removed=false;
        for(uint32_t i=0;i<reserved.Size();i++)if(reserved.GetStringAt(i)==L"treasure-028"){reserved.RemoveAt(i);removed=true;break;}
        if(!removed)return 243;
        try{invalidKenton.LoadReviewed(stale,*pinsSnapshot_);return 244;}catch(liteio::Invalid&){}
    }

    // Indexed STATS raw integer lexemes: WinRT alone accepts 2.0 and 1.0
    // exactly like 2 and 1, but the game writes integral typed groups.
    // The real floating group is deliberately present and must still work.
    const auto& rangeRow=rowOf("shootingRange");
    std::string qPool,baseIndices,qualIndices,ownerIndices,medalValues;
    for(size_t i=0;i<rangeRow.hashes.size();i++){
        if(i){qPool+=',';baseIndices+=',';qualIndices+=',';ownerIndices+=',';medalValues+=',';}
        qPool+=signedString(rangeRow.hashes[i]);baseIndices+='0';qualIndices+=std::to_string(i);
        ownerIndices+='0';medalValues+='2';
    }
    qPool+=","+signedString(drone.hashes[0]);
    baseIndices+=",1";qualIndices+=","+std::to_string(rangeRow.hashes.size());ownerIndices+=",1";medalValues+=",1";
    const std::string statRaw="{\"$0x7a47cb05\":{\"$0x0635cbd9\":{\"$0x50983a95\":["+signedString("88b7a27f")+","+
        signedString("9164bfef")+",123],\"$0x592f1d24\":["+qPool+"],\"$0xe93457ea\":["+
        signedString(rangeRow.owner)+","+signedString(drone.owner)+"],\"$0x456ae73c\":{\"$0x92f37a48\":["+
        baseIndices+"],\"$0x4d20ff5b\":["+qualIndices+"],\"$0x46be9d78\":["+ownerIndices+"],\"$0x450ce2f0\":["+
        medalValues+"]},\"$0x0d49085d\":{\"$0x92f37a48\":[2],\"$0x4d20ff5b\":[0],\"$0x46be9d78\":[0],\"$0x450ce2f0\":[1.25]},"+
        "\"$0x77096582\":{\"$0x92f37a48\":[2],\"$0x4d20ff5b\":[0],\"$0x46be9d78\":[0],\"$0x450ce2f0\":[true]}}}}";
    auto changeToken=[](std::string value,const std::string& old,const std::string& replacement){
        const auto pos=value.find(old);if(pos==std::string::npos)throw liteio::Invalid{};
        value.replace(pos,old.size(),replacement);return value;
    };
    liteio::Progress rawStats;rawStats.parse(indexedOne(0x0635cbd9,statRaw));
    if(!Resolve(rawStats).count(rangeRow.id)||!Resolve(rawStats).count(drone.id))return 245;
    auto expectInvalidStats=[&](const std::string& malformed){
        try{liteio::Progress p;p.parse(indexedOne(0x0635cbd9,malformed));return false;}
        catch(liteio::Invalid&){return true;}catch(winrt::hresult_error&){return true;}
    };
    for(const auto& raw:{changeToken(statRaw,R"("$0x450ce2f0":[2,)",R"("$0x450ce2f0":[2.0,)"),
        changeToken(statRaw,R"("$0x450ce2f0":[2,)",R"("$0x450ce2f0":[2e0,)"),
        changeToken(statRaw,R"(,1]},"$0x0d49085d")",R"(,1.0]},"$0x0d49085d")"),
        changeToken(statRaw,R"("$0x92f37a48":[0,)",R"("$0x92f37a48":[0.0,)"),
        changeToken(statRaw,R"("$0x4d20ff5b":[0,)",R"("$0x4d20ff5b":[0.0,)"),
        changeToken(statRaw,R"("$0x46be9d78":[0,)",R"("$0x46be9d78":[0.0,)"),
        changeToken(statRaw,signedString("88b7a27f"),signedString("88b7a27f")+".0"),
        changeToken(statRaw,signedString(rangeRow.owner),std::to_string(std::stoull(rangeRow.owner,nullptr,16)+0x100000000ULL)),
        changeToken(statRaw,signedString(rangeRow.owner),"\""+rangeRow.owner+"\""),
        changeToken(statRaw,R"("$0x46be9d78":[0],"$0x450ce2f0":[1.25])",R"("$0x46be9d78":[999],"$0x450ce2f0":[1.25])"),
        changeToken(statRaw,R"("$0x450ce2f0":[true])",R"("$0x450ce2f0":[1])"),
        changeToken(statRaw,R"("$0x456ae73c":)",R"("$0x456ae73c":{},"$0x456ae73c":)")})
        if(!expectInvalidStats(raw))return 246;
    // Actual legacy generic ingress regressions: one exact save hash must
    // not award eight unresolved watch alternatives or a displaced discovery
    // alias in addition to the verified mural. Ordinary model/stat messages
    // cannot award rare preset, hunting or inventory ownership pins.
    liteio::Progress oldGeneric;
    oldGeneric.parse(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["567a773d","9c16f4d0"],"stateFlags":[5,5]}}}]})");
    const auto oldHits=Resolve(oldGeneric);
    if(oldHits!=Keys{"1y9c4ja","1gyxzld"})return 258;
    auto wire=[&](const std::string& h,const std::string& category,const std::string& source,const std::string& native){
        Keys batch;
        Receive("{\"type\":\"progress_update\",\"item_hash\":\""+h+"\",\"category\":\""+category+
            "\",\"source\":\""+source+"\",\"native_id\":\""+native+"\"}",&batch);
        return batch;
    };
    for(const std::string h:{"218a42c8","3c1dae67","2c65966e"}){
        if(!wire(h,"collectibles","runtime_hook","0xB2C37E9607C2C225").empty()||
           !wire(h,"collectibles","category_counter","").empty())return 259;
    }
    if(!wire("218a42c8","vehicles","runtime_hook","0x37FD10C1898043D5").empty()||
       !wire("3c1dae67","animals","runtime_hook","0x518C0B70EE4A192D").empty()||
       !wire("2c65966e","weapons","runtime_hook","0x0368842118780FA2").empty()||
       !wire("2c65966e","weapons","weapon_owned","0xB2C37E9607C2C225").empty())return 260;
    Keys malformedWeapon;
    Receive(R"({"type":"progress_update","item_hash":"2c65966e","category":"weapons","source":"weapon_owned","native_id":["0x0368842118780FA2"]})",&malformedWeapon);
    if(!malformedWeapon.empty())return 344;
    Receive(R"({"type":"progress_update","item_hash":"2c65966e","category":"weapons","source":"weapon_owned","native_id":1234})",&malformedWeapon);
    if(!malformedWeapon.empty())return 345;
    if(!wire("2c65966e","weapons","weapon_owned","0x0368842118780FA2").count("unique-weapon-074")||
       !wire("2c65966e","weapons","weapon_owned","").count("unique-weapon-074"))return 261;
    const auto genericCollectible=std::find_if(genericDomains.begin(),genericDomains.end(),[](const auto& pair){return pair.second=="collectible";});
    const auto genericStunt=std::find_if(genericDomains.begin(),genericDomains.end(),[](const auto& pair){return pair.second=="stunt";});
    if(genericCollectible==genericDomains.end()||genericStunt!=genericDomains.end())return 262;
    if(wire(genericCollectible->first,"collectibles","runtime_hook","0xB2C37E9607C2C225").empty()||
       !wire(genericCollectible->first,"collectibles","runtime_hook","").empty()||
       !wire(genericCollectible->first,"collectible","runtime_hook","0x102D596C28D54642").empty())return 263;
    liteio::Progress wrongStable;
    wrongStable.locations.insert("standout-vehicle-001");wrongStable.locations.insert("hunting-013");
    wrongStable.locations.insert("story-9c16f4d0");wrongStable.locations.insert("random-event-065");
    if(!Resolve(wrongStable).empty())return 264;
    // Confirmed exact preset/animal discoverable rows remain supported;
    // ambiguous duplicate or float token rows must fail before publication.
    const std::string discoveryGood=R"({"CodeSaveBlocks":[{"Name":"dbf71c51","Data":{"DiscoverableMemoryData":[{"DiscoverableType":3,"NameHashes":["218a42c8"],"Flags":[1]},{"DiscoverableType":1,"NameHashes":["3c1dae67"],"Flags":[1]}]}}]})";
    liteio::Progress discovery;discovery.parse(discoveryGood);
    const auto discoveryHits=Resolve(discovery);
    if(!discoveryHits.count("standout-vehicle-001")||!discoveryHits.count("hunting-013"))return 265;
    for(const auto& bad:{changeToken(discoveryGood,R"("NameHashes":["218a42c8"],"Flags":[1])",
        R"("NameHashes":["218a42c8","218a42c8"],"Flags":[1,0])"),
        changeToken(discoveryGood,R"("NameHashes":["3c1dae67"],"Flags":[1])",
        R"("NameHashes":["3c1dae67","3c1dae67"],"Flags":[1,0])"),
        changeToken(discoveryGood,R"("Flags":[1])",R"("Flags":[1.0])"),
        changeToken(discoveryGood,R"("DiscoverableType":1)",R"("DiscoverableType":1.0)"),
        changeToken(discoveryGood,R"("NameHashes":["218a42c8"])",R"("NameHashes":["218a42c8"],"$0x872289a1":["218a42c8"])")}){
        try{liteio::Progress p;p.parse(bad);return 266;}catch(liteio::Invalid&){}
    }
    // Actual same-save exact FOUND BoolData for six bottle-note models.
    // No generic collection hash, visit, ownerless, aggregate or live claim.
    size_t bottleCount=0;
    for(const auto& row:completionLinks){
        if(row.kind!="bottle")continue;
        ++bottleCount;
        const auto h=row.hashes.front();
        auto bottleSave=[&](const std::string& baseHash,const std::string& owner,const std::string& qual,
                            const std::string& group,const std::string& values,bool dup=false){
            const auto idx=dup?"[0,0]":"[0]";
            const std::string raw="{\"$0x7a47cb05\":{\"$0x0635cbd9\":{\"$0x50983a95\":["+signedString(baseHash)+
                "],\"$0x592f1d24\":["+signedString(qual)+"],\"$0xe93457ea\":["+signedString(owner)+"],\""+group+
                "\":{\"$0x92f37a48\":"+idx+",\"$0x4d20ff5b\":"+idx+",\"$0x46be9d78\":"+idx+
                ",\"$0x450ce2f0\":["+values+"]}}}}";
            try{liteio::Progress p;p.parse(indexedOne(0x0635cbd9,raw));return Resolve(p);}
            catch(liteio::Invalid&){return Keys{};}catch(winrt::hresult_error&){return Keys{};}
        };
        if(!bottleSave("66593d26","5b5eeffe",h,"$0x77096582","true").count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x77096582","false").count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x77096582","true,false",true).count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x77096582","true,true",true).count(row.id)||
           bottleSave("66593d26","12345678",h,"$0x77096582","true").count(row.id)||
           bottleSave("66593d26","5b5eeffe","ffffffff","$0x77096582","true").count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x21b27639","true").count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x456ae73c","1").count(row.id)||
           bottleSave("66593d26","5b5eeffe",h,"$0x77096582","1").count(row.id)||
           bottleSave("66593d27","5b5eeffe",h,"$0x77096582","true").count(row.id)||
           exactTable(h,"5",true).count(row.id)||
           !wire(h,"bottles","runtime_hook","0x518C0B70EE4A192D").empty()||
           !wire(h,"collectibles","collectible_pickup","0xB2C37E9607C2C225").empty())return 267;
    }
    if(bottleCount!=6)return 268;
    // Quest-completion diagnostic does not establish any physical effigy.
    // Stable manual marks remain possible; neither saved nor wire aggregates
    // are acquisition evidence for an individual site.
    liteio::Progress effigyTask;
    effigyTask.script("5299e475",liteio::JsonObject::Parse(LR"({"$0x7ed0c5af":[{"$0xea0ddfb4":{"$data":"0xcb69e1a3"},"$0x56a4ee91":2}]})"));
    if(!effigyTask.effigies||effigyPins.size()!=9||!Resolve(effigyTask).empty())return 286;
    if(!wire("cb69e1a3","collectibles","runtime_hook","0xB2C37E9607C2C225").empty())return 287;
    // Existing manual override and rejection survive exact autotracking.
    NativeOverlayHost typedManual;typedManual.rootDir_=root;
    if(!typedManual.ReadLite(scratch+L".typed-manual"))return 157;
    typedManual.SetFound(coll.id,false);
    typedManual.ApplyBurst(live(coll,"collectibles","collectible_pickup","0xB2C37E9607C2C225"));
    if(typedManual.found.count(coll.id)||!typedManual.rejected.count(coll.id))return 158;
    typedManual.SetFound(coll.id,true);
    NativeOverlayHost typedReload;typedReload.rootDir_=root;
    if(!typedReload.ReadLite(typedManual.profile)||!typedReload.found.count(coll.id)||typedReload.rejected.count(coll.id))return 159;
    DeleteFileW(typedManual.profile.c_str());
    // Each range's explicit owner + all its actual medal-tier qualifiers are
    // necessary; no merge across incomplete snapshots or across courses.
    size_t testedRanges=0,testedTiers=0;
    for(const auto& row:completionLinks){
        if(row.kind!="shootingRange")continue;
        ++testedRanges;testedTiers+=row.hashes.size();
        const auto makeRangeStats=[&](std::string owner,std::string val,const std::string& group,
            int missing=-1,int duplicate=-1,int invalid=-1,std::string invalidVal="0"){
            std::string q="[",ids="[",qs="[",who="[",values="[";
            size_t n=0;
            auto add=[&](size_t i,std::string v){
                if(n++){ids+=',';qs+=',';who+=',';values+=',';}
                ids+='0';qs+=std::to_string(i);who+='0';values+=v;
            };
            for(size_t i=0;i<row.hashes.size();i++){
                if(i)q+=',';
                q+="\""+row.hashes[i]+"\"";
                if(int(i)==missing)continue;
                add(i,int(i)==invalid?invalidVal:val);
                if(int(i)==duplicate)add(i,val);
            }
            return winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(
                "{\"$0x50983a95\":[\"88b7a27f\"],\"$0x592f1d24\":"+q+"],\"$0xe93457ea\":[\""+owner+
                "\"],\""+group+"\":{\"$0x92f37a48\":"+ids+"],\"$0x4d20ff5b\":"+qs+"],\"$0x46be9d78\":"+who+
                "],\"$0x450ce2f0\":"+values+"]}}"));
        };
        auto credited=[&](const auto& doc){
            liteio::Progress snapshot;snapshot.readStats(doc);
            const auto result=Resolve(snapshot);
            return result.count(row.id)!=0;
        };
        for(const std::string val:{"2","3","4"})if(!credited(makeRangeStats(row.owner,val,"$0x456ae73c")))return 178;
        for(int i=0;i<int(row.hashes.size());i++){
            if(credited(makeRangeStats(row.owner,"3","$0x456ae73c",i))||
               credited(makeRangeStats(row.owner,"3","$0x456ae73c",-1,i)))return 179;
            for(const std::string bad:{"0","1","5","2.5","true","null","\"3\""})
                if(credited(makeRangeStats(row.owner,"3","$0x456ae73c",-1,-1,i,bad)))return 180;
        }
        if(credited(makeRangeStats("5b5eeffe","3","$0x456ae73c"))||
           credited(makeRangeStats("00000001","3","$0x456ae73c"))||
           credited(makeRangeStats(row.owner,"3","$0x085ee24c")))return 181;
        if(live(row,"shootingRanges","runtime_hook","0x37FD10C1898043D5").count(row.id)||
           live(row,"collectibles","runtime_hook","0xB2C37E9607C2C225").count(row.id))return 182;
        liteio::Progress mixed;
        for(const auto& h:row.hashes)mixed.raceTrials.insert(h);
        mixed.locations.insert(row.id);mixed.locations.insert("1xvx5md");
        if(Resolve(mixed).count(row.id)||Resolve(mixed).count("1xvx5md"))return 183;
    }
    if(testedRanges!=12||testedTiers!=42)return 184;
    // Manual-only random encounters: exactly three states, isolated per
    // profile and keyed to the current physical pin. Old true/false marks
    // are still completed/not found; partial marks never inflate found counts.
    NativeOverlayHost events;events.rootDir_=root;
    if(!events.ReadLite(scratch+L".events")||events.encounterIds.size()!=1219)return 161;
    const auto lookupEncounter=[](const NativeOverlayHost& host,const std::string& id){
        const auto& pins=*host.pinsSnapshot_;
        const auto it=std::find_if(pins.begin(),pins.end(),[&](const auto& p){return p.id==id;});
        return it==pins.end()?OverlayPin{}:*it;
    };
    const std::string eventId="random-event-001", neighborId="random-event-002";
    auto stage=[&](const NativeOverlayHost& host,const std::string& key,int expected){
        const auto p=lookupEncounter(host,key);
        return p.cat=="encounters"&&p.encounterStatus==expected&&p.found==(expected==2)&&
            bool(host.found.count(key))==(expected==2)&&bool(host.encounterStarted.count(key))==(expected==1);
    };
    if(!stage(events,eventId,0)||!stage(events,neighborId,0))return 162;
    events.SetFound(eventId,true);events.SetFound(neighborId,false); // legacy bool interface/profile
    NativeOverlayHost migrated;migrated.rootDir_=root;
    if(!migrated.ReadLite(events.profile)||!stage(migrated,eventId,2)||!stage(migrated,neighborId,0))return 163;
    events.CycleMark(eventId);
    if(!stage(events,eventId,0))return 164;
    events.CycleMark(eventId);
    if(!stage(events,eventId,1)||!events.rejected.count(eventId)||!stage(events,neighborId,0))return 165;
    auto visible=events.state_;
    visible.activeCategories.insert("encounters");visible.hideFound=true;
    if(!MatchesOverlayFilters(lookupEncounter(events,eventId),visible))return 166;
    const auto partialRevision=events.revision.load();
    events.SetEncounterState(eventId,-1);events.SetEncounterState(eventId,3);
    events.SetEncounterState("missing-id",1);events.SetEncounterState(coll.id,1);
    if(events.revision.load()!=partialRevision||!stage(events,eventId,1))return 167;
    NativeOverlayHost partialEvent;partialEvent.rootDir_=root;
    if(!partialEvent.ReadLite(events.profile)||!stage(partialEvent,eventId,1)||!partialEvent.watchSource.empty())return 168;
    events.RememberWatch(scratch+L" another folder");
    NativeOverlayHost withFolder;withFolder.rootDir_=root;
    if(!withFolder.ReadLite(events.profile)||!stage(withFolder,eventId,1)||withFolder.watchSource!=scratch+L" another folder")return 169;
    // Neither raw encounter UDP, a category counter, nor a literal ID from
    // an imported save may alter any of the three states.
    events.Receive(R"({"type":"progress_update","category":"encounters","source":"random_event","item_hash":"0x0000000087726183","collected":true})");
    events.Receive(R"({"type":"encounter_status_update","id":"random-event-002","encounterStatus":2})");
    events.Receive(R"({"type":"live_action_pickup","action":"category_counter","subcats":["encounters"],"x":1,"y":1,"z":1,"model":1})");
    liteio::Progress ambiguous;ambiguous.locations.insert(eventId);ambiguous.locations.insert(neighborId);
    const auto ambiguousIds=events.Resolve(ambiguous);
    if(ambiguousIds.count(eventId)||ambiguousIds.count(neighborId))return 170;
    events.ApplyBurst(Keys{eventId,neighborId});
    if(!stage(events,eventId,1)||!stage(events,neighborId,0))return 171;
    events.CycleMark(eventId);
    if(!stage(events,eventId,2)||events.found.size()!=1||MatchesOverlayFilters(lookupEncounter(events,eventId),visible))return 172;
    NativeOverlayHost completed;completed.rootDir_=root;
    if(!completed.ReadLite(events.profile)||!stage(completed,eventId,2))return 173;
    events.CycleMark(eventId);
    if(!stage(events,eventId,0)||!events.found.empty())return 174;
    // Exercise the same drawer dispatch used by a mouse/gamepad action.
    const auto eventIndex=std::find_if(events.pinsSnapshot_->begin(),events.pinsSnapshot_->end(),
        [&](const auto& p){return p.id==eventId;})-events.pinsSnapshot_->begin();
    events.detail=int(std::find(events.cats.begin(),events.cats.end(),"encounters")-events.cats.begin());
    events.TriggerDrawerAction(1001+int(eventIndex)*2);
    if(!stage(events,eventId,1))return 175;
    NativeOverlayHost otherProfile;otherProfile.rootDir_=root;
    if(!otherProfile.ReadLite(scratch+L".events-other")||!stage(otherProfile,eventId,0))return 176;
    // Lite's explicit reset/new playthrough is a new profile file. Ordinary
    // save-slot import remains cumulative but can't credit encounters.
    DeleteFileW(events.profile.c_str());
    NativeOverlayHost fresh;fresh.rootDir_=root;
    if(!fresh.ReadLite(events.profile)||!stage(fresh,eventId,0)||!stage(fresh,neighborId,0))return 177;
    // Confirmed alternatives of one nonrepeatable event share a single state
    // and count once, not four separate completions. A legacy mixed profile
    // is merged only using explicit stable member IDs, never matching names.
    const std::string logicalId="no-paws-clause";
    const std::vector<std::string> logicalPins{"random-event-065","random-event-336","random-event-357","random-event-360"};
    const std::string independentA="random-event-106",independentB="random-event-869";
    NativeOverlayHost oldGroup;oldGroup.rootDir_=root;
    if(!oldGroup.ReadLite(scratch+L".old-group")||oldGroup.encounterGroups.size()!=1||
        oldGroup.encounterGroups.at(logicalId).size()!=4||oldGroup.LogicalTotal()!=count-3)return 191;
    {
        std::unique_lock<std::mutex> lock(oldGroup.mu_);
        oldGroup.found.insert(logicalPins[0]); // v1 completed one launch point
        oldGroup.found.insert("legacy-removed-pin"); // retained but not counted
        oldGroup.rejected.insert(logicalPins[1]);
        oldGroup.encounterStarted.insert(logicalPins[1]); // old started another
        oldGroup.Persist(lock);
    }
    NativeOverlayHost group;group.rootDir_=root;
    if(!group.ReadLite(oldGroup.profile))return 192;
    auto allStage=[&](const NativeOverlayHost& host,int expected){
        return std::all_of(logicalPins.begin(),logicalPins.end(),[&](const auto& id){
            const auto p=lookupEncounter(host,id);
            return p.encounterGroupId==logicalId&&p.encounterGroupSize==4&&stage(host,id,expected);
        });
    };
    if(!allStage(group,2)||group.LogicalFound()!=1||group.found.size()!=5||
        !stage(group,"random-event-337",0)||!stage(group,"random-event-1119",0))return 193;
    OverlayProgressCounter encounterCount;
    for(const auto& p:*group.pinsSnapshot_)if(IsRandomEncounter(p))encounterCount.add(p);
    if(encounterCount.total()!=1216||encounterCount.found()!=1)return 194;
    group.CycleMark(logicalPins[2]);
    if(!allStage(group,0)||group.LogicalFound()!=0)return 195;
    group.CycleMark(logicalPins[3]);
    if(!allStage(group,1)||group.LogicalFound()!=0)return 196;
    group.CycleMark(logicalPins[0]);
    if(!allStage(group,2)||group.LogicalFound()!=1)return 197;
    for(const auto& id:logicalPins){
        if(MatchesOverlayFilters(lookupEncounter(group,id),visible))return 198;
    }
    group.SetEncounterState(independentA,2);
    if(!stage(group,independentA,2)||!stage(group,independentB,0)||group.LogicalFound()!=2)return 199;
    NativeOverlayHost groupReload;groupReload.rootDir_=root;
    if(!groupReload.ReadLite(oldGroup.profile)||!allStage(groupReload,2)||groupReload.LogicalFound()!=2||
       !groupReload.found.count("legacy-removed-pin"))return 200;
    group.Query(L"No Paws Clause");
    if(group.VisibleSites().size()!=4)return 201;
    DeleteFileW(oldGroup.profile.c_str());

    // Exercise actual indexed JSAV -> parser -> Refresh -> profile; both
    // outcome sections must be unique and valid in that very same blob.
    const std::string unrelatedBlock=R"({"$0x7a47cb05":{"$0xe4fcc5fa":{"$0xbc515b02":{"$0x2c99b768":{"$data":[]},"$0xcab27d5f":{"$data":[]}}}}})";
    auto tagDoc=[](std::initializer_list<uint32_t> tags){
        std::string out=R"({"$0x7a47cb05":{"$0x8496351d":{"$0x87fcfc4b":[)";
        bool comma=false;
        for(auto tag:tags){if(comma)out+=',';comma=true;out+=R"({"$0x964561c1":{"$data":"0x)"+liteio::hex(tag)+R"("}})";}
        return out+"]}}}";
    };
    auto flowDoc=[](std::initializer_list<uint32_t> nodes){
        std::string out=R"({"$0x24d043f2":{"$0xd9851844":{"$0x45a134ec":{"$0xb1c573d9":{"$0xaabfe8db":[{"$0xe30a73b2":-1546873053}],"$0xe528edb8":[)";
        bool comma=false;
        for(auto node:nodes){
            if(comma)out+=',';
            comma=true;
            const auto value=node<=INT32_MAX?int64_t(node):int64_t(node)-(1LL<<32);
            out+=R"({"$0xe30a73b2":)"+std::to_string(value)+"}";
        }
        return out+"]}}}}}";
    };
    using Section=std::pair<uint32_t,std::string>;
    auto evidenceBlob=[&](std::vector<Section> sections){
        sections.emplace_back(0xe4fcc5fa,unrelatedBlock);
        std::vector<uint32_t> table{0x5641534a,1,uint32_t(sections.size()),0};
        size_t off=16+20*sections.size();
        for(const auto& [id,data]:sections){
            table.insert(table.end(),{id,0,0,uint32_t(off),uint32_t(data.size())});
            off+=data.size();
        }
        std::string bytes(reinterpret_cast<const char*>(table.data()),table.size()*sizeof(uint32_t));
        for(const auto& [id,data]:sections){(void)id;bytes+=data;}
        return bytes;
    };
    constexpr uint32_t tagsSection=0x8496351d,flowSection=0xd9851844,rescue=0x0308b043,
        armed=0x289f15b1,over=0x7393ef18,success=0xd263d73e,failedOne=0xed699cde,failedTwo=0x5b2a230b;
    auto proof=[&](std::initializer_list<uint32_t> tags,std::initializer_list<uint32_t> nodes){
        return evidenceBlob({{tagsSection,tagDoc(tags)},{flowSection,flowDoc(nodes)}});
    };
    auto getStage=[&](const std::string& bytes){
        liteio::Progress p;p.parse(bytes);
        auto it=p.encounterStatuses.find(logicalId);
        return it==p.encounterStatuses.end()?0:it->second;
    };
    const auto rescuedSave=proof({rescue},{over,success});
    const auto failedSave=proof({armed},{over,failedOne});
    if(getStage(rescuedSave)!=2||getStage(proof({rescue,armed},{over,success}))!=2||
       getStage(failedSave)!=1||getStage(proof({},{over,failedTwo}))!=1)return 202;
    for(const auto& unknown:{proof({armed},{}),proof({rescue},{over}),proof({},{over,success}),
         proof({rescue},{success}),proof({armed},{failedOne}),proof({armed},{over,failedOne,failedTwo}),
         proof({rescue},{over,success,failedOne}),proof({rescue},{over,failedTwo}),
         proof({},{over,success,failedOne}),proof({armed,armed},{over,failedOne}),
         proof({rescue},{over,success,success}),
         evidenceBlob({{tagsSection,tagDoc({rescue})}}),
         evidenceBlob({{flowSection,flowDoc({over,success})}}),
         evidenceBlob({{tagsSection,tagDoc({rescue})},{tagsSection,tagDoc({rescue})},{flowSection,flowDoc({over,success})}}),
         evidenceBlob({{tagsSection,tagDoc({rescue})},{flowSection,flowDoc({over,success})},{flowSection,flowDoc({over,success})}})})
        if(getStage(unknown)!=0)return 203;
    const auto replaceOnce=[](std::string value,const std::string& key,const std::string& replacement){
        const auto i=value.find(key);if(i==std::string::npos)throw liteio::Invalid{};
        value.replace(i,key.size(),replacement);return value;
    };
    const std::string expectedTag=R"({"$data":"0x0308b043"})",successSigned=std::to_string(int64_t(success)-(1LL<<32));
    const auto tagData=tagDoc({rescue}),flowData=flowDoc({over,success});
    auto mutated=[&](const std::string& tags,const std::string& nodes){
        return getStage(evidenceBlob({{tagsSection,tags},{flowSection,nodes}}));
    };
    if(mutated(replaceOnce(tagData,expectedTag,std::to_string(rescue)),flowData)!=2)return 204;
    for(const std::string value:{"true","50901059.0","\"0x0308b043\"",R"({"$data":"0x10308b043"})",
        R"({"$data":"0x308b043"})",R"({"$data":"0x0308b043","other":1})","NaN","4345868355"})
        if(mutated(replaceOnce(tagData,expectedTag,value),flowData)!=0)return 205;
    for(const auto& value:std::vector<std::string>{"false",successSigned+".0",R"("0xd263d73e")",std::to_string(success),"NaN"})
        if(mutated(tagData,replaceOnce(flowData,successSigned,value))!=0)return 206;
    if(mutated(replaceOnce(tagData,R"("$0x964561c1":)",R"("$0x964561c1":0,"$0x964561c1":)"),flowData)!=0||
       mutated(tagData,replaceOnce(flowData,R"("$0x24d043f2":)",R"("$0x24d043f2":0,"$0x24d043f2":)"))!=0)return 207;
    // Plain dump fallback, unrelated UDP, and direct old pin IDs must not
    // invent a logical event success.
    if(getStage(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":[],"stateFlags":[]}}},{"Name":"8496351d","Data":{"$0x87fcfc4b":[{"$0x964561c1":{"$data":"0x0308b043"}}]}}]})")!=0)return 208;
    NativeOverlayHost autoGroup;autoGroup.rootDir_=root;
    if(!autoGroup.ReadLite(scratch+L".auto-group"))return 209;
    autoGroup.ApplyBurst(Keys{logicalPins[0],logicalPins[1]},{{"unverified",2},{logicalId,3}});
    if(!allStage(autoGroup,0))return 210;
    const auto outcomeFile=scratch+L".encounter.jsav";
    auto writeOutcome=[&](const std::string& bytes){std::ofstream out(outcomeFile,std::ios::binary|std::ios::trunc);out.write(bytes.data(),bytes.size());};
    FileRevision eventRevision;
    writeOutcome(failedSave);
    if(!autoGroup.Refresh(outcomeFile,eventRevision)||!allStage(autoGroup,1)||autoGroup.LogicalFound()!=0||
       std::any_of(logicalPins.begin(),logicalPins.end(),[&](const auto& id){return autoGroup.rejected.count(id)!=0;}))return 211;
    NativeOverlayHost autoReload;autoReload.rootDir_=root;
    if(!autoReload.ReadLite(autoGroup.profile)||!allStage(autoReload,1)||
       std::any_of(logicalPins.begin(),logicalPins.end(),[&](const auto& id){return autoReload.rejected.count(id)!=0;}))return 212;
    writeOutcome(proof({armed},{}));
    eventRevision={};
    if(!autoReload.Refresh(outcomeFile,eventRevision)||!allStage(autoReload,1))return 213;
    writeOutcome(rescuedSave);
    if(!autoReload.Refresh(outcomeFile,eventRevision)||!allStage(autoReload,2)||autoReload.LogicalFound()!=1)return 214;
    writeOutcome(failedSave);
    if(!autoReload.Refresh(outcomeFile,eventRevision)||!allStage(autoReload,2))return 215;
    autoReload.SetEncounterState(logicalPins[1],1);
    writeOutcome(rescuedSave);
    if(!autoReload.Refresh(outcomeFile,eventRevision)||!allStage(autoReload,1)||autoReload.LogicalFound()!=0)return 216;
    autoReload.SetEncounterState(logicalPins[2],0);
    eventRevision={};
    if(!autoReload.Refresh(outcomeFile,eventRevision)||!allStage(autoReload,0))return 217;
    DeleteFileW(outcomeFile.c_str());DeleteFileW(autoGroup.profile.c_str());
    liteio::Progress direct;
    direct.parse(R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":["87726183","00000001"],"stateFlags":[5,0]}}}]})");
    if(Resolve(direct)!=Keys{"hidden-package-063"})return 62;
    std::string section=nativeTables({{"87726183","5","0"},{"00000002","1","0"},{"00000003","7","0"}},{});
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
    packed.push_back('\xf0');
    // Extended LZ4 literal length for a complete native fixture.
    size_t literal=blob.size()-15;
    while(literal>=255){packed.push_back('\xff');literal-=255;}
    packed.push_back(char(literal));packed+=blob;
    setWord(24,uint32_t(packed.size()));
    liteio::Progress uncompressed;uncompressed.parse(packed);
    if(uncompressed.items!=indexed.items)return 77;
    setWord(16,128);
    try{liteio::Progress encrypted;encrypted.parse(packed);return 78;}catch(liteio::Invalid&){}
    const bool previousLanguage=IsRussian();
    isRu_.store(true);
    if(std::wstring(LegacyHoopTitle())!=L"Старые отметки колец")return 346;
    isRu_.store(false);
    if(std::wstring(LegacyHoopTitle())!=L"Legacy hoop marks")return 347;
    isRu_.store(previousLanguage);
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
    const std::string pickup=R"({"type":"progress_update","category":"collectibles","source":"collectible_pickup","native_id":"0xB2C37E9607C2C225","collected":true,"item_hash":"0x0000000087726183"})";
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
    FileRevision applied;
    NativeOverlayHost synced;synced.rootDir_=root;
    if(!synced.ReadLite(scratch+L".watch")||!synced.Refresh(sample,applied)||!synced.found.count(id))return 69;
    if(!synced.Refresh(sample,applied)||synced.revision!=1)return 70;
    synced.SetFound(id,false);
    applied={};
    if(!synced.Refresh(sample,applied)||synced.found.count(id))return 71;
    {std::ofstream out(sample,std::ios::binary);
     out<<R"({"CodeSaveBlocks":[{"Name":"dbf71c51","Data":{"DiscoverableMemoryData":[{"DiscoverableType":3,"NameHashes":["218a42c8"],"Flags":[1]}]}}]})";}
    synced.Watch(sample,{});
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
    // Conditional mission-stage GPS still uses only exact saved Standout identity.
    struct MissionControl {const char* id; const char* hash; const char* alias;};
    const MissionControl missionControls[]{
        {"standout-mission-002eb6cd","002eb6cd","d7c5bf8c"},
        {"standout-mission-0f7cea84","0f7cea84","c5541dcf"},
        {"standout-mission-99a7c190","99a7c190","4c7a1b5c"},
        {"standout-mission-e4071965","e4071965","711b5b31"}
    };
    for(const auto& mission:missionControls){
        const auto missionPin=std::find_if(pinsSnapshot_->begin(),pinsSnapshot_->end(),[&](const auto& p){return p.id==mission.id;});
        if(missionPin==pinsSnapshot_->end()||missionPin->gameHash!=mission.hash||missionPin->cat!="standouts"||
           !missionPin->nameW.starts_with(L"Mission only: ")||!notes.count(mission.id)||!notesRu.count(mission.id))return 321;
        if(!Match(Keys{"standouts"},missionPin->wx,missionPin->wy,missionPin->wz,0,"object_looted",12).empty())return 322;
        for(const std::string h:{mission.hash,mission.alias}){
            Keys liveMission;
            Receive("{\"type\":\"progress_update\",\"category\":\"vehicles\",\"source\":\"runtime_hook\",\"item_hash\":\""+h+"\"}",&liveMission);
            if(!liveMission.empty())return 323;
            liteio::Progress savedMission;
            savedMission.parse("{\"CodeSaveBlocks\":[{\"Name\":\"dbf71c51\",\"Data\":{\"DiscoverableMemoryData\":[{\"DiscoverableType\":3,\"NameHashes\":[\""+h+"\"],\"Flags\":[1]}]}}]}");
            if(Resolve(savedMission)!=Keys{mission.id})return 324;
        }
    }

    synced.Receive(R"({"type":"progress_update","category":"weapons","source":"runtime_hook","item_hash":"0x2c65966e"})");
    if(!synced.found.empty())return 75;
    synced.Receive(R"({"type":"live_action_pickup","action":"object_looted","subcats":["scoops"],"x":-3484.202,"y":7552.329,"z":73.144,"model":1974610032})");
    if(synced.found!=Keys{"6d086w"})return 76;
    DeleteFileW(synced.profile.c_str());
    // A real sharing lock blocks atomic replacement. Once it is released,
    // the idle receiver must retry the latest profile, including rejected IDs.
    NativeOverlayHost durable;durable.rootDir_=root;
    if(!durable.ReadLite(scratch+L".durable"))return 123;
    durable.SetFound(id,true);
    HANDLE profileLock=CreateFileW(durable.profile.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(profileLock==INVALID_HANDLE_VALUE)return 124;
    durable.SetFound(id,false);
    const bool writeFailed=durable.failed.load();
    CloseHandle(profileLock);
    if(!writeFailed||durable.found.count(id)||!durable.rejected.count(id))return 125;
    if(!durable.Bind(0))return 126;
    durable.running_=true;durable.StartReceiver();
    for(int attempt=0;attempt<220&&durable.failed.load();++attempt)Sleep(10);
    durable.running_=false;durable.receiver.join();closesocket(durable.sock);
    NativeOverlayHost persisted;persisted.rootDir_=root;
    const bool recovered=!durable.failed.load()&&persisted.ReadLite(durable.profile)&&!persisted.found.count(id)&&persisted.rejected.count(id);
    DeleteFileW(durable.profile.c_str());
    if(!recovered)return 127;
    persisted.Receive(pickup);
    if(persisted.found.count(id))return 128;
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
    const auto sampleTime=TelemetryUtcMs();
    const auto positionPacket=[&](int coord,uint64_t ts,int seq,char sender='a'){
        return std::string(R"({"type":"telemetry","pos":{"x":)")+std::to_string(coord)+
            R"(,"y":40,"z":5},"map_open":true,"runtime_profile":"lmb_native","runtime_capabilities":1,"sender_id":")"+
            std::string(32,sender)+R"(","sender_seq":)"+std::to_string(seq)+R"(,"ts":)"+std::to_string(ts)+"}";
    };
    Receive(R"({"type":"telemetry","pos":{"x":30,"y":40,"z":5},"map_open":true,"runtime_profile":"lmb_native","runtime_capabilities":1})");
    Receive(positionPacket(15,sampleTime-60000,1));
    Receive(positionPacket(15,sampleTime+60000,1));
    Receive(positionPacket(15,sampleTime,0));
    Receive(positionPacket(15,sampleTime,1,'z'));
    if(positionTick_ || !PositionStatus().empty())return 350;
    Receive(positionPacket(30,sampleTime,2));
    Receive(positionPacket(40,sampleTime,2));
    Receive(positionPacket(41,sampleTime,1));
    Receive(positionPacket(42,sampleTime-1,3));
    Receive(positionPacket(43,sampleTime,3,'b'));
    Receive(R"({"type":"telemetry","pos":{"x":44,"y":40,"z":5},"runtime_profile":"other","runtime_capabilities":1})");
    if(PositionStatus().find(L"X 30.0")==std::wstring::npos || state_.gameMapOpen)return 237;
    // A previous plugin can have an outstanding acquisition or map packet
    // when the position-only adapter starts. Neither grants capabilities.
    if(!wire("2c65966e","weapons","weapon_owned","0x0368842118780FA2").empty())return 340;
    Receive(R"({"type":"telemetry","pos":{"x":14,"y":12},"map_open":true})");
    if(state_.gameMapOpen || state_.playerX!=30 || PositionStatus().empty())return 341;
    positionTick_-=3001;
    if(!PositionStatus().empty())return 238;
    Receive(positionPacket(50,sampleTime,2));
    if(!PositionStatus().empty() || state_.playerX!=30)return 351;
    if(!wire("2c65966e","weapons","weapon_owned","0x0368842118780FA2").empty())return 343;
    Receive(R"({"type":"telemetry","pos":{"x":23.25,"y":-15.5},"map_open":true})");
    if(!PositionStatus().empty())return 239;
    if(!wire("2c65966e","weapons","weapon_owned","0x0368842118780FA2").count("unique-weapon-074"))return 342;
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
            const auto temp=std::find_if(buttons.begin(),buttons.end(),[](auto& b){return b.action==kPausePinsAction;});
            if(temp==buttons.end())return 250;
            drawerOpen_=state_.isNativeMode=state_.shmMapActive=true;
            state_.pausePins.observe(true,42,true);
            drawerButtons_=buttons;
            const auto preset=state_.preset;
            const bool previousHideFound=state_.hideFound, minimap=state_.showMinimapIcons;
            HandleDrawerClick(temp->rect.X+5,temp->rect.Y+5);
            if(!state_.pausePins.hidden || state_.preset!=preset || state_.hideFound!=previousHideFound ||
               state_.showMinimapIcons!=minimap)return 251;
            DispatchDrawerAction(temp->action);
            if(state_.pausePins.hidden)return 252;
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
    if(image.Save(L"lite-preview.png",&png,nullptr)!=Gdiplus::Ok)return 30;
    Gdiplus::Bitmap eventsImage(784,596,PixelFormat32bppARGB);
    {
        Gdiplus::Graphics g(&eventsImage);
        g.Clear(Gdiplus::Color(255,60,47,72));
        TriggerDrawerAction(70);
        auto it=std::find(cats.begin(),cats.end(),"encounters");
        if(it==cats.end())return 185;
        TriggerDrawerAction(500+int(it-cats.begin()));
        const auto rows=VisibleSites();
        if(rows.size()<3)return 186;
        for(int i=0;i<3;i++)SetEncounterState((*pinsSnapshot_)[rows[i]].id,i);
        for(int i=0;i<2;i++){
            state_.lang=i==0?"ru":"en";
            g.ResetTransform();
            g.TranslateTransform(392.f*i,14.f);
            std::vector<ButtonRect> buttons;
            PaintLite(g,1,true,-1,buttons);
            for(size_t j=0;j<buttons.size();j++)
                for(size_t k=0;k<j;k++)
                    if(buttons[j].rect.IntersectsWith(buttons[k].rect)||buttons[j].action==buttons[k].action)return 187;
        }
    }
    if(eventsImage.Save(L"lite-encounter-preview.png",&png,nullptr)!=Gdiplus::Ok)return 188;
    Gdiplus::Bitmap groupedImage(784,596,PixelFormat32bppARGB);
    {
        Gdiplus::Graphics g(&groupedImage);
        g.Clear(Gdiplus::Color(255,60,47,72));
        Query(L"No Paws Clause");
        const auto rows=VisibleSites();
        if(rows.size()!=4)return 218;
        SetEncounterState((*pinsSnapshot_)[rows.front()].id,1);
        for(int i=0;i<2;i++){
            state_.lang=i==0?"ru":"en";
            g.ResetTransform();g.TranslateTransform(392.f*i,14.f);
            std::vector<ButtonRect> buttons;
            PaintLite(g,1,true,-1,buttons);
            for(size_t j=0;j<buttons.size();j++)
                for(size_t k=0;k<j;k++)
                    if(buttons[j].rect.IntersectsWith(buttons[k].rect)||buttons[j].action==buttons[k].action)return 219;
        }
    }
    return groupedImage.Save(L"lite-grouped-encounter-preview.png",&png,nullptr)==Gdiplus::Ok?0:220;
}
private:
#endif
