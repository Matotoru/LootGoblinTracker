#pragma once
namespace lootgoblin_overlay {
// Calls protected by the owning overlay mutex. One worker consumes the latest
// request; every intervening invalidation means its current response predates
// at least one known state change and must not overwrite live state.
class PinFetchGate {
    bool active_ = false, dirty_ = false;
public:
    bool request() noexcept {
        if (active_) { dirty_=true; return false; }
        active_=true; dirty_=false; return true;
    }
    void invalidate() noexcept { if (active_) dirty_=true; }
    struct Finish { bool publish; bool retry; };
    Finish finish(bool running, bool usable) noexcept {
        const bool retry = running && dirty_;
        const bool publish = running && usable && !dirty_;
        active_=retry; dirty_=false;
        return {publish,retry};
    }
};
}
