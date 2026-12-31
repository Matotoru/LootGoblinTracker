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
// Persist partial encounter progress separately from completed finds. Store a
// reserved metadata token in the existing v1 rejected section, so old
// profiles and settings remain readable and legacy clients ignore that token.
// Only actual catalog encounter IDs can be recovered as started.
Keys encounterIds, encounterStarted, rangeIds,catalogIds;
using EncounterStates=std::unordered_map<std::string,int>;
std::unordered_map<std::string,std::vector<size_t>> encounterGroups; // immutable after validated catalogue load
int StoredEncounterState(const std::string& id)const{
    return found.count(id)?2:encounterStarted.count(id)?1:0;
}
void WriteEncounterState(OverlayPin& p,int status,bool veto){
    SetEncounterStatus(p,status);
    if(status==2)found.insert(p.id);else found.erase(p.id);
    if(status==1)encounterStarted.insert(p.id);else encounterStarted.erase(p.id);
    if(veto&&status<2)rejected.insert(p.id);else rejected.erase(p.id);
}
// Migration is monotonic for existing legacy marks. Any confirmed completed
// member wins, otherwise started wins. User corrections are group-wide.
void RestoreEncounterGroups(std::vector<OverlayPin>& pins){
    for(const auto& [id,members]:encounterGroups){
        (void)id;
        int maximum=0;bool veto=false;
        for(const auto i:members){
            const auto& p=pins[i];
            maximum=(std::max)(maximum,StoredEncounterState(p.id));
            veto|=rejected.count(p.id)!=0;
        }
        for(const auto i:members)WriteEncounterState(pins[i],maximum,veto);
    }
}
size_t LogicalTotal() const{
    auto total=pinsSnapshot_->size();
    for(const auto& [id,members]:encounterGroups){(void)id;total-=members.size()-1;}
    return total;
}
size_t LogicalFound() const{
    // Keep orphaned personal marks persisted for a possible future return
    // of an old pin; do not inflate the current catalogue's displayed count.
    size_t total=0;
    for(const auto& id:found)total+=catalogIds.count(id);
    for(const auto& [id,members]:encounterGroups){
        (void)id;size_t done=0;
        for(const auto i:members)done+=found.count((*pinsSnapshot_)[i].id);
        if(done)total-=done-1;
    }
    return total;
}
bool CanAdvanceEncounterGroup(const std::string& id,int status)const{
    const auto it=encounterGroups.find(id);
    if(it==encounterGroups.end()||status<1||status>2)return false;
    bool advances=false;
    for(const auto i:it->second){
        const auto& p=(*pinsSnapshot_)[i];
        if(rejected.count(p.id)||status<p.encounterStatus)return false;
        advances|=status>p.encounterStatus;
    }
    return advances;
}
static constexpr const char* encounterStartedPrefix="@encounter-started:";
bool saved[3]{}, hide[3]{};
std::wstring profile;
int page=0, tab=0, detail=-1, listPage=0;
std::atomic<bool> failed{false};
ULONGLONG retryAfter=0; // guarded by mu_; retry idle profile writes at most once per 1.5s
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
    // Generic legacy keys are narrower than the reviewed resolver: only
    // the current exact pin identity and known acquisition/ownership domain
    // from the shipped catalogue may enter its lookup. A future manual map
    // update with changed/unreviewed identities remains displayable/manual.
    struct GenericProof{const char* id;const char* category;const char* hash;const char* title;const char* domain;double x,y,z;};
    // Keep literal data in static storage; constructing thousands of
    // std::string initializer temporaries on the stack can overflow.
    static constexpr GenericProof genericProofRows[]={
#include "generic_proofs.inc"
    };
    static const auto genericProofs=[](){
        std::unordered_map<std::string,const GenericProof*> out;
        out.reserve(std::size(genericProofRows));
        for(const auto& row:genericProofRows)out.emplace(row.id,&row);
        return out;
    }();
    for(auto& p:*pins){
        catalogIds.insert(p.id);
        if(p.cat.rfind("cardset:",0)==0) p.cat="cards";
        p.filterKey=p.cat;
        if(!sprites.count(p.cat)) cats.push_back(p.cat);
        sprites[p.cat]=p.iconKey;
        if(IsCollectibleSubcat(p.cat)||p.cat=="cards"||p.cat=="standouts"||p.cat=="unique-weapons")
            state_.activeCategories.insert(p.cat);
        if(p.cat=="encounters")encounterIds.insert(p.id);
        if(p.cat=="shooting-ranges")rangeIds.insert(p.id);
        if(p.cat=="effigies")effigyPins.insert(p.id);
        if(p.cat=="murals")muralPins.insert(p.id);
        const auto generic=genericProofs.find(p.id);
        if(generic!=genericProofs.end()&&!reviewedPins.count(p.id)&&!completionByHash.count(p.gameHash)){
            const auto& g=*generic->second;
            if(g.hash!=p.gameHash||g.category!=p.cat||p.nameW!=Utf8ToWide(g.title)||
                std::abs(g.x-p.wx)>=.01||std::abs(g.y-p.wy)>=.01||std::abs(g.z-p.wz)>=.01)continue;
            saveGroups[p.gameHash].push_back(p.id);
            genericDomains.emplace(p.gameHash,g.domain);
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
        // A legacy completed mark wins over stale metadata (for example
        // after another version of Lite marked that pin as completed).
        for(auto it=rejected.begin();it!=rejected.end();){
            if(!it->starts_with(encounterStartedPrefix)){++it;continue;}
            const auto id=it->substr(std::char_traits<char>::length(encounterStartedPrefix));
            if(encounterIds.count(id)&&!found.count(id))encounterStarted.insert(id);
            it=rejected.erase(it);
        }
        for(int i=0;i<3;i++) if(!(in>>saved[i]>>hide[i])||!read(presets[i]))return false;
        int a,b,c;
        if(in>>a>>b>>c && ValidKeys(a,b,c)){state_.gpsKey=a;state_.markKey=b;state_.menuKey=c;
            std::string source;
            if(std::getline(in>>std::ws,source)&&source.size()<131072)watchSource=Utf8ToWide(source);
        }
    } else if(GetFileAttributesW(file.c_str())!=INVALID_FILE_ATTRIBUTES) return false;
    RestoreEncounterGroups(*pins);
    for(auto& p:*pins){
        p.found=found.count(p.id)!=0;
        if(p.cat=="encounters")SetEncounterStatus(p,StoredEncounterState(p.id));
    }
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
    write(state_.activeCategories);write(found);
    Keys storedRejected=rejected;
    for(const auto& id:encounterStarted)storedRejected.insert(encounterStartedPrefix+id);
    write(storedRejected);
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
// Resolve the next state under the same lock as the update; an older
// cursor snapshot must not toggle twice or skip a state.
void MarkState(const std::string& id,int status,bool cycle,bool encounterOnly){
    std::unique_lock<std::mutex> lock(mu_);
    if(id.empty()||(!cycle&&(status<0||status>2)))return;
    auto copy=std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
    auto it=std::find_if(copy->begin(),copy->end(),[&](const auto& p){return p.id==id;});
    if(it==copy->end()||(encounterOnly&&it->cat!="encounters"))return;
    if(it->cat=="encounters"){
        const int next=cycle?NextEncounterStatus(*it):status;
        const auto group=encounterGroups.find(it->encounterGroupId);
        if(group==encounterGroups.end())WriteEncounterState(*it,next,true);
        else for(const auto i:group->second)WriteEncounterState((*copy)[i],next,true);
    }else{
        if(!cycle&&status==1)return;
        it->found=cycle?!it->found:status==2;
        if(it->found){found.insert(id);rejected.erase(id);}
        else{found.erase(id);rejected.insert(id);}
    }
    pinsSnapshot_=copy;
    Persist(lock);
}
void SetFound(const std::string& id,bool value){MarkState(id,value?2:0,false,false);}
void SetEncounterState(const std::string& id,int status){MarkState(id,status,false,true);}
void CycleMark(const std::string& id){MarkState(id,0,true,false);}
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
    sockaddr_in peer{};
    int size=sizeof(peer);
    int n=recvfrom(sock,buf,sizeof(buf),0,reinterpret_cast<sockaddr*>(&peer),&size);
    return n>0 && peer.sin_addr.s_addr==htonl(INADDR_LOOPBACK)?std::string(buf,n):"";
}
// Drain a bounded burst and publish at most one new pin snapshot.
void ApplyBurst(const Keys& ids,const EncounterStates& groupStates={}){
    if(ids.empty()&&groupStates.empty()&&!failed.load())return;
    std::unique_lock<std::mutex> lock(mu_);
    std::shared_ptr<std::vector<OverlayPin>> copy;
    for(size_t i=0;i<pinsSnapshot_->size();++i){
        const auto& p=(*pinsSnapshot_)[i];
        // A literal location ID is never discovery/completion proof.
        // Only separately validated group status from a single save may
        // update an exact reviewed event.
        if(p.cat=="encounters"||p.found||!ids.count(p.id)||rejected.count(p.id))continue;
        if(!copy)copy=std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
        (*copy)[i].found=true;
        found.insert(p.id);
    }
    for(const auto& [id,status]:groupStates){
        if(!CanAdvanceEncounterGroup(id,status))continue;
        if(!copy)copy=std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
        for(const auto i:encounterGroups.at(id))WriteEncounterState((*copy)[i],status,false);
    }
    if(!copy){
        // The socket has a bounded receive timeout, so even an idle game (or
        // only duplicate packets) gets a chance to persist the latest state.
        // A temporary sharing lock must not lose explicit rejections on exit.
        const auto now=GetTickCount64();
        if(failed.load()&&now>=retryAfter){retryAfter=now+1500;Persist(lock);}
        return;
    }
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
public:
std::wstring PositionStatus(){
    std::lock_guard<std::mutex> lock(mu_);
    if(!positionTick_ || GetTickCount64()-positionTick_>3000)return {};
    wchar_t coords[112]{};
    swprintf_s(coords,L"VISE  X %.1f  Y %.1f  Z %.1f",state_.playerX,state_.playerY,positionZ_);
    return coords;
}
private:
ULONGLONG positionTick_=0;
double positionZ_=0;
std::string telemetrySender_;
uint64_t telemetrySeq_=0,telemetryStamp_=0;
static uint64_t TelemetryUtcMs(){
    FILETIME ft{};
    GetSystemTimeAsFileTime(&ft);
    return ((uint64_t(ft.dwHighDateTime)<<32)|ft.dwLowDateTime)/10000ULL-11644473600000ULL;
}
void ReceiveTelemetry(const std::string& msg){
    using namespace liteio;
    try {
        const auto packet=JsonObject::Parse(winrt::to_hstring(msg));
        if(packet.GetNamedString(L"type")!=L"telemetry" ||
            packet.GetNamedString(L"source",L"")==L"mock_player")return;
        const auto pos=packet.HasKey(L"pos")?packet.GetNamedObject(L"pos"):packet;
        const double x=pos.GetNamedNumber(L"x"),y=pos.GetNamedNumber(L"y"),z=pos.GetNamedNumber(L"z",NAN);
        if(!std::isfinite(x)||!std::isfinite(y))return;
        const bool direct=packet.HasKey(L"runtime_profile")||packet.HasKey(L"runtime_capabilities");
        if(direct && (packet.GetNamedString(L"runtime_profile")!=L"lmb_native" ||
            packet.GetNamedNumber(L"runtime_capabilities")!=1 || !std::isfinite(z)))return;
        const bool stamped=direct||packet.HasKey(L"sender_id")||packet.HasKey(L"sender_seq");
        const double ts=packet.HasKey(L"ts")?packet.GetNamedNumber(L"ts"):0;
        const auto wall=TelemetryUtcMs();
        if((stamped||ts>=1e12) && (!std::isfinite(ts)||ts<1e12||std::floor(ts)!=ts||
            ts>double(wall)+1000 || double(wall)-ts>=3000))return;
        std::string sender;
        double seq=0;
        if(stamped){
            sender=winrt::to_string(packet.GetNamedString(L"sender_id"));
            seq=packet.GetNamedNumber(L"sender_seq");
            if(sender.size()!=32||sender.find_first_not_of("0123456789abcdef")!=std::string::npos||
                !std::isfinite(seq)||seq<1||seq>9007199254740991.0||std::floor(seq)!=seq)return;
        }
        const bool open=!direct && packet.GetNamedBoolean(L"map_open",false);
        std::lock_guard<std::mutex> lock(mu_);
        const auto now=GetTickCount64();
        if(positionTick_ && now-positionTick_<=3000 && (!direct || sender!=telemetrySender_))return;
        if(stamped){
            if(sender==telemetrySender_ && (uint64_t(seq)<=telemetrySeq_ || uint64_t(ts)<telemetryStamp_))return;
            telemetrySender_=sender;
            telemetrySeq_=uint64_t(seq);
            telemetryStamp_=uint64_t(ts);
        }
        positionTick_=direct?now:0;
        if(direct){pending=Request::None;state_.hasWaypoint=false;}
        state_.playerX=x;state_.playerY=y;state_.hasPlayerPos=true;
        positionZ_=z;
        if(state_.gameMapOpen!=open){state_.gameMapOpen=open;Wake();}
    }catch(const winrt::hresult_error&){return;}
}
void Receive(const std::string& msg,Keys* batch=nullptr){
    auto mark=[&](const std::string& id){
        if(encounterIds.count(id)||rangeIds.count(id)||effigyPins.count(id))return;
        if(batch)batch->insert(id);else ApplyBurst(Keys{id});
    };
    const auto type=JsonExtractString(msg,"type");
    if(type=="telemetry")return ReceiveTelemetry(msg);
    auto num=[&](const char* key){return JsonExtractNumber(msg,key,NAN);};
    const double x=num("x"),y=num("y"),z=num("z");
    if(positionTick_){
        // Only a new normal telemetry sample may restore live actions.
        return;
    } else if(type=="progress_update"||type=="hoop_score_update"){
        try{
            using namespace liteio;
            const auto payload=JsonObject::Parse(winrt::to_hstring(msg));
            auto str=[&](const wchar_t* name){return winrt::to_string(payload.GetNamedString(name,L""));};
            if(str(L"type")!=type)return;
            if(payload.HasKey(L"collected")&&(payload.GetNamedValue(L"collected").ValueType()!=JsonValueType::Boolean||
               !payload.GetNamedBoolean(L"collected")))return;
            const auto category=str(L"category"),source=str(L"source");
            if(category=="encounters"||source=="random_event")return;
            auto h=WireHash(str(L"item_hash"));
            if(type=="hoop_score_update"||completionByHash.count(h)){
                for(const auto& id:ReviewedLive(payload,h,type))mark(id);
                return;
            }
            if(h.empty())return; // reject nonzero high words instead of accepting truncation aliases
            const auto domain=genericDomains.find(h);
            if(domain==genericDomains.end())return;
            const auto native=WireNative(str(L"native_id"));
            // Exact rare preset proof is currently save-only. Generic
            // vehicle spec statistics and animal totals are not that proof.
            if(domain->second=="vehicle"||domain->second=="animal")return;
            if(domain->second=="weapon"){
                if(category!="weapons"||source!="weapon_owned"||
                   (!native.empty()&&native!="0368842118780fa2"&&native!="770bd74372134fd0"))return;
            }else if(domain->second=="stunt"){
                if(category!="stunts"||source!="runtime_hook"||native!="37fd10c1898043d5")return;
            }else if(domain->second=="collectible"){
                if(category!="collectibles"||native!="b2c37e9607c2c225"||
                   (source!="runtime_hook"&&source!="collectible_pickup"))return;
            }else return;
            if(grouped.count(h)){for(const auto& id:grouped.at(h))mark(id);return;}
            auto it=hashes.find(h);
            if(it!=hashes.end()&&!it->second.empty())mark(it->second);
        }catch(...){return;}
    } else if(type=="live_action_pickup"){
        auto match=Pickup(msg,x,y,z,num("model"),num("radius"));
        if(!match.empty()&&!reviewedPins.count(match))mark(match);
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
    if(positionTick_)return false;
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
        if(action%2)CycleMark(p.id);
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
