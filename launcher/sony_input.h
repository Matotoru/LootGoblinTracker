#pragma once
#include "map_pad_gestures.h"
#include "sony_pad.h"
#include <windows.h>
#include <unordered_map>
#include <vector>

namespace lootgoblin_overlay {

// The game keeps focus, so register a read-only input sink for gamepads.
// No driver, device writes, rumble, or Bluetooth enhanced-mode switch.
class SonyMapInput {
    static constexpr std::uint64_t kStaleMs = 750; // Longer than the 420 ms hold gesture.
    HWND window_ = nullptr;
    struct Device {
        DWORD vendor = 0, product = 0;
        MapPadSample pad{}, presented{};
        MapPadNeutralGate gate;
        std::uint64_t stamp = 0;
        bool valid = false;
    };
    std::unordered_map<HANDLE, Device> devices_;
    std::uint64_t nextId_ = 1;
    bool enabled_ = false;

    SonyReportBuffer pending_;
    bool resetGestures_ = false;
    std::uint64_t lastPoll_ = 0;
    void discard() {
        pending_.clear();
        for (auto& entry : devices_) {
            auto& d = entry.second;
            d.valid = false; d.presented = {}; d.gate.reset();
        }
        resetGestures_ = true;
    }
    friend struct SonyMapInputFixture;
    void ingest(Device& d, SonyPadState next, std::uint64_t stamp) {
            if (d.valid && stamp >= d.stamp && stamp - d.stamp > kStaleMs) {
                d.pad.source.id = nextId_++;
                discard();
            }
            const auto old = d.pad;
            d.stamp = stamp;
            d.pad.ready = d.gate.update(next.buttons);
            d.pad.buttons = next.buttons;
            d.pad.rt = next.rt;
            d.pad.moved = next.moved;
            if ((!d.valid || old.buttons != d.pad.buttons || old.ready != d.pad.ready) &&
                !pending_.push(d.pad, stamp)) { discard(); return; }
            d.valid = true;
    }

public:
    SonyMapInput() = default;
    SonyMapInput(const SonyMapInput&) = delete;
    SonyMapInput& operator=(const SonyMapInput&) = delete;
    ~SonyMapInput() {
        enable(false);
        if (window_) DestroyWindow(window_);
    }

    void enable(bool on) {
        if (enabled_ == on) return;
        if (on && !window_) {
            window_ = CreateWindowExW(0, L"STATIC", L"", 0, 0, 0, 0, 0,
                                     HWND_MESSAGE, nullptr, nullptr, nullptr);
            if (!window_) return;
        }
        RAWINPUTDEVICE rid{1, 5, static_cast<DWORD>(on ? RIDEV_INPUTSINK | RIDEV_DEVNOTIFY : RIDEV_REMOVE),
                           on ? window_ : nullptr};
        if (!RegisterRawInputDevices(&rid, 1, sizeof rid) && on) return;
        enabled_ = on;
        devices_.clear(); pending_.clear(); lastPoll_ = 0; resetGestures_ = false;
    }

    void handle(const MSG& msg) {
        if (!enabled_ || msg.hwnd != window_) return;
        if (msg.message == WM_INPUT_DEVICE_CHANGE && msg.wParam == GIDC_REMOVAL) {
            const auto removed = devices_.find(reinterpret_cast<HANDLE>(msg.lParam));
            if (removed != devices_.end()) {
                if (removed->second.pad.source.id) discard();
                devices_.erase(removed);
            }
            return;
        }
        if (msg.message != WM_INPUT) return;
        alignas(RAWINPUT) BYTE buf[4096];
        UINT bytes = sizeof buf;
        const UINT n = GetRawInputData(reinterpret_cast<HRAWINPUT>(msg.lParam), RID_INPUT,
                                      buf, &bytes, sizeof(RAWINPUTHEADER));
        constexpr std::size_t offset = offsetof(RAWINPUT, data) + offsetof(RAWHID, bRawData);
        if (n > sizeof buf || n < offset) return;
        const auto* raw = reinterpret_cast<const RAWINPUT*>(buf);
        if (raw->header.dwType != RIM_TYPEHID || !raw->header.hDevice) return;
        const auto& hid = raw->data.hid;
        if (!hid.dwSizeHid || hid.dwCount > (n - offset) / hid.dwSizeHid) return;
        const auto h = raw->header.hDevice;
        auto it = devices_.find(h);
        if (it == devices_.end()) {
            RID_DEVICE_INFO info{};
            UINT len = info.cbSize = sizeof info;
            if (GetRawInputDeviceInfoW(h, RIDI_DEVICEINFO, &info, &len) != sizeof info ||
                info.dwType != RIM_TYPEHID) return;
            Device d{};
            d.vendor = info.hid.dwVendorId;
            d.product = info.hid.dwProductId;
            if (isSonyPad(d.vendor, d.product)) d.pad.source = {nextId_++, true};
            it = devices_.emplace(h, d).first;
        }
        auto& d = it->second;
        if (!d.pad.source.id) return;
        for (DWORD i = 0; i < hid.dwCount; ++i) {
            SonyPadState next{};
            if (!decodeSonyPad(d.vendor, d.product, buf + offset + i * hid.dwSizeHid,
                               hid.dwSizeHid, next)) continue;
            const auto now = GetTickCount64();
            const auto age = static_cast<std::int32_t>(static_cast<DWORD>(now) - msg.time);
            const auto stamp = age > 0 && static_cast<std::uint64_t>(age) <= now ? now - age : now;
            ingest(d, next, stamp);
        }
    }

    bool collect(std::vector<MapPadSample>& out, std::uint64_t now, std::uint64_t& eventTime) {
        if (pending_.stale(now)) discard();
        const bool reset = resetGestures_; resetGestures_ = false;
        SonyReportBuffer::Edge edge{};
        const bool replay = pending_.pop(edge);
        eventTime = replay && edge.time < now ? edge.time : now;
        if (eventTime < lastPoll_) eventTime = lastPoll_;
        lastPoll_ = eventTime;
        for (auto& entry : devices_) {
            auto& d = entry.second;
            if (replay && d.pad.source == edge.pad.source) d.presented = edge.pad;
            if (!replay && d.valid) d.presented = d.pad;
            if (d.valid && now - d.stamp <= kStaleMs && d.presented.source.id)
                out.push_back(d.presented);
        }
        return reset;
    }
};

} // namespace lootgoblin_overlay
