// Standalone MSVC test. Run only in a fresh staging directory with synthetic data.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shlobj.h>
#include <bcrypt.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Data.Json.h>
#include <atomic>
#include <charconv>
#include <array>
#include <bit>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <thread>
#include <mutex>
#include <unordered_set>
#include <vector>
#include <algorithm>
#include <sstream>
#include "import.h"

namespace fs=std::filesystem;
struct Host {
    std::mutex mu_;
    liteio::Set found;
    void Persist(std::unique_lock<std::mutex>&){}
    liteio::Set Resolve(const liteio::Progress& p){return p.items;}
    void ApplyBurst(const liteio::Set& items,const std::unordered_map<std::string,int>& = {}){
        std::lock_guard lock(mu_);
        found.insert(items.begin(),items.end());
    }
    #include "watch.inl"
public:
    ~Host(){StopWatch();}
    StoryCursor cursor;
    bool tick(const fs::path& root){return Poll(root.wstring(),cursor);}
    void start(const fs::path& path,const fs::path& first={},Stamp applied=(Stamp::min)()){
        StoryCursor initial;
        initial.file=first.wstring();
        if(!first.empty()&&first!=path){
            initial.manifest=ManifestRevision((first.parent_path()/L"manifest").wstring());
            initial.manifestTime=initial.manifest.stamp;
        }
        auto revision=RevisionOf(first.wstring());
        if(revision.valid&&revision.stamp==applied)initial.applied=revision;
        Watch(path.wstring(),std::move(initial));
    }
    bool has(const char* item){
        std::lock_guard lock(mu_);
        return found.count(item)!=0;
    }
};
static std::string manifest(std::initializer_list<std::string> fields){
    std::string result;
    for(const auto& f:fields){
        uint32_t len=uint32_t(f.size());
        result.append(reinterpret_cast<const char*>(&len),4);
        result+=f;
    }
    return result;
}
static void writeFile(fs::path p,const std::string& data){
    fs::create_directories(p.parent_path());
    std::ofstream out(p,std::ios::binary);
    out.exceptions(std::ios::failbit|std::ios::badbit);
    out<<data;
}
static std::string sample(const std::string& id){
    return R"({"CodeSaveBlocks":[{"Name":"e4fcc5fa","Data":{"UniqueCollectibles":{"keys":[")"+id+R"("],"stateFlags":[5]}}}]})";
}
struct Fixture {
    const fs::path root=fs::current_path()/"synthetic";
    const fs::path a=root/"SARC0001~a",b=root/"SARC0002";
    const fs::path first=a/"v1",second=a/"v2";
    const Host::Stamp epoch=Host::Stamp::clock::now()-std::chrono::hours(1);
    const std::string full=manifest({"SARC0001","Story","Save Game Header","Save Game Data"});
    int failures=0;
    Host host;
    void publish(const fs::path& v,int offset,const std::string& m){
        writeFile(v/"manifest",m);
        fs::last_write_time(v/"manifest",epoch+std::chrono::seconds(offset));
    }
    void expect(bool ok,const char* name){
        std::cout<<(ok?"PASS ":"FAIL ")<<name<<std::endl;
        if(!ok)++failures;
    }
    bool selected(const fs::path& source,const fs::path& path){
        try{return fs::path(Host::LatestStory(source.wstring()))==path;}catch(...){return false;}
    }
    void selection(){
        publish(first,200,full);
        writeFile(first/"1",sample("11111111"));
        publish(b/"v1",100,manifest({"SARC0002","Story","Save Game Data"}));
        writeFile(b/"v1"/"0",sample("22222222"));
        expect(selected(root,first/"1"),"newest story by manifest");
        publish(a/"v3.new",600,full);writeFile(a/"v3.new"/"1",sample("33333333"));
        expect(selected(root,first/"1"),"staging ignored");
        publish(second,300,full.substr(0,full.size()-2));
        expect(selected(root,first/"1"),"truncated manifest");
        publish(second,300,manifest({"SARC0001","Story","Save Game Header"}));
        writeFile(second/"0",sample("99999999"));
        expect(selected(root,first/"1"),"header alone cannot be the data");
        publish(second,300,full);
        expect(selected(root,first/"1"),"missing named file");
        writeFile(second/"1","");
        expect(selected(root,first/"1"),"zero bytes");
        writeFile(second/"1",sample("44444444"));
        expect(selected(root,second/"1"),"completed without manifest rewrite");
    }
    void retry(){
        Host::FileRevision stamp;
        expect(host.Refresh((second/"1").wstring(),stamp)&&host.has("44444444"),"initial import");
        const auto good=stamp;
        writeFile(second/"1",R"({"CodeSaveBlocks":[]})");
        fs::last_write_time(second/"1",epoch);
        expect(!host.Refresh((second/"1").wstring(),stamp)&&stamp==good&&host.has("44444444"),"header does not erase progress");
        writeFile(second/"1",sample("66666666"));
        fs::last_write_time(second/"1",epoch);
        expect(host.Refresh((second/"1").wstring(),stamp)&&stamp.stamp==epoch&&host.has("66666666")&&host.has("44444444"),"failed header timestamp is retried");
        writeFile(second/"1",sample("88888888"));
        fs::last_write_time(second/"1",epoch+std::chrono::seconds(3));
        const auto expectedManifest=Host::ManifestRevision((second/"manifest").wstring());
        writeFile(second/"manifest-replacement",full);
        fs::last_write_time(second/"manifest-replacement",expectedManifest.stamp);
        expect(MoveFileExW((second/"manifest-replacement").c_str(),(second/"manifest").c_str(),MOVEFILE_REPLACE_EXISTING)!=0,
               "replace manifest with same mtime and size");
        expect(!host.Refresh((second/"1").wstring(),stamp,expectedManifest)&&stamp.stamp==epoch&&!host.has("88888888"),
               "same-time changed manifest rejected before merge");
    }
    void transitions(){
        expect(host.tick(root)&&host.has("88888888"),"watcher accepts current version");
        fs::rename(second/"manifest",second/"manifest.new");
        expect(!host.tick(root)&&!host.has("11111111")&&host.has("44444444"),"missing manifest cannot roll back within A");
        publish(first,300,full);
        expect(!host.tick(root)&&!host.has("11111111"),"equal-time older version blocked");
        publish(first,310,full);
        expect(!host.tick(root)&&!host.has("11111111"),"touched older version blocked");
        publish(first,200,full);
        fs::rename(a,root/"SARC0001~a.gone");
        expect(!host.tick(root)&&!host.has("22222222")&&host.has("44444444"),"temporary removal of A cannot import older B");
        fs::last_write_time(b/"v1"/"manifest",epoch+std::chrono::seconds(300));
        expect(!host.tick(root)&&!host.has("22222222"),"equal-time alternate story blocked");
        fs::last_write_time(b/"v1"/"manifest",epoch+std::chrono::seconds(100));
        fs::rename(root/"SARC0001~a.gone",a);
        fs::rename(second/"manifest.new",second/"manifest");
        fs::remove(second/"1");
        expect(!host.tick(root)&&!host.has("11111111"),"missing current data blocks rollback");
        writeFile(second/"1",sample("77777777"));
        fs::last_write_time(second/"1",epoch+std::chrono::seconds(1));
        expect(host.tick(root)&&host.has("77777777"),"recover without manifest rewrite");
        fs::remove(second/"1");
        writeFile(b/"v2"/"0",sample("55555555"));
        fs::last_write_time(b/"v2"/"0",epoch+std::chrono::seconds(1));
        publish(b/"v2",400,manifest({"SARC0002","Story","Save Game Data"}));
        expect(host.tick(root)&&host.has("55555555")&&host.has("44444444"),"newer complete B merges even with equal blob time");
        writeFile(b/"v2"/"0",sample("0000000a"));
        fs::last_write_time(b/"v2"/"0",epoch+std::chrono::seconds(1));
        fs::last_write_time(b/"v2"/"manifest",epoch+std::chrono::seconds(420));
        expect(host.tick(root)&&host.has("0000000a"),"new manifest invalidates equal-time blob cache");
        publish(b/"v10",420,manifest({"SARC0002","Story","Save Game Data"}));
        writeFile(b/"v10"/"0",sample("0000000b"));
        expect(host.tick(root)&&host.has("0000000b"),"equal-time higher numeric version accepted");
        fs::last_write_time(b/"v2"/"manifest",epoch+std::chrono::seconds(450));
        expect(selected(b,b/"v10"/"0"),"v10 outranks v2 within a slot");
        Host fromA;
        publish(first,430,full);
        expect(fromA.tick(a)&&fromA.has("11111111"),"pinned baseline between B manifest times");
        expect(fromA.tick(root)&&!fromA.has("0000000a")&&fromA.cursor.file==(first/"1").wstring(),
               "older B version with newer timestamp cannot supersede A");
        publish(first,200,full);
    }
    void malformedEvidence(){
        liteio::Progress p;
        p.parse(R"({"CodeSaveBlocks":[{"Name":"940e954d","Data":{"FlagState":[{"Name":"11110000","StateFlags":128.5},{"Name":"22220000","StateFlags":128}]}},{"Name":"dee848ca","Data":{"Data":[{"Id":"33330000","Status":2048.5},{"Id":"44440000","Status":2048}]}},{"Name":"5399d3f4","Data":{"$0x1abb83d2":[{"$0x00e97e62":{"$data":"xx00000000c0323ac3"},"$0x0c928991":{"$x":1,"$y":2,"$z":3}},{"$0x00e97e62":{"$data":"0x00000000c0323ac3"},"$0x0c928991":{"$x":1,"$y":2,"$z":3}}]}}]})");
        expect(p.locations==liteio::Set{"22220000","44440000"},"fractional location flags never assert completion");
        expect(p.objects.size()==1&&p.objects[0].model==0xc0323ac3u,"malformed container model prefix ignored");
    }
    void stableRevision(){
        const auto dir=root/L"revision";
        const auto slot=dir/L"SARC0014"/L"v1";
        publish(slot,550,full);writeFile(slot/L"1",sample("11110000"));
        fs::last_write_time(slot/L"1",epoch);
        Host seen;
        expect(seen.tick(dir)&&seen.has("11110000"),"revision first import");
        // A copy/restore may preserve the original write time and byte size.
        writeFile(slot/L"replacement",sample("22220000"));
        fs::last_write_time(slot/L"replacement",epoch);
        expect(MoveFileExW((slot/L"replacement").c_str(),(slot/L"1").c_str(),MOVEFILE_REPLACE_EXISTING)!=0,
               "replace blob with same mtime and size");
        expect(seen.tick(dir)&&seen.has("22220000"),"equal-time replacement invalidates cache");
        writeFile(slot/L"1",sample("33330000"));
        fs::last_write_time(slot/L"1",epoch);
        expect(seen.tick(dir)&&seen.has("33330000"),"same-size in-place rewrite invalidates cache");
    }
    void initialTie(){
        const auto tie=root/L"ambiguous";
        auto x=tie/L"SARC0010"/L"v1",y=tie/L"SARC0011"/L"v1";
        publish(x,500,full);writeFile(x/L"1",sample("aaaaaaaa"));
        publish(y,500,full);writeFile(y/L"1",sample("bbbbbbbb"));
        Host ambiguous;
        expect(!ambiguous.tick(tie)&&ambiguous.found.empty(),"initial equal-time different slots not merged arbitrarily");
        fs::last_write_time(y/L"manifest",epoch+std::chrono::seconds(501));
        expect(ambiguous.tick(tie)&&ambiguous.found==liteio::Set{"bbbbbbbb"},"unique newer slot resolves ambiguity");
    }
    void isolation(){
        Host separate;
        expect(separate.tick(a)&&separate.has("11111111")&&!separate.has("55555555"),"independent watcher pins A");
        expect(selected(a,first/"1"),"pinned folder stays in its own story");
        expect(selected(first/"1",first/"1"),"direct input remains direct");
        Host missing;
        missing.cursor.file=(second/"1").wstring();
        expect(!missing.tick(root)&&missing.found.empty(),"missing manual selection cannot import another slot");
        Host handoff;
        handoff.start(root,second/"1",epoch);
        for(int i=0;i<600&&!handoff.has("0000000b")&&!handoff.WatchError();++i)Sleep(10);
        handoff.StopWatch();
        expect(handoff.found==liteio::Set{"0000000b"},"manual A to newer B while A data is missing");
        Host threaded;
        threaded.start(root);
        for(int i=0;i<200&&!threaded.has("0000000b");++i)Sleep(10);
        threaded.StopWatch();
        expect(threaded.found==liteio::Set{"0000000b"},"background worker imports one slot");
        threaded.start(first/"1");
        for(int i=0;i<200&&!threaded.has("11111111");++i)Sleep(10);
        threaded.StopWatch();
        expect(threaded.found==liteio::Set{"0000000b","11111111"},"explicit file switch resets cursor and preserves progress");
    }
};
int main(){
    winrt::init_apartment();
    Fixture test;
    if(!fs::create_directory(test.root))return 2;
    test.selection();
    test.retry();
    test.transitions();
    test.isolation();
    test.initialTie();
    test.stableRevision();
    test.malformedEvidence();
    return test.failures?1:0;
}
