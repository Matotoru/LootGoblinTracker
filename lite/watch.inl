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
#include "slots.inl"
bool Refresh(const std::wstring& path,Stamp& applied){
    const auto now=Modified(path);
    if(now==(Stamp::min)())return false;
    if(now==applied)return true;
    try{
        liteio::Progress progress;
        progress.parse(liteio::read(path));
        if(Modified(path)!=now)return false;
        ApplyBurst(Resolve(progress));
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
    if(!watchSource.empty()&&LocalSource(watchSource))Watch(watchSource,L"",(Stamp::min)());
}
bool Watching() const{return watching.load();}
bool WatchError() const{return readError.load();}
private:
void Watch(const std::wstring& source,const std::wstring& first,Stamp stamp){
    StopWatch();
    watching=true;
    watcher=std::thread([this,source,previous=first,stamp]()mutable{
        winrt::init_apartment();
        while(watching){
            if(!previous.empty()||readError)for(int i=0;i<30&&watching;i++)Sleep(100);
            if(!watching)break;
            try{
                auto next=LatestStory(source);
                if(next!=previous)stamp=(Stamp::min)();
                readError=!Refresh(next,stamp);
                if(!readError)previous=next;
            }catch(...){readError=true;}
        }
        winrt::uninit_apartment();
    });
}
