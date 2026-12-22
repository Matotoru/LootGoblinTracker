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
    if(s.rfind("$0x",0)==0)s.erase(0,3);
    if(s.rfind("0x",0)==0)s.erase(0,2);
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
struct Progress{
    Set items,vehicles,animals,locations,inventory;
    struct Object{uint64_t model;double x,y,z;};
    std::vector<Object> objects;
    bool recognized=false,murals=false,effigies=false;
    Set stunts;
    void readStats(JsonObject const& data){
        auto bases=array(field(data,{L"$0x50983a95"}));
        auto quals=array(field(data,{L"$0x592f1d24"}));
        auto owners=array(field(data,{L"$0xe93457ea"}));
        uint32_t target=0;
        while(target<bases.Size()&&key(bases.GetAt(target))!="9164bfef")target++;
        if(target==bases.Size()||!owners.Size())return;
        for(auto name:{L"$0x085ee24c",L"$0x0d49085d",L"$0x77096582",L"$0x21b27639",L"$0x456ae73c",
                       L"$0xa17a2c2b",L"$0x40ee3695",L"$0x97232209",L"$0x35e4daa8"}){
            if(!data.HasKey(name)||data.GetNamedValue(name).ValueType()!=JsonValueType::Object)continue;
            auto group=data.GetNamedObject(name);
            auto ids=array(field(group,{L"$0x92f37a48"}));
            auto which=array(field(group,{L"$0x4d20ff5b"}));
            auto who=array(field(group,{L"$0x46be9d78"}));
            auto values=array(field(group,{L"$0x450ce2f0"}));
            check(ids.Size()==which.Size()&&ids.Size()==who.Size()&&ids.Size()==values.Size());
            for(uint32_t i=0;i<ids.Size();i++){
                if(ids.GetNumberAt(i)!=target||who.GetNumberAt(i)!=0)continue;
                double n=which.GetNumberAt(i);check(n>=0&&n<quals.Size()&&floor(n)==n);
                auto value=values.GetAt(i);
                if(value.ValueType()==JsonValueType::Boolean?value.GetBoolean():value.GetNumber()!=0)
                    stunts.insert(key(quals.GetAt(uint32_t(n))));
            }
        }
        recognized=true;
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
    void block(std::string id,JsonObject const& data,bool indexed){
        if(id=="e4fcc5fa"){
            for(auto name:{L"$0xbc515b02",L"$0xa474d047",L"bc515b02",L"a474d047",L"0xbc515b02",L"0xa474d047",L"UniqueCollectibles",L"InfiniteCollectibles"}){
                if(!data.HasKey(name))continue;
                auto tbl=data.GetNamedObject(name);
                auto ids=array(field(tbl,{L"$0x2c99b768",L"2c99b768",L"0x2c99b768",L"keys"}));
                auto flags=array(field(tbl,{L"$0xcab27d5f",L"cab27d5f",L"0xcab27d5f",L"stateFlags"}));
                auto counts=array(field(tbl,{L"$0x69e24cfe",L"69e24cfe",L"0x69e24cfe",L"foundCounts"}));
                check(ids.Size()==flags.Size()||(!indexed&&!flags.Size()&&counts.Size()==ids.Size()));
                check(!counts.Size()||counts.Size()==ids.Size());
                recognized=true;
                for(uint32_t i=0;i<ids.Size();i++){
                    double f=flags.Size()?flags.GetNumberAt(i):0;
                    if(indexed?(f==5||f==7):(f>0||(counts.Size()&&counts.GetNumberAt(i)>0)))items.insert(key(ids.GetAt(i)));
                }
            }
         }else if(id=="d3f59a5e"){
            auto inventories=array(field(data,{L"$0x789bdd41"}));
            for(uint32_t i=0;i<2&&i<inventories.Size();i++){
                auto inv=inventories.GetObjectAt(i);
                if(!inv.HasKey(L"$0x3e226822")||key(inv.GetNamedValue(L"$0x3e226822"))!=hex(0xc0000002u+i))continue;
                for(auto name:{L"$0xfc8f2620",L"$0x6ebbccb1",L"$0xc500ddf4",L"$0x9098d12e",L"$0x1085013f"}){
                    if(!inv.HasKey(name))continue;
                    auto list=inv.GetNamedObject(name);
                    for(auto const& item:array(field(list,{L"$0xbe8e255c"})))inventory.insert(key(item));
                    recognized=true;
                }
            }
        }else if(id=="dbf71c51"){
            for(auto const& entry:array(field(data,{L"$0x1b02caf4",L"DiscoverableMemoryData",L"Discoverables",L"Data"}))){
                auto group=entry.GetObject();
                auto kind=field(group,{L"$0x53786a88",L"DiscoverableType"});if(!kind)continue;
                auto k=kind.GetNumber();if(k!=1&&k!=3)continue;
                auto ids=array(field(group,{L"$0x872289a1",L"NameHashes"}));
                auto flags=array(field(group,{L"$0x4b621302",L"Flags"}));
                check(ids.Size()==flags.Size());recognized=true;
                for(uint32_t i=0;i<ids.Size();i++){
                    auto f=flags.GetNumberAt(i);
                    if(f>=1&&f<=UINT32_MAX&&floor(f)==f&&(uint32_t(f)&1))
                        (k==3?vehicles:animals).insert(key(ids.GetAt(i)));
                }
            }
        }else if(id=="5399d3f4"){
            for(auto const& row:array(field(data,{L"$0x1abb83d2"}))){
                auto o=row.GetObject();
                if(!o.HasKey(L"$0x00e97e62")||!o.HasKey(L"$0x0c928991"))continue;
                auto model=o.GetNamedObject(L"$0x00e97e62").GetNamedString(L"$data",L"");
                auto pos=o.GetNamedObject(L"$0x0c928991");
                if(model.size()!=18||!pos.HasKey(L"$z"))continue;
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
                if(f>=0&&f<=UINT32_MAX&&(uint32_t(f)&(gang?0x800:0x80)))locations.insert(key(rec.GetNamedValue(gang?L"Id":L"Name")));
                recognized=true;
            }
        }
    }
    void parse(Octets b){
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
            for(size_t i=0;i<n;i++){
                size_t at=16+i*20,start=word(b,at+12),len=word(b,at+16);
                check(start>=last&&start+len<=b.size());last=start+len;
                auto id=hex(word(b,at));
                const bool scriptSection=id=="557e6aef"||id=="5299e475";
                if(!scriptSection&&id!="0635cbd9"&&id!="e4fcc5fa"&&id!="dbf71c51"&&id!="5399d3f4"&&id!="d3f59a5e")continue;
                auto str=b.substr(start,len);
                while(!str.empty()&&str.back()==0)str.remove_suffix(1);
                auto doc=JsonObject::Parse(winrt::to_hstring(str));
                auto data=doc.GetNamedObject(scriptSection?L"$0x24d043f2":L"$0x7a47cb05").GetNamedObject(winrt::to_hstring("$0x"+id));
                if(scriptSection)script(id,data.GetNamedObject(L"$0x45a134ec"));
                else if(id=="0635cbd9")readStats(data);
                else block(id,data,true);
            }
        }else{
            auto doc=JsonObject::Parse(winrt::to_hstring(b));
            for(auto const& row:doc.GetNamedArray(L"CodeSaveBlocks")){
                auto obj=row.GetObject();auto name=field(obj,{L"Name",L"name"}),data=field(obj,{L"Data",L"data"});
                if(name&&data&&data.ValueType()==JsonValueType::Object)block(key(name),data.GetObject(),false);
            }
        }
        check(recognized);
    }
};
}
