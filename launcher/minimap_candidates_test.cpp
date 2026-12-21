// Build with MSVC /std:c++17 /O2 /EHsc. Optional argument: full overlay pins JSON.
#include "minimap_candidates.h"
#include "overlay_json.h"
#include <cassert>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>

using namespace lootgoblin_overlay;
using Pins = std::vector<OverlayPin>;

int main(int argc, char** argv) {
    Pins parsed;
    ParsePinsJson(R"({"pins":[{"id":"dive","wz":-21.25,"gpsZ":-21.25},{"id":"estimated","wz":140},{"id":"sea","gpsZ":0}]})", parsed);
    assert(parsed.size()==3 && parsed[0].gpsZ==-21.25 && parsed[1].gpsZ==20 && parsed[2].gpsZ==0);
    MinimapCandidates cache;
    auto input = std::make_shared<Pins>(4);
    (*input)[0].wx = 450;
    (*input)[1].wx = -450;
    (*input)[2].wy = 450.01;
    (*input)[3].wy = -450.01;
    assert((cache.nearby(input,0,0) == std::vector<size_t>{0,1}));
    assert(cache.nearby(input,90,90).size() == 2);
    assert(cache.nearby(input,0,90.01).back() == 2);
    assert(cache.nearby(input,0,-90.01).back() == 3);
    assert(cache.nearby(input,5000,0).empty());
    auto replacement = std::make_shared<Pins>(1);
    (*replacement)[0].wx = 5000;
    assert(cache.nearby(replacement,5000,0).size() == 1);
    assert(cache.nearby(nullptr,0,0).empty());
    if (argc == 2) {
        std::ifstream file(argv[1]);
        std::string json((std::istreambuf_iterator<char>(file)), {});
        ParsePinsJson(json,*input);
        assert(!input->empty());
    }
    const std::shared_ptr<const Pins> pins = input;
    OverlayState state;
    state.activeCategories = {"scoops","watches","yellow-loot-boxes","unique-weapons"};
    using Clock = std::chrono::steady_clock;
    long long fullNs = 0, cachedNs = 0;
    size_t visited = 0;
    std::vector<size_t> expected, actual;
    for (size_t frame=0; frame<12000; ++frame) {
        const auto& start = pins->at((frame/120*97)%pins->size());
        const double x = start.wx + (frame%120)*3.25;
        const double y = start.wy - (frame%120)*1.5;
        state.preset = frame%3 ? "all" : "collectibles";
        state.hideFound = frame%2 == 0;
        state.syncFilters = frame%5 == 0;
        auto check = [&](size_t i, std::vector<size_t>& dest) {
            const auto& p = (*pins)[i];
            const double dx = p.wx-x, dy = p.wy-y;
            if (dx*dx + dy*dy <= 360.*360. && MatchesOverlayFilters(p,state))
                dest.push_back(i);
        };
        expected.clear();
        actual.clear();
        const auto a = Clock::now();
        for (size_t i=0; i<pins->size(); ++i) check(i,expected);
        const auto b = Clock::now();
        const auto& nearby = cache.nearby(pins,x,y);
        for (size_t i : nearby) check(i,actual);
        const auto c = Clock::now();
        fullNs += std::chrono::duration_cast<std::chrono::nanoseconds>(b-a).count();
        cachedNs += std::chrono::duration_cast<std::chrono::nanoseconds>(c-b).count();
        visited += nearby.size();
        assert(expected == actual);
    }
    std::printf("PASS 12000 frames, %zu pins, mean candidates %.1f, full %.2f ms, cached %.2f ms total\n",
        pins->size(), visited/12000., fullNs/1e6, cachedNs/1e6);
}
