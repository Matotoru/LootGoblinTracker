#include "map_pad_gestures.h"
#include "sony_pad.h"
#include <array>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>

using namespace lootgoblin_overlay;

static int checks = 0;
#define CHECK(test) do { ++checks; if (!(test)) { std::fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #test); std::exit(1); } } while (false)

static constexpr MapPadSample sony(std::uint16_t buttons = 0, std::uint8_t rt = 0) {
    return {{1, true}, buttons, rt, false};
}
static constexpr MapPadSample xbox(std::uint16_t buttons = 0, std::uint8_t rt = 0) {
    return {{1, false}, buttons, rt, false};
}
static MapPadActions step(MapPadGestures& m, std::uint64_t time,
                          std::initializer_list<MapPadSample> pads, bool drawer = false, std::uint64_t drawerGeneration = 0) {
    return m.update(pads.begin(), pads.size(), time, drawer, drawerGeneration);
}
static bool action(const MapPadActions& a) {
    return a.setGps || a.toggleFound || a.toggleDrawer || a.drawerConfirm;
}

template <std::size_t N>
static void checkReport(std::uint8_t id, unsigned stick, unsigned rt, unsigned buttons) {
    std::array<std::uint8_t, N> data{};
    data[0] = id;
    data[stick] = 128;
    data[stick+1] = 127;
    data[rt] = 191;
    constexpr std::array<std::uint16_t, 9> hats{
        kPadDpadUp, kPadDpadUp|kPadDpadRight, kPadDpadRight, kPadDpadDown|kPadDpadRight,
        kPadDpadDown, kPadDpadDown|kPadDpadLeft, kPadDpadLeft, kPadDpadUp|kPadDpadLeft, 0
    };
    SonyPadState s{};
    for (unsigned i = 0; i < hats.size(); ++i) {
        data[buttons] = static_cast<std::uint8_t>(0x80 | i);
        CHECK(decodeSonyPad(0x054c, 0x0ce6, data.data(), data.size(), s));
        CHECK(s.buttons == (kPadTopFace | hats[i]));
        CHECK(s.rt == 191 && !s.moved);
    }
    data[buttons] = 0x78; // Other face buttons do not trigger commands.
    data[stick+1] = 152;
    CHECK(decodeSonyPad(0x054c, 0x0df2, data.data(), data.size(), s));
    CHECK(s.buttons == 0 && s.moved);
    data[buttons] = 0x0f;
    CHECK(!decodeSonyPad(0x054c, 0x0ce6, data.data(), data.size(), s));
    CHECK(!decodeSonyPad(0x054c, 0x0ce6, data.data(), 3, s));
    CHECK(!decodeSonyPad(0x054c, 0x0000, data.data(), data.size(), s));
    CHECK(!decodeSonyPad(0x045e, 0x0ce6, data.data(), data.size(), s));
}

#ifdef _WIN32
#include "sony_input.h"
#pragma comment(lib, "user32.lib")
namespace lootgoblin_overlay {
struct SonyMapInputFixture {
    static void run() {
        SonyMapInput hid;
        MapPadGestures arb;
        auto& d = hid.devices_[nullptr]; d.pad.source = {hid.nextId_++, true};
        auto report = [&](std::uint64_t t, std::uint16_t keys, std::uint8_t rt=0) {
            hid.ingest(d, {keys,rt,false}, t);
        };
        auto frame = [&](std::uint64_t t, std::uint16_t x=0) {
            std::vector<MapPadSample> samples;
            auto time = t;
            if (hid.collect(samples,t,time)) arb.reset();
            samples.push_back(xbox(x));
            return arb.update(samples.data(), samples.size(), time,false);
        };
        report(10,0); CHECK(!action(frame(10)));
        // A down/up pair in one WM_INPUT batch is not lost or double-applied
        // even when a virtual Xbox copy remains down for additional frames.
        report(20,kPadTopFace); report(20,0);
        CHECK(frame(33,kPadTopFace).pressed == kPadTopFace);
        CHECK(frame(66,kPadTopFace).toggleFound);
        CHECK(!action(frame(96,kPadTopFace))); CHECK(!action(frame(127)));
        report(201,kPadTopFace); report(202,0); report(203,kPadTopFace); report(204,0);
        CHECK(frame(210).pressed == kPadTopFace); CHECK(frame(220).toggleFound);
        CHECK(frame(230).pressed == kPadTopFace); CHECK(frame(240).toggleFound);
        report(300,kPadDpadDown); report(301,0);
        CHECK(frame(304).pressed == kPadDpadDown); CHECK(!frame(314).pressed);
        // Release after a long hold is classified by event time, not render time.
        report(400,kPadTopFace); CHECK(frame(410).pressed == kPadTopFace);
        report(810,0); CHECK(frame(900).toggleFound);
        report(1000,kPadTopFace); CHECK(frame(1010).pressed == kPadTopFace);
        report(1421,0); CHECK(frame(1430).toggleDrawer);
        // A stale gesture/overload/focus loss must not mark anything after re-arm.
        report(1500,kPadTopFace); report(1501,0); CHECK(!action(frame(1900)));
        report(1901,0); CHECK(!action(frame(1901)));
        for(unsigned j=0;j<40;++j) report(1902+j, j%2 ? 0 : kPadTopFace);
        CHECK(!action(frame(2300)));
        report(2310,0); frame(2310);
        report(2320,kPadTopFace); report(2330,0);
        hid.enabled_=true; hid.enable(false); arb.reset();
        CHECK(!action(frame(2340))); CHECK(!action(frame(2350)));
    }
};
}
#endif
int main() {
#ifdef _WIN32
    SonyMapInputFixture::run();
#endif
    checkReport<64>(1, 1, 6, 8);  // USB
    checkReport<78>(0x31, 2, 7, 9); // Enhanced Bluetooth
    checkReport<10>(1, 1, 9, 5);  // Simple Bluetooth
    checkReport<78>(1, 1, 9, 5);  // Padded simple Bluetooth

    MapPadGestures m;
    CHECK(!action(step(m, 0, {sony()})));
    CHECK(step(m, 30, {sony(kPadTopFace)}).pressed == kPadTopFace);
    CHECK(step(m, 90, {sony()}).toggleFound);
    CHECK(!action(step(m, 100, {sony()})));

    CHECK(!action(step(m, 110, {sony(kPadTopFace)})));
    CHECK(!action(step(m, 529, {sony(kPadTopFace)})));
    CHECK(step(m, 530, {sony(kPadTopFace)}).toggleDrawer);
    CHECK(!action(step(m, 550, {sony(kPadTopFace)})));
    CHECK(!action(step(m, 600, {sony()}, true)));

    CHECK(step(m, 610, {sony(kPadTopFace, 121)}).setGps);
    CHECK(!action(step(m, 620, {sony()})));
    CHECK(!action(step(m, 630, {sony(kPadTopFace, 121)}, true)));
    CHECK(step(m, 640, {sony()}, true).drawerConfirm);
    CHECK(!action(step(m, 650, {sony(kPadTopFace, 120)})));
    CHECK(step(m, 660, {sony()}).toggleFound);
    CHECK(step(m, 670, {sony(kPadDpadUp)}).pressed == kPadDpadUp);
    CHECK(!step(m, 680, {sony(kPadDpadUp)}).pressed);
    CHECK(step(m, 690, {sony(kPadDpadUp|kPadDpadRight)}).pressed == kPadDpadRight);
    CHECK(!action(step(m, 700, {sony()})));

    // An XInput emulation of the same DualSense may arrive first or last.
    m.reset();
    step(m, 0, {sony(), xbox()});
    CHECK(step(m, 1, {sony(kPadTopFace), xbox(kPadTopFace)}).sony);
    CHECK(step(m, 60, {sony(), xbox(kPadTopFace)}).toggleFound);
    CHECK(!action(step(m, 350, {sony(), xbox(kPadTopFace)})));
    CHECK(!action(step(m, 351, {sony(), xbox()})));
    CHECK(!action(step(m, 352, {sony(), xbox(kPadTopFace)})));
    CHECK(step(m, 360, {sony(), xbox()}).toggleFound);
    m.reset();
    step(m, 0, {sony(), xbox()});
    CHECK(!step(m, 10, {sony(), xbox(kPadTopFace)}).sony);
    CHECK(!action(step(m, 20, {sony(kPadTopFace), xbox(kPadTopFace)})));
    CHECK(step(m, 50, {sony(kPadTopFace), xbox()}).toggleFound);
    CHECK(!action(step(m, 200, {sony(kPadTopFace), xbox()})));
    CHECK(!action(step(m, 250, {sony(), xbox()})));

    // Don't combine triggers or release state from different devices.
    m.reset();
    step(m, 0, {sony(), xbox()});
    CHECK(!step(m, 1, {sony(kPadTopFace), xbox(0, 255)}).setGps);
    CHECK(step(m, 10, {sony(), xbox(0, 255)}).toggleFound);
    CHECK(step(m, 180, {xbox(kPadTopFace, 255)}).setGps);
    CHECK(!action(step(m, 200, {}))); // Xbox disconnect must not mark.
    CHECK(!action(step(m, 201, {xbox(kPadTopFace)}))); // Reconnect while held.
    CHECK(!action(step(m, 202, {xbox()})));

    m.reset();
    step(m, 0, {sony()});
    step(m, 5, {sony(kPadTopFace)});
    CHECK(!action(step(m, 10, {{{2, true}, kPadTopFace, 255, false}})));
    CHECK(!action(step(m, 12, {{{2, true}, 0, 0, false}})));
    CHECK(!action(step(m, 13, {sony(kPadTopFace)})));
    m.reset(); // Alt-tab or map close while a button is held.
    CHECK(!action(step(m, 20, {sony(kPadTopFace, 255)})));
    CHECK(!action(step(m, 500, {sony(kPadTopFace)})));
    CHECK(!action(step(m, 505, {sony()})));
    CHECK(step(m, 515, {sony(0, 66)}).active);
    CHECK(!action(step(m, 520, {sony(kPadTopFace)})));
    CHECK(step(m, 530, {sony()}).toggleFound);

    // A very fast first frame can occur before any HID/XInput reports
    // arrive. A held report later still must not start a gesture.
    m.reset();
    MapPadNeutralGate gate;
    step(m, 0, {});
    auto held = sony(kPadTopFace, 255);
    held.ready = gate.update(held.buttons);
    CHECK(!held.ready);
    CHECK(!action(step(m, 20, {held})));
    CHECK(!action(step(m, 450, {held})));
    auto released = sony();
    released.ready = gate.update(released.buttons);
    CHECK(released.ready);
    CHECK(!action(step(m, 455, {released})));
    held.ready = gate.update(held.buttons);
    CHECK(step(m, 470, {held}).setGps);
    CHECK(!action(step(m, 480, {released})));
    gate.reset();
    CHECK(!gate.update(kPadDpadRight));
    CHECK(gate.update(0));
    CHECK(gate.update(kPadDpadRight));

    // If rendering stalls until the release, a long hold still isn't a mark.
    m.reset();
    step(m, 0, {sony()});
    CHECK(!action(step(m, 10, {sony(kPadTopFace)})));
    CHECK(step(m, 440, {sony()}).toggleDrawer);

    // A held top-face gesture belongs to the drawer/map where it began.
    // Another input's context change must not reinterpret release as a
    // mark, a drawer confirmation, or a delayed hold-toggle.
    m.reset();step(m,0,{sony()},true,1);
    CHECK(!action(step(m,10,{sony(kPadTopFace)},true,1)));
    CHECK(!action(step(m,20,{sony()},false,2)));
    CHECK(!action(step(m,30,{sony(kPadTopFace)},false,2)));
    CHECK(step(m,40,{sony()},false,2).toggleFound); // next fresh tap works
    m.reset();step(m,0,{xbox()},false,10);
    CHECK(!action(step(m,10,{xbox(kPadTopFace)},false,10)));
    CHECK(!action(step(m,20,{xbox()},true,11)));
    CHECK(!action(step(m,30,{xbox(kPadTopFace)},true,11)));
    CHECK(step(m,40,{xbox()},true,11).drawerConfirm);
    m.reset();step(m,0,{sony()},true,20);
    step(m,10,{sony(kPadTopFace)},true,20);
    CHECK(!action(step(m,20,{sony(kPadTopFace)},false,21)));
    CHECK(!action(step(m,30,{sony(kPadTopFace)},true,22)));
    CHECK(!action(step(m,40,{sony()},true,22)));
    // ABA between sampled frames: state is unchanged, generation is not.
    m.reset();step(m,0,{sony()},true,30);step(m,10,{sony(kPadTopFace)},true,30);
    CHECK(!action(step(m,20,{sony()},true,32)));
    // Context change on a long-held button also cancels the later hold.
    m.reset();step(m,0,{sony()},false,40);step(m,10,{sony(kPadTopFace)},false,40);
    CHECK(!action(step(m,500,{sony(kPadTopFace)},true,41)));
    CHECK(!action(step(m,510,{sony()},true,41)));
    // Normal hold may itself open/close the drawer; its own release stays
    // consumed, and the next tap in the new context is unaffected.
    m.reset();step(m,0,{sony()},false,50);step(m,10,{sony(kPadTopFace)},false,50);
    CHECK(step(m,430,{sony(kPadTopFace)},false,50).toggleDrawer);
    CHECK(!action(step(m,440,{sony()},true,51)));
    CHECK(!action(step(m,450,{sony(kPadTopFace)},true,51)));
    CHECK(step(m,460,{sony()},true,51).drawerConfirm);

    std::printf("Map gamepad regression checks passed: %d\n", checks);
}
