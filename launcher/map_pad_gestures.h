#pragma once

#include <cstddef>
#include <cstdint>

namespace lootgoblin_overlay {

constexpr std::uint16_t kPadDpadUp = 0x0001;
constexpr std::uint16_t kPadDpadDown = 0x0002;
constexpr std::uint16_t kPadDpadLeft = 0x0004;
constexpr std::uint16_t kPadDpadRight = 0x0008;
constexpr std::uint16_t kPadTopFace = 0x8000; // Y on Xbox, Triangle on DualSense
constexpr std::uint16_t kMapPadButtons = 0x000f | kPadTopFace;

struct MapPadSource {
    std::uint64_t id = 0;
    bool sony = false;

    bool operator==(const MapPadSource& other) const noexcept {
        return id == other.id && sony == other.sony;
    }
};

struct MapPadSample {
    MapPadSource source{};
    std::uint16_t buttons = 0;
    std::uint8_t rt = 0;
    bool moved = false;
    bool ready = true;
};

// A render stall must not turn press+release into a permanently neutral sample.
// Store only button/readiness edges, in receive order (including a batched HID
// packet). One edge per frame keeps distinct UI actions ordered without racing
// optimistic pin updates. Discard the whole gesture on overload, never a release.
class SonyReportBuffer {
public:
    struct Edge { MapPadSample pad; std::uint64_t time; };
    static constexpr std::size_t capacity = 32;
    static constexpr std::uint64_t maxDelay = 250;
private:
    Edge edges_[capacity]{};
    std::size_t head_ = 0, count_ = 0;
public:
    void clear() noexcept { head_ = count_ = 0; }
    bool push(MapPadSample pad, std::uint64_t time) noexcept {
        if (count_ == capacity) return false;
        edges_[(head_ + count_++) % capacity] = {pad, time};
        return true;
    }
    bool stale(std::uint64_t now) const noexcept {
        return count_ && now > edges_[head_].time && now - edges_[head_].time > maxDelay;
    }
    bool pop(Edge& out) noexcept {
        if (!count_) return false;
        out = edges_[head_]; head_ = (head_ + 1) % capacity; --count_;
        return true;
    }
};
// Never create an edge from a button already held when active input starts.
class MapPadNeutralGate {
    bool ready_ = false;
public:
    bool update(std::uint16_t buttons) noexcept {
        if (!(buttons & kMapPadButtons)) ready_ = true;
        return ready_;
    }
    void reset() noexcept { ready_ = false; }
};

struct MapPadActions {
    std::uint16_t pressed = 0;
    bool active = false;
    bool sony = false;
    bool setGps = false;
    bool toggleFound = false;
    bool toggleDrawer = false;
    bool drawerConfirm = false;
};

// Only one device owns an overlay gesture. When the same controller arrives
// through HID and an XInput mapper, a delayed copy must not become a new press.
class MapPadGestures {
    MapPadSource owner_{};
    MapPadSource lastOwner_{};
    std::uint64_t releasedAt_ = 0;
    std::uint64_t topDownAt_ = 0;
    std::uint64_t topDrawerGeneration_ = 0;
    std::uint16_t prevButtons_ = 0;
    bool armed_ = false;
    bool topConsumed_ = false;
    bool topDrawerOpen_ = false;
    bool drainingOtherSources_ = false;

public:
    void reset() noexcept { *this = {}; }

    MapPadActions update(const MapPadSample* pads, std::size_t count,
                         std::uint64_t now, bool drawerOpen, std::uint64_t drawerGeneration = 0) noexcept {
        MapPadActions out{};
        const MapPadSample* owned = nullptr;
        const MapPadSample* recent = nullptr;
        const MapPadSample* candidate = nullptr;
        const MapPadSample* motion = nullptr;
        bool otherDown = false;
        for (std::size_t i = 0; i < count; ++i) {
            const auto& p = pads[i];
            if (!p.source.id) continue;
            if (p.ready && p.source == owner_) owned = &p;
            if ((p.buttons || p.rt > 60 || p.moved) && (!motion || p.source.sony)) motion = &p;
            if (!(p.buttons & kMapPadButtons)) continue;
            if (p.source == lastOwner_) { if (p.ready) recent = &p; }
            else otherDown = true;
            if (!p.ready) continue;
            if (!candidate || (p.source.sony && !candidate->source.sony)) candidate = &p;
        }

        if (motion) {
            out.active = true;
            out.sony = owned ? owned->source.sony : motion->source.sony;
        }
        // Losing focus, quitting the map, or pulling a device is not a
        // physical release. Re-arm only after neutral so it can't mark a pin.
        if (owner_.id && !owned) { reset(); return out; }
        if (!armed_) {
            armed_ = candidate == nullptr;
            return out;
        }
        if (!owned) {
            constexpr std::uint64_t kHandoffGuardMs = 100;
            const bool guard = lastOwner_.id && now - releasedAt_ < kHandoffGuardMs;
            if (!otherDown) drainingOtherSources_ = false;
            else if (guard) drainingOtherSources_ = true;
            owned = (guard || drainingOtherSources_) ? recent : candidate;
            if (!owned) return out;
            owner_ = owned->source;
        }

        if (out.active) out.sony = owned->source.sony;
        const auto buttons = static_cast<std::uint16_t>(owned->buttons & kMapPadButtons);
        out.pressed = static_cast<std::uint16_t>(buttons & ~prevButtons_);
        const bool topNow = (buttons & kPadTopFace) != 0;
        // A tap belongs to the UI context where it began. Closing/opening
        // the drawer with another input while held must never reinterpret
        // the eventual release as a different action (including ABA).
        if ((prevButtons_ & kPadTopFace) &&
            (drawerOpen != topDrawerOpen_ || drawerGeneration != topDrawerGeneration_))
            topConsumed_ = true;
        if (out.pressed & kPadTopFace) {
            topDownAt_ = now;
            topDrawerOpen_ = drawerOpen;
            topDrawerGeneration_ = drawerGeneration;
            topConsumed_ = !drawerOpen && owned->rt > 120;
            out.setGps = topConsumed_;
        } else if (topNow && !topConsumed_ && now - topDownAt_ >= 420) {
            out.toggleDrawer = true;
            topConsumed_ = true;
        } else if (!topNow && (prevButtons_ & kPadTopFace)) {
            if (!topConsumed_) {
                if (now - topDownAt_ >= 420) out.toggleDrawer = true;
                else {
                    out.drawerConfirm = drawerOpen;
                    out.toggleFound = !drawerOpen;
                }
            }
            topConsumed_ = false;
        }
        prevButtons_ = buttons;

        if (!buttons) {
            lastOwner_ = owner_;
            owner_ = {};
            releasedAt_ = now;
            drainingOtherSources_ = candidate != nullptr;
        }
        return out;
    }
};

} // namespace lootgoblin_overlay
