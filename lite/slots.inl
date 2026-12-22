// Resolve committed SARC containers only. Never traverse junctions or staging folders.
static bool StoryName(const std::wstring& name){
    return name.size()>=8&&name.substr(0,4)==L"SARC"&&name.find_first_not_of(L"0123456789",4)>=8&&
        (name.size()==8||name[8]==L'~')&&!name.ends_with(L".gone")&&!name.ends_with(L".new");
}
static bool Regular(const std::filesystem::path& path){
    auto attrs=GetFileAttributesW(path.c_str());
    return attrs!=INVALID_FILE_ATTRIBUTES&&!(attrs&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY));
}
static std::wstring LatestStory(const std::wstring& folder){
    namespace fs=std::filesystem;
    using namespace liteio;
    if(!fs::is_directory(folder))return folder;
    auto latest=(Stamp::min)();
    fs::path manifest;
    size_t visited=0;
    auto scan=[&](auto& self,const fs::path& root,int depth)->void{
        if(depth>6)return;
        const bool story=StoryName(root.filename().wstring());
        unsigned version=0;
        fs::path candidate;
        for(auto& child:fs::directory_iterator(root,fs::directory_options::skip_permission_denied)){
            check(++visited<=30000);
            auto attrs=GetFileAttributesW(child.path().c_str());
            if(!(attrs&FILE_ATTRIBUTE_DIRECTORY)||(attrs&FILE_ATTRIBUTE_REPARSE_POINT))continue;
            auto name=child.path().filename().wstring();
            if(name.ends_with(L".new")||name.ends_with(L".gone"))continue;
            if(!story){self(self,child.path(),depth+1);continue;}
            if(name.size()<2||name[0]!=L'v'||name[1]==L'0'||name.find_first_not_of(L"0123456789",1)!=name.npos)continue;
            auto n=std::stoull(name.substr(1));
            auto file=child.path()/L"manifest";
            if(n<=UINT32_MAX&&n>version&&Regular(file)){
                candidate=file;version=unsigned(n);
            }
        }
        if(version){
            auto stamp=Modified(candidate.wstring());
            if(stamp>latest){latest=stamp;manifest=candidate;}
        }
    };
    scan(scan,fs::path(folder),0);
    check(!manifest.empty());
    const auto data=read(manifest.wstring(),1024*1024);
    size_t part=0;uintmax_t largest=0;
    fs::path best;bool named=false;
    for(size_t off=0;off<data.size();part++){
        size_t len=word(data,off);off+=4;check(len<=data.size()-off&&part<1026);
        auto value=data.substr(off,len);off+=len;
        if(part<2)continue;
        auto file=manifest.parent_path()/std::to_wstring(part-2);
        if(!_stricmp(value.c_str(),"Save Game Data")){
            check(!named&&Regular(file));best=file;named=true;
        }else if(!named&&Regular(file)){
            auto size=fs::file_size(file);
            if(size>largest){best=file;largest=size;}
        }
    }
    check(!best.empty());
    return best.wstring();
}
