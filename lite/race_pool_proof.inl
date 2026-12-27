struct OrdinaryRaceProof{const char* id;const char* title;double x,y;const char* pool;const char* contentId;const char* resultKey;const char* fallbackQualifier;bool longLoop,basicLoop;};
static const std::unordered_map<std::string,const OrdinaryRaceProof*>& OrdinaryRaceProofIndex(){
    static constexpr OrdinaryRaceProof literalRows[]={
#include "ordinary_race_proofs.inc"
    };
    static const auto index=[](){
        std::unordered_map<std::string,const OrdinaryRaceProof*> out;
        for(const auto& p:literalRows)out.emplace(p.id,&p);
        return out;
    }();
    return index;
}
static const Set& OrdinaryRaceFallbackQualifiers(){
    static const auto qualifiers=[](){
        Set out;
        for(const auto& [id,p]:OrdinaryRaceProofIndex())if(*p->fallbackQualifier)out.insert(p->fallbackQualifier);
        return out;
    }();
    return qualifiers;
}
// Only a single unique indexed ContentPools section can provide route proof.
// Preserve decimal uint64 tokens before the WinRT JSON numeric conversion.
struct OrdinaryRaceEvidence{
    bool seen=false,valid=false;
    Set results;
    static std::string hashText(const IJsonValue& v,bool allowZero=false){
        const auto text=winrt::to_string(v.GetString());
        check(text.size()==10&&(text.substr(0,2)=="0x"||text.substr(0,2)=="0X")&&
            text.find_first_not_of("0123456789abcdefABCDEF",2)==std::string::npos);
        auto h=key(v);check(allowZero||h!="00000000");return h;
    }
    void read(Octets raw){
        if(seen){valid=false;results.clear();return;}seen=true;
        try{
            UniqueEncounterJson lex{raw};
            check(lex.validContentPools());
            std::string exact;exact.reserve(raw.size()+2*lex.poolNumbers.size());
            size_t previous=0;
            for(const auto& [start,end]:lex.poolNumbers){
                exact.append(raw.substr(previous,start-previous));exact.push_back('"');
                exact.append(raw.substr(start,end-start));exact.push_back('"');previous=end;
            }
            exact.append(raw.substr(previous));
            const auto doc=JsonObject::Parse(winrt::to_hstring(exact));
            const auto pools=doc.GetNamedObject(L"$0x24d043f2").GetNamedObject(L"$0xba7a26ca").GetNamedArray(L"$0x86ed7191");
            check(pools.Size()<=8192);
            Set seenPools,seenPairs;
            std::unordered_map<std::string,unsigned> masks;
            for(const auto& v:pools){
                const auto pool=v.GetObject();
                const auto poolId=hashText(pool.GetNamedValue(L"$key"));
                check(seenPools.insert(poolId).second);
                const auto pairs=pool.GetNamedArray(L"$0xee18971a");
                check(pairs.Size()<=100000-seenPairs.size());
                for(const auto& p:pairs){
                    const auto row=p.GetObject();
                    const auto contents=winrt::to_string(row.GetNamedString(L"$0x7ba4461c"));
                    uint64_t n=0;const auto parsed=std::from_chars(contents.data(),contents.data()+contents.size(),n);
                    check(parsed.ec==std::errc{}&&parsed.ptr==contents.data()+contents.size()&&n>0);
                    const auto unlock=row.GetNamedObject(L"$0x98bab591");
                    check(unlock.Size()==1);
                    const auto key=hashText(unlock.GetNamedValue(L"$data"));
                    char content[17];sprintf_s(content,"%016llx",static_cast<unsigned long long>(n));
                    const auto identity=poolId+":"+content;
                    check(seenPairs.insert(identity+":"+key).second);
                    const auto bit=key=="5bf7f75e"?1u:key=="afe8c284"?2u:key=="7437b693"?4u:key=="6d65fff1"?8u:0u;
                    if(bit)masks[identity]|=bit;
                }
            }
            for(const auto& [id,mask]:masks)if(mask==15u)results.insert(id);
            valid=true;
        }catch(...){valid=false;results.clear();}
    }
};

// Independent, positive-only last-result evidence. A subsequent loss or DNF
// does not erase any already imported cumulative/manual progress.
struct LastRaceEvidence{
    bool seen=false,valid=false;
    Set wins,knownResults;
    void read(Octets raw){
        if(seen){valid=false;wins.clear();knownResults.clear();return;}seen=true;
        try{
            check(UniqueEncounterJson{raw}.validLastRaceResults());
            const auto doc=JsonObject::Parse(winrt::to_hstring(raw));
            const auto list=doc.GetNamedObject(L"$0x24d043f2").GetNamedObject(L"$0xc5c89169")
                .GetNamedObject(L"$0x45a134ec").GetNamedArray(L"$0x0924889d");
            check(list.Size()<=100000);
            Set seenRows;
            for(const auto& v:list){
                const auto row=v.GetObject();
                check(row.Size()==2);
                const auto wrapper=row.GetNamedObject(L"$0x6098a50e");
                check(wrapper.Size()==1);
                const auto id=OrdinaryRaceEvidence::hashText(wrapper.GetNamedValue(L"$data"),true);
                check(seenRows.insert(id).second);
                const auto n=row.GetNamedNumber(L"$0xf4e53011");
                check(n>=INT32_MIN&&n<=INT32_MAX&&floor(n)==n);
                // This one reviewed result key stores time, never an ordinary placement.
                // Resolution also requires the independent exact typed win stat.
                if(id=="e1ecbfe3"?n>0:n==double(0x6d65fff1))wins.insert(id);
                const auto code=uint32_t(int64_t(n)); // exact signed i32 representation
                if(code==0x6d65fff1u||code==0x7437b693u||code==0xafe8c284u||code==0x5bf7f75eu||code==0xd56f86b2u)
                    knownResults.insert(id);
            }
            valid=true;
        }catch(...){valid=false;wins.clear();knownResults.clear();}
    }
};
