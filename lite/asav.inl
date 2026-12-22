// Read-only compatibility with Save Garage xboxsave.py. Never write game data.
// The local JSON profile is required. Validate its identity and authenticate
// the complete record before passing any payload to the decompressor.
class StoryReader {
    using Block=std::array<uint32_t,8>;
    using Bytes=std::array<unsigned char,32>;
    Bytes aes{};
    std::array<unsigned char,16> counter{};
    Block inner{},outer{};
    static constexpr wchar_t config[]=L"Software\\LootGoblinLite";
    static std::vector<std::wstring> sources(){
        std::vector<std::wstring> paths;
        wchar_t value[32768]{};
        auto n=GetEnvironmentVariableW(L"GTA6_SAVE_KEYS",value,32768);
        if(n&&n<32768)paths.emplace_back(value);
        DWORD len=sizeof(value);
        if(RegGetValueW(HKEY_CURRENT_USER,config,L"ReaderProfile",RRF_RT_REG_SZ,nullptr,value,&len)==ERROR_SUCCESS)
            paths.emplace_back(value);
        PWSTR local=nullptr;
        if(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&local))){
            std::filesystem::path root(local);CoTaskMemFree(local);
            for(auto folder:{L"LootGoblinLite",L"LootGoblinTracker",L"SaveGarage"})
                paths.push_back((root/folder/L"xbox"/L"keys.json").wstring());
        }
        return paths;
    }
    void load(){
        for(auto& path:sources())if(accept(path))return;
        throw Encrypted{};
    }
    bool accept(const std::wstring& path){
        if(path.size()<4||path[1]!=L':'||path[2]!=L'\\'||GetDriveTypeW(path.substr(0,3).c_str())!=DRIVE_FIXED)return false;
        try{
            if(!std::filesystem::is_regular_file(path))return false;
            validate(path);return true;
        }catch(...){return false;}
    }
    static void unhex(Octets value,unsigned char* out,size_t count){
        check(value.size()==count*2);
        for(size_t i=0;i<count;i++){
            auto p=value.data()+2*i;
            auto r=std::from_chars(p,p+2,out[i],16);check(r.ec==std::errc{}&&r.ptr==p+2);
        }
    }
    void validate(const std::wstring& path){
        #include "reader.inc"
        (void)constants;
        auto raw=read(path,256*1024);
        auto doc=JsonObject::Parse(winrt::to_hstring(raw));
        SecureZeroMemory(raw.data(),raw.size());
        unhex(winrt::to_string(doc.GetNamedString(L"key")),aes.data(),aes.size());
        unhex(winrt::to_string(doc.GetNamedString(L"counter")),counter.data(),counter.size());
        constexpr char label[]="save-garage xbox keys v1";
        unsigned char buf[sizeof(label)+112]{};
        memcpy(buf,label,sizeof(label));
        auto pos=buf+sizeof(label);
        memcpy(pos,aes.data(),32);pos+=32;memcpy(pos,counter.data(),16);pos+=16;
        for(auto name:{L"inner",L"outer"}){
            auto words=doc.GetNamedArray(name);check(words.Size()==8);
            auto& target=name[0]==L'i'?inner:outer;
            for(unsigned i=0;i<8;i++){
                unhex(winrt::to_string(words.GetStringAt(i)),pos,4);
                memcpy(&target[i],pos,4);target[i]=_byteswap_ulong(target[i]);pos+=4;
            }
        }
        Bytes want{},digest{};
        unhex(expected,want.data(),32);
        auto status=BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,buf,sizeof(buf),digest.data(),32);
        SecureZeroMemory(buf,sizeof(buf));
        if(status!=0||digest!=want)throw Encrypted{};
    }
    bool authentic(Octets record)const{
        #include "reader.inc"
        (void)expected;
        // The format stores the precomputed HMAC pads in the local profile.
        auto digest=[&](Block state,Octets message){
            std::string bytes(message);bytes.push_back('\x80');
            bytes.append((119-message.size()%64)%64,'\0');
            uint64_t bits=_byteswap_uint64(8ull*(message.size()+64));
            bytes.append(reinterpret_cast<const char*>(&bits),8);
            for(size_t start=0;start<bytes.size();start+=64){
                uint32_t w[64]{};
                for(unsigned i=0;i<16;i++)w[i]=_byteswap_ulong(word(bytes,start+4*i));
                for(unsigned i=16;i<64;i++){
                    auto x=w[i-15],y=w[i-2];
                    w[i]=w[i-16]+w[i-7]+(std::rotr(x,7)^std::rotr(x,18)^(x>>3))+
                        (std::rotr(y,17)^std::rotr(y,19)^(y>>10));
                }
                auto [a,b,c,d,e,f,g,h]=state;
                for(unsigned i=0;i<64;i++){
                    auto t=h+(std::rotr(e,6)^std::rotr(e,11)^std::rotr(e,25))+(g^(e&(f^g)))+constants[i]+w[i];
                    auto u=(std::rotr(a,2)^std::rotr(a,13)^std::rotr(a,22))+((a&b)|(c&(a|b)));
                    h=g;g=f;f=e;e=d+t;d=c;c=b;b=a;a=t+u;
                }
                Block next{a,b,c,d,e,f,g,h};
                for(unsigned i=0;i<8;i++)state[i]+=next[i];
            }
            for(auto& x:state)x=_byteswap_ulong(x);
            return std::string(reinterpret_cast<const char*>(state.data()),32);
        };
        auto covered=record.substr(0,record.size()-32);
        auto tag=digest(outer,digest(inner,covered));
        unsigned diff=0;
        for(unsigned i=0;i<32;i++)diff|=unsigned(tag[i]^record[covered.size()+i]);
        return diff==0;
    }
    static uint32_t checksum(Octets b){
        uint32_t x=0x4bf672ed;
        for(size_t i=0;i<0x170;i++){
            if(i<0x160||i>=0x164)x+=uint32_t(int32_t(int8_t(b[i])));
            x+=x<<10;x^=x>>6;
        }
        x+=x<<3;x^=x>>11;return x+(x<<15);
    }
public:
    bool available(){try{load();return true;}catch(...){return false;}}
    bool select(const std::wstring& path){
        if(!accept(path))return false;
        return RegSetKeyValueW(HKEY_CURRENT_USER,config,L"ReaderProfile",REG_SZ,path.c_str(),
            DWORD((path.size()+1)*sizeof(wchar_t)))==ERROR_SUCCESS;
    }
    ~StoryReader(){SecureZeroMemory(this,sizeof(*this));}
    std::string open(Octets b){
        constexpr size_t header=0x170;
        check(b.size()>=header&&b.size()<=32*1024*1024&&word(b,16)==0x180);
        check((word(b,4)==1||word(b,4)==2)&&b.substr(0x128,4)=="SARC"&&!b[0x130]);
        for(int i=0x12c;i<0x130;i++)check(b[i]>='0'&&b[i]<='9');
        check(checksum(b)==word(b,0x160));
        size_t end=word(b,0x168),packed=word(b,24),decoded=word(b,28);
        check(end<=b.size()&&end>=header+48&&(end-header-32)%16==0);
        check(packed>header&&packed<end-32&&decoded>header&&decoded<=header+limit);
        load();check(authentic(b.substr(0,end)));
        std::string stream(end-header-32,0);
        for(size_t i=0;i<stream.size();i+=16){
            memcpy(stream.data()+i,counter.data(),16);
            for(int j=15;j>=0;j--)if(++counter[j])break;
        }
        BCRYPT_KEY_HANDLE handle=nullptr;
        check(BCryptGenerateSymmetricKey(BCRYPT_AES_ECB_ALG_HANDLE,&handle,nullptr,0,aes.data(),32,0)==0);
        auto ptr=reinterpret_cast<unsigned char*>(stream.data());
        ULONG n=0;
        auto status=BCryptEncrypt(handle,ptr,ULONG(stream.size()),nullptr,nullptr,0,ptr,ULONG(stream.size()),&n,0);
        BCryptDestroyKey(handle);
        check(status==0&&n==stream.size());
        for(size_t i=0;i<n;i++)stream[i]^=b[header+i];
        auto pad=static_cast<unsigned char>(stream.back());
        check(pad>=1&&pad<=16&&packed==header+n-pad);
        for(unsigned i=1;i<=pad;i++)check(stream[n-i]==pad);
        stream.resize(n-pad);
        auto plain=inflate(stream,decoded-header);
        check(plain.compare(0,4,"JSAV")==0&&word(plain,4)==3);
        size_t code=word(plain,8),script=word(plain,12);
        check(code+script>0&&code+script<=4096);
        const auto start=plain.find("{\"CodeSaveBlocks\":[");
        check(start!=plain.npos&&start>=16+(code+script)*20);
        auto body=Octets(plain).substr(start);
        while(!body.empty()&&body.back()==0)body.remove_suffix(1);
        auto document=JsonObject::Parse(winrt::to_hstring(body));
        auto blocks=document.GetNamedArray(L"CodeSaveBlocks");
        auto scripts=document.GetNamedArray(L"ScriptSaveBlocks");
        check(blocks.Size()==code&&scripts.Size()==script);
        for(size_t i=0;i<code+script;i++){
            const size_t at=16+i*20,offset=word(plain,at+12),size=word(plain,at+16);
            check(offset>=start&&offset+size<=plain.size()&&size>0);
            auto section=JsonObject::Parse(winrt::to_hstring(Octets(plain).substr(offset,size)));
            check(section.Size()>0);
            auto data=section.First().Current().Value().GetObject();
            check(data.HasKey(winrt::to_hstring("$0x"+hex(word(plain,at)))));
        }
        return plain;
    }
};
