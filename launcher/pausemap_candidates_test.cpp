#include "pausemap_candidates.h"
#include <cassert>
#include <chrono>
#include <cstdio>
#include <random>
struct Pin { double wx,wy; char payload[240]{}; };
struct Cached { const Pin* pin; };
int main(){
    std::vector<Pin> catalog;
    catalog.reserve(10500);
    std::mt19937 rng(1701);
    std::uniform_real_distribution<double> xy(-15000,15000);
    for(int i=0;i<10500;++i)catalog.push_back({xy(rng),xy(rng)});
    std::vector<Cached> pins;
    for(const auto& p:catalog) pins.push_back({&p});
    using clock=std::chrono::steady_clock;
    lootgoblin_overlay::PauseMapCandidates cache;
    long long base=0, optimized=0;
    std::size_t total=0, count=0;
    std::vector<std::size_t> expected, actual;
    for(int frame=0;frame<16000;++frame){
        // Zoomed street-level, district-level and city-wide with steady pan,
        // sudden teleport, zoom, filter swap and boundary / repeated locations.
        if(frame%400==0){
            pins.clear();
            for(std::size_t i=0;i<catalog.size();++i)
                if(frame%800==0 || i%3==0) pins.push_back({&catalog[i]});
            cache.reset();
        }
        double x=catalog[(frame/400*997)%catalog.size()].wx+(frame%400)*3.;
        double y=catalog[(frame/400*997)%catalog.size()].wy-(frame%400)*2.;
        double w=(frame/400%4==0 ? 16000 : frame/400%4==1 ? 2500 : 650);
        if(frame%400>=260) w*=0.22; // zoom sharply within a live cache
        double h=w*.57;
        expected.clear(); actual.clear();
        auto check=[&](std::size_t i,std::vector<std::size_t>& out){
            const auto* p=pins[i].pin;
            if(p->wx<x-w || p->wx>x+w || p->wy<y-h || p->wy>y+h)return;
            out.push_back(i);
        };
        auto a=clock::now();
        for(std::size_t i=0;i<pins.size();++i)check(i,expected);
        auto b=clock::now();
        const auto& near=cache.nearby(pins,x-w,y-h,x+w,y+h);
        for(auto i:near)check(i,actual);
        auto c=clock::now();
        base+=std::chrono::duration_cast<std::chrono::nanoseconds>(b-a).count();
        optimized+=std::chrono::duration_cast<std::chrono::nanoseconds>(c-b).count();
        total+=pins.size(); count+=near.size();
        assert(expected==actual);
    }
    std::printf("PASS 16000 frames, %zu synthetic pins, mean scanned %.1f -> %.1f, baseline %.2f ms, candidate %.2f ms\n",catalog.size(),total/16000.,count/16000.,base/1e6,optimized/1e6);
    // Exact boundaries and stale filtered snapshot.
    Pin p1{1,1}, p2{2,2}, p3{3,3}, edge{92,1};
    pins={{&p1},{&p2},{&edge}}; cache.reset();
    assert(cache.nearby(pins,1,1,2,2).size()==3);
    assert(cache.nearby(pins,91,1,92,2).size()==3);
    assert(cache.nearby(pins,92,1,93,2)==std::vector<std::size_t>({1,2}));
    assert(cache.nearby(pins,2000,1,2001,2).empty());
    pins={{&p3}};cache.reset();
    assert(cache.nearby(pins,1,1,2,2).size()==1);
}
