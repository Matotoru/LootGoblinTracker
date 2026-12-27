// Resolve committed SARC containers only. Never traverse junctions or staging folders.
static bool StoryName(const std::wstring& name){
    return name.size()>=8&&name.substr(0,4)==L"SARC"&&name.find_first_not_of(L"0123456789",4)>=8&&
        (name.size()==8||name[8]==L'~')&&!name.ends_with(L".gone")&&!name.ends_with(L".new");
}
static bool Regular(const std::filesystem::path& path){
    auto attrs=GetFileAttributesW(path.c_str());
    return attrs!=INVALID_FILE_ATTRIBUTES&&!(attrs&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY));
}
struct StoryCursor{
    std::wstring file;
    Stamp manifestTime=(Stamp::min)();
    FileRevision applied,manifest;
};
static std::wstring StoryData(const std::filesystem::path& manifest,const FileRevision& revision,const std::string& data){
    namespace fs=std::filesystem;
    using namespace liteio;
    size_t part=0;uintmax_t largest=0;
    fs::path best;bool named=false;
    for(size_t off=0;off<data.size();part++){
        size_t len=word(data,off);off+=4;check(len<=data.size()-off&&part<1026);
        auto value=data.substr(off,len);off+=len;
        if(part<2)continue;
        auto file=manifest.parent_path()/std::to_wstring(part-2);
        if(!_stricmp(value.c_str(),"Save Game Data")){
            check(!named&&Regular(file)&&fs::file_size(file)>0);best=file;named=true;
        }else if(!named&&_stricmp(value.c_str(),"Save Game Header")!=0&&Regular(file)){
            auto size=fs::file_size(file);
            if(size>largest){best=file;largest=size;}
        }
    }
    check(!best.empty()&&ManifestRevision(manifest.wstring())==revision);
    return best.wstring();
}
// An older version can acquire a newer timestamp during a restore.
// Only a version increase breaks a timestamp tie, and only in the same slot.
static bool CanAdvance(const StoryCursor& current,const std::filesystem::path& manifest,
                       unsigned version,Stamp stamp){
    if(current.file.empty())return true;
    const auto previous=std::filesystem::path(current.file).parent_path();
    if(previous.parent_path()!=manifest.parent_path().parent_path())
        return current.manifestTime!=(Stamp::min)()&&stamp>current.manifestTime;
    const auto name=previous.filename().wstring();
    if(name.size()<2||name[0]!=L'v')return false;
    return version>=std::stoull(name.substr(1))&&stamp>=current.manifestTime;
}
static StoryCursor SelectStory(const std::wstring& folder,const StoryCursor& current){
    namespace fs=std::filesystem;
    using namespace liteio;
    const auto rootAttrs=GetFileAttributesW(folder.c_str());
    check(rootAttrs!=INVALID_FILE_ATTRIBUTES&&!(rootAttrs&FILE_ATTRIBUTE_REPARSE_POINT));
    if(!(rootAttrs&FILE_ATTRIBUTE_DIRECTORY))return {folder,(Stamp::min)(),{}, {}};
    StoryCursor latest;
    bool ambiguous=false;
    size_t visited=0;
    size_t remaining=16*1024*1024;
    unsigned reads=0;
    auto scan=[&](auto& self,const fs::path& root,int depth)->void{
        if(depth>6)return;
        const bool story=StoryName(root.filename().wstring());
        std::vector<std::pair<unsigned,fs::path>> versions;
        for(auto& child:fs::directory_iterator(root,fs::directory_options::skip_permission_denied)){
            check(++visited<=30000);
            auto attrs=GetFileAttributesW(child.path().c_str());
            if(attrs==INVALID_FILE_ATTRIBUTES||!(attrs&FILE_ATTRIBUTE_DIRECTORY)||(attrs&FILE_ATTRIBUTE_REPARSE_POINT))continue;
            auto name=child.path().filename().wstring();
            if(name.ends_with(L".new")||name.ends_with(L".gone"))continue;
            if(!story){self(self,child.path(),depth+1);continue;}
            if(name.size()<2||name.size()>11||name[0]!=L'v'||name[1]==L'0'||name.find_first_not_of(L"0123456789",1)!=name.npos)continue;
            auto n=std::stoull(name.substr(1));
            if(n<=UINT32_MAX)versions.emplace_back(unsigned(n),child.path()/L"manifest");
        }
        // Choose by numeric version within one slot, then by manifest time across slots.
        std::sort(versions.rbegin(),versions.rend());
        for(const auto& entry:versions){
            const auto& manifest=entry.second;
            if(!Regular(manifest))continue;
            auto stamp=Modified(manifest.wstring());
            if(stamp==(Stamp::min)())continue;
            // Bound total work even if a selected directory contains thousands
            // of incomplete versions. Exhaustion invalidates this entire poll.
            std::error_code ec;
            const auto bytes=fs::file_size(manifest,ec);
            if(ec||!bytes||bytes>1024*1024)continue;
            check(++reads<=512&&bytes<=remaining);
            remaining-=size_t(bytes);
            try{
                std::string body;
                auto revision=ReadRevision(manifest.wstring(),body,1024*1024);
                stamp=revision.stamp;
                auto file=StoryData(manifest,revision,body);
                // A stale complete version still shadows all its predecessors.
                if(!CanAdvance(current,manifest,entry.first,stamp))break;
                if(stamp>latest.manifestTime){
                    latest.file=std::move(file);
                    latest.manifestTime=stamp;latest.manifest=revision;
                    ambiguous=false;
                }else if(stamp==latest.manifestTime&&file!=latest.file){
                    if(file==current.file){latest.file=std::move(file);latest.manifest=revision;ambiguous=false;}
                    else if(latest.file!=current.file)ambiguous=true;
                }
                break;
            }catch(const Invalid&){
                // The writer can publish a manifest and its data on different polls.
                continue;
            }
        }
    };
    scan(scan,fs::path(folder),0);
    // A cross-slot timestamp tie has no trustworthy ordering. Do not merge a
    // randomly chosen playthrough; retry after a newer commit or explicit folder selection.
    check(!latest.file.empty()&&!ambiguous);
    return latest;
}
static std::wstring LatestStory(const std::wstring& folder){
    return SelectStory(folder,{}).file;
}
