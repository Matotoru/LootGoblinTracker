#include "match.inl"
#include "watch.inl"
std::unordered_map<std::string,std::wstring> notes;
std::unordered_map<std::string,std::string> aliases;
std::unordered_map<std::string,std::vector<std::string>> grouped;
std::unordered_map<std::string,std::wstring> notesRu;
std::unordered_map<std::string,std::vector<std::string>> saveGroups;
Keys stuntKeys,muralPins,effigyPins;
std::wstring query;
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
            sites.clear();rules.clear();stashModels.clear();strictIds.clear();guarded.clear();verified.clear();aliases.clear();notes.clear();notesRu.clear();pins.clear();
            if(file==next&&trayHwnd_)MessageBoxW(nullptr,L"Invalid or locked pins.next.json. Keeping the current catalog.",L"LootGoblin Lite",MB_ICONWARNING);
        }
    }
    return false;
}
bool InView(const OverlayPin& p)const{
    if(detail==-2)return !query.empty()&&StrStrIW(p.nameW.c_str(),query.c_str())!=nullptr;
    return detail>=0&&size_t(detail)<cats.size()&&p.cat==cats[detail];
}
static bool ValidKeys(int a,int b,int c){
    auto ok=[](int k){return (k>=VK_F1&&k<=VK_F12)||(k>='A'&&k<='Z');};
    return ok(a)&&ok(b)&&ok(c)&&a!=b&&a!=c&&b!=c;
}
Keys Resolve(const liteio::Progress& progress){
    Keys results=progress.locations;
    auto match=[&](const std::string& h){
        if(saveGroups.count(h))results.insert(saveGroups.at(h).begin(),saveGroups.at(h).end());
        else if(hashes.count(h)&&!hashes.at(h).empty())results.insert(hashes.at(h));
    };
    for(auto& h:progress.items)if(!weapons.count(h)&&!vehicles.count(h)&&!animals.count(h))match(h);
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
        for(;first!=last;++first)results.insert(first->second);
    }
    for(auto& h:progress.stunts)if(stuntKeys.count(h))match(h);
    if(progress.murals)results.insert(muralPins.begin(),muralPins.end());
    if(progress.effigies)results.insert(effigyPins.begin(),effigyPins.end());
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
        if(!id.empty())results.insert(id);
    }
    return results;
}
public:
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
        msg=Label(p.cat,state_.lang=="ru")+L"\n"+std::to_wstring(int(round(p.wx)))+L" / "+std::to_wstring(int(round(p.wy)))+L"\n\n";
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
        auto path=LatestStory(source);
        auto stamp=Modified(path);
        liteio::Progress progress;
        progress.parse(liteio::read(path));
        liteio::check(stamp!=(Stamp::min)()&&stamp==Modified(path));
        auto ids=Resolve(progress);
        size_t count=0;
        {
            std::lock_guard<std::mutex> guard(mu_);
            for(auto& p:*pinsSnapshot_)if(ids.count(p.id)&&!p.found&&!rejected.count(p.id))count++;
        }
        message=(ru?L"Новых точек для текущего профиля Lite — ":L"New locations for the current Lite profile — ")+std::to_wstring(count);
        if(source!=path)message=L"["+std::filesystem::path(path).parent_path().parent_path().filename().wstring().substr(0,8)+L"] "+message;
        if(count){
            message+=ru?L"\nДобавить их к существующим отметкам?":L"\nMerge with existing progress?";
            if(MessageBoxW(nullptr,message.c_str(),L"LootGoblin Lite",MB_YESNO|MB_TOPMOST)!=IDYES)return;
            ApplyBurst(ids);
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
                Watch(source,path,stamp);
            }
            return;
        }
    }catch(liteio::Encrypted&){message=ru?L"Не найден подходящий локальный профиль чтения Save Garage.":L"Compatible local Save Garage profile required.";}
    catch(...){message=ru?L"Файл повреждён или формат не поддерживается.":L"Unsupported or damaged save.";}
    MessageBoxW(nullptr,message.c_str(),L"LootGoblin Lite",MB_TOPMOST|MB_OK);
}
private:
