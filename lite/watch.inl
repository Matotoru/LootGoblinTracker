std::thread watcher;
std::wstring watchSource;
static bool LocalSource(const std::wstring& s){
    return s.size()>3&&s.size()<32768&&s[1]==L':'&&s[2]==L'\\'&&
        s.find_first_of(L"\n\r")==s.npos&&GetDriveTypeW(s.substr(0,3).c_str())==DRIVE_FIXED;
}
std::atomic<bool> watching{false},readError{false};
using Stamp=std::filesystem::file_time_type;
static Stamp Modified(const std::wstring& path){
    std::error_code ec;
    auto value=std::filesystem::last_write_time(path,ec);
    return ec?(Stamp::min)():value;
}
// File write time alone is not a revision: Windows copy/restore can retain it,
// and in-place rewrites can retain both length and LastWriteTime.
struct FileRevision{
    Stamp stamp=(Stamp::min)();
    uint64_t size=0,id=0,write=0,change=0;
    DWORD volume=0;
    std::array<unsigned char,32> digest{};
    bool valid=false;
    bool operator==(const FileRevision&)const=default;
};
static FileRevision RevisionOf(const std::wstring& path){
    FileRevision value;
    auto h=CreateFileW(path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
                       nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
    if(h==INVALID_HANDLE_VALUE)return value;
    BY_HANDLE_FILE_INFORMATION info{};
    FILE_BASIC_INFO basic{};
    const auto ok=GetFileInformationByHandle(h,&info)&&GetFileInformationByHandleEx(h,FileBasicInfo,&basic,sizeof(basic));
    if(ok&&!(info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY))){
        value.stamp=Modified(path);
        value.size=(uint64_t(info.nFileSizeHigh)<<32)|info.nFileSizeLow;
        value.id=(uint64_t(info.nFileIndexHigh)<<32)|info.nFileIndexLow;
        value.write=uint64_t(basic.LastWriteTime.QuadPart);
        value.change=uint64_t(basic.ChangeTime.QuadPart);
        value.volume=info.dwVolumeSerialNumber;
        value.valid=value.stamp!=(Stamp::min)();
    }
    CloseHandle(h);
    return value;
}
// Metadata may coalesce rapid in-place writes. Hash the bounded bytes we
// already read, and only parse a changed blob. No hashes or save bytes persisted.
static FileRevision ReadRevision(const std::wstring& path,std::string& bytes,size_t max=liteio::limit){
    auto before=RevisionOf(path);
    liteio::check(before.valid);
    bytes=liteio::read(path,max);
    liteio::check(RevisionOf(path)==before&&bytes.size()==before.size);
    BCRYPT_ALG_HANDLE alg=nullptr;
    liteio::check(BCryptOpenAlgorithmProvider(&alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)>=0);
    const auto rc=BCryptHash(alg,nullptr,0,reinterpret_cast<PUCHAR>(bytes.data()),ULONG(bytes.size()),
                            before.digest.data(),ULONG(before.digest.size()));
    BCryptCloseAlgorithmProvider(alg,0);
    liteio::check(rc>=0);
    return before;
}
static FileRevision ManifestRevision(const std::wstring& path){
    std::string body;
    return ReadRevision(path,body,1024*1024);
}
#include "slots.inl"
static bool StableManifest(const std::wstring& path,const FileRevision& manifest){
    return !manifest.valid||ManifestRevision((std::filesystem::path(path).parent_path()/L"manifest").wstring())==manifest;
}
static bool StableStory(const std::wstring& path,const FileRevision& file,const FileRevision& manifest={}){
    try{
        std::string bytes;
        return file.valid&&ReadRevision(path,bytes)==file&&StableManifest(path,manifest);
    }catch(...){return false;}
}
bool Refresh(const std::wstring& path,FileRevision& applied,const FileRevision& manifest={}){
    try{
        std::string bytes;
        const auto now=ReadRevision(path,bytes);
        if(!StableManifest(path,manifest))return false;
        if(now==applied)return true;
        liteio::Progress progress;
        progress.parse(bytes);
        if(!StableStory(path,now,manifest))return false;
        ApplyBurst(Resolve(progress),progress.encounterStatuses);
        applied=now;
        return true;
    }catch(...){return false;}
}
public:
void StopWatch(){
    watching=false;
    if(watcher.joinable())watcher.join();
    readError=false;
}
void RememberWatch(const std::wstring& path){
    std::unique_lock<std::mutex> lock(mu_);
    watchSource=path;
    Persist(lock);
}
void ResumeWatch(){
    if(!watchSource.empty()&&LocalSource(watchSource))Watch(watchSource,{});
}
bool Watching() const{return watching.load();}
bool WatchError() const{return readError.load();}
private:
bool Poll(const std::wstring& source,StoryCursor& current){
    try{
        auto next=SelectStory(source,current);
        // Lite merges progress permanently. A temporary gap must not import
        // another playthrough or an older version of the active slot.
        if(next.manifestTime<current.manifestTime)return false;
        if(next.file==current.file&&next.manifest==current.manifest)next.applied=current.applied;
        if(!Refresh(next.file,next.applied,next.manifest))return false;
        current=std::move(next);
        return true;
    }catch(const liteio::Invalid&){
        return false; // No complete, eligible story in this poll.
    }catch(const std::filesystem::filesystem_error&){
        return false; // The source is temporarily inaccessible.
    }catch(...){
        if(!readError.load())OutputDebugStringW(L"Lite: unexpected error selecting a story slot.\n");
        return false;
    }
}
void Watch(const std::wstring& source,StoryCursor current){
    StopWatch();
    watching=true;
    watcher=std::thread([this,source,current]()mutable{
        try{winrt::init_apartment();}
        catch(const winrt::hresult_error&){readError=true;watching=false;return;}
        while(watching){
            if(!current.file.empty()||readError)for(int i=0;i<30&&watching;i++)Sleep(100);
            if(!watching)break;
            readError=!Poll(source,current);
        }
        winrt::uninit_apartment();
    });
}
