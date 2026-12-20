#include "core/story_start.h"
#include "games/gta6/nearby_objects.h"
#include "games/gta6/map_pick.h"
#include <fstream>
#include <iostream>

namespace fs = std::filesystem;
using namespace shvi;

#define CHECK(expr) do { if (!(expr)) { std::cerr << "Failed: " #expr << '\n'; return 1; } } while (false)

int main() {
    using namespace shvi::map_pick;
    Point cursor{-3687.99f,7069.49f,77.24f};
    Point delayed{-227.56f,128.f,0.f};
    Pending p{42,100,cursor};
    CHECK(!p.Correct(41,210,delayed));
    CHECK(p.Correct(42,210,delayed));
    CHECK(delayed.x == cursor.x && delayed.y == cursor.y && delayed.z == cursor.z);
    CHECK(!p.Correct(42,220,delayed));
    p = {42,100,cursor};
    Point precise{-3687.99f,7069.21f,73.f};
    CHECK(!p.Correct(42,400,precise) && precise.z == 73.f);
    CHECK(!p.Correct(42,410,delayed));
    p = {42,100,cursor};
    CHECK(!p.Correct(42,3200,precise));
    p = {42,100,{NAN,0,0}};
    CHECK(!p.Correct(42,200,precise));
    // The local build runs this in a fresh output directory.
    const auto root = fs::current_path() / "startup-fixtures";
    CHECK(fs::create_directory(root));
    const auto title = root / "title" / "shvi";
    for (auto layout : {"mods", "bin", "plugins", "direct"}) {
        const auto dir = root / layout / "shvi";
        fs::create_directories(dir / "plugins");
        CHECK(!story::Inspect(dir).Wait());
        std::ofstream(dir / "plugins" / "auto_tracker.asi") << "stub";
        std::ofstream(dir / "plugins" / "other.asi") << "stub";
        CHECK(story::Inspect(dir).Wait());
        std::ofstream(dir / "minimal_hooks.on") << "stub";
        CHECK(story::Inspect(dir).Wait());
    }
    const auto mods = root / "mods";
    bool conflict = false;
    CHECK(story::HostedDir(title, {}, conflict) == title);
    CHECK(story::HostedDir(title, mods, conflict) == mods / "shvi");
    fs::create_directories(title);
    std::ofstream(title / "shvi.log") << "old";
    CHECK(story::HostedDir(title, mods / "shvi", conflict) == mods / "shvi");
    CHECK(!conflict);
    fs::create_directories(title / "plugins");
    std::ofstream(title / "plugins" / "other.asi") << "stub";
    CHECK(story::HostedDir(title, mods, conflict) == title && conflict);
    std::ofstream(title / "plugins" / "auto_tracker.asi") << "stub";
    CHECK(story::HostedDir(title, mods, conflict) == title && !conflict);
    story::PlayerGate gate;
    using story::Result;
    for (int i = 0; i < 10; ++i) CHECK(gate.Observe(GameMode::Offline, true) == Result::Waiting);
    CHECK(gate.Observe(GameMode::Offline, false) == Result::Waiting);
    CHECK(gate.Observe(GameMode::Offline, true) == Result::Waiting);
    CHECK(gate.Observe(GameMode::Unknown, true) == Result::Waiting);
    for (int i = 0; i < 10; ++i) CHECK(gate.Observe(GameMode::Offline, true) == Result::Waiting);
    CHECK(gate.Observe(GameMode::Offline, true) == Result::Ready);
    CHECK(gate.Observe(GameMode::Transition, true) == Result::Blocked);
    CHECK(gate.Observe(GameMode::Online, true) == Result::Blocked);
    std::cout << "PASS: SHVI startup paths, plugin coexistence and story readiness\n";
    using namespace shvi::gta6;
    struct MockObject {
        unsigned char padding[ecs::object::kPosition]{};
        ecs::PackedPosition pos{};
    };
    std::vector<MockObject> objects(5000);
    std::vector<std::uintptr_t> items;
    for (auto& object : objects) {
        object.pos = ecs::Encode({2000, 100, 0});
        items.push_back(reinterpret_cast<std::uintptr_t>(&object));
    }
    objects[4000].pos = ecs::Encode({-4163, 6887.6f, 92.6f});
    objects[4500].pos = ecs::Encode({-4164, 6890, 111});
    objects[4999].pos = ecs::Encode({-4164.2f, 6889.6f, 92.3f});
    const float center[] = {-4164, 6890, 92};
    objects[42].pos = ecs::Encode({-4154, 6890, 92});
    const auto closeCount = SelectNearby(items, center);
    CHECK(closeCount == 2);
    CHECK(items.size() == 3);
    CHECK(items.back() == reinterpret_cast<std::uintptr_t>(&objects[42]));
    items.pop_back();
    CHECK(!CanAllocateLootRef(2, closeCount, 0, 940, 925));
    CHECK(!CanAllocateLootRef(0, closeCount, 0, 925, 925));
    CHECK(CanAllocateLootRef(0, closeCount, 0, 926, 925));
    CHECK(!CanAllocateLootRef(1, closeCount, 24, 940, 925));
    CHECK(items.size() == 2);
    CHECK(items.front() == reinterpret_cast<std::uintptr_t>(&objects[4999]));
    CHECK(items.back() == reinterpret_cast<std::uintptr_t>(&objects[4000]));
    bool refs[52]{};
    refs[51] = true; // Existing reference outside the allocation radius.
    for (const int expected : {24,24,2,0}) {
        int made = 0;
        for (int i = 0; i < 52; ++i) {
            if (refs[i]) continue;
            if (!CanAllocateLootRef(i, 50, made, 1100 - made, 925)) continue;
            refs[i] = true;
            ++made;
        }
        CHECK(made == expected && !refs[50] && refs[51]);
    }
    std::cout << "PASS: nearest loot candidates selected before reference allocation\n";
}
