#pragma once
// Read-only formats and column names from the bundled Save Garage engine.
namespace liteio {
using namespace winrt::Windows::Data::Json;
using Octets=std::string_view;
using Set=std::unordered_set<std::string>;
constexpr size_t limit=64*1024*1024;
struct Invalid{};
struct Encrypted{};
inline void check(bool valid){if(!valid)throw Invalid{};}
inline std::string read(const std::wstring& file,size_t max=limit){
    std::ifstream in(file,std::ios::binary|std::ios::ate);
    auto n=in.tellg();check(n>0&&size_t(n)<=max);
    std::string s(size_t(n),0);in.seekg(0);check(bool(in.read(s.data(),s.size())));return s;
}
inline uint32_t word(Octets b,size_t at){
    check(at<=b.size()&&b.size()-at>=4);uint32_t x;memcpy(&x,b.data()+at,4);return x;
}
inline std::string inflate(Octets in,size_t length){
    check(length>0&&length<=limit);
    std::string out;out.reserve(length);
    auto byte=[&](){check(!in.empty());unsigned x=(unsigned char)in.front();in.remove_prefix(1);return x;};
    auto count=[&](size_t n){
        if(n==15){unsigned x;do{x=byte();n+=x;check(n<=length);}while(x==255);}
        return n;
    };
    while(!in.empty()){
        unsigned token=byte();size_t n=count(token>>4);
        check(n<=in.size()&&n<=length-out.size());out.append(in.data(),n);in.remove_prefix(n);
        if(in.empty())break;
        unsigned back=byte();back+=byte()*256;
        check(back>0&&back<=out.size());
        n=4+count(token&15);check(n<=length-out.size());
        while(n--)out.push_back(out[out.size()-back]);
    }
    check(out.size()==length);return out;
}
inline std::string hex(uint32_t n){
    char b[9];sprintf_s(b,"%08x",n);return b;
}
inline std::string key(IJsonValue const& v){
    if(v.ValueType()==JsonValueType::Number){
        auto x=v.GetNumber();check(x>=INT32_MIN&&x<=UINT32_MAX&&x==floor(x));
        return hex(uint32_t(int64_t(x)));
    }
    auto s=winrt::to_string(v.GetString());
    const auto first=s.find_first_not_of(" \t\r\n"),last=s.find_last_not_of(" \t\r\n");
    check(first!=std::string::npos);s=s.substr(first,last-first+1);
    if(s.rfind("$0x",0)==0||s.rfind("$0X",0)==0)s.erase(0,3);
    if(s.rfind("0x",0)==0||s.rfind("0X",0)==0)s.erase(0,2);
    check(!s.empty()&&s.size()<=8);
    uint32_t n=0;auto end=s.data()+s.size();auto r=std::from_chars(s.data(),end,n,16);
    check(r.ec==std::errc{}&&r.ptr==end);return hex(n);
}
inline IJsonValue field(JsonObject const& obj,std::initializer_list<const wchar_t*> keys){
    for(auto k:keys)if(obj.HasKey(k))return obj.GetNamedValue(k);
    return nullptr;
}
inline JsonArray array(IJsonValue v){
    if(!v||v.ValueType()==JsonValueType::Null)return JsonArray{};
    if(v.ValueType()==JsonValueType::Object){
        auto column=v.GetObject();
        if(!column.HasKey(L"$data")&&column.HasKey(L"$content"))return JsonArray{};
        return column.GetNamedArray(L"$data");
    }
    return v.GetArray();
}
#include "asav.inl"
#include "encounter_proof.inl"
#include "race_pool_proof.inl"
// The authored score vector consists of exact basketballhoop0..99 JOAAT
// qualifiers; global and county totals deliberately do not participate.
inline const Set& HoopScoreQualifiers(){
    static const Set keys=[]{
        Set result;
        for(unsigned n=0;n<100;n++){
            uint32_t hash=0;
            for(unsigned char c:std::string("basketballhoop")+std::to_string(n)){
                hash+=c;hash+=hash<<10;hash^=hash>>6;
            }
            hash+=hash<<3;hash^=hash>>11;hash+=hash<<15;
            result.insert(hex(hash));
        }
        return result;
    }();
    return keys;
}
struct Progress{
    Set items,vehicles,animals,locations,inventory,uniqueCollected,uniqueFoundOnly,infiniteFoundPositive,infiniteCardFound;
    struct Object{uint64_t model;double x,y,z;};
    std::vector<Object> objects;
    bool recognized=false,murals=false,effigies=false;
    Set stunts,aerialStunts,scoredHoops,meditations,raceTrials,drones,shootingRanges,bottlesFound,ordinaryRaceResults,ordinaryLastResults,ordinaryKnownResults,ordinaryRaceWinStats;
    bool longLoopWin=false,basicLoopWin=false;
    std::unordered_map<std::string,int> encounterStatuses;
    void readStats(JsonObject const& data,bool strictIndexed=false){
        auto bases=array(field(data,{L"$0x50983a95"}));
        auto quals=array(field(data,{L"$0x592f1d24"}));
        auto owners=array(field(data,{L"$0xe93457ea"}));
        std::vector<std::string> baseKeys,ownerKeys,qualKeys;
        auto hashTable=[&](const JsonArray& values,std::vector<std::string>& keys){
            for(const auto& v:values){
                if(strictIndexed)check(v.ValueType()==JsonValueType::Number);
                keys.push_back(key(v));
            }
        };
        hashTable(bases,baseKeys);hashTable(owners,ownerKeys);hashTable(quals,qualKeys);
        Set seenScores,seenStunts,seenAerial,seenMeditations,seenRaces,seenDrones,seenRanges,seenBottles;
        bool seenLongLoop=false,seenBasicLoop=false, validScoreVector=true;
        const auto& hoopKeys=HoopScoreQualifiers();
        Set seenFallback;const auto& fallbackQualifiers=OrdinaryRaceFallbackQualifiers();
        auto idx=[](double n,size_t count){check(n>=0&&n<double(count)&&floor(n)==n);return size_t(n);};
        auto proof=[](Set& seen,Set& done,const std::string& k,bool positive){
            if(!seen.insert(k).second)done.erase(k); // duplicates cannot override one another
            else if(positive)done.insert(k);
        };
        for(auto name:{L"$0x085ee24c",L"$0x0d49085d",L"$0x77096582",L"$0x21b27639",L"$0x456ae73c",
                       L"$0xa17a2c2b",L"$0x40ee3695",L"$0x97232209",L"$0x35e4daa8"}){
            if(!data.HasKey(name))continue;
            if(data.GetNamedValue(name).ValueType()!=JsonValueType::Object){if(strictIndexed)check(false);continue;}
            auto group=data.GetNamedObject(name);
            auto ids=array(field(group,{L"$0x92f37a48"}));
            auto which=array(field(group,{L"$0x4d20ff5b"}));
            auto who=array(field(group,{L"$0x46be9d78"}));
            auto values=array(field(group,{L"$0x450ce2f0"}));
            check(ids.Size()==which.Size()&&ids.Size()==who.Size()&&ids.Size()==values.Size());
            for(uint32_t i=0;i<ids.Size();i++){
                const auto& base=baseKeys[idx(ids.GetNumberAt(i),baseKeys.size())];
                const bool relevant=base=="9164bfef"||base=="41f14d28"||base=="a74bee3d"||base=="88b7a27f"||base=="66593d26"||base=="2984a514";
                if(!relevant&&!strictIndexed)continue;
                const auto& owner=ownerKeys[idx(who.GetNumberAt(i),ownerKeys.size())];
                const auto& h=qualKeys[idx(which.GetNumberAt(i),qualKeys.size())];
                if(!relevant)continue;
                const auto value=values.GetAt(i);
                const std::wstring_view groupName(name);
                const bool boolGroup=groupName==L"$0x77096582"||groupName==L"$0x21b27639";
                const bool yes=boolGroup&&value.ValueType()==JsonValueType::Boolean&&value.GetBoolean();
                const bool numeric=value.ValueType()==JsonValueType::Number;
                const double n=numeric?value.GetNumber():-1;
                if(owner=="5b5eeffe"){
                    if(base=="2984a514"){
                        if(strictIndexed&&h=="aad55c3d"){
                            longLoopWin=!seenLongLoop&&groupName==L"$0x40ee3695"&&numeric&&
                                n>=1&&n<=UINT32_MAX&&floor(n)==n;
                            seenLongLoop=true;
                        }else if(strictIndexed&&h=="968b33a9"){
                            basicLoopWin=!seenBasicLoop&&groupName==L"$0x40ee3695"&&numeric&&
                                n>=1&&n<=UINT32_MAX&&floor(n)==n;
                            seenBasicLoop=true;
                        }else if(strictIndexed&&fallbackQualifiers.count(h)){
                            proof(seenFallback,ordinaryRaceWinStats,h,groupName==L"$0x40ee3695"&&numeric&&
                                n>=1&&n<=UINT32_MAX&&floor(n)==n);
                        }
                        continue;
                    }
                    if(base=="41f14d28"){
                        if(strictIndexed){
                            if(!hoopKeys.count(h))continue; // unrelated totals
                            const bool valid=boolGroup&&value.ValueType()==JsonValueType::Boolean;
                            if(!seenScores.insert(h).second||!valid)validScoreVector=false;
                            else if(yes)scoredHoops.insert(h);
                        }else proof(seenScores,scoredHoops,h,yes);
                    }
                    else if(base=="a74bee3d")proof(seenMeditations,meditations,h,yes);
                    else if(base=="66593d26")proof(seenBottles,bottlesFound,h,groupName==L"$0x77096582"&&yes);
                    else if(base=="88b7a27f")proof(seenRaces,raceTrials,h,
                        groupName==L"$0x456ae73c"&&(n==2||n==3||n==4));
                    else {
                        const bool typed=groupName==L"$0x085ee24c"||groupName==L"$0x456ae73c";
                        proof(seenStunts,stunts,h,typed&&(n==1||n==3));
                        proof(seenAerial,aerialStunts,h,typed&&n==1);
                    }
                    recognized=true;
                }else if(base=="88b7a27f"&&(h=="51af2b7e"||h=="f2be5437"||h=="0b71a8a7"||h=="f21da8b2")){
                    // A shooting-range tier is not a race trial: all exact
                    // owner-qualified U8 medal rows must be in the same save.
                    // Duplicate owner+tier rows in any group invalidate proof.
                    proof(seenRanges,shootingRanges,owner+":"+h,groupName==L"$0x456ae73c"&&(n==2||n==3||n==4));
                    recognized=true;
                }else if(base=="9164bfef"&&(h=="1f0298ab"||h=="89ecee7e"||h=="739ec1e2")){
                    // A drone route qualifier is not unique globally: the venue owner
                    // is mandatory, and a flown state is distinct from discovery/attempts.
                    proof(seenDrones,drones,owner+":"+h,groupName==L"$0x456ae73c"&&(n==1||n==3));
                    recognized=true;
                }
            }
        }
        // One incomplete/ambiguous indexed vector is UNKNOWN, not a set
        // of partial positives. Native's persistent/manual state remains
        // cumulative; no negative score authority is invented.
        if(strictIndexed&&(!validScoreVector||seenScores.size()!=hoopKeys.size()))scoredHoops.clear();
    }
    void script(const std::string& id,JsonObject const& data){
        if(id=="557e6aef"){
            bool offered=false,done=false;
            for(auto const& raw:array(field(data,{L"$0x480afae2"}))){
                if(raw.ValueType()!=JsonValueType::Object)continue;
                auto row=raw.GetObject();
                if(!row.HasKey(L"$0x08a36043"))continue;
                auto post=row.GetNamedObject(L"$0x08a36043").GetNamedString(L"$data",L"");
                offered|=post==L"0x5f5eeb7e";done|=post==L"0x7ee3eb93";
            }
            murals=offered&&done;
        }else{
            for(auto const& raw:array(field(data,{L"$0x7ed0c5af"}))){
                auto row=raw.GetObject();
                auto kind=row.GetNamedNumber(L"$0x56a4ee91",0);
                if(kind!=2&&kind!=3)continue;
                auto value=row.GetNamedValue(L"$0xea0ddfb4");
                if(value.ValueType()==JsonValueType::Object)value=value.GetObject().GetNamedValue(L"$data");
                if(key(value)=="cb69e1a3")effigies=true;
            }
        }
    }
    void block(std::string id,JsonObject const& data,bool indexed,bool strictUniqueFlags=false){
        if(id=="0635cbd9"){
            readStats(data);
        }else if(id=="e4fcc5fa"){
            bool sawUnique=false,sawInfinite=false,completeU=false,completeI=false;
            Set seenAllKeys,ambiguousUniqueKeys;
            // Game-written InfiniteCollectibles lists meteorite #269 (bb37d528)
            // twice (Save Garage collectibles2 PICKUPS). Permit that exact pair,
            // without treating the ambiguous rows as successful proof. All other
            // duplicated indexed keys, including cross-table copies, fail closed.
            std::unordered_map<std::string,bool> indexedKeys;
            bool seenDocumentedPair=false;
            for(auto name:{L"$0xbc515b02",L"$0xa474d047",L"bc515b02",L"a474d047",L"0xbc515b02",L"0xa474d047",L"UniqueCollectibles",L"InfiniteCollectibles"}){
                if(!data.HasKey(name))continue;
                const std::wstring_view column(name);
                const bool isUnique=column.find(L"bc515b02")!=std::wstring_view::npos||column==L"UniqueCollectibles";
                auto& tableSeen=isUnique?sawUnique:sawInfinite;
                check(!tableSeen);tableSeen=true;
                auto tbl=data.GetNamedObject(name);
                auto col=[&](std::initializer_list<const wchar_t*> aliases){
                    IJsonValue result=nullptr;bool seen=false;
                    for(const auto alias:aliases)if(tbl.HasKey(alias)){
                        check(!seen);seen=true;result=tbl.GetNamedValue(alias);
                    }
                    return result;
                };
                const auto idCol=col({L"$0x2c99b768",L"2c99b768",L"0x2c99b768",L"keys"});
                const auto flagCol=col({L"$0xcab27d5f",L"cab27d5f",L"0xcab27d5f",L"stateFlags"});
                const auto countCol=col({L"$0x69e24cfe",L"69e24cfe",L"0x69e24cfe",L"foundCounts"});
                const auto timeCol=col({L"$0xa7cc5745",L"a7cc5745",L"0xa7cc5745",L"timestampsSec"});
                const auto returnCol=col({L"$0x9607f9af",L"9607f9af",L"0x9607f9af",L"turnedInCounts"});
                auto ids=array(idCol),flags=array(flagCol),counts=array(countCol),returned=array(returnCol);
                check(ids.Size()==flags.Size()||(!indexed&&!flags.Size()&&counts.Size()==ids.Size()));
                check(!counts.Size()||counts.Size()==ids.Size());
                check(!returned.Size()||returned.Size()==ids.Size());
                if(indexed||strictUniqueFlags){
                    if(flagCol)check(flagCol.ValueType()!=JsonValueType::Null&&flags.Size()==ids.Size());
                    if(countCol)check(countCol.ValueType()!=JsonValueType::Null&&counts.Size()==ids.Size());
                    if(timeCol)check(timeCol.ValueType()!=JsonValueType::Null&&array(timeCol).Size()==ids.Size());
                    if(returnCol)check(returnCol.ValueType()!=JsonValueType::Null&&returned.Size()==ids.Size());
                    if(idCol)check(idCol.ValueType()!=JsonValueType::Null);
                }
                if(indexed){
                    // Full's independently documented native layout requires
                    // both exact U/I tables, with all canonical required
                    // vectors and 722/887 rows. A partial indexed table may
                    // retain legacy generic handling, but never proves the
                    // newly strict typed acquisition families.
                    const bool required=tbl.HasKey(L"$0x2c99b768")&&tbl.HasKey(L"$0xa7cc5745")&&
                        tbl.HasKey(L"$0xcab27d5f")&&timeCol&&flagCol&&array(timeCol).Size()==ids.Size();
                    if(isUnique)completeU=name==std::wstring_view(L"$0xbc515b02")&&required&&ids.Size()==722;
                    else completeI=name==std::wstring_view(L"$0xa474d047")&&required&&ids.Size()==887&&
                        tbl.HasKey(L"$0x69e24cfe")&&tbl.HasKey(L"$0x9607f9af")&&countCol&&returnCol&&
                        counts.Size()==ids.Size()&&array(returnCol).Size()==ids.Size();
                }
                recognized=true;
                Set seen;
                for(uint32_t i=0;i<ids.Size();i++){
                    double f=flags.Size()?flags.GetNumberAt(i):0;
                    const double count=counts.Size()?counts.GetNumberAt(i):0;
                    const double turned=returned.Size()?returned.GetNumberAt(i):0;
                    check(f>=0&&f<=255&&floor(f)==f&&count>=0&&count<=UINT32_MAX&&floor(count)==count&&
                        turned>=0&&turned<=UINT32_MAX&&floor(turned)==turned);
                    const auto h=key(ids.GetAt(i));
                    if(!seenAllKeys.insert(h).second){
                        ambiguousUniqueKeys.insert(h);uniqueCollected.erase(h);uniqueFoundOnly.erase(h);infiniteFoundPositive.erase(h);infiniteCardFound.erase(h);
                    }
                    if(indexed||strictUniqueFlags){
                        const auto [it,inserted]=indexedKeys.emplace(h,isUnique);
                        if(!inserted){
                            check(h=="bb37d528"&&!isUnique&&!it->second&&!seenDocumentedPair);
                            seenDocumentedPair=true;
                        }
                        if(h=="bb37d528")continue;
                    }else check(seen.insert(h).second);
                    if(strictUniqueFlags&&isUnique&&(f==5||f==7)&&!ambiguousUniqueKeys.count(h)){
                        uniqueCollected.insert(h);
                        if(f==5)uniqueFoundOnly.insert(h);
                    }
                    if(strictUniqueFlags&&!isUnique&&f==5&&counts.Size()&&count>0&&!ambiguousUniqueKeys.count(h)&&h!="bb37d528")
                        infiniteFoundPositive.insert(h);
                    if(strictUniqueFlags&&!isUnique&&counts.Size()&&returned.Size()&&!ambiguousUniqueKeys.count(h)&&
                        ((f==5&&count>0&&turned==0)||(f==7&&turned>0&&count>=turned)))infiniteCardFound.insert(h);
                    if(f==5||f==7||(!indexed&&(!flags.Size()||f==1)&&count>0))items.insert(h);
                }
            }
            if(indexed&&!(completeU&&completeI)){uniqueCollected.clear();uniqueFoundOnly.clear();infiniteFoundPositive.clear();infiniteCardFound.clear();}
         }else if(id=="d3f59a5e"){
            auto inventories=array(field(data,{L"$0x789bdd41"}));
            for(uint32_t i=0;i<2&&i<inventories.Size();i++){
                auto inv=inventories.GetObjectAt(i);
                if(!inv.HasKey(L"$0x3e226822")||key(inv.GetNamedValue(L"$0x3e226822"))!=hex(0xc0000002u+i))continue;
                const auto lists={L"$0xfc8f2620",L"$0x6ebbccb1",L"$0xc500ddf4",L"$0x9098d12e",L"$0x1085013f"};
                // A hash column alone is not indexed inventory ownership.
                // Validate all mandatory parallel columns and item indices
                // for this character before publishing any of its items.
                if(indexed){
                    try{
                        Set owned;
                        check(inv.HasKey(L"$0xabb1e011")&&inv.HasKey(L"$0xd558e4da")&&inv.HasKey(L"$0x62edb0ef"));
                        const auto parentCount=array(inv.GetNamedValue(L"$0xd558e4da")).Size();
                        const auto itemsList=array(inv.GetNamedValue(L"$0xabb1e011"));
                        std::unordered_set<uint32_t> rowIndices;
                        unsigned listIndex=0;
                        for(auto name:lists){
                            ++listIndex;
                            check(inv.HasKey(name));
                            const auto list=inv.GetNamedObject(name);
                            const auto itemColumn=list.GetNamedValue(L"$0xbe8e255c");
                            check(itemColumn.ValueType()==JsonValueType::Object);
                            const auto itemsInList=array(itemColumn);
                            const auto n=itemsInList.Size();
                            for(auto required:{L"$0xb4bfeab1",L"$0xc5730137",L"$0xbe8e255c",L"$0x12ae4287",L"$0xe3fead7a",L"$0x63b44f39"})
                                check(list.HasKey(required));
                            if(listIndex==3)for(auto required:{L"$0x4b22373a",L"$0xc0251e62",L"$0x73d707b5",L"$0xce559722",L"$0x37cd3fc1",L"$0xc84eb3e9",L"$0x0882cd47",L"$0x590ad213"})
                                check(list.HasKey(required));
                            if(listIndex==1)check(list.Size()==6);
                            if(listIndex==3)check(list.Size()==14);
                            for(const auto& col:list){
                                const auto k=col.Key();
                                const bool boolean=k==L"$0x63b44f39"||k==L"$0xc84eb3e9"||k==L"$0x0882cd47"||k==L"$0x590ad213";
                                const auto v=col.Value();
                                if(boolean)check(v.ValueType()==JsonValueType::Array);
                                else if(listIndex==1||listIndex==3||k==L"$0xb4bfeab1"||k==L"$0xc5730137"||k==L"$0xbe8e255c"||k==L"$0x12ae4287"||k==L"$0xe3fead7a")check(v.ValueType()==JsonValueType::Object);
                                const auto values=array(v);
                                check(values.Size()==n);
                                for(const auto& x:values){
                                    if(boolean)check(x.ValueType()==JsonValueType::Boolean);
                                    else if(listIndex==1||listIndex==3||k==L"$0xb4bfeab1"||k==L"$0xc5730137"||k==L"$0xbe8e255c"||k==L"$0x12ae4287"||k==L"$0xe3fead7a"){
                                        check(x.ValueType()==JsonValueType::Number&&std::isfinite(x.GetNumber())&&floor(x.GetNumber())==x.GetNumber());
                                        if(k==L"$0xc5730137")check(x.GetNumber()>=0&&x.GetNumber()<parentCount);
                                    }
                                }
                            }
                            for(uint32_t row=0;row<n;row++){
                                check(row<=UINT32_MAX/16);
                                check(rowIndices.insert((row<<4)|listIndex).second);
                                owned.insert(key(itemsInList.GetAt(row)));
                            }
                        }
                        check(rowIndices.size()==itemsList.Size());
                        for(const auto& item:itemsList){
                            check(item.ValueType()==JsonValueType::Number);
                            const auto n=item.GetNumber();
                            check(n>=0&&n<=UINT32_MAX&&floor(n)==n&&rowIndices.erase(uint32_t(n))==1);
                        }
                        check(rowIndices.empty());
                        inventory.insert(owned.begin(),owned.end());recognized=true;
                    }catch(...){/* unreadable character contributes no ownership; other character remains independent */}
                    continue;
                }
                for(auto name:lists){
                    if(!inv.HasKey(name))continue;
                    auto list=inv.GetNamedObject(name);
                    for(auto const& item:array(field(list,{L"$0xbe8e255c"})))inventory.insert(key(item));
                    recognized=true;
                }
            }
        }else if(id=="dbf71c51"){
            std::unordered_set<int> seenKinds;
            const auto oneField=[](const JsonObject& obj,std::initializer_list<const wchar_t*> keys){
                IJsonValue result=nullptr;bool seen=false;
                for(auto name:keys)if(obj.HasKey(name)){check(!seen);seen=true;result=obj.GetNamedValue(name);}
                return result;
            };
            // Indexed compendium evidence must be the actual native list.
            // Legacy plaintext names/direct vectors are valid only in that
            // separate import format, not a way to manufacture native proof.
            if(indexed&&!data.HasKey(L"$0x1b02caf4"))return;
            const auto groupList=indexed?data.GetNamedValue(L"$0x1b02caf4"):
                oneField(data,{L"$0x1b02caf4",L"DiscoverableMemoryData",L"Discoverables",L"Data"});
            if(indexed)check(groupList.ValueType()==JsonValueType::Array);
            for(auto const& entry:array(groupList)){
                auto group=entry.GetObject();
                const auto kind=indexed?field(group,{L"$0x53786a88"}):oneField(group,{L"$0x53786a88",L"DiscoverableType"});
                const auto names=indexed?field(group,{L"$0x872289a1"}):oneField(group,{L"$0x872289a1",L"NameHashes"});
                const auto states=indexed?field(group,{L"$0x4b621302"}):oneField(group,{L"$0x4b621302",L"Flags"});
                check(kind&&names&&states&&kind.ValueType()==JsonValueType::Number);
                if(indexed)check(names.ValueType()==JsonValueType::Object&&states.ValueType()==JsonValueType::Object);
                const auto k=kind.GetNumber();check(k>=0&&k<=6&&floor(k)==k&&seenKinds.insert(int(k)).second);
                const auto ids=array(names),flags=array(states);
                check(ids.Size()==flags.Size());
                if(k==1||k==3)recognized=true;
                Set seen;
                for(uint32_t i=0;i<ids.Size();i++){
                    auto f=flags.GetNumberAt(i);
                    check(f>=0&&f<=UINT32_MAX&&floor(f)==f);
                    if(indexed)check(ids.GetAt(i).ValueType()==JsonValueType::Number);
                    auto h=key(ids.GetAt(i));
                    check(seen.insert(h).second); // contradictory duplicate identity is not proof
                    if((k==1||k==3)&&(uint32_t(f)&1))(k==3?vehicles:animals).insert(h);
                }
            }
        }else if(id=="5399d3f4"){
            for(auto const& row:array(field(data,{L"$0x1abb83d2"}))){
                auto o=row.GetObject();
                if(!o.HasKey(L"$0x00e97e62")||!o.HasKey(L"$0x0c928991"))continue;
                auto model=o.GetNamedObject(L"$0x00e97e62").GetNamedString(L"$data",L"");
                auto pos=o.GetNamedObject(L"$0x0c928991");
                if(model.size()!=18||model[0]!=L'0'||(model[1]!=L'x'&&model[1]!=L'X')||!pos.HasKey(L"$z"))continue;
                auto s=winrt::to_string(model);uint64_t m=0;
                auto r=std::from_chars(s.data()+2,s.data()+18,m,16);
                if(r.ec!=std::errc{}||r.ptr!=s.data()+18)continue;
                objects.push_back({m,pos.GetNamedNumber(L"$x"),pos.GetNamedNumber(L"$y"),pos.GetNamedNumber(L"$z")});
                recognized=true;
            }
        }else if(!indexed&&(id=="940e954d"||id=="dee848ca")){
            bool gang=id=="dee848ca";
            for(auto const& row:array(field(data,{gang?L"Data":L"FlagState"}))){
                auto rec=row.GetObject();auto f=rec.GetNamedNumber(gang?L"Status":L"StateFlags",0);
                if(f>=0&&f<=UINT32_MAX&&floor(f)==f&&(uint32_t(f)&(gang?0x800:0x80)))locations.insert(key(rec.GetNamedValue(gang?L"Id":L"Name")));
                recognized=true;
            }
        }
    }
    void parse(Octets b){
        ordinaryRaceResults.clear();ordinaryLastResults.clear();ordinaryKnownResults.clear();ordinaryRaceWinStats.clear();longLoopWin=false;basicLoopWin=false;
        encounterStatuses.clear();uniqueCollected.clear();uniqueFoundOnly.clear();infiniteFoundPositive.clear();infiniteCardFound.clear();
        if(b.substr(0,4)=="ASAV"){
            check(word(b,20)==0x170&&word(b,8)==1&&word(b,12)==3);
            if(word(b,16)&128){
                auto jsav=StoryReader{}.open(b);
                parse(jsav);return;
            }
            check(word(b,16)==0);
            size_t end=word(b,24),decoded=word(b,28);
            check(end>0x170&&end<=b.size()&&decoded>0x170);
            auto plain=inflate(b.substr(0x170,end-0x170),decoded-0x170);
            check(plain.compare(0,4,"JSAV")==0);
            parse(plain);return;
        }
        if(b.substr(0,4)=="JSAV"){
            size_t n=size_t(word(b,8))+word(b,12);check(n>0&&n<=8192);
            size_t last=16+20*n;
            Set seenEvidenceSections;
            EncounterEvidence encounterEvidence;
            OrdinaryRaceEvidence ordinaryRaceEvidence;
            LastRaceEvidence lastRaceEvidence;
            for(size_t i=0;i<n;i++){
                size_t at=16+i*20,start=word(b,at+12),len=word(b,at+16);
                check(start>=last&&start+len<=b.size());last=start+len;
                auto id=hex(word(b,at));
                if(id=="0635cbd9"||id=="e4fcc5fa"||id=="dbf71c51")check(seenEvidenceSections.insert(id).second);
                const bool scriptSection=id=="557e6aef"||id=="5299e475";
                const bool encounterSection=id=="8496351d"||id=="d9851844";
                const bool poolSection=id=="ba7a26ca";
                const bool lastRaceSection=id=="c5c89169";
                if(!lastRaceSection&&!poolSection&&!encounterSection&&!scriptSection&&id!="0635cbd9"&&id!="e4fcc5fa"&&id!="dbf71c51"&&id!="5399d3f4"&&id!="d3f59a5e")continue;
                auto str=b.substr(start,len);
                // Exact race evidence matches Full's strict indexed section
                // decoder: trailing NUL is malformed, not an accepted proof.
                if(poolSection){ordinaryRaceEvidence.read(str);continue;}
                if(lastRaceSection){lastRaceEvidence.read(str);continue;}
                // Check the authoritative bytes before legacy padding removal.
                // Full validates the indexed section's exact declared extent;
                // a malformed trailing NUL must not turn into accepted progress.
                // Retain the intentionally padded older script/encounter readers.
                if(id=="0635cbd9")check(UniqueEncounterJson{str}.validStats(true));
                if(id=="e4fcc5fa")check(UniqueEncounterJson{str}.validCollectibleFlags(true));
                if(id=="dbf71c51")check(UniqueEncounterJson{str}.validDiscovery(true));
                while(!str.empty()&&str.back()==0)str.remove_suffix(1);
                if(encounterSection){
                    encounterEvidence.read(id,str);
                    continue;
                }
                auto doc=JsonObject::Parse(winrt::to_hstring(str));
                auto data=doc.GetNamedObject(scriptSection?L"$0x24d043f2":L"$0x7a47cb05").GetNamedObject(winrt::to_hstring("$0x"+id));
                if(scriptSection)script(id,data.GetNamedObject(L"$0x45a134ec"));
                else if(id=="0635cbd9")readStats(data,true);
                else block(id,data,true,id=="e4fcc5fa");
            }
            if(ordinaryRaceEvidence.valid)ordinaryRaceResults=std::move(ordinaryRaceEvidence.results);
            if(lastRaceEvidence.valid){
                ordinaryLastResults=std::move(lastRaceEvidence.wins);
                ordinaryKnownResults=std::move(lastRaceEvidence.knownResults);
            }
            for(const auto& [id,proof]:OrdinaryRaceProofIndex()){
                if((*proof->pool&&ordinaryRaceResults.count(std::string(proof->pool)+":"+proof->contentId)&&
                    (!proof->longLoop||longLoopWin))||(*proof->resultKey&&ordinaryLastResults.count(proof->resultKey)&&
                    (!proof->basicLoop||basicLoopWin))||(*proof->fallbackQualifier&&ordinaryKnownResults.count(proof->resultKey)&&
                    ordinaryRaceWinStats.count(proof->fallbackQualifier)))recognized=true;
            }
            if(const int status=encounterEvidence.noPaws()){encounterStatuses.emplace("no-paws-clause",status);recognized=true;}
            // Recognized structural evidence may still be semantically
            // unknown; preserve prior progress and accept other save facts.
            else if(encounterEvidence.validTags&&encounterEvidence.validDone)recognized=true;
        }else{
            auto doc=JsonObject::Parse(winrt::to_hstring(b));
            const bool strictUniqueFlags=UniqueEncounterJson{b}.validCollectibleFlags();
            const bool strictDiscovery=UniqueEncounterJson{b}.validDiscovery();
            Set seenEvidenceSections;
            for(auto const& row:doc.GetNamedArray(L"CodeSaveBlocks")){
                auto obj=row.GetObject();auto name=field(obj,{L"Name",L"name"}),data=field(obj,{L"Data",L"data"});
                if(!name)continue;
                const auto id=key(name);
                // Legacy plaintext export supports explicit collection and
                // discovery rows, not native indexed STATS authority. A copied
                // typed-looking optional object must never award save-only pins.
                if(id=="0635cbd9")continue;
                if(id=="e4fcc5fa"||id=="dbf71c51"){
                    check(seenEvidenceSections.insert(id).second);
                    check(data&&data.ValueType()==JsonValueType::Object);
                }
                if(id=="e4fcc5fa")check(strictUniqueFlags);
                if(id=="dbf71c51")check(strictDiscovery);
                if(data&&data.ValueType()==JsonValueType::Object)block(id,data.GetObject(),false,strictUniqueFlags);
            }
        }
        check(recognized);
    }
};
}
