#include "native_visibility.h"
#include <cassert>
#include <cstdio>
#include <limits>
using namespace lootgoblin_overlay;

static void testHudBands(){
    for (float scale : {1.f,1.25f,1.5f,1.75f,2.f}){
        for (auto width : {320.f,1920.f,3440.f,3840.f}){
            for(auto height : {200.f,1080.f,1440.f,2160.f}){
                const auto r=mapHudRect(width,height,scale);
                assert(r.top>=68.f*scale && r.bottom<=height && r.top<r.bottom);
                if(height>=136*scale) assert(r.bottom<=height-56.f*scale);
                assert(r.contains(r.left,r.top));assert(r.contains(r.right,r.bottom));
                assert(r.contains(width*.5f,(r.top+r.bottom)*.5f));
                assert(r.contains(width-1,r.bottom));
                assert(!r.contains(width+1,r.top));
                assert(!r.contains(width/2,r.top-1));
                assert(!r.contains(width/2,r.bottom+1));
                assert(!r.contains(std::numeric_limits<float>::quiet_NaN(),r.top));
            }
        }
    }
    // Do not increase the existing vertical margins with resolution.
    for (auto h : {720.f,1080.f,1440.f,2160.f}) {
        for (auto aspect : {4.f/3,16.f/9,21.f/9,32.f/9}) {
            const float w=h*aspect;
            const auto r=mapHudRect(w,h,1.f);
            assert(r.top==68.f && !r.contains(w*.5f,67.f));
            assert(r.bottom==h-56.f && !r.contains(w*.5f,h-55.f));
            assert(r.contains(w-1,h*.5f)); // no guessed legend width
            assert(r.contains(w*.5f,h*.5f) && r.contains(w*.72f,h*.5f));
            if(aspect>2) assert(r.contains(w*.82f,h*.5f));
        }
    }
}

static void testCardPlacement(){
    for(float drawer : {296.f,392.f,592.f,784.f}){
        const auto open=mapHudRect(1920,1080,1.f,drawer);
        assert(!open.contains(drawer-1,540) && open.contains(drawer+24,540));
        assert(mapHudRect(1920,1080,1.f).contains(drawer-1,540));
        for(auto scale : {1.f,1.25f,2.f}){
            const float w=248*scale,h=92*scale;
            for(float x : {open.left+1,960.f,open.right-1}){
                for(float y : {open.top+1,540.f,open.bottom-1}){
                    const auto card=open.placeCard(x,y,w,h,20*scale);
                    assert(open.contains(card.left,card.top));
                    assert(open.contains(card.right,card.bottom));
                    assert(card.right-card.left==w && card.bottom-card.top==h);
                    if(x==open.left+1) assert(card.left>=x+20*scale);
                    if(x==open.right-1) assert(card.right<=x-20*scale);
                }
            }
        }
    }
    const auto covered=mapHudRect(320,200,2,392);
    assert(!covered.valid() && !covered.placeCard(100,150,20,6,2).valid());
    assert(mapHudRect(320,200,2).placeCard(100,150,20,6,2).valid());
    assert(!covered.contains(320,150) && !covered.contains(160,150));
    assert(!covered.placeCard(100,150,496,184,40).valid());
    assert(!mapHudRect(320,200,2).placeCard(100,150,496,184,40).valid());
    const auto narrow=mapHudRect(1024,720,2,60);
    const auto below=narrow.placeCard(510,360,496,148,36);
    assert(below.valid() && below.top>=396);
    const auto above=narrow.placeCard(510,600,496,148,36);
    assert(above.valid() && above.bottom<=564);
    assert(!narrow.placeCard(510,360,496,406,36).valid());
}

static void testMapSelection(){
    const auto full=mapHudRect(1920,1080,1);
    const auto panel=mapHudRect(1920,1080,1,392);
    for(float hit : {20.f,22.f}){
        assert(full.hit(390,400,393,400,hit));
        assert(!panel.hit(390,400,393,400,hit));
        assert(!panel.hit(393,400,390,400,hit));
        assert(panel.hit(400,400,403,400,hit));
        assert(!panel.hit(400,400,440,400,hit));
        assert(!panel.hit(400,panel.top-1,400,panel.top+1,hit));
        assert(!panel.hit(400,panel.bottom-1,400,panel.bottom+1,hit));
        assert(panel.hit(400,400,400,421,hit)==(hit>21.f));
        assert(!full.hit(full.right+1,400,full.right-1,400,hit));
    }
    float best=22;
    assert(panel.hit(400,400,403,404,best,&best) && best==5);
    assert(!panel.hit(400,400,412,400,best,&best) && best==5);
    assert(panel.hit(400,400,402,400,best,&best) && best==2);
}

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
    testHudBands();
    testCardPlacement();
    testMapSelection();
    PausePinLayer layer;
    const auto area=mapHudRect(1920,1080,1);
    layer.observe(true,11,true);
    layer.hidden=true;
    layer.observe(false,11,false); // stale frame
    layer.observe(true,0,false);   // no owner
    layer.observe(true,11,true);
    const auto muted=layer.clip(area);
    assert(!muted.valid() && !muted.contains(0,0) && !muted.hit(500,500,500,500,22));
    assert(!muted.placeCard(500,500,200,80,20).valid());
    layer.observe(true,11,false);
    layer.observe(true,11,true);
    assert(layer.clip(area).hit(500,500,500,500,22));
    layer.hidden=true;
    layer.observe(true,12,true);
    assert(!layer.hidden && layer.owner==12);
    MapKeyboardNeutralGate g;
    assert(!g.update(true));assert(!g.update(true));
    assert(g.update(false));assert(g.update(true));assert(g.update(true));
    g.reset();assert(!g.update(true));assert(g.update(false));assert(g.update(true));
    std::puts("PASS native visibility, HUD geometry, hover cards, selection, focus rearm");
}
