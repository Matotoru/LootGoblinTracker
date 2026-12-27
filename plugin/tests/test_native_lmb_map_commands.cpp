#include "../cpp/native_lmb_map_commands.h"
#include <cstdio>
#include <cstdlib>
#include <set>
using namespace lootgoblin;
using namespace lootgoblin::lmb_map;
namespace {
unsigned checks=0;
void check(bool v){++checks;if(!v){std::fprintf(stderr,"map command check %u failed\n",checks);std::exit(1);}}
struct Mock {
    bool ready=true,active=false,fail=false,wrong_count=false,off_no_effect=false,remove_no_effect=false;
    int32_t next_handle=33;
    Vec3 pos{};
    std::set<int32_t> present;
    uint64_t unavailable=0, fail_hash=0;
    std::vector<uint64_t> hashes;
    std::vector<uint64_t> args;
    Gate gate(){return Gate{
        [this]{return ready;},[this](uint64_t h){return h!=unavailable;},
        [this](uint64_t h,const uint64_t* a,size_t n,size_t expected){
            hashes.push_back(h);if(n)args.assign(a,a+n);else args.clear();
            Reply r{!fail&&h!=fail_hash,expected,{}};
            if(wrong_count)++r.count;
            if(!r.ok)return r; // status-bearing: zero is not success.
            if(h==waypoint_active){check(n==0&&expected==1);r.cells[0]=active?1:0;}
            if(h==waypoint_coords){check(n==0&&expected==2);auto v=pack_vec3_slots(pos);r.cells={v.xy,v.zw};}
            if(h==set_waypoint){check(n==4&&expected==0&&a[3]==0);pos={bits_to_float(static_cast<uint32_t>(a[0])),bits_to_float(static_cast<uint32_t>(a[1])),bits_to_float(static_cast<uint32_t>(a[2])),0};active=true;}
            if(h==waypoint_off){check(n==0&&expected==0);if(!off_no_effect)active=false;}
            if(h==add_blip){check(n==3&&expected==1&&a[0]==0xFAAB68A9u);auto p=unpack_vec3_slots(a+1);check(p.x==17&&p.y==-18&&p.z==3&&p.w==0);r.cells[0]=static_cast<uint32_t>(next_handle);present.insert(next_handle);}
            if(h==has_blip){check(n==1&&expected==1);r.cells[0]=present.count(static_cast<int32_t>(a[0]));}
            if(h==scale_blip){check(n==2&&expected==1&&bits_to_float(static_cast<uint32_t>(a[1]))==1.25f);r.cells[0]=1;}
            if(h==remove_blip){check(n==1&&expected==0&&a[0]);auto* slot=reinterpret_cast<int32_t*>(static_cast<uintptr_t>(a[0]));check(*slot==33||*slot==34);if(!remove_no_effect){present.erase(*slot);*slot=0;}}
            return r;
        }};}
    size_t calls(uint64_t h){return static_cast<size_t>(std::count(hashes.begin(),hashes.end(),h));}
};
}
int main(){
    Mock m;auto g=m.gate();Waypoint wp;Blips blips;Vec3 p{17,-18,3,0};
    check(!gps_supported({}));check(!blips_supported({}));
    m.ready=false;check(!wp.set(g,p));check(!blips.spawn(g,0xFAAB68A9u,p));check(m.hashes.empty());m.ready=true;
    m.unavailable=waypoint_coords;check(!gps_supported(g));check(!wp.set(g,p)&&m.hashes.empty());m.unavailable=0;
    m.fail_hash=waypoint_active;check(!wp.set(g,p)&&m.calls(set_waypoint)==0);m.fail_hash=0;
    m.wrong_count=true;check(!wp.set(g,p)&&m.calls(set_waypoint)==0);m.wrong_count=false;
    check(wp.set(g,p)&&wp.owned()&&same_xy(*wp.owned(),p));check(m.calls(set_waypoint)==1);
    m.fail_hash=waypoint_active;check(!wp.clear(g)&&wp.owned()&&m.calls(waypoint_off)==0);m.fail_hash=0;
    m.pos.x+=10;check(!wp.clear(g)&&!wp.owned()&&m.calls(waypoint_off)==0);
    check(wp.set(g,p));m.off_no_effect=true;check(!wp.clear(g)&&wp.owned());m.off_no_effect=false;
    check(wp.clear(g)&&!wp.owned()&&!m.active);check(m.calls(waypoint_off)==2);
    m.unavailable=remove_blip;check(!blips_supported(g));check(!blips.spawn(g,0xFAAB68A9u,p)&&m.calls(add_blip)==0);m.unavailable=0;
    check(!blips.scale(g,999,1.25f)&&!blips.remove(g,999));
    auto h=blips.spawn(g,0xFAAB68A9u,p);check(h&&*h==33&&blips.count()==1);
    check(blips.scale(g,*h,1.25f));check(!blips.scale(g,*h,0.2f));
    m.fail_hash=has_blip;check(!blips.remove(g,*h)&&blips.count()==1&&m.calls(remove_blip)==0);m.fail_hash=0;
    m.remove_no_effect=true;check(!blips.remove(g,*h)&&blips.count()==1);m.remove_no_effect=false;
    check(blips.remove(g,*h)&&blips.count()==0);check(!blips.remove(g,*h));
    m.next_handle=34;m.fail_hash=has_blip;check(!blips.spawn(g,0xFAAB68A9u,p)&&blips.count()==1);m.fail_hash=0;
    check(blips.remove(g,34)&&blips.count()==0);check(!blips.spawn(g,0,p));
    std::printf("NativeDirect status-bearing map command mock: %u/%u PASS\n",checks,checks);
}
