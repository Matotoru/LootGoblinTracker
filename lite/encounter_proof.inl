// Only exact indexed JSAV evidence of a reviewed logical encounter is used.
// JSON parser implementations may silently accept repeated object keys.
// Detect duplicate names (and unsupported escaped member names) before
// decoding these two evidence sections; ordinary save progress is unaffected.
struct UniqueEncounterJson{
    Octets data;size_t pos=0;bool strictCollectibleFlags=false,strictStats=false,indexedStats=false,indexedCollectibles=false,strictDiscovery=false,indexedDiscovery=false;
    enum class Scalar { Any, Integer, Hash, HashInteger, UInt8, UInt32, UInt64, Boolean, Float };
    enum class PoolPath { None, Root, Script, Block, Pools, Pool, Pairs, Pair, Content,
        LastRoot, LastScript, LastBlock, LastWrapper, LastRows, LastRow, LastValue };
    std::vector<std::pair<size_t,size_t>> poolNumbers;
    static PoolPath childPool(PoolPath p,Octets name){
        if(p==PoolPath::Root&&name=="$0x24d043f2")return PoolPath::Script;
        if(p==PoolPath::Script&&name=="$0xba7a26ca")return PoolPath::Block;
        if(p==PoolPath::Block&&name=="$0x86ed7191")return PoolPath::Pools;
        if(p==PoolPath::Pool&&name=="$0xee18971a")return PoolPath::Pairs;
        if(p==PoolPath::Pair&&name=="$0x7ba4461c")return PoolPath::Content;
        if(p==PoolPath::LastRoot&&name=="$0x24d043f2")return PoolPath::LastScript;
        if(p==PoolPath::LastScript&&name=="$0xc5c89169")return PoolPath::LastBlock;
        if(p==PoolPath::LastBlock&&name=="$0x45a134ec")return PoolPath::LastWrapper;
        if(p==PoolPath::LastWrapper&&name=="$0x0924889d")return PoolPath::LastRows;
        if(p==PoolPath::LastRow&&name=="$0xf4e53011")return PoolPath::LastValue;
        return PoolPath::None;
    }
    static Scalar statGroup(Octets name){
        if(name=="$0x085ee24c"||name=="$0x456ae73c"||name=="$0xa17a2c2b"||
           name=="$0x40ee3695"||name=="$0x97232209"||name=="$0x35e4daa8")return Scalar::Integer;
        if(name=="$0x77096582"||name=="$0x21b27639")return Scalar::Boolean;
        if(name=="$0x0d49085d")return Scalar::Float;
        return Scalar::Any;
    }
    static bool collectibleTable(Octets name){
        return name=="$0xbc515b02"||name=="bc515b02"||name=="0xbc515b02"||name=="UniqueCollectibles"||
               name=="$0xa474d047"||name=="a474d047"||name=="0xa474d047"||name=="InfiniteCollectibles";
    }
    Scalar childColumn(Octets name,Scalar column,Scalar group,bool knownCollectibleTable,bool proofRow=false)const{
        if(column!=Scalar::Any&&name=="$data")return column;
        if(strictCollectibleFlags&&knownCollectibleTable){
            if(name=="$0x2c99b768"||name=="2c99b768"||name=="0x2c99b768"||name=="keys")
                return indexedCollectibles?Scalar::HashInteger:Scalar::Hash;
            if(name=="$0xcab27d5f"||name=="cab27d5f"||name=="0xcab27d5f"||name=="stateFlags")return Scalar::UInt8;
            if(name=="$0x69e24cfe"||name=="69e24cfe"||name=="0x69e24cfe"||name=="foundCounts"||
               name=="$0x9607f9af"||name=="9607f9af"||name=="0x9607f9af"||name=="turnedInCounts")return Scalar::UInt32;
            if(name=="$0xa7cc5745"||name=="a7cc5745"||name=="0xa7cc5745"||name=="timestampsSec")return Scalar::UInt64;
        }
        if(strictDiscovery&&proofRow){
            if(name=="$0x872289a1"||name=="NameHashes")return indexedDiscovery?Scalar::HashInteger:Scalar::Hash;
            if(name=="$0x4b621302"||name=="Flags")return Scalar::UInt32;
        }
        if(strictStats){
            if(name=="$0x92f37a48"||name=="$0x4d20ff5b"||name=="$0x46be9d78")return Scalar::Integer;
            if(name=="$0x50983a95"||name=="$0x592f1d24"||name=="$0xe93457ea")return indexedStats?Scalar::HashInteger:Scalar::Hash;
            if(name=="$0x450ce2f0")return group;
        }
        return Scalar::Any;
    }
    void whitespace(){while(pos<data.size()&&(data[pos]==' '||data[pos]=='\t'||data[pos]=='\r'||data[pos]=='\n'))++pos;}
    bool take(char c){whitespace();if(pos<data.size()&&data[pos]==c){++pos;return true;}return false;}
    bool quoted(bool member,Octets& out){
        whitespace();if(pos==data.size()||data[pos++]!='"')return false;
        const size_t start=pos;
        while(pos<data.size()){
            char c=data[pos++];
            if(c=='"'){out=data.substr(start,pos-start-1);return true;}
            if((unsigned char)c<32)return false;
            if(c=='\\'){if(member||pos==data.size())return false;++pos;}
        }
        return false;
    }
    bool value(unsigned depth,bool idField=false,bool proofArray=false,bool proofRow=false,
               Scalar column=Scalar::Any,Scalar group=Scalar::Any,Scalar scalar=Scalar::Any,bool knownCollectibleTable=false,PoolPath poolPath=PoolPath::None){
        if(depth>64)return false;
        whitespace();if(pos==data.size())return false;
        if(poolPath==PoolPath::LastValue){
            // Exact signed Int32 token; WinRT would coerce decimals/exponents.
            const auto start=pos;
            if(data[pos]=='-')++pos;
            while(pos<data.size()&&data[pos]>='0'&&data[pos]<='9')++pos;
            const auto token=data.substr(start,pos-start);
            int32_t n=0;
            const auto parsed=std::from_chars(token.data(),token.data()+token.size(),n);
            return !token.empty()&&parsed.ec==std::errc{}&&parsed.ptr==token.data()+token.size();
        }
        if(poolPath==PoolPath::Content){
            // Preserve full uint64 identity lexically, without WinRT double rounding.
            const auto start=pos;
            while(pos<data.size()&&data[pos]>='0'&&data[pos]<='9')++pos;
            uint64_t n=0;
            const auto token=data.substr(start,pos-start);
            const auto parsed=std::from_chars(token.data(),token.data()+token.size(),n);
            if(token.empty()||token.front()=='0'||parsed.ec!=std::errc{}||parsed.ptr!=token.data()+token.size()||
               !n||poolNumbers.size()>=100000)return false;
            poolNumbers.emplace_back(start,pos);
            return true;
        }
        if(take('{')){
            if(scalar!=Scalar::Any)return false;
            std::unordered_set<Octets> names;
            if(take('}'))return true;
            do{
                Octets name;
                if(!quoted(true,name)||!names.insert(name).second||!take(':')||
                   !value(depth+1,proofRow&&(name=="$0x964561c1"||name=="$0xe30a73b2"||
                          (strictDiscovery&&(name=="$0x53786a88"||name=="DiscoverableType"))),
                          name=="$0x87fcfc4b"||name=="$0xe528edb8"||
                          (strictDiscovery&&(name=="$0x1b02caf4"||name=="DiscoverableMemoryData"||
                             name=="Discoverables"||name=="Data"||(proofArray&&name=="$data"))),false,childColumn(name,column,group,knownCollectibleTable,proofRow),
                          strictStats?statGroup(name):Scalar::Any,Scalar::Any,
                          strictCollectibleFlags&&collectibleTable(name),childPool(poolPath,name)))return false;
            }
            while(take(','));
            return take('}');
        }
        if(take('[')){
            if(scalar!=Scalar::Any)return false;
            if(take(']'))return true;
            do{if(!value(depth+1,false,false,proofArray,Scalar::Any,Scalar::Any,column,false,poolPath==PoolPath::Pools?PoolPath::Pool:poolPath==PoolPath::Pairs?PoolPath::Pair:poolPath==PoolPath::LastRows?PoolPath::LastRow:PoolPath::None))return false;}while(take(','));
            return take(']');
        }
        if(data[pos]=='"'){
            if(scalar!=Scalar::Any&&scalar!=Scalar::Hash)return false;
            Octets ignored;return quoted(false,ignored);
        }
        const size_t start=pos;
        while(pos<data.size()&&data[pos]!=','&&data[pos]!=']'&&data[pos]!='}'&&data[pos]!=' '&&
              data[pos]!='\t'&&data[pos]!='\n'&&data[pos]!='\r')++pos;
        if(pos==start)return false;
        auto token=data.substr(start,pos-start);
        if(idField||scalar==Scalar::Integer||scalar==Scalar::Hash||scalar==Scalar::HashInteger||
           scalar==Scalar::UInt8||scalar==Scalar::UInt32||scalar==Scalar::UInt64){
            const auto signedToken=token;
            const bool negative=token.front()=='-';
            if(negative)token.remove_prefix(1);
            if(token.empty()||token.find_first_not_of("0123456789")!=Octets::npos)return false;
            if(scalar==Scalar::Hash||scalar==Scalar::HashInteger){
                int64_t n=0;const char* end=signedToken.data()+signedToken.size();
                const auto result=std::from_chars(signedToken.data(),end,n);
                if(result.ec!=std::errc{}||result.ptr!=end||n<INT32_MIN||n>UINT32_MAX)return false;
            }else if(scalar==Scalar::UInt8||scalar==Scalar::UInt32||scalar==Scalar::UInt64){
                uint64_t n=0;const char* end=token.data()+token.size();
                const auto result=std::from_chars(token.data(),end,n);
                if(result.ec!=std::errc{}||result.ptr!=end||(negative&&n!=0)||
                   (scalar==Scalar::UInt8&&n>255)||(scalar==Scalar::UInt32&&n>UINT32_MAX))return false;
            }
        }else if(scalar==Scalar::Boolean){
            if(token!="true"&&token!="false")return false;
        }else if(scalar==Scalar::Float){
            double n=0;const char* end=token.data()+token.size();
            const auto result=std::from_chars(token.data(),end,n,std::chars_format::general);
            if(result.ec!=std::errc{}||result.ptr!=end||!std::isfinite(n))return false;
        }
        return true; // actual JSON token syntax also validated by WinRT JSON
    }
    bool valid(){if(data.empty()||data.size()>((strictCollectibleFlags||strictStats||strictDiscovery)?limit:8*1024*1024)||!value(0))return false;whitespace();return pos==data.size();}
    bool validCollectibleFlags(bool indexed=false){strictCollectibleFlags=true;indexedCollectibles=indexed;return valid();}
    bool validStats(bool indexed=false){strictStats=true;indexedStats=indexed;return valid();}
    bool validDiscovery(bool indexed=false){strictDiscovery=true;indexedDiscovery=indexed;return valid();}
    bool validLastRaceResults(){
        if(data.empty()||data.size()>8*1024*1024||
           !value(0,false,false,false,Scalar::Any,Scalar::Any,Scalar::Any,false,PoolPath::LastRoot))return false;
        whitespace();return pos==data.size();
    }
    bool validContentPools(){
        if(data.empty()||data.size()>8*1024*1024||
           !value(0,false,false,false,Scalar::Any,Scalar::Any,Scalar::Any,false,PoolPath::Root))return false;
        whitespace();return pos==data.size();
    }
};
static std::string StrictEncounterId(const IJsonValue& value,bool tag){
    // ScriptFlowDone rows are signed int32. Content-tag IDs can be bounded
    // integer hashes or exact raw hash wrappers from the game decoder.
    if(value.ValueType()==JsonValueType::Number){
        const auto n=value.GetNumber();
        check(n>=INT32_MIN&&n<=(tag?double(UINT32_MAX):double(INT32_MAX))&&floor(n)==n);
        return hex(uint32_t(int64_t(n)));
    }
    check(tag&&value.ValueType()==JsonValueType::Object);
    const auto obj=value.GetObject();
    check(obj.Size()==1);
    const auto string=winrt::to_string(obj.GetNamedString(L"$data"));
    check(string.size()==10&&string.compare(0,2,"0x")==0&&
          string.find_first_not_of("0123456789abcdefABCDEF",2)==std::string::npos);
    return key(JsonValue::CreateStringValue(winrt::to_hstring(string)));
}
struct EncounterEvidence{
    bool seenTags=false,seenDone=false,validTags=false,validDone=false;
    Set tags,done;
    void read(const std::string& id,Octets raw){
        const bool tag=id=="8496351d";
        auto& seen=tag?seenTags:seenDone;
        auto& valid=tag?validTags:validDone;
        auto& into=tag?tags:done;
        if(seen){valid=false;into.clear();return;} // duplicate indexed section
        seen=true;
        try{
            check(UniqueEncounterJson{raw}.valid());
            const auto doc=JsonObject::Parse(winrt::to_hstring(raw));
            const auto list=tag?
                doc.GetNamedObject(L"$0x7a47cb05").GetNamedObject(L"$0x8496351d").GetNamedArray(L"$0x87fcfc4b"):
                doc.GetNamedObject(L"$0x24d043f2").GetNamedObject(L"$0xd9851844").GetNamedObject(L"$0x45a134ec")
                   .GetNamedObject(L"$0xb1c573d9").GetNamedArray(L"$0xe528edb8");
            check(list.Size()<=100000);
            for(const auto& v:list){
                const auto row=v.GetObject();
                const auto value=row.GetNamedValue(tag?L"$0x964561c1":L"$0xe30a73b2");
                check(into.insert(StrictEncounterId(value,tag)).second);
            }
            valid=true;
        }catch(...){valid=false;into.clear();}
    }
    int noPaws()const{
        if(!validTags||!validDone||!done.count("7393ef18"))return 0;
        const bool rescued=tags.count("0308b043")!=0,success=done.count("d263d73e")!=0,
            failedOne=done.count("ed699cde")!=0,failedTwo=done.count("5b2a230b")!=0;
        if(rescued&&success&&!failedOne&&!failedTwo)return 2;
        if(!rescued&&!success&&(failedOne!=failedTwo))return 1;
        return 0; // partial, contradictory, arming-only, visit or active state remain unknown
    }
};
