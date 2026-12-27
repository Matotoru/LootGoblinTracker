#pragma once
#include <cstddef>
#include <cstdint>

namespace lootgoblin_overlay {

struct SonyPadState {
    uint16_t buttons = 0;
    uint8_t rt = 0;
    bool moved = false;
};

inline bool isSonyPad(unsigned vendor, unsigned product) noexcept {
    return vendor == 0x054c && (product == 0x0ce6 || product == 0x0df2);
}

// Report offsets cross-checked against SDL's HIDAPI PS5 driver.
// Only read the controls used by the overlay. No device writes or mode changes.
inline bool decodeSonyPad(unsigned vendor, unsigned product, const uint8_t* data,
                          size_t size, SonyPadState& out) noexcept {
    if (!isSonyPad(vendor, product) || !data || !size)
        return false;
    size_t stick, trigger, buttons;
    if (data[0] == 1 && size == 64) { // USB
        stick=1; trigger=6; buttons=8;
    } else if (data[0] == 0x31 && size == 78) { // Bluetooth, enhanced
        stick=2; trigger=7; buttons=9;
    } else if (data[0] == 1 && (size == 10 || size == 78)) { // Bluetooth, basic or HID-padded
        stick=1; trigger=9; buttons=5;
    } else return false;
    constexpr uint16_t dpad[] = {1,9,8,10,2,6,4,5,0};
    const uint8_t face=data[buttons];
    const unsigned hat=face & 15u;
    if (hat>8) return false;
    out.buttons=static_cast<uint16_t>(dpad[hat] | ((face & 0x80) ? 0x8000 : 0));
    out.rt=data[trigger];
    auto moved=[](unsigned axis){ return axis<105 || axis>151; };
    out.moved=moved(data[stick]) || moved(data[stick+1]);
    return true;
}

} // namespace lootgoblin_overlay
