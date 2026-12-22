// Native-only transport. All mutable overlay state is protected by mu_.
using Keys = std::unordered_set<std::string>;
struct Rule{std::string id,cat;double x,y,z;bool verified;unsigned model;bool needsId;};
std::vector<Rule> rules;
Keys weapons,vehicles,animals;
struct Site { std::string id; unsigned model; double x,y,z; };
std::vector<Site> sites;
std::vector<std::string> cats;
std::unordered_map<std::string,std::string> hashes, sprites;
Keys found, rejected, presets[3];
bool saved[3]{}, hide[3]{};
std::wstring profile;
int page=0, tab=0, detail=-1, listPage=0;
std::atomic<bool> failed{false};
std::atomic<uint64_t> revision{0};
std::mutex storage;
SOCKET sock=INVALID_SOCKET;
unsigned short commandPort=8767;
enum class Request { None, Set, Clear };
Request pending=Request::None;
ULONGLONG deadline=0;
std::thread receiver;
std::unordered_map<std::string,AtlasSpriteRect> atlas;
float cell=56;
std::unique_ptr<Gdiplus::Bitmap> sheet;
static constexpr int pageSize=9;
void Wake(){ if(trayHwnd_) PostMessageW(trayHwnd_,WM_OVERLAY_WAKE,0,0); }

bool ReadLite(const std::wstring& file){
    profile=file;
    state_.isNativeMode=true;
    state_.preset="all";
    state_.syncFilters=true;
    state_.gpsKey=VK_F6;
    state_.lang=PRIMARYLANGID(GetUserDefaultUILanguage())==LANG_RUSSIAN?"ru":"en";
    auto pins=std::make_shared<std::vector<OverlayPin>>();
    if(!LoadCatalog(*pins))return false;
    for(auto& p:*pins){
        if(p.cat.rfind("cardset:",0)==0) p.cat="cards";
        p.filterKey=p.cat;
        if(!sprites.count(p.cat)) cats.push_back(p.cat);
        sprites[p.cat]=p.iconKey;
        if(IsCollectibleSubcat(p.cat)||p.cat=="cards"||p.cat=="standouts"||p.cat=="unique-weapons")
            state_.activeCategories.insert(p.cat);
        if(p.cat=="effigies")effigyPins.insert(p.id);
        if(p.cat=="murals")muralPins.insert(p.id);
        if(!p.gameHash.empty() && p.gameHash!="00000000" && p.cat!="encounters"){
            saveGroups[p.gameHash].push_back(p.id);
            if(p.cat=="stunt-jumps"||p.cat=="under-bridges"||p.cat=="knife-flights")stuntKeys.insert(p.gameHash);
            if(p.cat=="unique-weapons")weapons.insert(p.gameHash);
            if(p.cat=="standouts")vehicles.insert(p.gameHash);
            if(p.cat=="hunting")animals.insert(p.gameHash);
            if(p.cat=="standouts"||p.cat=="unique-weapons"||p.cat=="hunting")grouped[p.gameHash].push_back(p.id);
            auto pair=hashes.emplace(p.gameHash,p.id);
            if(!pair.second) pair.first->second.clear();
        }
    }
    const std::vector<std::string> order{"flamingos","yellow-loot-boxes","scoops","hidden-packages","standouts","unique-weapons","cards","encounters","easter-eggs"};
    std::sort(cats.begin(),cats.end(),[&](const auto& a,const auto& b){
        auto x=std::find(order.begin(),order.end(),a),y=std::find(order.begin(),order.end(),b);
        return x==y?a<b:x<y;
    });
    std::ifstream in(file);
    if(in){
        std::string version;
        if(!(in>>version) || version!="LGT-LITE-1") return false;
        int size;
        if(!(in>>state_.lang>>state_.hideFound>>state_.showCheckmarks>>state_.clusterEnabled
            >>state_.showMinimapIcons>>state_.lowGpuMode>>size>>state_.syncDelayMs)) return false;
        state_.pinSize=std::clamp(size,80,130)*.01;
        state_.syncDelayMs=std::clamp(state_.syncDelayMs,-1,150);
        auto read=[&](Keys& keys){
            size_t n;
            if(!(in>>n)||n>100000) return false;
            keys.clear();
            std::string key;
            while(n--){ if(!(in>>key))return false;keys.insert(key); }
            return true;
        };
        if(!read(state_.activeCategories)||!read(found)||!read(rejected))return false;
        for(int i=0;i<3;i++) if(!(in>>saved[i]>>hide[i])||!read(presets[i]))return false;
        int a,b,c;
        if(in>>a>>b>>c && ValidKeys(a,b,c)){state_.gpsKey=a;state_.markKey=b;state_.menuKey=c;
            std::string source;
            if(std::getline(in>>std::ws,source)&&source.size()<131072)watchSource=Utf8ToWide(source);
        }
    } else if(GetFileAttributesW(file.c_str())!=INVALID_FILE_ATTRIBUTES) return false;
    for(auto& p:*pins) p.found=found.count(p.id)!=0;
    pinsSnapshot_=pins;
    isRu_.store(state_.lang=="ru");
    return LoadAtlasMetaFile(rootDir_+L"dashboard\\overlay-atlas.json",cell,atlas);
}
void Persist(std::unique_lock<std::mutex>& lock){
    const auto temp=profile+L"."+std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(GetTickCount64())+L".tmp";
    std::ostringstream out;
    out<<"LGT-LITE-1\n"<<state_.lang<<' '<<state_.hideFound<<' '<<state_.showCheckmarks<<' '
       <<state_.clusterEnabled<<' '<<state_.showMinimapIcons<<' '<<state_.lowGpuMode<<' '
       <<int(std::round(state_.pinSize*100))<<' '<<state_.syncDelayMs<<'\n';
    auto write=[&](const Keys& keys){
        out<<keys.size()<<'\n';
        for(const auto& key:keys)out<<key<<'\n';
    };
    write(state_.activeCategories);write(found);write(rejected);
    for(int i=0;i<3;i++){out<<saved[i]<<' '<<hide[i]<<'\n';write(presets[i]);}
    out<<state_.gpsKey<<' '<<state_.markKey<<' '<<state_.menuKey<<'\n';
    out<<WideToUtf8(watchSource)<<'\n';
    const auto seq=++revision;
    lock.unlock();
    std::lock_guard<std::mutex> io(storage);
    if(revision.load()!=seq)return;
    HANDLE h=CreateFileW(temp.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(h==INVALID_HANDLE_VALUE){failed=true;Wake();return;}
    {
        const auto data=out.str();
        DWORD n=0;
        bool written=WriteFile(h,data.data(),DWORD(data.size()),&n,nullptr)&&n==data.size()&&FlushFileBuffers(h);
        CloseHandle(h);
        failed=!written||!MoveFileExW(temp.c_str(),profile.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH);
        if(failed)DeleteFileW(temp.c_str());
    }
    Wake();
}
void SetFound(const std::string& id,bool value){
    std::unique_lock<std::mutex> lock(mu_);
    if(id.empty())return;
    auto copy=std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
    auto it=std::find_if(copy->begin(),copy->end(),[&](const auto& p){return p.id==id;});
    if(it==copy->end())return;
    it->found=value;
    if(value){found.insert(id);rejected.erase(id);}
    else{found.erase(id);rejected.insert(id);}
    pinsSnapshot_=copy;
    Persist(lock);
}
bool Bind(unsigned short port){
    sock=socket(AF_INET,SOCK_DGRAM,IPPROTO_UDP);
    if(sock==INVALID_SOCKET)return false;
    DWORD ms=200;
    BOOL exclusive=TRUE;
    sockaddr_in a{}; a.sin_family=AF_INET;a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);a.sin_port=htons(port);
    if(setsockopt(sock,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,(char*)&exclusive,sizeof(exclusive))||
       setsockopt(sock,SOL_SOCKET,SO_RCVTIMEO,(char*)&ms,sizeof(ms))||
       bind(sock,(sockaddr*)&a,sizeof(a))){
        closesocket(sock);sock=INVALID_SOCKET;return false;
    }
    return true;
}
std::string Packet(){
    char buf[8192];
    int n=recv(sock,buf,sizeof(buf),0);
    return n>0?std::string(buf,n):"";
}
// Drain a bounded burst and publish at most one new pin snapshot.
void ApplyBurst(const Keys& ids){
    if(ids.empty())return;
    std::unique_lock<std::mutex> lock(mu_);
    std::shared_ptr<std::vector<OverlayPin>> copy;
    for(size_t i=0;i<pinsSnapshot_->size();++i){
        const auto& p=(*pinsSnapshot_)[i];
        if(p.found||!ids.count(p.id)||rejected.count(p.id))continue;
        if(!copy)copy=std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
        (*copy)[i].found=true;
        found.insert(p.id);
    }
    if(!copy)return;
    pinsSnapshot_=copy;
    Persist(lock);
}
void StartReceiver(){receiver=std::thread([this]{Listen();});}
void Listen(){
    winrt::init_apartment();
    while(running_.load()){
        Keys batch;
        for(int i=0;i<64;i++){
            auto msg=Packet();
            if(!msg.empty())Receive(msg,&batch);
            u_long available=0;
            if(ioctlsocket(sock,FIONREAD,&available)||!available)break;
        }
        ApplyBurst(batch);
    }
}
void Receive(const std::string& msg,Keys* batch=nullptr){
    auto mark=[&](const std::string& id){
        if(batch)batch->insert(id);else ApplyBurst(Keys{id});
    };
    const auto type=JsonExtractString(msg,"type");
    auto num=[&](const char* key){return JsonExtractNumber(msg,key,NAN);};
    const double x=num("x"),y=num("y"),z=num("z");
    if(type=="telemetry" && std::isfinite(x)&&std::isfinite(y)){
        std::lock_guard<std::mutex> lock(mu_);
        state_.playerX=x;state_.playerY=y;state_.hasPlayerPos=true;
        const bool open=JsonExtractBool(msg,"map_open",false);
        if(state_.gameMapOpen!=open){state_.gameMapOpen=open;Wake();}
    } else if(type=="progress_update"){
        if(JsonExtractString(msg,"category")=="encounters"||JsonExtractString(msg,"source")=="random_event")return;
        auto h=NormalizePinMatchKey(JsonExtractString(msg,"item_hash"));
        if(h.size()==16)h=h.substr(8);
        if(JsonExtractString(msg,"source")=="runtime_hook"&&(weapons.count(h)||JsonExtractString(msg,"category")=="weapons"))return;
        if(!JsonExtractBool(msg,"collected",true))return;
        auto alias=aliases.find(h);
        if(alias!=aliases.end()&&JsonExtractString(msg,"category")=="vehicles")h=alias->second;
        if(grouped.count(h)){for(const auto& id:grouped.at(h))mark(id);return;}
        auto it=hashes.find(h);
        if(it!=hashes.end()&&!it->second.empty())mark(it->second);
    } else if(type=="live_action_pickup"){
        auto match=Pickup(msg,x,y,z,num("model"),num("radius"));
        if(!match.empty())mark(match);
    } else if(type=="waypoint_ack"||type=="waypoint_removed"){
        std::lock_guard<std::mutex> lock(mu_);
        const auto action=JsonExtractString(msg,"action");
        if(type=="waypoint_removed"){
            if(!state_.hasWaypoint||!(std::hypot(x-state_.wpX,y-state_.wpY)<=1))return;
            state_.hasWaypoint=false;
        }else if(GetTickCount64()>deadline)return;
        else if(pending==Request::Set && action=="set" &&
            std::hypot(x-state_.wpX,y-state_.wpY,z-state_.wpZ)<=.1){
            state_.hasWaypoint=JsonExtractBool(msg,"ok",false);
        }else if(pending==Request::Clear && action=="clear"){
            if(JsonExtractBool(msg,"ok",false)||!JsonExtractBool(msg,"waypoint_active",true))state_.hasWaypoint=false;
        }else return;
        pending=Request::None;
        Wake();
    }
}
bool Command(const char* type,double x,double y,double z){
    sockaddr_in dst{};dst.sin_family=AF_INET;dst.sin_addr.s_addr=htonl(INADDR_LOOPBACK);dst.sin_port=htons(commandPort);
    std::string msg="{\"cmd\":\""+std::string(type)+"\",\"x\":"+std::to_string(x)+",\"y\":"+std::to_string(y)+",\"z\":"+std::to_string(z)+"}";
    return sendto(sock,msg.data(),int(msg.size()),0,(sockaddr*)&dst,sizeof(dst))==int(msg.size());
}
bool Gps(double x,double y,double z,const std::wstring& label){
    std::lock_guard<std::mutex> lock(mu_);
    if(!Command("set_waypoint",x,y,z))return false;
    pending=Request::Set;deadline=GetTickCount64()+4000;
    state_.hasWaypoint=false;state_.wpX=x;state_.wpY=y;state_.wpZ=z;state_.wpNameW=label;Wake();
    return true;
}
std::vector<int> VisibleSites() const {
    std::vector<int> rows;
    if(detail!=-1)for(int i=0;i<int(pinsSnapshot_->size());i++){
        const auto& p=(*pinsSnapshot_)[i];
        if(InView(p) && !(state_.hideFound && p.found))rows.push_back(i);
    }
    return rows;
}
void TriggerDrawerAction(int action){
    std::unique_lock<std::mutex> lock(mu_);
    if(action==42||action>=50000){
        if(trayHwnd_)PostMessageW(trayHwnd_,WM_APP+61,action,0);
        return;
    }
    if(action>=1000){
        size_t index=(action-1000)/2;
        if(index>=pinsSnapshot_->size() || !InView((*pinsSnapshot_)[index]))return;
        auto p=(*pinsSnapshot_)[index];
        lock.unlock();
        if(action%2)SetFound(p.id,!p.found);
        else Gps(p.wx,p.wy,p.gpsZ,p.nameW);
        return;
    }
    if(action>=500 && size_t(action-500)<cats.size()){
        detail=action-500;listPage=0;gamepadFocusIdx_=-1;Wake();return;
    }
    if(action==41){detail=-1;gamepadFocusIdx_=-1;Wake();return;}
    auto& st=state_;
    auto& active=st.activeCategories;
    if(action>=100 && size_t(action-100)<cats.size()){
        const auto& cat=cats[action-100];
        if(!active.erase(cat))active.insert(cat);
    }else if(action>=70&&action<=72){tab=action-70;detail=-1;gamepadFocusIdx_=-1;Wake();return;}
    else if(action>=60&&action<63){
        int i=action-60;presets[i]=active;saved[i]=true;hide[i]=st.hideFound;
    }else if(action>=50&&action<53){
        int i=action-50;if(!saved[i])return;
        active=presets[i];st.hideFound=hide[i];
    }else switch(action){
        case 31:active.insert(cats.begin(),cats.end());break;
        case 32:active.clear();break;
        case 33:case 34:{
            if(tab!=0)return;
            if(detail!=-1){
                int pages=(std::max)(1,(int(VisibleSites().size())+6)/7);
                listPage=(listPage+pages+(action==33?-1:1))%pages;Wake();return;
            }
            int pages=(int(cats.size())+pageSize-1)/pageSize;
            page=(page+pages+(action==33?-1:1))%pages;
            Wake();return;
        }
        case 35:case 36:{
            active.clear();
            for(auto& cat:cats)if(cat=="cards"||(action==35?IsCollectibleSubcat(cat):IsCore100Subcat(cat)))active.insert(cat);
            break;
        }
        case 13:st.hideFound=!st.hideFound;break;
        case 14:st.showCheckmarks=!st.showCheckmarks;break;
        case 15:st.clusterEnabled=!st.clusterEnabled;break;
        case 25:st.lowGpuMode=!st.lowGpuMode;break;
        case 26:st.showMinimapIcons=!st.showMinimapIcons;break;
        case 18:case 19:case 20:st.pinSize=action==18?.8:action==19?1.:1.3;break;
        case 21:st.syncDelayMs=-1;break;
        case 22:case 23:st.syncDelayMs=std::clamp((st.syncDelayMs<0?st.effectiveSyncMs:st.syncDelayMs)+(action==22?-5:5),0,150);break;
        case 39:st.lang=st.lang=="ru"?"en":"ru";isRu_.store(st.lang=="ru");break;
        case 40:if(st.hasWaypoint && Command("clear_waypoint",st.wpX,st.wpY,0)){
            pending=Request::Clear;deadline=GetTickCount64()+4000;
        }Wake();return;
        default:return;
    }
    Persist(lock);
}
