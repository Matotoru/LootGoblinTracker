#include "match.inl"
#include "watch.inl"
std::unordered_map<std::string,std::wstring> notes;
std::unordered_map<std::string,std::string> aliases;
std::unordered_map<std::string,std::vector<std::string>> grouped;
std::unordered_map<std::string,std::wstring> notesRu;
std::unordered_map<std::string,std::vector<std::string>> saveGroups;
std::unordered_map<std::string,std::string> genericDomains;
std::unordered_map<std::string,std::string> scorePin;
Keys stuntKeys,muralPins,effigyPins,reviewedPins;
struct CompletionLink{std::string id,kind,owner,category;bool title=false;std::vector<std::string> hashes;
    std::string pool,contentId,resultKey,fallbackQualifier;bool requiresLongLoopWin=false,requiresBasicLoopWin=false;};
std::vector<CompletionLink> completionLinks;
std::unordered_map<std::string,std::vector<size_t>> completionByHash;
static bool ExactHash(const std::string& h){
    return h.size()==8&&h!="00000000"&&h.find_first_not_of("0123456789abcdef")==std::string::npos;
}
static bool ReviewedCategory(const std::string& kind,const std::string& cat){
    if(kind=="collection"){
        static const Keys cats{"reading","murals","playlists","book-swaps","street-art","tattoo-magazines","style-magazines","sculptures","landmarks","curiosities","billboards","no-flusher","underwater","doubloons","watches","kenton","flamingos","meteorites"};
        return cats.count(cat)!=0||cat.rfind("cardset:",0)==0;
    }
    return (kind=="stunt"&&(cat=="base-jumps"||cat=="stunt-jumps"||cat=="under-bridges"||cat=="knife-flights"))||(kind=="meditation"&&cat=="meditations")||
           (kind=="hoop"&&cat=="hoops")||(kind=="raceTrial"&&cat=="races")||(kind=="drone"&&cat=="drone-races")||
           (kind=="shootingRange"&&cat=="shooting-ranges")||(kind=="bottle"&&cat=="bottles")||(kind=="ordinaryRace"&&cat=="races");
}
static std::string WireHash(const std::string& input){
    auto h=NormalizePinMatchKey(input);
    if(h.size()==16&&h.substr(0,8)=="00000000")h=h.substr(8);
    return ExactHash(h)?h:std::string{};
}
static std::string WireNative(const std::string& input){return NormalizePinMatchKey(input);}
struct FamilyProof{const char* id;const char* category;const char* hash;const char* title;double x,y,z;bool automatic;};
static const std::unordered_map<std::string,const FamilyProof*>& FamilyProofIndex(){
    static constexpr FamilyProof literalRows[]={
#include "strict_family_proofs.inc"
    };
    static const auto index=[](){
        std::unordered_map<std::string,const FamilyProof*> out;
        out.reserve(std::size(literalRows));
        for(const auto& row:literalRows)out.emplace(row.id,&row);
        return out;
    }();
    return index;
}
void LoadReviewed(const liteio::JsonObject& obj,const std::vector<OverlayPin>& pins){
    using namespace liteio;
    completionLinks.clear();completionByHash.clear();reviewedPins.clear();scorePin.clear();
    auto data=obj.GetNamedObject(L"reviewedCompletion");
    std::unordered_map<std::string,const OverlayPin*> byId;
    for(const auto& p:pins)byId.emplace(p.id,&p);
    for(const auto& v:data.GetNamedArray(L"reserved")){
        auto id=winrt::to_string(v.GetString());
        check(byId.count(id)&&reviewedPins.insert(id).second);
    }
    Keys linked,linkedDroneSupplement,linkedFamilies;std::unordered_map<std::string,std::pair<std::string,bool>> claims;
    const auto& verifiedFamilies=FamilyProofIndex();
    static constexpr FamilyProof hoopRows[]={
#include "hoop_supplement_proofs.inc"
    };
    Keys linkedHoopSupplement;
    for(const auto& proof:hoopRows){
        check(byId.count(proof.id)&&reviewedPins.count(proof.id));
        const auto* pin=byId.at(proof.id);
        check(pin->cat=="hoops"&&pin->nameW==Utf8ToWide(proof.title)&&pin->gameHash.empty()&&
              std::abs(pin->wx-proof.x)<.01&&std::abs(pin->wy-proof.y)<.01&&std::abs(pin->wz-proof.z)<.01);
    }
    static const Keys strictCategories{"kenton","flamingos","meteorites","bottles","stunt-jumps","under-bridges","knife-flights"};
    const auto strictCategory=[&](const std::string& cat){return strictCategories.count(cat)||cat.rfind("cardset:",0)==0;};
    // Compiled proof guards the entire original hash-keyed category,
    // including the candidate-only IDs and their physical titles/positions.
    size_t familyCount=0,familyAutomatic=0;
    for(const auto& [id,proofPtr]:verifiedFamilies){
        const auto& proof=*proofPtr;
        check(byId.count(id)&&reviewedPins.count(id));
        const auto* pin=byId.at(id);
        check(pin->cat==proof.category&&pin->nameW==Utf8ToWide(proof.title)&&
            std::abs(pin->wx-proof.x)<.01&&std::abs(pin->wy-proof.y)<.01&&
            std::abs(pin->wz-proof.z)<.01&&pin->gameHash==(proof.automatic&&std::string_view(proof.category)!="bottles"&&
                std::string_view(proof.category)!="stunt-jumps"&&std::string_view(proof.category)!="under-bridges"&&std::string_view(proof.category)!="knife-flights"?proof.hash:""));
        familyAutomatic+=proof.automatic;
    }
    for(const auto& pin:pins)if(strictCategory(pin.cat)||verifiedFamilies.count(pin.id))++familyCount;
    check(familyCount==verifiedFamilies.size());
    static const std::unordered_map<std::string,std::pair<std::string,std::string>> verifiedDroneSupplement={
#include "drone_proofs.inc"
    };
    const auto& ordinaryProofs=OrdinaryRaceProofIndex();
    Keys linkedOrdinary;
    for(const auto& [id,p]:ordinaryProofs){
        check(byId.count(id)&&reviewedPins.count(id));
        const auto* pin=byId.at(id);
        check(pin->cat=="races"&&pin->gameHash.empty()&&pin->nameW==Utf8ToWide(p->title)&&
              std::abs(pin->wx-p->x)<.01&&std::abs(pin->wy-p->y)<.01);
    }
    check(!reviewedPins.empty()&&reviewedPins.size()<5000);
    for(const auto& v:data.GetNamedArray(L"links")){
        auto row=v.GetObject();
        CompletionLink link;
        link.id=winrt::to_string(row.GetNamedString(L"id"));
        link.kind=winrt::to_string(row.GetNamedString(L"kind"));
        link.category=winrt::to_string(row.GetNamedString(L"category"));
        link.title=winrt::to_string(row.GetNamedString(L"scope",L""))=="title";
        check(reviewedPins.count(link.id)&&linked.insert(link.id).second&&ReviewedCategory(link.kind,byId.at(link.id)->cat));
        const auto* pin=byId.at(link.id);
        if(link.kind=="ordinaryRace"){
            const auto proof=ordinaryProofs.find(link.id);
            check(proof!=ordinaryProofs.end()&&link.category=="races"&&!link.title&&
                !row.HasKey(L"hashes")&&!row.HasKey(L"owner")&&!row.HasKey(L"xyz"));
            const auto* p=proof->second;
            const auto xy=row.GetNamedArray(L"legacyXY");
            check(xy.Size()==2&&std::abs(xy.GetNumberAt(0)-p->x)<.01&&std::abs(xy.GetNumberAt(1)-p->y)<.01);
            if(*p->resultKey){
                check(!row.HasKey(L"pool")&&!row.HasKey(L"contentId"));
                link.resultKey=winrt::to_string(row.GetNamedString(L"resultKey"));
                check(link.resultKey==p->resultKey);
            }else{
                check(!row.HasKey(L"resultKey"));
                link.pool=winrt::to_string(row.GetNamedString(L"pool"));
                link.contentId=winrt::to_string(row.GetNamedString(L"contentId"));
                check(link.pool==p->pool&&link.contentId==p->contentId);
            }
            link.requiresLongLoopWin=p->longLoop;link.requiresBasicLoopWin=p->basicLoop;
            check(row.HasKey(L"requiredStat")==bool(p->longLoop||p->basicLoop));
            if(p->longLoop||p->basicLoop){
                const auto stat=row.GetNamedObject(L"requiredStat");
                check(stat.Size()==4&&stat.GetNamedString(L"base")==L"2984a514"&&
                      stat.GetNamedString(L"qualifier")== (p->longLoop?L"aad55c3d":L"968b33a9")&&stat.GetNamedString(L"owner")==L"5b5eeffe"&&
                      stat.GetNamedString(L"type")==L"u32");
            }
            check(row.HasKey(L"fallbackStat")==bool(*p->fallbackQualifier));
            if(*p->fallbackQualifier){
                const auto stat=row.GetNamedObject(L"fallbackStat");
                check(stat.Size()==4&&stat.GetNamedString(L"base")==L"2984a514"&&
                      stat.GetNamedString(L"owner")==L"5b5eeffe"&&stat.GetNamedString(L"type")==L"u32");
                link.fallbackQualifier=winrt::to_string(stat.GetNamedString(L"qualifier"));
                check(link.fallbackQualifier==p->fallbackQualifier);
            }
            linkedOrdinary.insert(link.id);
            completionLinks.push_back(std::move(link));
            continue; // never insert a pool ContentId into the generic or live hash table
        }
        check(!ordinaryProofs.count(link.id));
        const auto xyz=row.GetNamedArray(L"xyz");
        check(link.category==pin->cat&&xyz.Size()==3&&
              std::abs(pin->wx-xyz.GetNumberAt(0))<.01&&std::abs(pin->wy-xyz.GetNumberAt(1))<.01&&std::abs(pin->wz-xyz.GetNumberAt(2))<.01);
        Keys unique;
        for(const auto& q:row.GetNamedArray(L"hashes")){
            auto h=winrt::to_string(q.GetString());
            check(ExactHash(h)&&unique.insert(h).second);link.hashes.push_back(h);
        }
        check(!link.hashes.empty()&&link.hashes.size()<=(link.kind=="shootingRange"?4u:link.kind=="meditation"?2u:1u));
        if(link.kind=="drone"){
            link.owner=winrt::to_string(row.GetNamedString(L"owner"));
            check(ExactHash(link.owner)&&
                 (link.hashes[0]=="1f0298ab"||link.hashes[0]=="89ecee7e"||link.hashes[0]=="739ec1e2"));
            const auto proof=verifiedDroneSupplement.find(link.id);
            if(proof!=verifiedDroneSupplement.end()){
                check(link.owner==proof->second.first&&link.hashes[0]==proof->second.second);
                linkedDroneSupplement.insert(link.id);
            }
        }
        if(link.kind=="shootingRange"){
            link.owner=winrt::to_string(row.GetNamedString(L"owner"));
            static const std::unordered_map<std::string,std::pair<std::string,Keys>> verifiedRanges={
#include "range_proofs.inc"
            };
            const auto proof=verifiedRanges.find(link.id);
            check(proof!=verifiedRanges.end()&&link.owner==proof->second.first&&unique==proof->second.second);
        }
        if(strictCategory(link.category)||verifiedFamilies.count(link.id)){
            const auto proof=verifiedFamilies.find(link.id);
            const bool card=link.category.rfind("cardset:",0)==0;
            const bool stunt=link.category=="stunt-jumps"||link.category=="under-bridges"||link.category=="knife-flights";
            check(link.kind==(link.category=="bottles"?"bottle":stunt?"stunt":"collection")&&link.title==(card||link.category=="watches")&&
                proof!=verifiedFamilies.end()&&proof->second->automatic&&link.category==proof->second->category&&
                link.hashes.size()==1&&link.hashes[0]==proof->second->hash);
            linkedFamilies.insert(link.id);
        }
        for(const auto& proof:hoopRows)if(link.id==proof.id){
            check(link.kind=="hoop"&&link.hashes.size()==1&&link.hashes[0]==proof.hash);
            linkedHoopSupplement.insert(link.id);
        }
        if(link.kind=="hoop")check(scorePin.emplace(link.hashes[0],link.id).second);
        for(const auto& h:link.hashes){
            const bool sharedTitle=link.kind=="collection"&&link.title;
            auto [claim,inserted]=claims.emplace(link.kind+":"+link.owner+":"+h,std::make_pair(link.category,sharedTitle));
            check(inserted||(sharedTitle&&claim->second.second&&claim->second.first==link.category));
            completionByHash[h].push_back(completionLinks.size());
        }
        completionLinks.push_back(std::move(link));
    }
    // Old pins.next.json with the prior 36-drone catalogue (or a replaced
    // pair of route qualifiers) must not undo the independently reviewed map.
    check(linkedDroneSupplement.size()==verifiedDroneSupplement.size()&&linkedFamilies.size()==familyAutomatic&&
        linkedHoopSupplement.size()==std::size(hoopRows)&&scorePin.size()==100&&linkedOrdinary.size()==ordinaryProofs.size());
}
Keys ReviewedLive(const liteio::JsonObject& msg,const std::string& h,const std::string& type)const{
    using namespace liteio;
    Keys hits;
    auto str=[&](const wchar_t* name){return winrt::to_string(msg.GetNamedString(name,L""));};
    if(msg.HasKey(L"collected")&&(msg.GetNamedValue(L"collected").ValueType()!=JsonValueType::Boolean||
       !msg.GetNamedBoolean(L"collected")))return hits;
    const auto native=WireNative(str(L"native_id"));
    if(type=="hoop_score_update"){
        if(native!="518c0b70ee4a192d"||WireHash(str(L"owner_hash"))!="5b5eeffe"||
           !msg.HasKey(L"scored")||msg.GetNamedValue(L"scored").ValueType()!=JsonValueType::Boolean||!msg.GetNamedBoolean(L"scored"))return hits;
        auto it=scorePin.find(WireHash(str(L"qualifier")));
        if(it!=scorePin.end())hits.insert(it->second);
        return hits;
    }
    auto it=completionByHash.find(h);
    if(it==completionByHash.end())return hits;
    const auto cat=str(L"category"),source=str(L"source");
    for(auto i:it->second){
        const auto& row=completionLinks[i];
        if(row.kind=="collection"&&cat=="collectibles"&&native=="b2c37e9607c2c225"&&
          (source=="runtime_hook"||source=="collectible_pickup"))hits.insert(row.id);
        else if(source=="runtime_hook"&&row.kind=="stunt"&&cat=="stunts"&&native=="37fd10c1898043d5"){
            const bool aerial=row.category=="knife-flights"||row.category=="under-bridges";
            auto state=msg.HasKey(L"completion_state")?msg.GetNamedValue(L"completion_state"):nullptr;
            if(!state){if(!aerial)hits.insert(row.id);}
            else if(state.ValueType()==JsonValueType::Number){
                const double n=state.GetNumber();
                if(n==1||(!aerial&&n==3))hits.insert(row.id);
            }
        }
        else if(source=="runtime_hook"&&(
          (row.kind=="raceTrial"&&cat=="raceTrials"&&native=="37fd10c1898043d5")||
          (row.kind=="meditation"&&row.hashes.size()==1&&cat=="meditations"&&native=="518c0b70ee4a192d")))hits.insert(row.id);
        // Composite meditation, drones and shooting-range tiers require one
        // save snapshot. Do not mix facts across live slot changes.
    }
    return hits;
}
std::wstring query;
struct TrustedEncounterMember{std::string id,name;double x,y,z;};
struct TrustedEncounterGroup{std::string name;std::vector<TrustedEncounterMember> members;};
void LoadEncounterGroups(const liteio::JsonObject& obj,std::vector<OverlayPin>& pins){
    using namespace liteio;
    static const std::unordered_map<std::string,TrustedEncounterGroup> trustedGroups={
#include "encounter_groups.inc"
    };
    encounterGroups.clear();
    std::unordered_map<std::string,size_t> byId;
    for(size_t i=0;i<pins.size();i++)check(byId.emplace(pins[i].id,i).second);
    Keys used;
    for(const auto& v:obj.GetNamedArray(L"reviewedEncounterGroups")){
        const auto row=v.GetObject();
        const auto id=winrt::to_string(row.GetNamedString(L"id"));
        const auto name=winrt::to_string(row.GetNamedString(L"name"));
        const auto proof=trustedGroups.find(id);
        const auto members=row.GetNamedArray(L"pins");
        check(proof!=trustedGroups.end()&&name==proof->second.name&&
            !row.GetNamedBoolean(L"repeatable")&&members.Size()==proof->second.members.size());
        check(encounterGroups.emplace(id,std::vector<size_t>{}).second);
        std::unordered_map<std::string,const TrustedEncounterMember*> expected;
        for(const auto& member:proof->second.members)check(expected.emplace(member.id,&member).second);
        for(const auto& member:members){
            const auto m=member.GetObject();
            const auto pinId=winrt::to_string(m.GetNamedString(L"id"));
            const auto xyz=m.GetNamedArray(L"xyz");
            const auto trusted=expected.find(pinId);
            check(trusted!=expected.end()&&byId.count(pinId)&&used.insert(pinId).second);
            const auto& point=*trusted->second;
            auto& pin=pins[byId.at(pinId)];
            check(IsRandomEncounter(pin)&&pin.nameW==Utf8ToWide(point.name)&&
                  winrt::to_string(m.GetNamedString(L"name"))==point.name&&xyz.Size()==3&&
                  std::abs(pin.wx-point.x)<.01&&std::abs(pin.wy-point.y)<.01&&std::abs(pin.wz-point.z)<.01&&
                  std::abs(xyz.GetNumberAt(0)-point.x)<.01&&std::abs(xyz.GetNumberAt(1)-point.y)<.01&&
                  std::abs(xyz.GetNumberAt(2)-point.z)<.01);
            pin.encounterGroupId=id;
            pin.encounterGroupNameW=Utf8ToWide(name);
            pin.encounterGroupSize=int(members.Size());
            encounterGroups.at(id).push_back(byId.at(pinId));
        }
    }
    check(encounterGroups.size()==trustedGroups.size());
}
bool LoadCatalog(std::vector<OverlayPin>& pins){
    using namespace liteio;
    const auto base=rootDir_+L"pins.json",next=rootDir_+L"pins.next.json";
    for(auto file:{next,base}){
        if(GetFileAttributesW(file.c_str())==INVALID_FILE_ATTRIBUTES)continue;
        try{
            auto data=read(file,16*1024*1024);
            auto obj=JsonObject::Parse(winrt::to_hstring(data));
            check(obj.GetNamedNumber(L"version")==3);
            auto entries=obj.GetNamedArray(L"pins");
            check(entries.Size()>=10000&&entries.Size()<24000);
            pins.reserve(entries.Size());
            for(auto const& entry:entries){
                auto row=entry.GetObject();
                auto& p=pins.emplace_back();
                p.id=winrt::to_string(row.GetNamedString(L"id"));
                p.gameHash=NormalizePinMatchKey(winrt::to_string(row.GetNamedString(L"gameHash")));
                p.catW=row.GetNamedString(L"c").c_str();
                p.cat=winrt::to_string(p.catW);
                p.iconKey=winrt::to_string(row.GetNamedString(L"ic"));
                p.nameW=row.GetNamedString(L"name").c_str();
                p.wx=row.GetNamedNumber(L"wx");p.wy=row.GetNamedNumber(L"wy");
                p.wz=row.GetNamedNumber(L"wz");p.gpsZ=row.GetNamedNumber(L"gpsZ");
            }
            Keys ids,categories;
            for(auto& p:pins){
                check(!p.id.empty()&&!p.cat.empty()&&p.id.find_first_of(" \r\n\t")==std::string::npos&&ids.insert(p.id).second);
                check(std::abs(p.wx)<32768&&std::abs(p.wy)<32768&&std::abs(p.wz)<32768&&std::abs(p.gpsZ)<32768);
                categories.insert(p.cat);
            }
            check(categories.size()<400);
            LoadReviewed(obj,pins);
            LoadEncounterGroups(obj,pins);
            for(auto const& v:obj.GetNamedArray(L"info")){
                auto pair=v.GetArray();
                if(pair.Size()>2)notesRu.emplace(winrt::to_string(pair.GetStringAt(0)),std::wstring(pair.GetStringAt(2)));
                notes.emplace(winrt::to_string(pair.GetStringAt(0)),std::wstring(pair.GetStringAt(1)));
            }
            for(auto const& v:obj.GetNamedObject(L"aliases"))
                aliases.emplace(winrt::to_string(v.Key()),winrt::to_string(v.Value().GetString()));
            for(auto const& v:obj.GetNamedArray(L"objects")){
                std::istringstream input(winrt::to_string(v.GetString()));Site site{};
                check(bool(input>>site.id>>site.model>>site.x>>site.y>>site.z)&&ids.count(site.id));
                sites.push_back(site);
            }
            for(auto const& v:obj.GetNamedArray(L"rules")){
                std::istringstream input(winrt::to_string(v.GetString()));Rule rule{};
                check(bool(input>>rule.id>>rule.cat>>rule.x>>rule.y>>rule.z>>rule.verified>>rule.model>>rule.needsId)&&ids.count(rule.id));
                rules.push_back(rule);
            }
            for(auto const& v:obj.GetNamedArray(L"stashModels")){
                const auto model=v.GetNumber();
                check(model>=0&&model<=UINT32_MAX);
                stashModels.insert(uint32_t(model));
            }
            for(auto const& v:obj.GetNamedArray(L"guarded")){
                std::istringstream input(winrt::to_string(v.GetString()));
                std::string id;bool strict;
                check(bool(input>>id>>strict));
                auto& allowed=guarded[id];
                if(strict)strictIds.insert(id);
                unsigned model;while(input>>model)allowed.insert(model);
            }
            for(auto const& v:obj.GetNamedArray(L"verified")){
                std::istringstream input(winrt::to_string(v.GetString()));
                Verified pos{};
                check(bool(input>>pos.id>>std::hex>>pos.model>>std::dec>>pos.x>>pos.y>>pos.z));
                verified.push_back(pos);
            }
            check(!sites.empty()&&!rules.empty());
            if(file==next)check(MoveFileExW(next.c_str(),base.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)!=0);
            return true;
        }catch(...){
            encounterGroups.clear();scorePin.clear();reviewedPins.clear();completionLinks.clear();completionByHash.clear();sites.clear();rules.clear();stashModels.clear();strictIds.clear();guarded.clear();verified.clear();aliases.clear();notes.clear();notesRu.clear();pins.clear();
            if(file==next&&trayHwnd_)MessageBoxW(nullptr,L"Invalid or locked pins.next.json. Keeping the current catalog.",L"LootGoblin Lite",MB_ICONWARNING);
        }
    }
    return false;
}
bool InView(const OverlayPin& p)const{
    if(detail==-2)return !query.empty()&&(StrStrIW(p.nameW.c_str(),query.c_str())!=nullptr||
        (IsLinkedEncounter(p)&&StrStrIW(EncounterDisplayName(p).c_str(),query.c_str())!=nullptr));
    return detail>=0&&size_t(detail)<cats.size()&&p.cat==cats[detail];
}
static bool ValidKeys(int a,int b,int c){
    auto ok=[](int k){return (k>=VK_F1&&k<=VK_F12)||(k>='A'&&k<='Z');};
    return ok(a)&&ok(b)&&ok(c)&&a!=b&&a!=c&&b!=c;
}
Keys Resolve(const liteio::Progress& progress){
    // A raw discovery/enterprise hash cannot be interpreted as a literal
    // physical pin ID. No verified generic map join for this domain exists.
    Keys results;
    auto match=[&](const std::string& h){
        if(saveGroups.count(h))results.insert(saveGroups.at(h).begin(),saveGroups.at(h).end());
        else if(hashes.count(h)&&!hashes.at(h).empty())results.insert(hashes.at(h));
    };
    for(auto& h:progress.items){
        const auto domain=genericDomains.find(h);
        if(domain!=genericDomains.end()&&domain->second=="collectible")match(h);
    }
    for(auto& h:progress.vehicles){
        auto id=aliases.count(h)?aliases.at(h):h;
        if(vehicles.count(id))match(id);
    }
    for(auto& h:progress.animals)if(animals.count(h))match(h);
    static const std::unordered_multimap<std::string,std::string> clothes={
#include "clothing.inc"
    };
    for(auto& h:progress.inventory){
        if(weapons.count(h))match(h);
        auto [first,last]=clothes.equal_range(h);
        for(;first!=last;++first)if(!reviewedPins.count(first->second))results.insert(first->second);
    }
    for(const auto& row:completionLinks){
        if(row.kind=="ordinaryRace"){
            if((!row.pool.empty()&&progress.ordinaryRaceResults.count(row.pool+":"+row.contentId)&&
                (!row.requiresLongLoopWin||progress.longLoopWin))||
                (!row.resultKey.empty()&&progress.ordinaryLastResults.count(row.resultKey)&&
                    (!row.requiresBasicLoopWin||progress.basicLoopWin))||
                (!row.fallbackQualifier.empty()&&progress.ordinaryKnownResults.count(row.resultKey)&&
                    progress.ordinaryRaceWinStats.count(row.fallbackQualifier)))results.insert(row.id);
            continue;
        }
        const auto& h=row.hashes.front();
        if((row.kind=="collection"&&(row.category=="kenton"?progress.uniqueCollected.count(h):
                row.category=="playlists"||row.category=="flamingos"||(row.category=="watches"&&FamilyProofIndex().count(row.id))?progress.uniqueFoundOnly.count(h):
                row.category=="meteorites"?progress.infiniteFoundPositive.count(h):
                row.category.rfind("cardset:",0)==0?progress.infiniteCardFound.count(h):progress.items.count(h)))||
           (row.kind=="bottle"&&progress.bottlesFound.count(h))||
           (row.kind=="hoop"&&progress.scoredHoops.count(h))||
           (row.kind=="stunt"&&((row.category=="knife-flights"||row.category=="under-bridges")?progress.aerialStunts.count(h):progress.stunts.count(h)))||
           (row.kind=="raceTrial"&&progress.raceTrials.count(h))||
           (row.kind=="drone"&&progress.drones.count(row.owner+":"+h))||
           (row.kind=="shootingRange"&&std::all_of(row.hashes.begin(),row.hashes.end(),
               [&](const auto& q){return progress.shootingRanges.count(row.owner+":"+q)!=0;}))||
           (row.kind=="meditation"&&std::all_of(row.hashes.begin(),row.hashes.end(),
               [&](const auto& q){return progress.meditations.count(q)!=0;})))results.insert(row.id);
    }
    for(auto& h:progress.stunts)if(stuntKeys.count(h))match(h);
    if(progress.murals)for(const auto& id:muralPins)if(!reviewedPins.count(id))results.insert(id);
    // Quest completion is only a diagnostic; it does not identify which
    // physical effigies were interacted with. Never award all nine sites.
    for(auto& o:progress.objects){
        std::string category,required;
        if(o.model==0x1beed6bac0323ac3ULL)category="yellow-loot-boxes";
        else if(o.model==0x30c4edff75b22870ULL)category="scoops";
        else{
            Keys hits;
            for(auto& site:verified)if(site.model==o.model&&std::hypot(site.x-o.x,site.y-o.y,site.z-o.z)<=1)hits.insert(site.id);
            if(hits.size()!=1)continue;
            required=*hits.begin();
            for(auto& r:rules)if(r.id==required)category=r.cat;
        }
        auto id=Match(Keys{category},o.x,o.y,o.z,0,"saved_container",1,required);
        if(!id.empty()&&!reviewedPins.count(id))results.insert(id);
    }
    for(const auto& id:encounterIds)results.erase(id);
    for(const auto& id:effigyPins)results.erase(id); // individual site proof unavailable
    return results;
}
public:
const wchar_t* LegacyHoopTitle(){
    return IsRussian()?L"Старые отметки колец":L"Legacy hoop marks";
}
void ReviewLegacyHoops(){
    const bool ru=IsRussian();
    static constexpr std::pair<const char*,const char*> oldRows[]={
#include "legacy_hoop_rows.inc"
    };
    std::wstring msg;
    size_t before=0;
    {
        std::lock_guard<std::mutex> guard(mu_);
        for(const auto& row:oldRows){
            const auto key=std::string(row.first);
            const bool yes=found.count(key)!=0,no=rejected.count(key)!=0;
            before+=yes||no;
            const auto label=ru?(yes?L"отмечено":no?L"снято":L"нет записи"):
                                (yes?L"FOUND":no?L"CLEARED":L"not recorded");
            msg+=Utf8ToWide(row.second)+L" ["+Utf8ToWide(key)+L"]: "+label+L"\n";
        }
    }
    msg+=ru?L"\nЭти старые точки не входят в 100 подтверждённых колец. Отметки не переносятся. При необходимости отметьте нужное кольцо вручную.":
            L"\nOld uncertain pins are not part of the 100 exact hoops. Nothing is transferred. Mark the correct new hoop separately if needed.";
    if(!before){MessageBoxW(nullptr,msg.c_str(),LegacyHoopTitle(),MB_TOPMOST|MB_OK);return;}
    msg+=ru?L"\n\nУдалить только эти старые записи?":L"\n\nClear ONLY these legacy records?";
    if(MessageBoxW(nullptr,msg.c_str(),LegacyHoopTitle(),MB_TOPMOST|MB_YESNO|MB_DEFBUTTON2)!=IDYES)return;
    std::unique_lock<std::mutex> lock(mu_);
    for(const auto& row:oldRows){found.erase(row.first);rejected.erase(row.first);}
    Persist(lock);
}
void Query(std::wstring text){
    std::lock_guard<std::mutex> guard(mu_);
    query=std::move(text);tab=0;detail=query.empty()?-1:-2;listPage=0;gamepadFocusIdx_=-1;Wake();
}
void ShowNote(size_t i){
    std::wstring name,msg;
    {
        std::lock_guard<std::mutex> guard(mu_);
        if(i>=pinsSnapshot_->size())return;
        auto& p=(*pinsSnapshot_)[i];
        name=p.nameW;
        const bool ru=state_.lang=="ru";
        msg=Label(p.cat,ru)+L"\n";
        if(p.cat=="encounters"){
            msg+=EncounterStatusLabel(p.encounterStatus,ru);msg+=L"\n";
            if(IsLinkedEncounter(p)){msg+=EncounterDisplayName(p)+L"\n"+EncounterLinkedLabel(p,ru)+L"\n";}
        }
        msg+=std::to_wstring(int(round(p.wx)))+L" / "+std::to_wstring(int(round(p.wy)))+L"\n\n";
        if(state_.lang=="ru"&&notesRu.count(p.id))msg+=notesRu.at(p.id);
        else msg+=notes.count(p.id)?notes.at(p.id):(state_.lang=="ru"?L"Описания пока нет.":L"No description available.");
    }
    MessageBoxW(nullptr,msg.c_str(),name.c_str(),MB_TOPMOST|MB_OK);
}
std::wstring KeysText(){
    std::lock_guard<std::mutex> guard(mu_);
    return NativeKeyLabel(state_.gpsKey)+L" "+NativeKeyLabel(state_.markKey)+L" "+NativeKeyLabel(state_.menuKey);
}
bool Configure(std::wstring text){
    std::wistringstream in(text);std::wstring token;
    auto next=[&](){
        if(!(in>>token))return 0;
        CharUpperBuffW(token.data(),DWORD(token.size()));
        if(token.size()==1)return int(token.front());
        for(int i=1;i<=12;i++)if(token==L"F"+std::to_wstring(i))return VK_F1+i-1;
        return 0;
    };
    int a=next(),b=next(),c=next();
    if(!ValidKeys(a,b,c)||(in>>token))return false;
    std::unique_lock<std::mutex> lock(mu_);
    state_.gpsKey=a;state_.markKey=b;state_.menuKey=c;Persist(lock);return !failed;
}
void ImportFile(const std::wstring& source){
    std::wstring message;bool ru=IsRussian();
    try{
        auto cursor=SelectStory(source,{});
        const auto& path=cursor.file;
        std::string bytes;
        auto stamp=ReadRevision(path,bytes);
        liteio::Progress progress;
        progress.parse(bytes);
        liteio::check(StableStory(path,stamp,cursor.manifest));
        cursor.applied=stamp;
        auto ids=Resolve(progress);
        size_t count=0,encounterChanges=0;
        {
            std::lock_guard<std::mutex> guard(mu_);
            for(auto& p:*pinsSnapshot_)if(ids.count(p.id)&&!p.found&&!rejected.count(p.id))count++;
            for(const auto& [id,status]:progress.encounterStatuses)
                if(CanAdvanceEncounterGroup(id,status))++encounterChanges;
        }
        message=(ru?L"Новых точек для текущего профиля Lite — ":L"New locations for the current Lite profile — ")+std::to_wstring(count);
        if(encounterChanges)message+=(ru?L"\nИзменения статусов событий: ":L"\nEvent status updates: ")+std::to_wstring(encounterChanges);
        if(source!=path)message=L"["+std::filesystem::path(path).parent_path().parent_path().filename().wstring().substr(0,8)+L"] "+message;
        if(count||encounterChanges){
            message+=ru?L"\nДобавить их к существующим отметкам?":L"\nMerge with existing progress?";
            if(MessageBoxW(nullptr,message.c_str(),L"LootGoblin Lite",MB_YESNO|MB_TOPMOST)!=IDYES)return;
            liteio::check(StableStory(path,stamp,cursor.manifest));
            ApplyBurst(ids,progress.encounterStatuses);
            message=failed?(ru?L"Ошибка записи профиля":L"Profile write failed"):(ru?L"Отметки добавлены":L"Progress imported");
        }
        StopWatch();
        if(!watchSource.empty())RememberWatch(L"");
        if(!failed){
            if(source!=path)message+=ru?L"\nОтслеживать самый свежий сюжетный слот в этой папке при каждом запуске Lite? Прогресс разных слотов будет объединён.":L"\nTrack the latest story slot in this folder on each Lite start? Progress across slots will be merged.";
            else message+=ru?L"\nСледить за изменениями этого файла при каждом запуске Lite? Новые отметки будут добавляться автоматически.":L"\nWatch this file on each Lite start? New progress will be added automatically.";
            if(!LocalSource(source)){
                MessageBoxW(nullptr,ru?L"Импорт завершён. Автосинхронизация доступна на локальном диске.":L"Imported. Auto-sync requires a local disk.",L"Lite",MB_OK);
                return;
            }
            if(MessageBoxW(nullptr,message.c_str(),L"LootGoblin Lite",MB_YESNO|MB_TOPMOST)==IDYES){
                RememberWatch(source);
                if(failed)MessageBoxW(nullptr,ru?L"Не удалось сохранить путь.":L"Could not save the selected path.",L"Lite",MB_ICONWARNING);
                Watch(source,std::move(cursor));
            }
            return;
        }
    }catch(liteio::Encrypted&){message=ru?L"Не найден подходящий локальный профиль чтения Save Garage.":L"Compatible local Save Garage profile required.";}
    catch(...){message=ru?L"Файл повреждён или формат не поддерживается.":L"Unsupported or damaged save.";}
    MessageBoxW(nullptr,message.c_str(),L"LootGoblin Lite",MB_TOPMOST|MB_OK);
}
private:
