#define LGT_NATIVE_VISE_MOCK_ONLY
#include "native_vise_story_gate.h"
#include "native_vise_candidate_gate.h"
#include <cassert>
#include <cstdio>

using namespace lootgoblin::native_vise::candidate;
using lootgoblin::native_vise_progress::read_collectible_count;
using lootgoblin::kCollectibleHashes;
namespace {
unsigned checks=0;
void check(bool value){assert(value);++checks;}
StorySample sample(const LoadedSlot& slot,uint64_t sequence,uint64_t owner=7){
    return {kStory000,kStory000,false,false,false,OwnerTick{owner,sequence,true},slot};
}
void arm(StoryGate& g,const LoadedSlot& slot,uint64_t& seq,uint64_t owner=7){
    for(unsigned i=0;i<StoryGate::armTicks;++i){
        auto s=sample(slot,++seq,owner);auto t=g.begin(s);
        check(t.has_value()&&!t->actionAllowed);
        check(!g.ready(*t,s));
        check(!g.end(*t,s));
        check(g.streak()==i+1);
    }
    check(g.armed());
}
struct Mock {
    StorySample state;
    bool breakOwner=false,breakSlot=false,outerFail=false;
    unsigned calls=0;
};
vise_status_t VISE_CALL resolve(void*,vise_str_view_t name,uint64_t* out){
    for(const auto& b:bindings)if(std::string_view(name.data,name.len)==b.canonical){*out=b.hash;return VISE_OK;}
    return VISE_ERR_NOT_FOUND;
}
vise_status_t VISE_CALL invoke(void* ctx,uint64_t hash,vise_native_ctx_v1* call){
    auto& m=*static_cast<Mock*>(ctx);++m.calls;
    check(hash==lootgoblin::native_vise_progress::kCollectableFound&&call->arg_count==1);
    call->return_count=4;call->returns[0]=1;
    if(m.breakOwner)m.state.owner->trusted=false;
    if(m.breakSlot)++m.state.loaded->generation;
    return m.outerFail?VISE_ERR_UNAVAILABLE:VISE_OK;
}
}
int main(){
    const LoadedSlot a{"mock-profile","mock-record-A",1},b{"mock-profile","mock-record-B",2},a2{"mock-profile","mock-record-A",3};
    // Story mode cannot serve as loaded slot identity, even after 100 ticks.
    {
        StoryGate g;for(unsigned i=1;i<=100;i++)check(!g.begin(sample(a,i)));
        check(!g.armed()&&!g.latched());
        check(!g.report_load({a,false}));
        check(!g.begin(sample(a,101)));
    }
    // Thirty complete positive before/after callback pairs before permission.
    {
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq);auto t=g.begin(s);check(t&&t->actionAllowed);
        check(g.ready(*t,s));check(g.end(*t,s));check(!g.end(*t,s));check(g.armed());
    }
    // Unknown, loading, restoring, mismatch and untrusted owner deny + revoke
    // old slot authority; never treat unconfirmed derived defaults as Story000.
    for(unsigned i=0;i<12;i++){
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq);
        switch(i){
            case 0:s.current.reset();break;
            case 1:s.requested.reset();break;
            case 2:s.current=0xFF2E93E0u;s.requested=0xFF2E93E0u;break;
            case 3:s.requested=0x31B22B23u;break;
            case 4:s.phaseTransition.reset();break;
            case 5:s.loadPending.reset();break;
            case 6:s.restorePending.reset();break;
            case 7:s.loadPending=true;break;
            case 8:s.restorePending=true;break;
            case 9:s.owner->trusted=false;break;
            case 10:s.loaded.reset();break;
            case 11:s.owner.reset();break;
        }
        check(!g.begin(s)&&!g.latched()&&!g.armed());
        check(!g.begin(sample(a,++seq))); // same mode without new load event insufficient
        check(!g.report_load({a,true})); // stale generation cannot reauthorize
    }
    // Known other content or explicit mode-transition phase latches process.
    for(unsigned i=0;i<4;i++){
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq);
        if(i==0)s.current=kKnownOtherModes[0];
        if(i==1)s.requested=kKnownOtherModes[1];
        if(i==2)s.phaseTransition=true;
        if(i==3){s.current.reset();s.requested=kKnownOtherModes[2];}
        check(!g.begin(s)&&g.latched()&&!g.armed());
        check(!g.report_load({b,true}));
        for(unsigned n=0;n<40;n++)check(!g.begin(sample(b,++seq)));
    }
    // A -> B -> A, all samples look Story000; only a separate trusted
    // successful load generation distinguishes them. Old pending results and
    // old load events may never transfer or revoke the newer generation.
    {
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto stale=g.begin(sample(a,++seq));check(stale&&stale->actionAllowed);
        check(g.report_load({b,true}));check(!g.armed());
        check(!g.report_load({a,true}));
        auto firstB=sample(b,++seq);auto t=g.begin(firstB);check(t&&!t->actionAllowed);
        check(!g.ready(*stale,sample(a,seq-1)));
        check(!g.end(*stale,sample(a,seq-1))); // old ticket does not poison B
        check(!g.end(*t,firstB)&&g.streak()==1);
        for(unsigned i=1;i<30;i++){auto s=sample(b,++seq);auto x=g.begin(s);check(x&&!x->actionAllowed);check(!g.end(*x,s));}
        check(g.armed());auto lastB=sample(b,++seq);auto oldB=g.begin(lastB);check(oldB&&oldB->actionAllowed);
        check(g.report_load({a2,true})&&!g.armed());
        check(!g.report_load({b,true}));
        check(!g.end(*oldB,lastB));
        arm(g,a2,seq);
        auto now=sample(a2,++seq);auto n=g.begin(now);check(n&&n->actionAllowed);
        auto wrong=now;wrong.loaded=a;check(!g.ready(*n,wrong)&&!g.end(*n,now));
    }
    // Owner change or skipped tick breaks consecutive arm; repeated or
    // overlapping callback is rejected, including a delayed old-owner ABA.
    {
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq,8);auto t=g.begin(s);check(t&&!t->actionAllowed);check(!g.end(*t,s));check(g.streak()==1);
        seq+=2;s=sample(a,seq,8);t=g.begin(s);check(t&&!t->actionAllowed);check(!g.end(*t,s)&&g.streak()==1);
        check(!g.begin(sample(a,seq-1,7)));check(!g.armed());
    }
    {
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq);auto t=g.begin(s);check(t&&t->actionAllowed);
        check(!g.begin(s));check(!g.end(*t,s));
    }
    // Trusted but different owner or sequence at the second sample also
    // invalidates the action; explicit post-transition latches.
    for(unsigned i=0;i<4;i++){
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        auto s=sample(a,++seq);auto t=g.begin(s);check(t&&t->actionAllowed);
        auto after=s;
        if(i==0)++after.owner->owner;
        if(i==1)++after.owner->sequence;
        if(i==2)after.requested=kKnownOtherModes[0];
        if(i==3)after.restorePending=true;
        check(!g.end(*t,after)&&!g.armed());
        check(g.latched()==(i==2));
    }
    // State changes in the very same callback prevent publication. Check
    // actual disconnected candidate Adapter before/after raw mock invocation.
    for(unsigned i=0;i<5;i++){
        StoryGate g;uint64_t seq=0;check(g.report_load({a,true}));arm(g,a,seq);
        Mock m{sample(a,++seq)};auto t=g.begin(m.state);check(t&&t->actionAllowed);
        vise_host_api_v1 api{};api.ctx=&m;api.resolve_native_name=resolve;api.invoke_native=invoke;
        Adapter adapter(api,[&]{return g.ready(*t,m.state);});auto native=adapter.progress();
        if(i==1)m.breakOwner=true;
        if(i==2)m.breakSlot=true;
        if(i==3)m.outerFail=true;
        if(i==4)m.state.loadPending=true;
        const auto value=read_collectible_count(native,kCollectibleHashes[0].hash);
        check(bool(value)==(i==0));
        check(m.calls==(i==4?0u:1u));
        const bool commit=g.end(*t,m.state);
        // Outer native error produces no value, even if the state pair was
        // otherwise stable and permission to publish was valid.
        check((value.has_value()&&commit)==(i==0));
    }
    std::printf("PASS %u mock story/owner/load gate checks; no production capability\n",checks);
}
