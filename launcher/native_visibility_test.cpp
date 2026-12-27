#include "native_visibility.h"
#include <cassert>
#include <cstdio>
#include <limits>
using namespace lootgoblin_overlay;
int main(){
    assert(!mapSnapshotFresh(0,0));
    assert(mapSnapshotFresh(1000000,1000000));
    assert(mapSnapshotFresh(1000000,1499999));
    assert(!mapSnapshotFresh(1000000,1500000));
    assert(!mapSnapshotFresh(1000000,50000000));
    assert(mapSnapshotFresh(50000000,50001000)); // Recovery
    assert(mapSnapshotFresh(1010000,1000000));
    assert(!mapSnapshotFresh(1010001,1000000));
    assert(!mapSnapshotFresh(UINT64_MAX,1)); // no overflow on invalid stamp
    assert(mapWindowOwner(200,200));
    assert(!mapWindowOwner(200,201));
    assert(!mapWindowOwner(200,0));
    assert(!mapWindowOwner(0,0));
    for (float scale : {1.f,1.25f,1.5f,1.75f,2.f}){
        for (auto width : {320.f,1920.f,3440.f,3840.f}){
            for(auto height : {200.f,1080.f,1440.f,2160.f}){
                const auto r=mapHudRect(width,height,scale);
                assert(r.top==68.f*scale && r.bottom<=height && r.top<r.bottom);
                assert(r.contains(0,r.top));assert(r.contains(width,r.bottom));
                assert(!r.contains(width+1,r.top));
                assert(!r.contains(width/2,r.top-1));
                assert(!r.contains(width/2,r.bottom+1));
                assert(!r.contains(std::numeric_limits<float>::quiet_NaN(),r.top));
            }
        }
    }
    MapKeyboardNeutralGate g;
    assert(!g.update(true));assert(!g.update(true));
    assert(g.update(false));assert(g.update(true));assert(g.update(true));
    g.reset();assert(!g.update(true));assert(g.update(false));assert(g.update(true));
    std::puts("PASS native visibility, HUD geometry (80 cases), focus rearm");
}
