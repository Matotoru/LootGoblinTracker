// MIT License attribution:
// Direct2D/DirectComposition 3D map overlay pipeline, CameraSyncBuffer alignment, and AutoSyncDelay
// adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): frame-time auto sync delay formula
#pragma once

#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <d2d1_1.h>
#include <dcomp.h>
#include <dwrite.h>
#include <wincodec.h>
#include <winhttp.h>
#include <mmsystem.h>
#include <wrl/client.h>

#include "../plugin/cpp/map_cam_shm.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "overlay_json.h"
#include "overlay_fetch_gate.h"
#include "minimap_candidates.h"
#include "pausemap_candidates.h"
#include "native_visibility.h"
#include "sony_input.h"

namespace lootgoblin_overlay {

inline std::wstring NativeKeyLabel(int key) {
    if (key >= VK_F1 && key <= VK_F12) return L"F" + std::to_wstring(key - VK_F1 + 1);
    if (key == VK_OEM_4) return L"[";
    if (key == VK_OEM_6) return L"]";
    return key ? std::wstring(1, static_cast<wchar_t>(key)) : L"–";
}

constexpr UINT WM_OVERLAY_WAKE = WM_APP + 21;

class NativeOverlayHost {
public:
    bool Start(HINSTANCE hInst, HWND trayHwnd, unsigned short httpPort, const std::wstring& rootDir = L"") {
        if (running_.load()) return true;
        hInst_ = hInst;
        trayHwnd_ = trayHwnd;
        port_ = httpPort;
        rootDir_ = rootDir;
        if (!port_) return false;

        Gdiplus::GdiplusStartupInput gsi{};
        if (Gdiplus::GdiplusStartup(&gdipToken_, &gsi, nullptr) != Gdiplus::Ok) {
            return false;
        }
        gdipStarted_ = true;

        RegisterClasses();
        CreateWindows();

        running_.store(true);
        sseThread_ = std::thread([this]() { SseLoop(); });
        mapThread_ = std::thread([this]() { MapRenderLoop(); });
        FetchPinsAsync();
        SyncVisibilityAndRedraw();
        return true;
    }

    void Stop() {
        running_.store(false);
        if (trayHwnd_) {
            KillTimer(trayHwnd_, kTimerAnim);
        }
        {
            std::lock_guard<std::mutex> slk(sseMu_);
            if (sseRequest_) {
                WinHttpCloseHandle(sseRequest_);
                sseRequest_ = nullptr;
            }
        }
        if (sseThread_.joinable()) {
            sseThread_.join();
        }
        if (mapThread_.joinable()) {
            const DWORD mapTid = mapThreadId_.load();
            if (mapTid != 0) {
                PostThreadMessageW(mapTid, WM_NULL, 0, 0);
            }
            mapThread_.join();
        }
        for (int i = 0; i < 60 && activeWorkers_.load() > 0; ++i) {
            Sleep(25);
        }
        // The grace period is not a lifetime boundary: a detached HTTP worker
        // still holds this. Non-streaming requests use bounded operation
        // timeouts; wait for every one before destroying the host's state.
        while (activeWorkers_.load() > 0) Sleep(25);
        if (toastHwnd_ && IsWindow(toastHwnd_)) {
            DestroyWindow(toastHwnd_);
            toastHwnd_ = nullptr;
        }
        if (drawerHwnd_ && IsWindow(drawerHwnd_)) {
            DestroyWindow(drawerHwnd_);
            drawerHwnd_ = nullptr;
        }
        mapHwnd_ = nullptr;
        if (gdipStarted_) {
            Gdiplus::GdiplusShutdown(gdipToken_);
            gdipStarted_ = false;
        }
    }

    void OnWakeMessage() {
        SyncVisibilityAndRedraw();
    }

    bool IsRussian() const {
        return isRu_.load();
    }

    void OnTimerTick() {
        bool activeToasts = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            const ULONGLONG now = GetTickCount64();
            const ULONGLONG dur = static_cast<ULONGLONG>((std::max)(2000, state_.notifDurationMs));
            while (!toasts_.empty() && toasts_.front().startedAt && now >= toasts_.front().startedAt && (now - toasts_.front().startedAt) >= dur) {
                toasts_.pop_front();
            }
            for (size_t i = 0; i < toasts_.size() && i < 3; ++i) {
                if (!toasts_[i].startedAt) toasts_[i].startedAt = now;
            }
            activeToasts = !toasts_.empty();
        }
        RenderToastWindow();
        if (!activeToasts && trayHwnd_) {
            KillTimer(trayHwnd_, kTimerAnim);
            if (toastHwnd_ && IsWindowVisible(toastHwnd_)) {
                ShowWindow(toastHwnd_, SW_HIDE);
            }
        }
    }

private:
    friend struct NativeOverlayTransportFixture; // isolated loopback QA, no UI
    static constexpr UINT_PTR kTimerAnim = 3001;
    static constexpr wchar_t kToastClass[] = L"LootGoblinNativeToastWnd";
    static constexpr wchar_t kDrawerClass[] = L"LootGoblinNativeDrawerWnd";
    static constexpr wchar_t kMapClass[] = L"LootGoblinNative3DMapWnd";
    static constexpr float kBaseDrawerWinW = 296.0f;
    static constexpr float kBaseDrawerWinH = 576.0f;
    static constexpr float kBasePanelW = 264.0f;
    static constexpr float kBasePanelH = 568.0f;
    static constexpr float kBaseTabW = 28.0f;
    static constexpr float kBaseTabH = 78.0f;
    static constexpr float kBaseTabY = 86.0f;

    struct ButtonRect {
        Gdiplus::RectF rect;
        int action = 0;
    };

    HINSTANCE hInst_ = nullptr;
    HWND trayHwnd_ = nullptr;
    HWND toastHwnd_ = nullptr;
    HWND drawerHwnd_ = nullptr;
    HWND mapHwnd_ = nullptr;
    unsigned short port_ = 0;
    std::wstring rootDir_;

    ULONG_PTR gdipToken_ = 0;
    bool gdipStarted_ = false;
    std::atomic<bool> running_{false};
    std::atomic<bool> isRu_{false};
    std::atomic<int> activeWorkers_{0};
    PinFetchGate pinsFetchState_; // guarded by mu_
    OverlayPinScope pinsScope_; // authoritative GET scope; guarded by mu_
    bool manualPostPending_=false; // one scoped status write at a time; guarded by mu_
    std::atomic<DWORD> mapThreadId_{0};
    std::thread sseThread_;
    std::thread mapThread_;
    std::mutex sseMu_;
    HINTERNET sseRequest_ = nullptr;

    std::mutex mu_;
    OverlayState state_{};
    std::deque<ToastItem> toasts_;
    std::shared_ptr<const std::vector<OverlayPin>> pinsSnapshot_;
    bool drawerOpen_ = false;
    uint64_t drawerGeneration_ = 0; // guarded by mu_, invalidates in-flight pad taps
    std::vector<ButtonRect> drawerButtons_;
    int gamepadFocusIdx_ = -1;
    std::atomic<bool> sonyPadHint_{false};
    float lastDrawerDpiScale_ = 1.0f;
    Gdiplus::RectF tabRect_{0.0f, kBaseTabY, kBaseTabW, kBaseTabH};
    Gdiplus::RectF panelRect_{0.0f, 0.0f, kBasePanelW, kBasePanelH};
    HWND lastGameHwnd_ = nullptr;

    void RegisterClasses() {
        WNDCLASSEXW wcT{};
        wcT.cbSize = sizeof(wcT);
        wcT.lpfnWndProc = DefWindowProcW;
        wcT.hInstance = hInst_;
        wcT.lpszClassName = kToastClass;
        RegisterClassExW(&wcT);

        WNDCLASSEXW wcD{};
        wcD.cbSize = sizeof(wcD);
        wcD.lpfnWndProc = DrawerWndProcThunk;
        wcD.hInstance = hInst_;
        wcD.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wcD.lpszClassName = kDrawerClass;
        RegisterClassExW(&wcD);

        WNDCLASSEXW wcM{};
        wcM.cbSize = sizeof(wcM);
        wcM.lpfnWndProc = MapWndProc;
        wcM.hInstance = hInst_;
        wcM.lpszClassName = kMapClass;
        RegisterClassExW(&wcM);
    }

    static LRESULT CALLBACK MapWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        if (msg == WM_NCHITTEST) return HTTRANSPARENT;
        if (msg == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
        if (msg == WM_SETCURSOR) return TRUE;
        if (msg == WM_ERASEBKGND) return 1;
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    void CreateWindows() {
        toastHwnd_ = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kToastClass,
            L"LootGoblin Toast",
            WS_POPUP,
            0, 0, 420, 320,
            nullptr, nullptr, hInst_, nullptr);

        drawerHwnd_ = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kDrawerClass,
            L"LootGoblin Overlay Controls",
            WS_POPUP,
            0, 44, static_cast<int>(kBaseDrawerWinW), static_cast<int>(kBaseDrawerWinH),
            nullptr, nullptr, hInst_, this);
    }

    void ApplyDrawerClickThrough(bool open) {
        if (!drawerHwnd_ || !IsWindow(drawerHwnd_)) return;
        const LONG_PTR ex = open
            ? static_cast<LONG_PTR>(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW)
            : static_cast<LONG_PTR>(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW);
        if (GetWindowLongPtrW(drawerHwnd_, GWL_EXSTYLE) != ex) {
            SetWindowLongPtrW(drawerHwnd_, GWL_EXSTYLE, ex);
            SetWindowPos(drawerHwnd_, HWND_TOPMOST, 0, 0, 0, 0,
                         SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }
    }

    static LRESULT CALLBACK DrawerWndProcThunk(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        NativeOverlayHost* self = nullptr;
        if (msg == WM_NCCREATE) {
            auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
            self = static_cast<NativeOverlayHost*>(cs->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        } else {
            self = reinterpret_cast<NativeOverlayHost*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        }
        if (self) return self->DrawerWndProc(hwnd, msg, wParam, lParam);
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    LRESULT DrawerWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        switch (msg) {
            case WM_NCHITTEST: {
                POINT pt{ static_cast<short>(LOWORD(lParam)), static_cast<short>(HIWORD(lParam)) };
                ScreenToClient(hwnd, &pt);
                if (IsPointInDrawer(static_cast<float>(pt.x), static_cast<float>(pt.y))) {
                    return HTCLIENT;
                }
                return HTTRANSPARENT;
            }
            case WM_MOUSEACTIVATE:
                return MA_NOACTIVATE;
            case WM_LBUTTONDOWN: {
                const float mx = static_cast<float>(static_cast<short>(LOWORD(lParam)));
                const float my = static_cast<float>(static_cast<short>(HIWORD(lParam)));
                HandleDrawerClick(mx, my);
                return 0;
            }
            default:
                return DefWindowProcW(hwnd, msg, wParam, lParam);
        }
    }

    bool IsPointInDrawer(float x, float y) {
        std::lock_guard<std::mutex> lk(mu_);
        if (drawerOpen_) {
            const float right = panelRect_.X + panelRect_.Width + tabRect_.Width;
            const float top = (std::min)(panelRect_.Y, tabRect_.Y);
            const float bot = (std::max)(panelRect_.Y + panelRect_.Height, tabRect_.Y + tabRect_.Height);
            return x >= 0.0f && x <= right && y >= top && y <= bot;
        }
        return x >= tabRect_.X && x <= (tabRect_.X + tabRect_.Width) &&
               y >= tabRect_.Y && y <= (tabRect_.Y + tabRect_.Height);
    }

    void HandleDrawerClick(float x, float y) {
        bool toggledTab = false;
        bool nowOpen = false;
        HWND gameHwnd = nullptr;
        int hitAction = 0;
        {
            std::lock_guard<std::mutex> lk(mu_);
            if (x >= tabRect_.X && x <= (tabRect_.X + tabRect_.Width) &&
                y >= tabRect_.Y && y <= (tabRect_.Y + tabRect_.Height)) {
                drawerOpen_ = !drawerOpen_;
                ++drawerGeneration_;
                if (!drawerOpen_) gamepadFocusIdx_ = -1;
                nowOpen = drawerOpen_;
                gameHwnd = lastGameHwnd_;
                toggledTab = true;
            } else if (drawerOpen_) {
                for (const auto& b : drawerButtons_) {
                    if (b.rect.Contains(x, y)) {
                        hitAction = b.action;
                        break;
                    }
                }
            }
        }
        if (toggledTab) {
            ApplyDrawerClickThrough(nowOpen);
            RenderDrawerWindow();
            if (!nowOpen && gameHwnd && IsWindow(gameHwnd) && GetForegroundWindow() != gameHwnd) {
                SetForegroundWindow(gameHwnd);
            }
            return;
        }
        DispatchDrawerAction(hitAction);
    }

    static constexpr int kPausePinsAction = 29;
    static const wchar_t* PausePinsLabel(bool ru, bool hidden) {
        return ru ? (hidden ? L"Вернуть метки" : L"Скрыть метки")
                  : (hidden ? L"Show map pins" : L"Hide map pins");
    }
    void DispatchDrawerAction(int action) {
        if (action != kPausePinsAction) {
            TriggerDrawerAction(action);
            return;
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto& layer = state_.pausePins;
            if (!drawerOpen_ || !state_.isNativeMode || !state_.shmMapActive || !layer.owner) return;
            layer.hidden = !layer.hidden;
            ++drawerGeneration_;
        }
        if (trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
    }

    void TriggerDrawerAction(int hitAction) {
        if (!hitAction) return;
        if (hitAction == 27 || hitAction == 28) {
            PostHttpJsonAsync(L"/api/overlay/config", hitAction == 27 ? R"({"presetStep":-1})" : R"({"presetStep":1})");
            return;
        }

        std::string jsonBody;
        {
            std::lock_guard<std::mutex> lk(mu_);
            switch (hitAction) {
                case 1:  state_.syncFilters = false; state_.preset = "collectibles"; break;
                case 2:  state_.syncFilters = false; state_.preset = "flamingos"; break;
                case 3:  state_.syncFilters = false; state_.preset = "street-art"; break;
                case 4:  state_.syncFilters = false; state_.preset = "weapons"; break;
                case 5:  state_.syncFilters = false; state_.preset = "standouts"; break;
                case 6:  state_.syncFilters = false; state_.preset = "watches"; break;
                case 7:  state_.syncFilters = false; state_.preset = "doubloons"; break;
                case 8:  state_.syncFilters = false; state_.preset = "meteorites"; break;
                case 9:  state_.syncFilters = false; state_.preset = "yellow-loot-boxes"; break;
                case 10: state_.syncFilters = false; state_.preset = "all"; break;
                case 11: state_.syncFilters = false; state_.preset = "off"; break;
                case 12: state_.syncFilters = !state_.syncFilters; if (state_.preset == "off") state_.preset = "collectibles"; break;
                case 13: state_.hideFound = !state_.hideFound; break;
                case 14: state_.showCheckmarks = !state_.showCheckmarks; break;
                case 15: state_.clusterEnabled = !state_.clusterEnabled; break;
                case 16: state_.minimapBlips = !state_.minimapBlips; break;
                case 17: state_.autoOnGameMap = !state_.autoOnGameMap; break;
                case 18: state_.pinSize = 0.80; break;
                case 19: state_.pinSize = 1.00; break;
                case 20: state_.pinSize = 1.30; break;
                case 21: state_.syncDelayMs = -1; break;
                case 22: {
                    const int base = (state_.syncDelayMs < 0) ? state_.effectiveSyncMs : state_.syncDelayMs;
                    state_.syncDelayMs = lootgoblin_map::clamp_val(base - 5, 0, 150);
                    break;
                }
                case 23: {
                    const int base = (state_.syncDelayMs < 0) ? state_.effectiveSyncMs : state_.syncDelayMs;
                    state_.syncDelayMs = lootgoblin_map::clamp_val(base + 5, 0, 150);
                    break;
                }
                case 24: state_.syncFilters = false; state_.preset = "100only"; break;
                case 25: state_.lowGpuMode = !state_.lowGpuMode; break;
                case 26: state_.showMinimapIcons = !state_.showMinimapIcons; break;
                default: break;
            }
            char buf[512];
            std::snprintf(
                buf, sizeof(buf),
                "{\"preset\":\"%s\",\"hideFound\":%s,\"showCheckmarks\":%s,\"clusterEnabled\":%s,"
                "\"minimapBlips\":%s,\"showMinimapIcons\":%s,\"syncFilters\":%s,\"pinSize\":%.2f,\"syncDelayMs\":%d,"
                "\"autoOnGameMap\":%s,\"lowGpuMode\":%s}",
                state_.preset.c_str(),
                state_.hideFound ? "true" : "false",
                state_.showCheckmarks ? "true" : "false",
                state_.clusterEnabled ? "true" : "false",
                state_.minimapBlips ? "true" : "false",
                state_.showMinimapIcons ? "true" : "false",
                state_.syncFilters ? "true" : "false",
                state_.pinSize,
                state_.syncDelayMs,
                state_.autoOnGameMap ? "true" : "false",
                state_.lowGpuMode ? "true" : "false");
            jsonBody = buf;
        }
        PostHttpJsonAsync(L"/api/overlay/config", jsonBody);
        SyncVisibilityAndRedraw();
    }

    static Gdiplus::GraphicsPath* CreateRoundRectPath(float x, float y, float w, float h, float r) {
        auto* path = new Gdiplus::GraphicsPath();
        const float safeR = (std::max)(0.1f, (std::min)(r, (std::min)(w, h) * 0.49f));
        const float d = safeR * 2.0f;
        path->AddArc(x, y, d, d, 180.0f, 90.0f);
        path->AddArc(x + w - d, y, d, d, 270.0f, 90.0f);
        path->AddArc(x + w - d, y + h - d, d, d, 0.0f, 90.0f);
        path->AddArc(x, y + h - d, d, d, 90.0f, 90.0f);
        path->CloseFigure();
        return path;
    }

    static void DrawPerPixelWindow(HWND hwnd, int x, int y, int w, int h, const void* drawFnCtx,
                                   void (*drawFn)(Gdiplus::Graphics&, int, int, const void*)) {
        HDC screenDc = GetDC(nullptr);
        HDC memDc = CreateCompatibleDC(screenDc);
        BITMAPINFO bmi{};
        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        bmi.bmiHeader.biWidth = w;
        bmi.bmiHeader.biHeight = -h;
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;
        void* bits = nullptr;
        HBITMAP dib = CreateDIBSection(screenDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
        if (dib && bits) {
            HGDIOBJ oldBmp = SelectObject(memDc, dib);
            std::memset(bits, 0, static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
            {
                Gdiplus::Graphics g(memDc);
                g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
                g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);
                drawFn(g, w, h, drawFnCtx);
            }
            POINT ptDst{ x, y };
            SIZE sz{ w, h };
            POINT ptSrc{ 0, 0 };
            BLENDFUNCTION bf{ AC_SRC_OVER, 0, 255, AC_SRC_ALPHA };
            UpdateLayeredWindow(hwnd, screenDc, &ptDst, &sz, memDc, &ptSrc, 0, &bf, ULW_ALPHA);
            SelectObject(memDc, oldBmp);
            DeleteObject(dib);
        }
        DeleteDC(memDc);
        ReleaseDC(nullptr, screenDc);
    }

    void SyncVisibilityAndRedraw() {
        bool showDrawer = false;
        bool isOpen = false;
        bool hasToasts = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            const bool mapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
            showDrawer = state_.isNativeMode && (!state_.autoOnGameMap || mapShowing || state_.forceShow);
            isOpen = drawerOpen_;
            hasToasts = state_.notifEnabled && !toasts_.empty();
        }
        if (drawerHwnd_ && IsWindow(drawerHwnd_)) {
            if (showDrawer) {
                ApplyDrawerClickThrough(isOpen);
                RenderDrawerWindow();
                ShowWindow(drawerHwnd_, SW_SHOWNOACTIVATE);
                SetWindowPos(drawerHwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            } else {
                ShowWindow(drawerHwnd_, SW_HIDE);
            }
        }
        if (toastHwnd_ && IsWindow(toastHwnd_)) {
            if (hasToasts) {
                RenderToastWindow();
                ShowWindow(toastHwnd_, SW_SHOWNOACTIVATE);
                if (trayHwnd_) SetTimer(trayHwnd_, kTimerAnim, 40, nullptr);
            } else {
                ShowWindow(toastHwnd_, SW_HIDE);
            }
        }
    }

    void RenderToastWindow() {
        if (!toastHwnd_ || !IsWindow(toastHwnd_)) return;
        OverlayState st;
        HWND anchorHwnd = nullptr;
        std::vector<ToastItem> list;
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
            anchorHwnd = lastGameHwnd_;
            for (const auto& t : toasts_) {
                if (list.size() >= 3 || !t.startedAt) break;
                list.push_back(t);
            }
        }
        if (list.empty()) return;

        const UINT dpi = GetDpiForWindow(toastHwnd_);
        const float dpiScale = lootgoblin_map::clamp_val(static_cast<float>(dpi ? dpi : 96u) / 96.0f, 1.0f, 2.0f);
        const float scale = (st.notifSize == "small" ? 0.85f : (st.notifSize == "large" ? 1.18f : 1.0f)) * dpiScale;
        const int cardW = static_cast<int>(360.0f * scale);
        const int cardH = static_cast<int>(76.0f * scale);
        const int gap = static_cast<int>(10.0f * dpiScale);
        const int pad = static_cast<int>(16.0f * dpiScale);
        const int winW = cardW + pad * 2;
        const int winH = static_cast<int>(list.size()) * (cardH + gap) + pad * 2;

        if (!anchorHwnd || !IsWindow(anchorHwnd)) {
            anchorHwnd = GetForegroundWindow();
        }
        HMONITOR hMon = MonitorFromWindow(anchorHwnd, MONITOR_DEFAULTTONEAREST);
        MONITORINFO mi{ sizeof(mi) };
        const RECT monRc = (hMon && GetMonitorInfoW(hMon, &mi))
            ? mi.rcWork
            : RECT{ 0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN) };
        const bool isLeft = (st.notifPosition == "top-left" || st.notifPosition == "bottom-left");
        const bool isBottom = (st.notifPosition == "bottom-left" || st.notifPosition == "bottom-right");
        const int wx = isLeft ? (monRc.left + 8) : (monRc.right - winW - 8);
        const int wy = isBottom ? (monRc.bottom - winH - 20) : (monRc.top + 12);

        struct ToastCtx {
            std::vector<ToastItem>* items;
            int cardW;
            int cardH;
            int gap;
            int pad;
            int durationMs;
            float dpiScale;
        } ctx{ &list, cardW, cardH, gap, pad, (std::max)(2000, st.notifDurationMs), dpiScale };

        DrawPerPixelWindow(toastHwnd_, wx, wy, winW, winH, &ctx, [](Gdiplus::Graphics& g, int, int, const void* raw) {
            const auto* c = static_cast<const ToastCtx*>(raw);
            const ULONGLONG now = GetTickCount64();
            const float s = c->dpiScale;
            Gdiplus::FontFamily ff(L"Segoe UI");
            Gdiplus::Font fontKicker(&ff, 10.5f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontTitle(&ff, 14.5f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontBadge(&ff, 18.0f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);

            for (size_t i = 0; i < c->items->size(); ++i) {
                const auto& t = (*c->items)[i];
                const ULONGLONG elapsed = (now >= t.startedAt) ? (now - t.startedAt) : 0ULL;
                float alpha = 1.0f;
                if (elapsed < 220ULL) alpha = static_cast<float>(elapsed) / 220.0f;
                else if (elapsed + 280ULL > static_cast<ULONGLONG>(c->durationMs)) {
                    const ULONGLONG rem = (static_cast<ULONGLONG>(c->durationMs) > elapsed)
                        ? (static_cast<ULONGLONG>(c->durationMs) - elapsed)
                        : 0ULL;
                    alpha = (std::max)(0.0f, static_cast<float>(rem) / 280.0f);
                }
                const BYTE aBg = static_cast<BYTE>(242.0f * alpha);
                const BYTE aStroke = static_cast<BYTE>(220.0f * alpha);
                const BYTE aText = static_cast<BYTE>(255.0f * alpha);

                const float cx = static_cast<float>(c->pad);
                const float cy = static_cast<float>(c->pad + static_cast<int>(i) * (c->cardH + c->gap));
                const float cw = static_cast<float>(c->cardW);
                const float ch = static_cast<float>(c->cardH);

                auto* bgPath = CreateRoundRectPath(cx, cy, cw, ch, 12.0f * s);
                Gdiplus::LinearGradientBrush bgBrush(
                    Gdiplus::PointF(cx, cy),
                    Gdiplus::PointF(cx + cw, cy + ch),
                    t.complete ? Gdiplus::Color(aBg, 54, 34, 24) : Gdiplus::Color(aBg, 43, 32, 52),
                    Gdiplus::Color(aBg, 56, 41, 64));
                g.FillPath(&bgBrush, bgPath);

                Gdiplus::Pen borderPen(
                    t.complete ? Gdiplus::Color(aStroke, 255, 183, 3) : Gdiplus::Color(aStroke, 255, 121, 174),
                    1.5f * s);
                g.DrawPath(&borderPen, bgPath);
                delete bgPath;

                const float bSize = ch - 20.0f * s;
                auto* boxPath = CreateRoundRectPath(cx + 12.0f * s, cy + 10.0f * s, bSize, bSize, 9.0f * s);
                Gdiplus::SolidBrush boxBrush(
                    t.complete ? Gdiplus::Color(static_cast<BYTE>(45 * alpha), 255, 183, 3)
                               : Gdiplus::Color(static_cast<BYTE>(42 * alpha), 255, 121, 174));
                g.FillPath(&boxBrush, boxPath);
                delete boxPath;

                Gdiplus::SolidBrush badgeTxtBrush(
                    t.complete ? Gdiplus::Color(aText, 255, 183, 3) : Gdiplus::Color(aText, 46, 242, 165));
                Gdiplus::StringFormat centerFmt;
                centerFmt.SetAlignment(Gdiplus::StringAlignmentCenter);
                centerFmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                g.DrawString(t.complete ? L"★" : L"✓", -1, &fontBadge,
                             Gdiplus::RectF(cx + 12.0f * s, cy + 10.0f * s, bSize, bSize), &centerFmt, &badgeTxtBrush);

                const float tx = cx + 22.0f * s + bSize;
                const float tw = cw - (22.0f * s + bSize + 14.0f * s);

                Gdiplus::SolidBrush kickerBrush(
                    t.complete ? Gdiplus::Color(aText, 255, 183, 3) : Gdiplus::Color(aText, 255, 121, 174));
                std::wstring kicker = t.collection;
                if (t.total > 0) {
                    kicker += L"   •   " + std::to_wstring(t.done) + L" / " + std::to_wstring(t.total);
                }
                g.DrawString(kicker.c_str(), -1, &fontKicker, Gdiplus::PointF(tx, cy + 11.0f * s), &kickerBrush);

                Gdiplus::SolidBrush titleBrush(Gdiplus::Color(aText, 242, 245, 255));
                Gdiplus::StringFormat clipFmt;
                clipFmt.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
                clipFmt.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap);
                g.DrawString(t.title.c_str(), -1, &fontTitle,
                             Gdiplus::RectF(tx, cy + 28.0f * s, tw, 22.0f * s), &clipFmt, &titleBrush);

                if (t.total > 0) {
                    const float barY = cy + ch - 15.0f * s;
                    auto* track = CreateRoundRectPath(tx, barY, tw, 5.0f * s, 2.5f * s);
                    Gdiplus::SolidBrush trackBr(Gdiplus::Color(static_cast<BYTE>(55 * alpha), 255, 255, 255));
                    g.FillPath(&trackBr, track);
                    delete track;

                    const float pct = (std::max)(0.05f, (std::min)(1.0f, static_cast<float>(t.done) / static_cast<float>(t.total)));
                    auto* fill = CreateRoundRectPath(tx, barY, tw * pct, 5.0f * s, 2.5f * s);
                    Gdiplus::LinearGradientBrush fillBr(
                        Gdiplus::PointF(tx, barY),
                        Gdiplus::PointF(tx + tw * pct, barY),
                        t.complete ? Gdiplus::Color(aText, 255, 183, 3) : Gdiplus::Color(aText, 255, 121, 174),
                        t.complete ? Gdiplus::Color(aText, 255, 229, 239) : Gdiplus::Color(aText, 46, 242, 165));
                    g.FillPath(&fillBr, fill);
                    delete fill;
                }
            }
        });
    }

    void RenderDrawerWindow() {
        if (!drawerHwnd_ || !IsWindow(drawerHwnd_)) return;

        int originX = 0;
        int originY = 44;
        HWND gameHwnd = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            gameHwnd = lastGameHwnd_;
        }
        if (gameHwnd && IsWindow(gameHwnd) && IsWindowVisible(gameHwnd) && !IsIconic(gameHwnd)) {
            POINT tl{0, 0};
            if (ClientToScreen(gameHwnd, &tl)) {
                originX = tl.x;
                originY = tl.y + 44;
            }
        }

        const UINT dpi = GetDpiForWindow(drawerHwnd_);
        const float s = lootgoblin_map::clamp_val(static_cast<float>(dpi ? dpi : 96u) / 96.0f, 1.0f, 1.85f);

        OverlayState st;
        bool openCopy = false;
        int focusCopy = -1;
        std::vector<ButtonRect> newBtns;
        Gdiplus::RectF newPanel(0.0f, 0.0f, kBasePanelW * s, kBasePanelH * s);
        Gdiplus::RectF newTab(0.0f, 0.0f, kBaseTabW * s, kBaseTabH * s);
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
            openCopy = drawerOpen_;
            focusCopy = gamepadFocusIdx_;
        }
        ApplyDrawerClickThrough(openCopy);
        int winW = 0;
        int winH = 0;
        int drawOriginX = originX;
        int drawOriginY = originY;
        if (openCopy) {
            winW = static_cast<int>(kBaseDrawerWinW * s);
            winH = static_cast<int>(kBaseDrawerWinH * s);
            newTab = Gdiplus::RectF(newPanel.Width, kBaseTabY * s, kBaseTabW * s, kBaseTabH * s);
        } else {
            winW = static_cast<int>(std::ceil(kBaseTabW * s)) + 4;
            winH = static_cast<int>(std::ceil(kBaseTabH * s)) + 4;
            drawOriginY = originY + static_cast<int>(kBaseTabY * s);
            newTab = Gdiplus::RectF(0.0f, 0.0f, kBaseTabW * s, kBaseTabH * s);
        }

        struct DrawerCtx {
            OverlayState* st;
            bool drawerOpen;
            int gamepadFocusIdx;
            bool sonyHint;
            float s;
            std::vector<ButtonRect>* btns;
            Gdiplus::RectF tabRect;
            Gdiplus::RectF panelRect;
        } ctx{ &st, openCopy, focusCopy, sonyPadHint_.load(), s, &newBtns, newTab, newPanel };

        DrawPerPixelWindow(drawerHwnd_, drawOriginX, drawOriginY, winW, winH, &ctx,
                           [](Gdiplus::Graphics& g, int, int, const void* raw) {
            auto* c = const_cast<DrawerCtx*>(static_cast<const DrawerCtx*>(raw));
            const auto* st = c->st;
            const float s = c->s;
            const bool ru = (st->lang == "ru");

            Gdiplus::FontFamily ff(L"Segoe UI");
            Gdiplus::Font fontHead(&ff, 13.0f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontSub(&ff, 10.8f * s, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
            Gdiplus::Font fontLbl(&ff, 10.0f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontBtn(&ff, 10.8f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);

            if (c->drawerOpen) {
                const float pw = c->panelRect.Width;
                const float ph = c->panelRect.Height;
                const float py = c->panelRect.Y;
                auto* pPath = CreateRoundRectPath(0.0f, py, pw, ph, 10.0f * s);
                Gdiplus::SolidBrush pBg(Gdiplus::Color(244, 43, 32, 52));
                Gdiplus::Pen pBorder(Gdiplus::Color(215, 255, 121, 174), 1.4f * s);
                g.FillPath(&pBg, pPath);
                g.DrawPath(&pBorder, pPath);
                delete pPath;

                Gdiplus::SolidBrush txtLight(Gdiplus::Color(255, 242, 245, 255));
                Gdiplus::SolidBrush txtMint(Gdiplus::Color(255, 46, 242, 165));
                Gdiplus::SolidBrush txtMuted(Gdiplus::Color(255, 207, 194, 214));
                g.DrawString(ru ? L"Оверлей карты" : L"3D Map Overlay", -1, &fontHead,
                             Gdiplus::PointF(12.0f * s, py + 10.0f * s), &txtLight);

                wchar_t stBuf[128]{};
                if (st->preset == "off") {
                    std::swprintf(stBuf, 128, L"%ls", ru ? L"Слой скрыт" : L"Overlay hidden");
                } else if (st->shmMapActive && st->pausePins.hidden) {
                    std::swprintf(stBuf, 128, L"%ls", ru ? L"Метки скрыты до выхода с карты" : L"Pins hidden until map closes");
                } else if (st->shmMapActive) {
                    if (st->totalInFilter > 0) {
                        std::swprintf(stBuf, 128,
                            ru ? L"%d/%d • %d на экране • %dмс" : L"%d/%d • %d visible • %dms",
                            st->foundInFilter, st->totalInFilter, st->shmVisibleCount, st->effectiveSyncMs);
                    } else {
                        std::swprintf(stBuf, 128,
                            ru ? L"3D-карта: %d пинов • %dмс" : L"3D Map: %d pins • %dms",
                            st->shmVisibleCount, st->effectiveSyncMs);
                    }
                } else {
                    std::swprintf(stBuf, 128, L"%ls",
                        ru ? L"Ожидание карты паузы" : L"Waiting for Pause Map");
                }
                g.DrawString(stBuf, -1, &fontSub, Gdiplus::PointF(12.0f * s, py + 29.0f * s),
                             (st->shmMapActive && st->preset != "off") ? &txtMint : &txtMuted);

                auto addBtn = [&](float bx, float by, float bw, float bh, const wchar_t* label, bool active, int act) {
                    Gdiplus::RectF r(bx * s, py + by * s, bw * s, bh * s);
                    auto* bp = CreateRoundRectPath(r.X, r.Y, r.Width, r.Height, 6.0f * s);
                    Gdiplus::SolidBrush bBg(active ? Gdiplus::Color(255, 255, 229, 239) : Gdiplus::Color(220, 73, 52, 81));
                    g.FillPath(&bBg, bp);
                    if (!active) {
                        Gdiplus::Pen bPen(Gdiplus::Color(110, 255, 121, 174), 1.0f * s);
                        g.DrawPath(&bPen, bp);
                    }
                    delete bp;

                    Gdiplus::SolidBrush bTxt(active ? Gdiplus::Color(255, 49, 24, 51) : Gdiplus::Color(255, 242, 245, 255));
                    Gdiplus::StringFormat fmt;
                    fmt.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap);
                    fmt.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
                    fmt.SetAlignment(Gdiplus::StringAlignmentCenter);
                    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                    g.DrawString(label, -1, &fontBtn, r, &fmt, &bTxt);
                    const int btnIdx = static_cast<int>(c->btns->size());
                    const bool padFocused = (c->drawerOpen && c->gamepadFocusIdx >= 0 && btnIdx == c->gamepadFocusIdx);
                    if (padFocused) {
                        auto* fp = CreateRoundRectPath(r.X - 1.5f * s, r.Y - 1.5f * s, r.Width + 3.0f * s, r.Height + 3.0f * s, 7.0f * s);
                        Gdiplus::Pen fPen(Gdiplus::Color(255, 0, 240, 255), 2.2f * s);
                        g.DrawPath(&fPen, fp);
                        delete fp;
                    }
                    c->btns->push_back({ r, act });
                };

                g.DrawString(ru ? L"КАТЕГОРИИ" : L"CATEGORIES", -1, &fontLbl,
                             Gdiplus::PointF(12.0f * s, py + 52.0f * s), &txtMuted);
                const bool uf = !st->syncFilters;
                addBtn(12.0f,  68.0f,  238.0f, 23.0f,
                       ru ? L"↻ Фильтры основной карты" : L"↻ Sync Main Map Filters", st->syncFilters && st->preset != "off", 12);
                addBtn(12.0f,  96.0f,  116.0f, 23.0f, ru ? L"Коллекции" : L"Collectibles", uf && st->preset == "collectibles", 1);
                addBtn(134.0f, 96.0f,  116.0f, 23.0f, ru ? L"Фламинго" : L"Flamingos", uf && st->preset == "flamingos", 2);
                addBtn(12.0f,  124.0f, 116.0f, 23.0f, ru ? L"Граффити" : L"Street Art", uf && st->preset == "street-art", 3);
                addBtn(134.0f, 124.0f, 116.0f, 23.0f, ru ? L"Оружие" : L"Weapons", uf && st->preset == "weapons", 4);
                addBtn(12.0f,  152.0f, 116.0f, 23.0f, ru ? L"Особые авто" : L"Standouts", uf && st->preset == "standouts", 5);
                addBtn(134.0f, 152.0f, 116.0f, 23.0f, ru ? L"Часы" : L"Watches", uf && st->preset == "watches", 6);
                addBtn(12.0f,  180.0f, 116.0f, 23.0f, ru ? L"Дублоны" : L"Doubloons", uf && st->preset == "doubloons", 7);
                addBtn(134.0f, 180.0f, 116.0f, 23.0f, ru ? L"Метеориты" : L"Meteorites", uf && st->preset == "meteorites", 8);
                addBtn(12.0f,  208.0f, 116.0f, 23.0f, ru ? L"Жёлтые ящики" : L"Loot Boxes", uf && st->preset == "yellow-loot-boxes", 9);
                addBtn(134.0f, 208.0f, 116.0f, 23.0f, ru ? L"Только 100%" : L"100% Only", uf && st->preset == "100only", 24);
                addBtn(12.0f,  236.0f, 116.0f, 23.0f, ru ? L"Все" : L"All", uf && st->preset == "all", 10);
                addBtn(134.0f, 236.0f, 116.0f, 23.0f, ru ? L"Скрыть" : L"Off", st->preset == "off", 11);

                g.DrawString(ru ? L"ОТОБРАЖЕНИЕ" : L"DISPLAY & CLUSTERS", -1, &fontLbl,
                             Gdiplus::PointF(12.0f * s, py + 268.0f * s), &txtMuted);
                addBtn(12.0f,  284.0f, 116.0f, 23.0f, ru ? L"Скрыть найден." : L"Hide Found", st->hideFound, 13);
                addBtn(134.0f, 284.0f, 116.0f, 23.0f, ru ? L"Галочки ✓" : L"Checkmarks ✓", st->showCheckmarks, 14);
                addBtn(12.0f,  312.0f, 116.0f, 23.0f, ru ? L"Кластеры" : L"Cluster Pins", st->clusterEnabled, 15);
                addBtn(134.0f, 312.0f, 116.0f, 23.0f, ru ? L"Эко 30 FPS" : L"30 FPS Eco", st->lowGpuMode, 25);

                g.DrawString(ru ? L"РАЗМЕР ЗНАЧКОВ" : L"ICON SIZE", -1, &fontLbl,
                             Gdiplus::PointF(12.0f * s, py + 344.0f * s), &txtMuted);
                addBtn(12.0f,  360.0f, 75.0f, 23.0f, ru ? L"Мелк." : L"Small", st->pinSize < 0.9, 18);
                addBtn(93.0f,  360.0f, 75.0f, 23.0f, ru ? L"Обычн." : L"Medium", st->pinSize >= 0.9 && st->pinSize <= 1.15, 19);
                addBtn(174.0f, 360.0f, 76.0f, 23.0f, ru ? L"Крупн." : L"Large", st->pinSize > 1.15, 20);

                const auto syncTitle = (ru ? L"СИНХР. КАМЕРЫ  " : L"CAMERA SYNC  ") +
                    NativeKeyLabel(st->delayLessKey) + L" / " + NativeKeyLabel(st->delayMoreKey);
                g.DrawString(syncTitle.c_str(), -1, &fontLbl,
                             Gdiplus::PointF(12.0f * s, py + 392.0f * s), &txtMuted);
                wchar_t delayLbl[48]{};
                if (st->syncDelayMs < 0) {
                    std::swprintf(delayLbl, 48, L"Auto (%dms)", st->effectiveSyncMs);
                } else {
                    std::swprintf(delayLbl, 48, L"%dms", st->syncDelayMs);
                }
                addBtn(12.0f,  408.0f, 116.0f, 23.0f, delayLbl, st->syncDelayMs < 0, 21);
                addBtn(134.0f, 408.0f, 55.0f,  23.0f, L"-5ms", false, 22);
                addBtn(195.0f, 408.0f, 55.0f,  23.0f, L"+5ms", false, 23);

                addBtn(12.0f,  438.0f, 238.0f, 23.0f,
                       ru ? L"Шторка только на карте игры" : L"Show drawer only on Game Map",
                       st->autoOnGameMap, 17);
                addBtn(12.0f, 466.0f, st->shmMapActive ? 116.0f : 238.0f, 23.0f,
                       ru ? (st->showMinimapIcons ? L"Миникарта: вкл" : L"Миникарта: выкл")
                          : (st->showMinimapIcons ? L"Minimap: on" : L"Minimap: off"),
                       st->showMinimapIcons, 26);
                if (st->shmMapActive)
                    addBtn(134.0f, 466.0f, 116.0f, 23.0f, PausePinsLabel(ru, st->pausePins.hidden),
                           st->pausePins.hidden, kPausePinsAction);

                if (st->hasFilters) {
                    const std::wstring label = st->filterName.empty() ? (ru ? L"Мои пресеты  ›" : L"My presets  ›") : st->filterName + L"  ›";
                    addBtn(12.0f, 494.0f, 32.0f, 23.0f, L"‹", false, 27);
                    addBtn(49.0f, 494.0f, 201.0f, 23.0f, label.c_str(), !st->filterName.empty(), 28);
                }
                const auto shortcut = [](int key, const wchar_t* pad) {
                    return std::wstring(L"[") + (key ? NativeKeyLabel(key) + L"/" : L"") + pad + L"] ";
                };
                const wchar_t* gpsPad = c->sonyHint ? L"R2+\u25b3" : L"RT+Y";
                const wchar_t* markPad = c->sonyHint ? L"\u25b3" : L"Y";
                const wchar_t* menuPad = c->sonyHint
                    ? (ru ? L"Удерж. \u25b3" : L"Hold \u25b3")
                    : (ru ? L"Удерж. Y" : L"Hold Y");
                const auto controls = shortcut(st->gpsKey, gpsPad) + L"GPS • " +
                    shortcut(st->markKey, markPad) + (ru ? L"Отм. • " : L"Mark • ") +
                    shortcut(st->menuKey, menuPad) + (ru ? L"Меню" : L"Menu");
                g.DrawString(controls.c_str(),
                             -1, &fontSub, Gdiplus::RectF(12.0f * s, py + 522.0f * s, 240.0f * s, 42.0f * s), nullptr, &txtMuted);
            }

            const float tx = c->tabRect.X;
            const float ty = c->tabRect.Y;
            const float tw = c->tabRect.Width;
            const float th = c->tabRect.Height;
            auto* tPath = CreateRoundRectPath(tx, ty, tw, th, 8.0f * s);
            Gdiplus::SolidBrush tBg(Gdiplus::Color(242, 43, 32, 52));
            Gdiplus::Pen tBorder(Gdiplus::Color(220, 255, 121, 174), 1.4f * s);
            g.FillPath(&tBg, tPath);
            g.DrawPath(&tBorder, tPath);
            delete tPath;

            Gdiplus::SolidBrush tTxt(Gdiplus::Color(255, 255, 121, 174));
            Gdiplus::StringFormat cFmt;
            cFmt.SetAlignment(Gdiplus::StringAlignmentCenter);
            cFmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
            g.DrawString(c->drawerOpen ? L"‹" : L"⚙", -1, &fontHead,
                         Gdiplus::RectF(tx, ty, tw, th), &cFmt, &tTxt);
        });

        {
            std::lock_guard<std::mutex> lk(mu_);
            drawerButtons_ = std::move(newBtns);
            tabRect_ = newTab;
            panelRect_ = newPanel;
            lastDrawerDpiScale_ = s;
        }
    }

    void PostHttpJsonAsync(const wchar_t* pathW, const std::string& json, bool refreshManualPins=false);
    void FetchPinsAsync();
    void TogglePinFromSnapshot(const std::shared_ptr<const std::vector<OverlayPin>>& framePins,const OverlayPin& pin);
    void ApplyNotificationConfigJson(const std::string& json);
    void ApplyOverlayConfigJson(const std::string& json);
    void ApplyWaypointJson(const std::string& json);
    bool ApplyPinsDeltaJson(const std::string& json);
    void HandleSseEvent(const std::string& evName, const std::string& data);
    void SseLoop();

    // -----------------------------------------------------------------------
    // 3D-Synced Direct2D + DirectComposition Native Map Overlay Renderer
    // -----------------------------------------------------------------------
    struct ProjectedPin {
        const OverlayPin* pin = nullptr;
        const AtlasSpriteRect* sprite = nullptr;
        float sx = 0.0f;
        float sy = 0.0f;
    };

    struct CachedPin {
        const OverlayPin* pin = nullptr;
        const AtlasSpriteRect* sprite = nullptr;
    };

    struct DrawClusterItem {
        float sx = 0.0f;
        float sy = 0.0f;
        int count = 0;
        const std::wstring* catPtr[3] = { nullptr, nullptr, nullptr };
        int catCnt[3] = { 0, 0, 0 };
        int uniqueCats = 0;
    };

    struct WorldBucket {
        double sumWx = 0.0;
        double sumWy = 0.0;
        double sumWz = 0.0;
        int count = 0;
        CachedPin first{};
        const std::wstring* catPtr[3] = { nullptr, nullptr, nullptr };
        int catCnt[3] = { 0, 0, 0 };
        int uniqueCats = 0;

        void add(const CachedPin& cp) noexcept {
            if (count == 0) first = cp;
            sumWx += cp.pin->wx;
            sumWy += cp.pin->wy;
            sumWz += cp.pin->wz;
            ++count;
            const std::wstring* cw = &cp.pin->catW;
            for (int i = 0; i < 3; ++i) {
                if (catPtr[i] == cw || (catPtr[i] != nullptr && *catPtr[i] == *cw)) {
                    ++catCnt[i];
                    return;
                }
            }
            if (uniqueCats < 3) {
                catPtr[uniqueCats] = cw;
                catCnt[uniqueCats] = 1;
            }
            ++uniqueCats;
        }
    };

    static std::wstring LocalizeClusterCat(const std::wstring& raw, bool ru) {
        if (raw == L"scoops") return ru ? L"Скупы" : L"Scoops";
        if (raw == L"yellow-loot-boxes") return ru ? L"Лутбоксы" : L"Loot Boxes";
        if (raw == L"hidden-packages") return ru ? L"Тайники" : L"Hidden Packages";
        if (raw == L"flamingos") return ru ? L"Фламинго" : L"Flamingos";
        if (raw == L"street-art") return ru ? L"Стрит-арт" : L"Street Art";
        if (raw == L"cards") return ru ? L"Карты" : L"Cards";
        if (raw == L"safes") return ru ? L"Сейфы" : L"Safes";
        if (raw == L"meteorites") return ru ? L"Метеориты" : L"Meteorites";
        if (raw == L"doubloons") return ru ? L"Дублоны" : L"Doubloons";
        if (raw == L"watches") return ru ? L"Часы" : L"Watches";
        if (raw == L"kenton") return ru ? L"Кентон" : L"Kenton";
        if (raw == L"treasures") return ru ? L"Сокровища" : L"Treasures";
        if (raw == L"underwater") return ru ? L"Подводные" : L"Underwater";
        if (raw == L"clothing-pickups") return ru ? L"Одежда" : L"Clothing";
        if (raw == L"bottles") return ru ? L"Бутылки" : L"Bottles";
        if (raw == L"murals") return ru ? L"Муралы" : L"Murals";
        if (raw == L"playlists") return ru ? L"Плейлисты" : L"Playlists";
        if (raw == L"effigies") return ru ? L"Идолы" : L"Effigies";
        if (raw == L"reading") return ru ? L"Журналы" : L"Magazines";
        if (raw == L"style-magazines") return ru ? L"Стили" : L"Styles";
        if (raw == L"book-swaps") return ru ? L"Книги" : L"Books";
        if (raw == L"landmarks") return L"WAiNK";
        if (raw == L"sculptures") return ru ? L"Скульптуры" : L"Sculptures";
        if (raw == L"curiosities") return ru ? L"Диковинки" : L"Curiosities";
        if (raw == L"no-flusher") return L"No Flusher";
        if (raw == L"billboards") return ru ? L"Билборды" : L"Billboards";
        if (raw == L"standouts") return ru ? L"Особые авто" : L"Standouts";
        if (raw == L"weapons") return ru ? L"Оружие" : L"Weapons";
        if (raw == L"gang-operations") return ru ? L"Банды" : L"Gang Ops";
        if (raw == L"robberies") return ru ? L"Ограбления" : L"Robberies";
        std::wstring out = raw;
        bool capNext = true;
        for (wchar_t& ch : out) {
            if (ch == L'-' || ch == L'_') {
                ch = L' ';
                capNext = true;
            } else if (capNext && ch >= L'a' && ch <= L'z') {
                ch = static_cast<wchar_t>(ch - L'a' + L'A');
                capNext = false;
            } else {
                capNext = false;
            }
        }
        return out;
    }

    static std::wstring FormatClusterSummary(const DrawClusterItem& cl, bool ru) {
        std::wstring out;
        for (int i = 0; i < 3 && cl.catPtr[i] != nullptr; ++i) {
            if (!out.empty()) out += L", ";
            out += LocalizeClusterCat(*cl.catPtr[i], ru) + L" (" + std::to_wstring(cl.catCnt[i]) + L")";
        }
        if (cl.uniqueCats > 3) {
            out += L" ...";
        }
        return out;
    }

    static std::wstring FormatDistanceText(double meters, bool ru) {
        wchar_t buf[32]{};
        if (meters >= 1000.0) {
            std::swprintf(buf, 32, ru ? L"%.1f км" : L"%.1f km", meters / 1000.0);
        } else {
            std::swprintf(buf, 32, ru ? L"%.0f м" : L"%.0f m", meters);
        }
        return buf;
    }

    void MapRenderLoop() {
        using Microsoft::WRL::ComPtr;
        mapThreadId_.store(GetCurrentThreadId());
        CoInitializeEx(nullptr, COINIT_MULTITHREADED);

        SonyMapInput sony;
        auto pumpMapMessages = [&]() {
            MSG msg{};
            while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
                sony.handle(msg);
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        };
        auto waitMapSlice = [&](DWORD ms) {
            pumpMapMessages();
            if (!running_.load()) return;
            // Keep the render cadence with high-rate HID input. Reports are
            // drained on both sides of the wait and don't force extra frames.
            MsgWaitForMultipleObjectsEx(0, nullptr, ms, QS_ALLINPUT & ~QS_RAWINPUT, MWMO_INPUTAVAILABLE);
            pumpMapMessages();
        };

        ComPtr<IWICImagingFactory> wicFactory;
        CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wicFactory));

        ComPtr<IDWriteFactory> dwriteFactory;
        DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), reinterpret_cast<IUnknown**>(dwriteFactory.GetAddressOf()));

        ComPtr<IDWriteTextFormat> fmtCluster;
        ComPtr<IDWriteTextFormat> fmtCardTitle;
        ComPtr<IDWriteTextFormat> fmtCardSub;
        if (dwriteFactory) {
            dwriteFactory->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT_BOLD, DWRITE_FONT_STYLE_NORMAL,
                                            DWRITE_FONT_STRETCH_NORMAL, 12.0f, L"en-us", &fmtCluster);
            if (fmtCluster) {
                fmtCluster->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
                fmtCluster->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            }
            dwriteFactory->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT_BOLD, DWRITE_FONT_STYLE_NORMAL,
                                            DWRITE_FONT_STRETCH_NORMAL, 14.0f, L"en-us", &fmtCardTitle);
            if (fmtCardTitle) {
                fmtCardTitle->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
                DWRITE_TRIMMING trim{ DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0 };
                ComPtr<IDWriteInlineObject> ellipsis;
                dwriteFactory->CreateEllipsisTrimmingSign(fmtCardTitle.Get(), &ellipsis);
                fmtCardTitle->SetTrimming(&trim, ellipsis.Get());
            }
            dwriteFactory->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_FONT_STYLE_NORMAL,
                                            DWRITE_FONT_STRETCH_NORMAL, 11.5f, L"en-us", &fmtCardSub);
            if (fmtCardSub) {
                fmtCardSub->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            }
        }

        // Dynamic XInput loader for native gamepad support (zero static DLL dependency)
        struct LgXInputGamepad {
            WORD wButtons;
            BYTE bLeftTrigger;
            BYTE bRightTrigger;
            SHORT sThumbLX;
            SHORT sThumbLY;
            SHORT sThumbRX;
            SHORT sThumbRY;
        };
        struct LgXInputState {
            DWORD dwPacketNumber;
            LgXInputGamepad Gamepad;
        };
        using PFN_LgXInputGetState = DWORD(WINAPI*)(DWORD, LgXInputState*);
        HMODULE hXInput = LoadLibraryW(L"xinput1_4.dll");
        if (!hXInput) hXInput = LoadLibraryW(L"xinput9_1_0.dll");
        auto pXInputGetState = hXInput ? reinterpret_cast<PFN_LgXInputGetState>(GetProcAddress(hXInput, "XInputGetState")) : nullptr;
        MapPadGestures padGestures;
        MapKeyboardNeutralGate keyboardGate;
        std::vector<MapPadSample> padSamples;
        padSamples.reserve(8);
        MapPadNeutralGate xboxGates[4];
        const auto resetPad = [&]() {
            sony.enable(false);
            padGestures.reset();
            keyboardGate.reset();
            for (auto& gate : xboxGates) gate.reset();
        };
        bool gamepadActive = false;
        bool lastDrawnGamepadActive = false;
        bool lastDrawnSonyHint = false;

        // Load sprite atlas metadata from disk
        float atlasCellSize = 56.0f;
        std::unordered_map<std::string, AtlasSpriteRect> atlasIcons;
        std::wstring atlasPngPath;
        if (!rootDir_.empty()) {
            const std::wstring base = (rootDir_.back() == L'\\' || rootDir_.back() == L'/') ? rootDir_ : (rootDir_ + L"\\");
            LoadAtlasMetaFile(base + L"dashboard\\overlay-atlas.json", atlasCellSize, atlasIcons);
            atlasPngPath = base + L"dashboard\\overlay-atlas.png";
        }

        // Preload WIC PBGRA bitmap into memory so D2D bitmap creation is instant when window appears
        ComPtr<IWICFormatConverter> atlasWic;
        if (wicFactory && !atlasPngPath.empty()) {
            ComPtr<IWICBitmapDecoder> decoder;
            if (SUCCEEDED(wicFactory->CreateDecoderFromFilename(atlasPngPath.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnLoad, &decoder))) {
                ComPtr<IWICBitmapFrameDecode> frame;
                if (SUCCEEDED(decoder->GetFrame(0, &frame))) {
                    ComPtr<IWICFormatConverter> conv;
                    if (SUCCEEDED(wicFactory->CreateFormatConverter(&conv)) &&
                        SUCCEEDED(conv->Initialize(frame.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) {
                        atlasWic = conv;
                    }
                }
            }
        }

        // D3D11 + D2D1 + DirectComposition resources (lazy-initialized on first native map open)
        ComPtr<ID3D11Device> d3dDev;
        ComPtr<IDXGIDevice> dxgiDev;
        ComPtr<IDXGIFactory2> dxgiFactory;
        ComPtr<ID2D1Device> d2dDev;
        ComPtr<ID2D1DeviceContext> d2dCtx;
        ComPtr<IDCompositionDevice> dcompDev;
        ComPtr<IDCompositionTarget> dcompTarget;
        ComPtr<IDCompositionVisual> dcompVisual;
        ComPtr<IDXGISwapChain1> swapChain;
        ComPtr<ID2D1Bitmap1> targetBmp;
        ComPtr<ID2D1Bitmap> atlasBmp;
        ComPtr<ID2D1SolidColorBrush> brFill;
        ComPtr<ID2D1SolidColorBrush> brStroke;
        ComPtr<ID2D1SolidColorBrush> brText;
        ComPtr<ID2D1SolidColorBrush> brMuted;
        ComPtr<ID2D1SolidColorBrush> brMint;
        ComPtr<ID2D1SolidColorBrush> brPink;
        ComPtr<ID2D1SolidColorBrush> brAmber;

        int scW = 0;
        int scH = 0;
        bool dcompUnavailable = false;
        bool mapHwndIsFallback = false;
        bool mapHwndVisible = false;
        int lastWinX = 0, lastWinY = 0, lastWinW = 0, lastWinH = 0;
        bool prevMapActive = false;
        std::unique_ptr<Gdiplus::Bitmap> gdipAtlasBmp;

        HANDLE hShm = nullptr;
        const lootgoblin_map::SharedMapCamBlock* shmPtr = nullptr;
        ULONGLONG lastShmOpenTry = 0;

        lootgoblin_map::CameraSyncBuffer syncBuf;
        lootgoblin_map::AutoSyncDelay autoDelay;
        lootgoblin_map::MapProjectionExtent projExtent;
        lootgoblin_map::WorldClusterGrid worldClusterGrid;

        MinimapCandidates minimapCandidates;
        PauseMapCandidates pauseMapCandidates;
        // CachedPin holds pointers into this immutable snapshot.
        std::shared_ptr<const std::vector<OverlayPin>> cachedPinsSource;
        std::string cachedPreset;
        bool cachedHideFound = false;
        bool cachedSyncFilters = false;
        std::unordered_set<std::string> cachedActiveCats;
        std::vector<CachedPin> cachedPins;
        std::vector<CachedPin> expandedPins;
        std::vector<ProjectedPin> screenProjected;
        std::unordered_map<uint64_t, WorldBucket> worldBuckets;
        int cachedFoundInFilter = 0;
        int cachedTotalInFilter = 0;

        ULONGLONG lastDrawerWakeMs = 0;
        int prevVisibleCount = -1;

        bool hasPresented = false;
        int lastDrawnMode = 0; // 0=none, 1=pausemap, 2=minimap
        lootgoblin_map::Mat4Col lastDrawnComposite{};
        lootgoblin_map::Mat4Col lastDrawnMmComposite{};
        float lastDrawnZPlane = 0.0f;
        int lastDrawCw = 0;
        int lastDrawCh = 0;
        float lastDrawDpi = 0.0f;
        float lastClipLeft = 0.0f;
        bool lastPausePinsHidden = false;
        const OverlayPin* lastHoveredPin = nullptr;
        int lastHoveredClusterIdx = -1;
        int lastClusterCount = 0;
        float lastHoveredClusterSx = 0.0f;
        float lastHoveredClusterSy = 0.0f;
        std::weak_ptr<const std::vector<OverlayPin>> lastDrawnPins;
        std::string lastDrawnPreset;
        bool lastDrawnHideFound = false;
        bool lastDrawnCheckmarks = true;
        bool lastDrawnClusterEn = true;
        bool lastDrawnSyncFilters = false;
        std::unordered_set<std::string> lastDrawnActiveCats;
        double lastDrawnPinSize = 1.0;
        std::string lastDrawnLang = "en";
        bool lastDrawnHasWp = false;
        double lastDrawnWpX = 0.0;
        double lastDrawnWpY = 0.0;
        double lastDrawnWpZ = 12.0;
        std::wstring lastDrawnWpName;

        POINT prevMouseScreen{-1, -1};
        ULONGLONG lastMouseMoveMs = 0;
        bool prevKeyMenu = false;
        bool prevKeyGps = false;
        bool prevKeyMark = false;
        bool prevKeyLess = false;
        bool prevKeyMore = false;

        auto releaseGraphics = [&]() {
            targetBmp.Reset();
            atlasBmp.Reset();
            brFill.Reset();
            brStroke.Reset();
            brText.Reset();
            brMuted.Reset();
            brMint.Reset();
            brPink.Reset();
            brAmber.Reset();
            swapChain.Reset();
            dcompVisual.Reset();
            dcompTarget.Reset();
            dcompDev.Reset();
            d2dCtx.Reset();
            d2dDev.Reset();
            dxgiFactory.Reset();
            dxgiDev.Reset();
            d3dDev.Reset();
            scW = scH = 0;
            hasPresented = false;
        };

        auto ensureFallbackWindow = [&](int w, int h) -> bool {
            if (mapHwnd_ && IsWindow(mapHwnd_) && !mapHwndIsFallback) {
                DestroyWindow(mapHwnd_);
                mapHwnd_ = nullptr;
                mapHwndVisible = false;
            }
            if (!mapHwnd_ || !IsWindow(mapHwnd_)) {
                mapHwnd_ = CreateWindowExW(
                    WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    kMapClass, L"LootGoblin 3D Map Overlay", WS_POPUP,
                    0, 0, w, h, nullptr, nullptr, hInst_, nullptr);
                pumpMapMessages();
                mapHwndIsFallback = (mapHwnd_ != nullptr);
            }
            if (!gdipAtlasBmp && !atlasPngPath.empty()) {
                gdipAtlasBmp.reset(Gdiplus::Bitmap::FromFile(atlasPngPath.c_str(), FALSE));
                if (gdipAtlasBmp && gdipAtlasBmp->GetLastStatus() != Gdiplus::Ok) {
                    gdipAtlasBmp.reset();
                }
            }
            return mapHwnd_ && IsWindow(mapHwnd_);
        };

        auto ensureGraphics = [&](int w, int h) -> bool {
            if (dcompUnavailable || w < 64 || h < 64) return false;
            if (!mapHwnd_ || !IsWindow(mapHwnd_)) {
                mapHwnd_ = CreateWindowExW(
                    WS_EX_NOREDIRECTIONBITMAP | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    kMapClass, L"LootGoblin 3D Map Overlay", WS_POPUP,
                    0, 0, w, h, nullptr, nullptr, hInst_, nullptr);
                if (mapHwnd_) {
                    SetLayeredWindowAttributes(mapHwnd_, 0, 255, LWA_ALPHA);
                }
                pumpMapMessages();
                mapHwndIsFallback = false;
                if (!mapHwnd_) return false;
            }

            if (!d3dDev) {
                UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
                D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_0 };
                if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, flags, levels, 3, D3D11_SDK_VERSION, &d3dDev, nullptr, nullptr))) {
                    dcompUnavailable = true;
                    return false;
                }
                if (FAILED(d3dDev.As(&dxgiDev))) { dcompUnavailable = true; return false; }
                ComPtr<IDXGIAdapter> adapter;
                if (FAILED(dxgiDev->GetAdapter(&adapter)) || FAILED(adapter->GetParent(IID_PPV_ARGS(&dxgiFactory)))) {
                    dcompUnavailable = true;
                    return false;
                }
                D2D1_CREATION_PROPERTIES props{};
                props.threadingMode = D2D1_THREADING_MODE_SINGLE_THREADED;
                if (FAILED(D2D1CreateDevice(dxgiDev.Get(), &props, &d2dDev)) ||
                    FAILED(d2dDev->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE, &d2dCtx))) {
                    dcompUnavailable = true;
                    return false;
                }
                d2dCtx->SetDpi(96.0f, 96.0f);

                if (FAILED(DCompositionCreateDevice(dxgiDev.Get(), IID_PPV_ARGS(&dcompDev))) ||
                    FAILED(dcompDev->CreateTargetForHwnd(mapHwnd_, TRUE, &dcompTarget)) ||
                    FAILED(dcompDev->CreateVisual(&dcompVisual))) {
                    dcompUnavailable = true;
                    return false;
                }

                DXGI_SWAP_CHAIN_DESC1 desc{};
                desc.Width = static_cast<UINT>(w);
                desc.Height = static_cast<UINT>(h);
                desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
                desc.SampleDesc.Count = 1;
                desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
                desc.BufferCount = 2;
                desc.Scaling = DXGI_SCALING_STRETCH;
                desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
                desc.AlphaMode = DXGI_ALPHA_MODE_PREMULTIPLIED;
                if (FAILED(dxgiFactory->CreateSwapChainForComposition(dxgiDev.Get(), &desc, nullptr, &swapChain))) {
                    dcompUnavailable = true;
                    return false;
                }
                dcompVisual->SetContent(swapChain.Get());
                dcompTarget->SetRoot(dcompVisual.Get());
                dcompDev->Commit();
                scW = w;
                scH = h;
            } else if (scW != w || scH != h) {
                targetBmp.Reset();
                d2dCtx->SetTarget(nullptr);
                if (FAILED(swapChain->ResizeBuffers(0, static_cast<UINT>(w), static_cast<UINT>(h), DXGI_FORMAT_UNKNOWN, 0))) {
                    releaseGraphics();
                    return false;
                }
                scW = w;
                scH = h;
            }

            if (!targetBmp) {
                ComPtr<IDXGISurface> surface;
                if (FAILED(swapChain->GetBuffer(0, IID_PPV_ARGS(&surface)))) return false;
                D2D1_BITMAP_PROPERTIES1 bprops = D2D1::BitmapProperties1(
                    D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
                    D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
                if (FAILED(d2dCtx->CreateBitmapFromDxgiSurface(surface.Get(), &bprops, &targetBmp))) return false;
                d2dCtx->SetTarget(targetBmp.Get());
            }
            if (!atlasBmp && atlasWic) {
                d2dCtx->CreateBitmapFromWicBitmap(atlasWic.Get(), &atlasBmp);
            }
            if (!brFill) {
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(49.0f / 255.0f, 30.0f / 255.0f, 59.0f / 255.0f, 0.92f), &brFill);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(1.0f, 229.0f / 255.0f, 242.0f / 255.0f, 0.95f), &brStroke);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(242.0f / 255.0f, 245.0f / 255.0f, 1.0f, 1.0f), &brText);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(207.0f / 255.0f, 194.0f / 255.0f, 214.0f / 255.0f, 1.0f), &brMuted);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(46.0f / 255.0f, 242.0f / 255.0f, 165.0f / 255.0f, 1.0f), &brMint);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(1.0f, 121.0f / 255.0f, 174.0f / 255.0f, 1.0f), &brPink);
                d2dCtx->CreateSolidColorBrush(D2D1::ColorF(1.0f, 0.75f, 0.24f, 1.0f), &brAmber);
            }
            return true;
        };

        auto hideMapWindow = [&]() {
            hasPresented = false;
            lastDrawnMode = 0;
            if (mapHwndVisible && mapHwnd_ && IsWindow(mapHwnd_)) {
                ShowWindow(mapHwnd_, SW_HIDE);
                pumpMapMessages();
                mapHwndVisible = false;
            }
            if (prevMapActive) {
                prevMapActive = false;
                prevVisibleCount = -1;
                syncBuf.clear();
                autoDelay.reset();
                worldClusterGrid.reset();
                bool wake = false;
                {
                    std::lock_guard<std::mutex> lk(mu_);
                    if (state_.shmMapActive) {
                        state_.shmMapActive = false;
                        state_.shmVisibleCount = 0;
                        wake = true;
                    }
                    lastGameHwnd_ = nullptr;
                }
                if (wake && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
            }
        };

        while (running_.load()) {
            pumpMapMessages();
            OverlayState st;
            std::shared_ptr<const std::vector<OverlayPin>> framePins;
            bool drawerOpenSnapshot = false;
            {
                std::lock_guard<std::mutex> lk(mu_);
                if (!state_.isNativeMode) state_.pausePins = {};
                st = state_;
                framePins = pinsSnapshot_;
                drawerOpenSnapshot = drawerOpen_;
            }

            if (!st.isNativeMode) {
                resetPad();
                hideMapWindow();
                waitMapSlice(45);
                continue;
            }

            const ULONGLONG nowMs = GetTickCount64();
            if (!shmPtr && (nowMs - lastShmOpenTry) >= 500ULL) {
                lastShmOpenTry = nowMs;
                hShm = OpenFileMappingW(FILE_MAP_READ, FALSE, lootgoblin_map::kMapCamShmName);
                if (hShm) {
                    shmPtr = static_cast<const lootgoblin_map::SharedMapCamBlock*>(
                        MapViewOfFile(hShm, FILE_MAP_READ, 0, 0, sizeof(lootgoblin_map::SharedMapCamBlock)));
                    if (!shmPtr) {
                        CloseHandle(hShm);
                        hShm = nullptr;
                    }
                }
            }

            if (!shmPtr) {
                resetPad();
                if (st.shmConnected) {
                    std::lock_guard<std::mutex> lk(mu_);
                    state_.shmConnected = false;
                }
                hideMapWindow();
                waitMapSlice(50);
                continue;
            }

            lootgoblin_map::NativeMapSnapshot rawSnap{};
            lootgoblin_map::MinimapSnapshot mmSnap{};
            uint32_t gamePid = 0;
            uint64_t gameHwndU64 = 0;
            uint64_t shmTsUs = 0;
            const bool readOk = lootgoblin_map::read_shared_map_cam(shmPtr, rawSnap, gamePid, gameHwndU64, shmTsUs, &mmSnap);
            HWND gameHwnd = reinterpret_cast<HWND>(gameHwndU64);

            DWORD windowPid = 0;
            if (gameHwnd) GetWindowThreadProcessId(gameHwnd, &windowPid);
            const auto steadyUs = static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
                std::chrono::steady_clock::now().time_since_epoch()).count());
            const bool shmFresh = mapSnapshotFresh(shmTsUs, steadyUs);
            const bool gameAlive = readOk && rawSnap.supportedBuild && mapWindowOwner(gamePid, windowPid) &&
                                   gameHwnd && IsWindow(gameHwnd) &&
                                   IsWindowVisible(gameHwnd) && !IsIconic(gameHwnd);
            {
                const bool shmConnNow = readOk && rawSnap.supportedBuild;
                const bool freshOwner = shmConnNow && shmFresh && mapWindowOwner(gamePid, windowPid);
                if (st.shmConnected != shmConnNow ||
                    (freshOwner && st.pausePins.owner != (rawSnap.mapMgrOpen ? gamePid : 0))) {
                    std::lock_guard<std::mutex> lk(mu_);
                    state_.shmConnected = shmConnNow;
                    state_.pausePins.observe(freshOwner, gamePid, rawSnap.mapMgrOpen);
                    st.pausePins = state_.pausePins;
                }
            }
            const HWND fg = GetForegroundWindow();
            const bool gameInForeground = gameAlive && (fg == gameHwnd || fg == drawerHwnd_);
            const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen && shmFresh;

            if (!mapShouldShow || fg != gameHwnd) resetPad();
            if (!mapShouldShow) {
                const bool showMinimap = gameAlive && (fg == gameHwnd) && !rawSnap.mapMgrOpen && shmFresh &&
                                         st.isNativeMode && st.preset != "off" && st.showMinimapIcons && mmSnap.active;
                if (showMinimap) {
                    if (prevMapActive) {
                        prevMapActive = false;
                        prevVisibleCount = -1;
                        syncBuf.clear();
                        autoDelay.reset();
                        worldClusterGrid.reset();
                        bool wake = false;
                        {
                            std::lock_guard<std::mutex> lk(mu_);
                            if (state_.shmMapActive) {
                                state_.shmMapActive = false;
                                state_.shmVisibleCount = 0;
                                wake = true;
                            }
                        }
                        if (wake && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
                    }
                    RECT mcrc{};
                    POINT mtl{0, 0};
                    if (GetClientRect(gameHwnd, &mcrc) && ClientToScreen(gameHwnd, &mtl)) {
                        const int mcw = mcrc.right - mcrc.left;
                        const int mch = mcrc.bottom - mcrc.top;
                        if (mcw >= 320 && mch >= 200 && ensureGraphics(mcw, mch)) {
                            if (!mapHwndVisible || mtl.x != lastWinX || mtl.y != lastWinY || mcw != lastWinW || mch != lastWinH) {
                                SetWindowPos(mapHwnd_, HWND_TOPMOST, mtl.x, mtl.y, mcw, mch, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
                                pumpMapMessages();
                                lastWinX = mtl.x; lastWinY = mtl.y; lastWinW = mcw; lastWinH = mch;
                            }
                            if (!mapHwndVisible) {
                                ShowWindow(mapHwnd_, SW_SHOWNOACTIVATE);
                                pumpMapMessages();
                                mapHwndVisible = true;
                            }
                            const bool mmDirty = !hasPresented || lastDrawnMode != 2 ||
                                !lastDrawnMmComposite.equals(mmSnap.fullComposite) ||
                                lastDrawnPins.lock() != framePins ||
                                lastDrawnPreset != st.preset ||
                                lastDrawnHideFound != st.hideFound ||
                                lastDrawnCheckmarks != st.showCheckmarks ||
                                lastDrawnSyncFilters != st.syncFilters ||
                                (st.syncFilters && lastDrawnActiveCats != st.activeCategories) ||
                                lastDrawCw != mcw || lastDrawCh != mch;
                            if (mmDirty) {
                                const float mViewW = static_cast<float>(mcw);
                                const float mViewH = static_cast<float>(mch);
                                // Aspect-correct minimap rect matching both 21:9 (3440x1440) and 16:9 (1920x1080 / 1440p / 4K)
                                const float frameLeft = 0.0122f * mViewW;
                                const float frameW = 0.1616f * mViewW;
                                const float frameH = frameW / 1.805f;
                                const float frameBottom = 0.973f * mViewH;
                                const D2D1_RECT_F frame = D2D1::RectF(
                                    frameLeft, frameBottom - frameH,
                                    frameLeft + frameW, frameBottom);
                                const D2D1_RECT_F clipFrame = D2D1::RectF(
                                    frame.left + 4.0f, frame.top + 4.0f,
                                    frame.right - 4.0f, frame.bottom - 4.0f);
                                const float viewX0 = 0.0866f, viewY0 = 0.0937f;
                                const float viewWN = 0.874f - viewX0, viewHN = 0.881f - viewY0;
                                const float iconSz = lootgoblin_map::clamp_val(frameH * 0.115f, 13.0f, 20.0f);
                                const float halfSz = iconSz * 0.5f;
                                const double pz = mmSnap.projZ(static_cast<double>(mmSnap.playerWz));

                                const AtlasSpriteRect* fbSpr = nullptr;
                                if (auto lf = atlasIcons.find("landmark"); lf != atlasIcons.end()) fbSpr = &lf->second;

                                struct MmCand { const OverlayPin* pin; const AtlasSpriteRect* spr; double distSq; };
                                std::vector<MmCand> nearPins;
                                if (framePins) {
                                    nearPins.reserve(64);
                                    constexpr double kMaxDistSq = MinimapCandidates::radius * MinimapCandidates::radius;
                                    for (const auto index : minimapCandidates.nearby(framePins, mmSnap.playerWx, mmSnap.playerWy)) {
                                        const auto& p = (*framePins)[index];
                                        const double dx = p.wx - static_cast<double>(mmSnap.playerWx);
                                        const double dy = p.wy - static_cast<double>(mmSnap.playerWy);
                                        const double d2 = dx * dx + dy * dy;
                                        if (d2 > kMaxDistSq || !MatchesOverlayFilters(p, st)) continue;
                                        const AtlasSpriteRect* spr = fbSpr;
                                        if (auto it = atlasIcons.find(p.iconKey); it != atlasIcons.end()) spr = &it->second;
                                        nearPins.push_back({ &p, spr, d2 });
                                    }
                                    if (nearPins.size() > 40) {
                                        std::partial_sort(nearPins.begin(), nearPins.begin() + 40, nearPins.end(),
                                            [](const MmCand& a, const MmCand& b) { return a.distSq < b.distSq; });
                                        nearPins.resize(40);
                                    } else {
                                        std::sort(nearPins.begin(), nearPins.end(),
                                            [](const MmCand& a, const MmCand& b) { return a.distSq < b.distSq; });
                                    }
                                }

                                d2dCtx->BeginDraw();
                                d2dCtx->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));
                                if (frameW >= 16.0f && frameH >= 16.0f && !nearPins.empty()) {
                                    d2dCtx->PushAxisAlignedClip(clipFrame, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
                                    for (auto it = nearPins.rbegin(); it != nearPins.rend(); ++it) {
                                        float nx = 0.0f, ny = 0.0f;
                                        if (!mmSnap.projectWorldToNorm(it->pin->wx, it->pin->wy, pz, nx, ny)) continue;
                                        nx = (nx - viewX0) / viewWN;
                                        ny = (ny - viewY0) / viewHN;
                                        if (nx < 0.02f || nx > 0.98f || ny < 0.02f || ny > 0.98f) continue;
                                        const float sx = frame.left + nx * frameW;
                                        const float sy = frame.top + ny * frameH;
                                        if (atlasBmp && it->spr) {
                                            const bool useFound = it->pin->found && st.showCheckmarks;
                                            const float srcX = useFound ? it->spr->foundX : it->spr->normX;
                                            const float srcY = useFound ? it->spr->foundY : it->spr->normY;
                                            const D2D1_RECT_F dst = D2D1::RectF(sx - halfSz, sy - halfSz, sx + halfSz, sy + halfSz);
                                            const D2D1_RECT_F src = D2D1::RectF(srcX, srcY, srcX + atlasCellSize, srcY + atlasCellSize);
                                            const float alpha = (it->pin->found && !st.showCheckmarks) ? 0.35f : 0.92f;
                                            d2dCtx->DrawBitmap(atlasBmp.Get(), &dst, alpha, D2D1_INTERPOLATION_MODE_LINEAR, &src);
                                        } else {
                                            const D2D1_ELLIPSE el = D2D1::Ellipse(D2D1::Point2F(sx, sy), 4.0f, 4.0f);
                                            d2dCtx->FillEllipse(el, it->pin->found ? brMint.Get() : brPink.Get());
                                            d2dCtx->DrawEllipse(el, brStroke.Get(), 1.0f);
                                        }
                                        if (EncounterStarted(*it->pin) && brAmber) {
                                            const float r=(std::max)(5.0f,halfSz);
                                            d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(sx,sy),r,r),brAmber.Get(),1.5f);
                                            const auto badge=D2D1::Ellipse(D2D1::Point2F(sx+r*0.7f,sy+r*0.7f),2.6f,2.6f);
                                            d2dCtx->FillEllipse(badge,brAmber.Get());
                                            d2dCtx->DrawEllipse(badge,brStroke.Get(),0.9f);
                                        } else if (IsRandomEncounter(*it->pin) && it->pin->found &&
                                                   (!(atlasBmp && it->spr) || !st.showCheckmarks)) {
                                            const float r=(std::max)(5.0f,halfSz);
                                            d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(sx,sy),r,r),brMint.Get(),1.5f);
                                            if (st.showCheckmarks) {
                                                d2dCtx->DrawLine(D2D1::Point2F(sx-3,sy),D2D1::Point2F(sx-1,sy+2),brStroke.Get(),1.2f);
                                                d2dCtx->DrawLine(D2D1::Point2F(sx-1,sy+2),D2D1::Point2F(sx+3,sy-2),brStroke.Get(),1.2f);
                                            }
                                        }
                                    }
                                    d2dCtx->PopAxisAlignedClip();
                                }
                                const HRESULT hrEnd = d2dCtx->EndDraw();
                                if (SUCCEEDED(hrEnd)) {
                                    const HRESULT hrPres = swapChain->Present(0, 0);
                                    if (dcompDev) dcompDev->Commit();
                                    pumpMapMessages();
                                    if (hrPres == DXGI_ERROR_DEVICE_REMOVED || hrPres == DXGI_ERROR_DEVICE_RESET) {
                                        releaseGraphics();
                                    } else if (SUCCEEDED(hrPres)) {
                                        hasPresented = true;
                                        lastDrawnMode = 2;
                                        lastDrawnMmComposite = mmSnap.fullComposite;
                                        lastDrawCw = mcw;
                                        lastDrawCh = mch;
                                        lastDrawnPins = framePins;
                                        lastDrawnPreset = st.preset;
                                        lastDrawnHideFound = st.hideFound;
                                        lastDrawnCheckmarks = st.showCheckmarks;
                                        lastDrawnSyncFilters = st.syncFilters;
                                        lastDrawnActiveCats = st.activeCategories;
                                    }
                                } else {
                                    releaseGraphics();
                                }
                            }
                            waitMapSlice(st.lowGpuMode ? 33 : 16);
                            continue;
                        }
                    }
                }
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }

            RECT crc{};
            POINT tl{0, 0};
            if (!GetClientRect(gameHwnd, &crc) || !ClientToScreen(gameHwnd, &tl)) {
                resetPad();
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }
            const int cw = crc.right - crc.left;
            const int ch = crc.bottom - crc.top;
            if (cw < 320 || ch < 200) {
                resetPad();
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }

            const double nowSec = std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
            lootgoblin_map::NativeMapSnapshot snap{};
            // Do not replay a delayed frame over the opening transition.
            if (rawSnap.openingAnim) {
                resetPad();
                hideMapWindow();
                waitMapSlice(16);
                continue;
            }
            if (!rawSnap.active) {
                if (!syncBuf.holdLast(nowSec, st.effectiveSyncMs, snap)) {
                    resetPad();
                    hideMapWindow();
                    waitMapSlice(16);
                    continue;
                }
                snap.cursorX = rawSnap.cursorX;
                snap.cursorY = rawSnap.cursorY;
            } else {
                syncBuf.push(nowSec, rawSnap);
                autoDelay.update(nowSec, syncBuf.estGameFrameSec(), syncBuf.frameSamples(), rawSnap.frameGen);
                const int effDelay = (st.syncDelayMs < 0) ? autoDelay.valueMs() : st.syncDelayMs;
                if (!syncBuf.sample(nowSec, effDelay, snap)) {
                    snap = rawSnap;
                }
                snap.cursorX = rawSnap.cursorX;
                snap.cursorY = rawSnap.cursorY;
                {
                    std::lock_guard<std::mutex> lk(mu_);
                    state_.effectiveSyncMs = effDelay;
                    st.effectiveSyncMs = effDelay;
                }
            }

            if (snap.inInterior || snap.openingAnim) {
                resetPad();
                hideMapWindow();
                waitMapSlice(16);
                continue;
            }

            projExtent.apply(snap, cw, ch);

            const bool usingDcomp = ensureGraphics(cw, ch);
            const bool usingFallback = !usingDcomp && ensureFallbackWindow(cw, ch);
            if (!usingDcomp && !usingFallback) {
                resetPad();
                hideMapWindow();
                waitMapSlice(50);
                continue;
            }

            const bool clientMoved = tl.x != lastWinX || tl.y != lastWinY || cw != lastWinW || ch != lastWinH;
            if (!mapHwndVisible || clientMoved) {
                SetWindowPos(mapHwnd_, HWND_TOPMOST, tl.x, tl.y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
                pumpMapMessages();
                lastWinX = tl.x;
                lastWinY = tl.y;
                lastWinW = cw;
                lastWinH = ch;
            }
            if (!mapHwndVisible) {
                ShowWindow(mapHwnd_, SW_SHOWNOACTIVATE);
                pumpMapMessages();
                mapHwndVisible = true;
            }

            const float viewW = static_cast<float>(cw);
            const float viewH = static_cast<float>(ch);
            const UINT winDpi = GetDpiForWindow(gameHwnd);
            const float dpiScale = lootgoblin_map::clamp_val(static_cast<float>(winDpi ? winDpi : 96u) / 96.0f, 1.0f, 2.0f);

            const auto* landmarkIt = &atlasIcons;
            const AtlasSpriteRect* fallbackSprite = nullptr;
            if (auto lf = landmarkIt->find("landmark"); lf != landmarkIt->end()) {
                fallbackSprite = &lf->second;
            }
            if (framePins != cachedPinsSource ||
                cachedPreset != st.preset ||
                cachedHideFound != st.hideFound ||
                cachedSyncFilters != st.syncFilters ||
                (st.syncFilters && cachedActiveCats != st.activeCategories)) {
                cachedPinsSource = framePins;
                cachedPreset = st.preset;
                cachedHideFound = st.hideFound;
                cachedSyncFilters = st.syncFilters;
                cachedActiveCats = st.syncFilters ? st.activeCategories : std::unordered_set<std::string>{};
                cachedPins.clear();
                pauseMapCandidates.reset();
                cachedFoundInFilter = 0;
                cachedTotalInFilter = 0;
                if (framePins) {
                    cachedPins.reserve(framePins->size());
                    OverlayState catOnlySt = st;
                    catOnlySt.hideFound = false;
                    OverlayProgressCounter progress;
                    for (const auto& p : *framePins) {
                        if (!MatchesOverlayFilters(p, catOnlySt)) continue;
                        progress.add(p);
                        // Category progress counts one logical event. Rendering,
                        // clipping, clustering and GPS retain every physical pin.
                        if (st.hideFound && p.found) continue;
                        const AtlasSpriteRect* spr = fallbackSprite;
                        if (auto it = atlasIcons.find(p.iconKey); it != atlasIcons.end()) {
                            spr = &it->second;
                        }
                        cachedPins.push_back({ &p, spr });
                    }
                    cachedTotalInFilter=progress.total();
                    cachedFoundInFilter=progress.found();
                }
            }

            double minWx = -100000.0, minWy = -100000.0, maxWx = 100000.0, maxWy = 100000.0;
            const bool hasBounds = snap.visibleWorldRect(viewW, viewH, 260.0f * dpiScale, minWx, minWy, maxWx, maxWy);

            expandedPins.clear();
            screenProjected.clear();
            expandedPins.reserve(512);
            screenProjected.reserve(256);

            // The drawer is a separate topmost window. Use its actual client-relative
            // edge (Full/Lite sizes differ), including the collapsed handle.
            RECT drawer{};
            float drawerRight = 0.f;
            if (drawerHwnd_ && IsWindowVisible(drawerHwnd_) && GetWindowRect(drawerHwnd_, &drawer) &&
                drawer.left < tl.x + cw && drawer.right > tl.x && drawer.bottom > tl.y && drawer.top < tl.y + ch)
                drawerRight = static_cast<float>(drawer.right - tl.x);
            const auto safeRect = st.pausePins.clip(mapHudRect(viewW, viewH, dpiScale, drawerRight));
            size_t onScreenCount = 0;
            auto projectCandidate = [&](const CachedPin& cp) {
                if (st.pausePins.hidden) return;
                const auto* p = cp.pin;
                if (hasBounds && (p->wx < minWx || p->wx > maxWx || p->wy < minWy || p->wy > maxWy)) return;
                expandedPins.push_back(cp);
                float sx = 0.0f, sy = 0.0f;
                if (snap.projectWorldToDipZ(p->wx, p->wy, p->wz, viewW, viewH, sx, sy) &&
                    sx >= -48.0f && sx <= viewW + 48.0f && sy >= -48.0f && sy <= viewH + 48.0f) {
                    if (safeRect.contains(sx,sy)) ++onScreenCount;
                    screenProjected.push_back({ p, cp.sprite, sx, sy });
                }
            };
            if (hasBounds && std::isfinite(minWx) && std::isfinite(minWy) &&
                std::isfinite(maxWx) && std::isfinite(maxWy) && minWx <= maxWx && minWy <= maxWy) {
                const auto& candidates = pauseMapCandidates.nearby(cachedPins, minWx, minWy, maxWx, maxWy);
                for (auto index : candidates) projectCandidate(cachedPins[index]);
            } else {
                for (const auto& cp : cachedPins) projectCandidate(cp);
            }

            std::vector<ProjectedPin> drawSingles;
            std::vector<DrawClusterItem> drawClusters;
            const double metersPerPx = lootgoblin_map::compute_world_meters_per_px(snap, viewW, viewH);
            double cellMeters = 0.0;
            const bool doCluster = worldClusterGrid.update(
                metersPerPx, dpiScale, cachedPins.size(), screenProjected.size(),
                st.clusterEnabled && st.preset != "off", cellMeters);

            if (doCluster && cellMeters > 0.0) {
                worldBuckets.clear();
                worldBuckets.reserve(expandedPins.size() / 2 + 16);
                for (const auto& cp : expandedPins) {
                    const uint64_t key = lootgoblin_map::WorldClusterGrid::worldCellKey(cp.pin->wx, cp.pin->wy, cellMeters);
                    worldBuckets[key].add(cp);
                }
                for (const auto& kv : worldBuckets) {
                    const auto& b = kv.second;
                    if (b.count == 1) {
                        const auto& item = b.first;
                        float sx = 0.0f, sy = 0.0f;
                        if (snap.projectWorldToDipZ(item.pin->wx, item.pin->wy, item.pin->wz, viewW, viewH, sx, sy) &&
                            sx >= -48.0f && sx <= viewW + 48.0f && sy >= -48.0f && sy <= viewH + 48.0f) {
                            drawSingles.push_back({ item.pin, item.sprite, sx, sy });
                        }
                    } else if (b.count > 1) {
                        const double inv = 1.0 / static_cast<double>(b.count);
                        float sx = 0.0f, sy = 0.0f;
                        if (snap.projectWorldToDipZ(b.sumWx * inv, b.sumWy * inv, b.sumWz * inv, viewW, viewH, sx, sy) &&
                            sx >= -48.0f && sx <= viewW + 48.0f && sy >= -48.0f && sy <= viewH + 48.0f) {
                            DrawClusterItem item{};
                            item.sx = sx;
                            item.sy = sy;
                            item.count = b.count;
                            item.uniqueCats = b.uniqueCats;
                            for (int i = 0; i < 3; ++i) {
                                item.catPtr[i] = b.catPtr[i];
                                item.catCnt[i] = b.catCnt[i];
                            }
                            drawClusters.push_back(item);
                        }
                    }
                }
            } else {
                drawSingles = std::move(screenProjected);
            }

            // Determine cursor coordinates (Windows mouse when moving inside map, else game controller cursor)
            POINT mousePt{};
            if (GetCursorPos(&mousePt)) {
                if (mousePt.x != prevMouseScreen.x || mousePt.y != prevMouseScreen.y) {
                    prevMouseScreen = mousePt;
                    lastMouseMoveMs = nowMs;
                }
            }
            float curX = 0.0f, curY = 0.0f;
            snap.normToDip(snap.cursorX / (std::max)(1.0f, snap.vpW),
                           snap.cursorY / (std::max)(1.0f, snap.vpH), viewW, viewH, curX, curY);
            if (fg == gameHwnd && (nowMs - lastMouseMoveMs) < 3500ULL) {
                POINT clPt = mousePt;
                if (ScreenToClient(gameHwnd, &clPt) && clPt.x >= 0 && clPt.x <= cw && clPt.y >= 0 && clPt.y <= ch) {
                    curX = static_cast<float>(clPt.x);
                    curY = static_cast<float>(clPt.y);
                }
            }

            // Find hovered singleton pin OR hovered cluster under cursor
            const bool cursorInMap = safeRect.contains(curX, curY);
            const ProjectedPin* hovered = nullptr;
            float bestDist = 22.0f * dpiScale * static_cast<float>(st.pinSize);
            for (const auto& sp : drawSingles) {
                if (safeRect.hit(curX, curY, sp.sx, sp.sy, bestDist, &bestDist)) {
                    hovered = &sp;
                }
            }
            const float clR = 14.0f * dpiScale * lootgoblin_map::clamp_val(static_cast<float>(st.pinSize), 0.85f, 1.25f);
            int hoveredClusterIdx = -1;
            if (!hovered && cursorInMap) {
                float bestClDist = clR + 6.0f * dpiScale;
                for (size_t i = 0; i < drawClusters.size(); ++i) {
                    if (safeRect.hit(curX, curY, drawClusters[i].sx, drawClusters[i].sy, bestClDist, &bestClDist)) {
                        hoveredClusterIdx = static_cast<int>(i);
                    }
                }
            }

            // Edge-triggered hotkeys & native gamepad controls ONLY when game has focus and Pause Map is active
            if (GetForegroundWindow() == gameHwnd) {
                const auto down = [](int vk) { return vk && (GetAsyncKeyState(vk) & 0x8000) != 0; };
                const bool kMenu = down(st.menuKey);
                const bool kGps = down(st.gpsKey);
                const bool kMark = down(st.markKey);
                const bool kLess = down(st.delayLessKey);
                const bool kMore = down(st.delayMoreKey);
                if (!keyboardGate.update(kMenu || kGps || kMark || kLess || kMore)) {
                    prevKeyMenu = kMenu; prevKeyGps = kGps; prevKeyMark = kMark;
                    prevKeyLess = kLess; prevKeyMore = kMore;
                }

                sony.enable(true);
                padSamples.clear();
                const auto padNow = GetTickCount64();
                std::uint64_t padEventTime = padNow;
                if (sony.collect(padSamples, padNow, padEventTime)) {
                    padGestures.reset();
                    for (auto& gate : xboxGates) gate.reset();
                }
                if (pXInputGetState) {
                    for (DWORD slot = 0; slot < 4; ++slot) {
                        LgXInputState xs{};
                        if (pXInputGetState(slot, &xs) != ERROR_SUCCESS) {
                            xboxGates[slot].reset();
                            continue;
                        }
                        const auto& g = xs.Gamepad;
                        const bool moved = std::abs(int(g.sThumbLX)) > 6000 ||
                                           std::abs(int(g.sThumbLY)) > 6000;
                        padSamples.push_back({{slot + 1ULL, false}, g.wButtons,
                                              g.bRightTrigger, moved, xboxGates[slot].update(g.wButtons)});
                    }
                }
                // Top face tap = mark/confirm, hold = drawer, RT/R2 + top face = GPS.
                bool inputDrawerOpen = false;
                uint64_t inputDrawerGeneration = 0;
                {
                    std::lock_guard<std::mutex> lk(mu_);
                    inputDrawerOpen = drawerOpen_;
                    inputDrawerGeneration = drawerGeneration_;
                }
                const auto pad = padGestures.update(padSamples.data(), padSamples.size(),
                                                    padEventTime, inputDrawerOpen, inputDrawerGeneration);
                const auto padPressed = pad.pressed;
                const bool padSetGps = pad.setGps;
                const bool padToggleFound = pad.toggleFound;
                const bool padHoldToggleDrawer = pad.toggleDrawer;
                const bool padDrawerConfirm = pad.drawerConfirm;
                if (pad.active) {
                    gamepadActive = true;
                    lastMouseMoveMs = 0;
                    if (sonyPadHint_.exchange(pad.sony) != pad.sony && trayHwnd_)
                        PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
                } else if (lastMouseMoveMs != 0 && (nowMs - lastMouseMoveMs) < 3500ULL) {
                    gamepadActive = false;
                }

                const bool keyboardToggleDrawer = kMenu && !prevKeyMenu;
                bool drawerToggled = false;
                if (keyboardToggleDrawer || padHoldToggleDrawer) {
                    {
                        std::lock_guard<std::mutex> lk(mu_);
                        // Mouse could have already changed this context since
                        // we sampled the pad. A fresh keyboard edge wins.
                        if (keyboardToggleDrawer || drawerGeneration_ == inputDrawerGeneration) {
                            drawerOpen_ = !drawerOpen_;
                            ++drawerGeneration_;
                            drawerToggled = true;
                            gamepadFocusIdx_ = drawerOpen_ ? (gamepadActive ? 0 : -1) : -1;
                        }
                    }
                    if (drawerToggled && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
                }

                if (!drawerToggled && inputDrawerOpen && (padPressed != 0 || padDrawerConfirm)) {
                    int navAction = 0;
                    bool wakePad = false;
                    {
                        std::lock_guard<std::mutex> lk(mu_);
                        const int cnt = drawerOpen_ && drawerGeneration_ == inputDrawerGeneration ?
                            static_cast<int>(drawerButtons_.size()) : 0;
                        if ((padPressed & (kPadDpadDown | kPadDpadRight)) != 0 && cnt > 0) {
                            gamepadFocusIdx_ = (gamepadFocusIdx_ < 0) ? 0 : (gamepadFocusIdx_ + 1) % cnt;
                            wakePad = true;
                        } else if ((padPressed & (kPadDpadUp | kPadDpadLeft)) != 0 && cnt > 0) {
                            gamepadFocusIdx_ = (gamepadFocusIdx_ < 0) ? (cnt - 1) : (gamepadFocusIdx_ - 1 + cnt) % cnt;
                            wakePad = true;
                        } else if (padDrawerConfirm && gamepadFocusIdx_ >= 0 && gamepadFocusIdx_ < cnt) {
                            navAction = drawerButtons_[static_cast<size_t>(gamepadFocusIdx_)].action;
                            wakePad = true;
                        }
                    }
                    if (navAction != 0) {
                        DispatchDrawerAction(navAction);
                    }
                    if (wakePad && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
                }

                bool padMapContext = false;
                if (!drawerToggled && !inputDrawerOpen && (padSetGps || padToggleFound)) {
                    std::lock_guard<std::mutex> lk(mu_);
                    padMapContext = !drawerOpen_ && drawerGeneration_ == inputDrawerGeneration;
                }
                if (((kGps && !prevKeyGps) || (padSetGps && padMapContext)) && hovered && hovered->pin) {
                    const std::string lbl = JsonEscape(WideToUtf8(hovered->pin->nameW));
                    const auto& pin = *hovered->pin;
                    const std::string wpJson = "{\"x\":" + std::to_string(pin.wx)
                        + ",\"y\":" + std::to_string(pin.wy) + ",\"z\":" + std::to_string(pin.gpsZ)
                        + ",\"name\":\"" + lbl + "\"}";
                    PostHttpJsonAsync(L"/api/game/waypoint", wpJson);
                }
                if (((kMark && !prevKeyMark) || (padToggleFound && padMapContext)) && hovered && hovered->pin) {
                    TogglePinFromSnapshot(framePins,*hovered->pin);
                }
                if ((kLess && !prevKeyLess) || (kMore && !prevKeyMore)) {
                    const int delta = (kLess && !prevKeyLess) ? -5 : 5;
                    int nextDelay = 40;
                    {
                        std::lock_guard<std::mutex> lk(mu_);
                        const int base = (state_.syncDelayMs < 0) ? state_.effectiveSyncMs : state_.syncDelayMs;
                        nextDelay = lootgoblin_map::clamp_val(base + delta, 0, 150);
                        state_.syncDelayMs = nextDelay;
                    }
                    char dJson[64];
                    std::snprintf(dJson, sizeof(dJson), "{\"syncDelayMs\":%d}", nextDelay);
                    PostHttpJsonAsync(L"/api/overlay/config", dJson);
                }
                prevKeyMenu = kMenu;
                prevKeyGps = kGps;
                prevKeyMark = kMark;
                prevKeyLess = kLess;
                prevKeyMore = kMore;
            } else {
                resetPad();
                prevKeyMenu = prevKeyGps = prevKeyMark = prevKeyLess = prevKeyMore = false;
            }

            // Wake drawer once when map opens, OR at most 3x/sec when open drawer needs live count
            bool wakeDrawer = false;
            const int newCnt = static_cast<int>(onScreenCount);
            if (!prevMapActive || clientMoved || lastGameHwnd_ != gameHwnd ||
                (drawerOpenSnapshot && (nowMs - lastDrawerWakeMs) >= 300ULL &&
                 (newCnt != prevVisibleCount || cachedFoundInFilter != st.foundInFilter || cachedTotalInFilter != st.totalInFilter))) {
                wakeDrawer = true;
                lastDrawerWakeMs = nowMs;
                prevVisibleCount = newCnt;
            }
            {
                std::lock_guard<std::mutex> lk(mu_);
                state_.shmMapActive = true;
                state_.shmVisibleCount = newCnt;
                state_.foundInFilter = cachedFoundInFilter;
                state_.totalInFilter = cachedTotalInFilter;
                lastGameHwnd_ = gameHwnd;
            }
            prevMapActive = true;
            if (wakeDrawer && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);

            const OverlayPin* hoveredPinPtr = hovered ? hovered->pin : nullptr;
            const float hClSx = (hoveredClusterIdx >= 0) ? drawClusters[static_cast<size_t>(hoveredClusterIdx)].sx : 0.0f;
            const float hClSy = (hoveredClusterIdx >= 0) ? drawClusters[static_cast<size_t>(hoveredClusterIdx)].sy : 0.0f;
            const int hClCnt = (hoveredClusterIdx >= 0) ? drawClusters[static_cast<size_t>(hoveredClusterIdx)].count : 0;

            const bool sonyHint = sonyPadHint_.load();
            const bool frameDirty = !hasPresented || lastDrawnMode != 1 ||
                !lastDrawnComposite.equals(snap.fullComposite) ||
                lastDrawCw != cw || lastDrawCh != ch ||
                std::fabs(lastDrawDpi - dpiScale) > 1e-4f ||
                lastPausePinsHidden != st.pausePins.hidden ||
                lastClipLeft != safeRect.left || lastHoveredPin != hoveredPinPtr ||
                lastHoveredClusterIdx != hoveredClusterIdx ||
                lastClusterCount != hClCnt ||
                std::fabs(lastHoveredClusterSx - hClSx) > 0.5f ||
                std::fabs(lastHoveredClusterSy - hClSy) > 0.5f ||
                lastDrawnPins.lock() != framePins ||
                lastDrawnPreset != st.preset ||
                lastDrawnHideFound != st.hideFound ||
                lastDrawnCheckmarks != st.showCheckmarks ||
                lastDrawnClusterEn != st.clusterEnabled ||
                lastDrawnSyncFilters != st.syncFilters ||
                (st.syncFilters && lastDrawnActiveCats != st.activeCategories) ||
                std::fabs(lastDrawnPinSize - st.pinSize) > 1e-3 ||
                lastDrawnLang != st.lang ||
                lastDrawnGamepadActive != gamepadActive || lastDrawnSonyHint != sonyHint ||
                lastDrawnHasWp != st.hasWaypoint ||
                (st.hasWaypoint && (std::fabs(lastDrawnWpX - st.wpX) > 0.1 || std::fabs(lastDrawnWpY - st.wpY) > 0.1 || std::fabs(lastDrawnWpZ - st.wpZ) > 0.1 || lastDrawnWpName != st.wpNameW));

            if (usingDcomp && !frameDirty) {
                waitMapSlice(st.lowGpuMode ? 33 : 16);
                continue;
            }

            float wpSx = 0.0f, wpSy = 0.0f;
            const bool wpVisible = st.hasWaypoint &&
                snap.projectWorldToDipZ(st.wpX, st.wpY, st.wpZ, viewW, viewH, wpSx, wpSy) &&
                safeRect.contains(wpSx, wpSy);

            if (usingDcomp) {
                // Render Direct2D frame
                d2dCtx->BeginDraw();
                d2dCtx->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));

                // Clip pins/clusters outside the Pause Map top tabs & bottom legend bars
                const D2D1_RECT_F hudSafeRect = D2D1::RectF(
                    safeRect.left, safeRect.top, safeRect.right, safeRect.bottom);
                d2dCtx->PushAxisAlignedClip(hudSafeRect, D2D1_ANTIALIAS_MODE_ALIASED);

                const float iconDrawPx = 28.0f * dpiScale * static_cast<float>(st.pinSize);
                const float halfIcon = iconDrawPx * 0.5f;

                for (const auto& sp : drawSingles) {
                    const auto* p = sp.pin;
                    if (!p || !safeRect.contains(sp.sx, sp.sy)) continue;
                    if (atlasBmp && sp.sprite) {
                        const bool useFoundCell = p->found && st.showCheckmarks;
                        const float srcX = useFoundCell ? sp.sprite->foundX : sp.sprite->normX;
                        const float srcY = useFoundCell ? sp.sprite->foundY : sp.sprite->normY;
                        const D2D1_RECT_F dst = D2D1::RectF(sp.sx - halfIcon, sp.sy - halfIcon, sp.sx + halfIcon, sp.sy + halfIcon);
                        const D2D1_RECT_F src = D2D1::RectF(srcX, srcY, srcX + atlasCellSize, srcY + atlasCellSize);
                        const float alpha = (p->found && !st.showCheckmarks) ? 0.40f : 1.0f;
                        d2dCtx->DrawBitmap(atlasBmp.Get(), &dst, alpha, D2D1_INTERPOLATION_MODE_LINEAR, &src);
                    } else {
                        const D2D1_ELLIPSE el = D2D1::Ellipse(D2D1::Point2F(sp.sx, sp.sy), 6.0f * dpiScale, 6.0f * dpiScale);
                        d2dCtx->FillEllipse(el, p->found ? brMint.Get() : brPink.Get());
                        d2dCtx->DrawEllipse(el, brStroke.Get(), 1.6f * dpiScale);
                    }
                    if (EncounterStarted(*p) && brAmber) {
                        const float r=(std::max)(8.0f*dpiScale,halfIcon);
                        d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(sp.sx,sp.sy),r,r),brAmber.Get(),2.0f*dpiScale);
                        const float dotR=4.0f*dpiScale;
                        const auto badge=D2D1::Ellipse(D2D1::Point2F(sp.sx+r*0.7f,sp.sy+r*0.7f),dotR,dotR);
                        d2dCtx->FillEllipse(badge,brAmber.Get());
                        d2dCtx->DrawEllipse(badge,brStroke.Get(),1.0f*dpiScale);
                    } else if (IsRandomEncounter(*p) && p->found && (!(atlasBmp && sp.sprite) || !st.showCheckmarks)) {
                        const float r=(std::max)(8.0f*dpiScale,halfIcon);
                        d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(sp.sx,sp.sy),r,r),brMint.Get(),2.0f*dpiScale);
                        if (st.showCheckmarks) {
                            d2dCtx->DrawLine(D2D1::Point2F(sp.sx-4*dpiScale,sp.sy),D2D1::Point2F(sp.sx-1*dpiScale,sp.sy+3*dpiScale),brStroke.Get(),1.6f*dpiScale);
                            d2dCtx->DrawLine(D2D1::Point2F(sp.sx-1*dpiScale,sp.sy+3*dpiScale),D2D1::Point2F(sp.sx+4*dpiScale,sp.sy-3*dpiScale),brStroke.Get(),1.6f*dpiScale);
                        }
                    }
                }

                // Draw cluster circles with count
                for (const auto& cl : drawClusters) {
                    if (!safeRect.contains(cl.sx, cl.sy)) continue;
                    const D2D1_ELLIPSE el = D2D1::Ellipse(D2D1::Point2F(cl.sx, cl.sy), clR, clR);
                    d2dCtx->FillEllipse(el, brFill.Get());
                    d2dCtx->DrawEllipse(el, brStroke.Get(), 1.6f * dpiScale);
                    if (fmtCluster) {
                        wchar_t cntTxt[16]{};
                        std::swprintf(cntTxt, 16, L"%d", cl.count);
                        const D2D1_RECT_F tr = D2D1::RectF(cl.sx - clR, cl.sy - clR, cl.sx + clR, cl.sy + clR);
                        d2dCtx->DrawText(cntTxt, static_cast<UINT32>(wcslen(cntTxt)), fmtCluster.Get(), tr, brText.Get());
                    }
                }

                // Draw active GPS Waypoint target reticle on the 3D Pause Map
                if (wpVisible) {
                    const D2D1_ELLIPSE outerRing = D2D1::Ellipse(D2D1::Point2F(wpSx, wpSy), 20.0f * dpiScale, 20.0f * dpiScale);
                    const D2D1_ELLIPSE innerRing = D2D1::Ellipse(D2D1::Point2F(wpSx, wpSy), 13.0f * dpiScale, 13.0f * dpiScale);
                    d2dCtx->DrawEllipse(outerRing, brPink.Get(), 2.2f * dpiScale);
                    d2dCtx->DrawEllipse(innerRing, brMint.Get(), 1.8f * dpiScale);
                    if (!st.wpNameW.empty() && fmtCardSub) {
                        const float bw = (std::min)(180.0f * dpiScale, static_cast<float>(st.wpNameW.size()) * 7.2f * dpiScale + 18.0f * dpiScale);
                        const float bh = 20.0f * dpiScale;
                        const D2D1_ROUNDED_RECT bRect = D2D1::RoundedRect(
                            D2D1::RectF(wpSx - bw * 0.5f, wpSy - 42.0f * dpiScale, wpSx + bw * 0.5f, wpSy - 42.0f * dpiScale + bh),
                            6.0f * dpiScale, 6.0f * dpiScale);
                        d2dCtx->FillRoundedRectangle(bRect, brFill.Get());
                        d2dCtx->DrawRoundedRectangle(bRect, brMint.Get(), 1.2f * dpiScale);
                        d2dCtx->DrawText(
                            st.wpNameW.c_str(), static_cast<UINT32>(st.wpNameW.size()), fmtCardSub.Get(),
                            D2D1::RectF(wpSx - bw * 0.5f + 6.0f * dpiScale, wpSy - 40.0f * dpiScale, wpSx + bw * 0.5f - 6.0f * dpiScale, wpSy - 42.0f * dpiScale + bh),
                            brText.Get());
                    }
                }

                // Keep all labels within the same clip, including long localized text.
                const bool linked = hovered && hovered->pin && IsLinkedEncounter(*hovered->pin);
                const float cardW = 248.0f * dpiScale;
                const float cardH = (linked ? 92.0f : 74.0f) * dpiScale;
                const auto card = safeRect.placeCard(hovered ? hovered->sx : hClSx,
                    hovered ? hovered->sy : hClSy, cardW, cardH, (hovered ? 18.f : 20.f)*dpiScale);
                const float cx = card.left, cy = card.top;
                if (card.valid()) {
                    d2dCtx->PushAxisAlignedClip(D2D1::RectF(cx-2.f, cy-2.f, card.right+2.f, card.bottom+2.f),
                                               D2D1_ANTIALIAS_MODE_ALIASED);
                }
                if (card.valid() && hovered && hovered->pin && fmtCardTitle && fmtCardSub) {
                    const auto* hp = hovered->pin;
                    const bool ru = (st.lang == "ru");
                    const D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(cx, cy, cx + cardW, cy + cardH), 9.0f * dpiScale, 9.0f * dpiScale);
                    d2dCtx->FillRoundedRectangle(rr, brFill.Get());
                    auto* statusBrush=hp->found?brMint.Get():brPink.Get();
                    if (EncounterStarted(*hp) && brAmber) statusBrush=brAmber.Get();
                    d2dCtx->DrawRoundedRectangle(rr,statusBrush,1.5f*dpiScale);
                    const D2D1_RECT_F rTitle = D2D1::RectF(cx + 10.0f * dpiScale, cy + 8.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 28.0f * dpiScale);
                    const auto& title=EncounterDisplayName(*hp);
                    d2dCtx->DrawText(title.c_str(),static_cast<UINT32>(title.size()),fmtCardTitle.Get(),rTitle,brText.Get());
                    std::wstring statusLine = IsRandomEncounter(*hp) ? EncounterStatusLabel(hp->encounterStatus,ru) :
                        hp->catW + L"  •  " + (hp->found ? (ru ? L"✓ Найдено" : L"✓ Found") : (ru ? L"☐ Не собрано" : L"☐ Uncollected"));
                    if (st.hasPlayerPos) {
                        const double dist = std::hypot(hp->wx - st.playerX, hp->wy - st.playerY);
                        statusLine += L"  •  " + FormatDistanceText(dist, ru);
                    }
                    const D2D1_RECT_F rSub = D2D1::RectF(cx + 10.0f * dpiScale, cy + 30.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 48.0f * dpiScale);
                    d2dCtx->DrawText(statusLine.c_str(), static_cast<UINT32>(statusLine.size()), fmtCardSub.Get(), rSub,statusBrush);
                    if (linked) {
                        const auto linkedLine=EncounterLinkedLabel(*hp,ru);
                        const auto rLinked=D2D1::RectF(cx+10.0f*dpiScale,cy+48.0f*dpiScale,cx+cardW-10.0f*dpiScale,cy+67.0f*dpiScale);
                        d2dCtx->DrawText(linkedLine.c_str(),static_cast<UINT32>(linkedLine.size()),fmtCardSub.Get(),rLinked,brMuted.Get());
                    }
                    std::wstring hint;
                    if (gamepadActive || (!st.gpsKey && !st.markKey)) {
                        hint = sonyHint
                            ? (ru ? L"[R2+\u25b3] GPS   •   [\u25b3] Отметка" : L"[R2+\u25b3] GPS   •   [\u25b3] Mark")
                            : (ru ? L"[RT+Y] GPS   •   [Y] Отметка" : L"[RT+Y] GPS   •   [Y] Mark");
                    } else {
                        if (st.gpsKey) hint = L"[" + NativeKeyLabel(st.gpsKey) + L"] GPS";
                        if (st.markKey) {
                            if (!hint.empty()) hint += L"   •   ";
                            hint += L"[" + NativeKeyLabel(st.markKey) + (ru ? L"] Отметка" : L"] Toggle Found");
                        }
                    }
                    if (IsRandomEncounter(*hp)) {
                        const std::wstring action=ru?L" Статус":L" Next status";
                        if (gamepadActive || (!st.gpsKey && !st.markKey))
                            hint=sonyHint?L"[R2+\u25b3] GPS  •  [\u25b3]"+action:L"[RT+Y] GPS  •  [Y]"+action;
                        else {
                            hint=st.gpsKey?L"["+NativeKeyLabel(st.gpsKey)+L"] GPS":L"";
                            if (st.markKey) {
                                if (!hint.empty()) hint+=L"  •  ";
                                hint+=L"["+NativeKeyLabel(st.markKey)+L"]"+action;
                            }
                        }
                    }
                    const float linkedShift=linked?18.0f:0.0f;
                    const D2D1_RECT_F rHint = D2D1::RectF(cx + 10.0f * dpiScale, cy + (49.0f+linkedShift)*dpiScale, cx + cardW - 10.0f * dpiScale, cy + (67.0f+linkedShift)*dpiScale);
                    d2dCtx->DrawText(hint.c_str(), static_cast<UINT32>(hint.size()), fmtCardSub.Get(), rHint, brMuted.Get());
                } else if (card.valid() && hoveredClusterIdx >= 0 && fmtCardTitle && fmtCardSub) {
                    const auto& cl = drawClusters[static_cast<size_t>(hoveredClusterIdx)];
                    const bool ru = (st.lang == "ru");
                    const D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(cx, cy, cx + cardW, cy + cardH), 9.0f * dpiScale, 9.0f * dpiScale);
                    d2dCtx->FillRoundedRectangle(rr, brFill.Get());
                    d2dCtx->DrawRoundedRectangle(rr, brStroke.Get(), 1.5f * dpiScale);
                    wchar_t clTitle[64]{};
                    std::swprintf(clTitle, 64, ru ? L"%d меток в группе" : L"%d grouped items", cl.count);
                    const D2D1_RECT_F rTitle = D2D1::RectF(cx + 10.0f * dpiScale, cy + 8.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 28.0f * dpiScale);
                    d2dCtx->DrawText(clTitle, static_cast<UINT32>(wcslen(clTitle)), fmtCardTitle.Get(), rTitle, brText.Get());
                    const std::wstring clSum = FormatClusterSummary(cl, ru);
                    const D2D1_RECT_F rSub = D2D1::RectF(cx + 10.0f * dpiScale, cy + 30.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 48.0f * dpiScale);
                    d2dCtx->DrawText(clSum.c_str(), static_cast<UINT32>(clSum.size()), fmtCardSub.Get(), rSub, brPink.Get());
                    const std::wstring clHint = ru ? L"Приблизьте карту для просмотра" : L"Zoom in to inspect individual pins";
                    const D2D1_RECT_F rHint = D2D1::RectF(cx + 10.0f * dpiScale, cy + 49.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 67.0f * dpiScale);
                    d2dCtx->DrawText(clHint.c_str(), static_cast<UINT32>(clHint.size()), fmtCardSub.Get(), rHint, brMuted.Get());
                }
                if (card.valid()) d2dCtx->PopAxisAlignedClip();
                d2dCtx->PopAxisAlignedClip();

                const HRESULT hrEnd = d2dCtx->EndDraw();
                if (SUCCEEDED(hrEnd)) {
                    const HRESULT hrPres = swapChain->Present(0, 0);
                    if (dcompDev) dcompDev->Commit();
                    pumpMapMessages();
                    if (hrPres == DXGI_ERROR_DEVICE_REMOVED || hrPres == DXGI_ERROR_DEVICE_RESET) {
                        releaseGraphics();
                    } else if (SUCCEEDED(hrPres)) {
                        hasPresented = true;
                        lastDrawnMode = 1;
                        lastDrawnComposite = snap.fullComposite;
                        lastDrawnZPlane = snap.zPlane;
                        lastDrawCw = cw;
                        lastDrawCh = ch;
                        lastDrawDpi = dpiScale;
                        lastClipLeft = safeRect.left;
                        lastPausePinsHidden = st.pausePins.hidden;
                        lastHoveredPin = hoveredPinPtr;
                        lastHoveredClusterIdx = hoveredClusterIdx;
                        lastClusterCount = hClCnt;
                        lastHoveredClusterSx = hClSx;
                        lastHoveredClusterSy = hClSy;
                        lastDrawnPins = framePins;
                        lastDrawnPreset = st.preset;
                        lastDrawnHideFound = st.hideFound;
                        lastDrawnCheckmarks = st.showCheckmarks;
                        lastDrawnClusterEn = st.clusterEnabled;
                        lastDrawnSyncFilters = st.syncFilters;
                        lastDrawnActiveCats = st.activeCategories;
                        lastDrawnPinSize = st.pinSize;
                        lastDrawnLang = st.lang;
                        lastDrawnGamepadActive = gamepadActive;
                        lastDrawnSonyHint = sonyHint;
                        lastDrawnHasWp = st.hasWaypoint;
                        lastDrawnWpX = st.wpX;
                        lastDrawnWpY = st.wpY;
                        lastDrawnWpZ = st.wpZ;
                        lastDrawnWpName = st.wpNameW;
                        waitMapSlice(st.lowGpuMode ? 33 : 8);
                    }
                } else {
                    releaseGraphics();
                }
            } else {
                // Automatic GDI+ copy-mode fallback when DirectComposition is unavailable (Wine/Proton/VM)
                struct GdipMapCtx {
                    std::vector<ProjectedPin>* singles;
                    std::vector<DrawClusterItem>* clusters;
                    const ProjectedPin* hovered;
                    int hoveredClusterIdx;
                    bool wpVisible;
                    float wpSx;
                    float wpSy;
                    OverlayState* st;
                    Gdiplus::Bitmap* atlas;
                    float cellSize;
                    float dpiScale;
                    MapHudRect clip;
                } gctx{ &drawSingles, &drawClusters, hovered, hoveredClusterIdx, wpVisible, wpSx, wpSy, &st, gdipAtlasBmp.get(), atlasCellSize, dpiScale, safeRect };

                DrawPerPixelWindow(mapHwnd_, tl.x, tl.y, cw, ch, &gctx, [](Gdiplus::Graphics& g, int, int, const void* raw) {
                    const auto* c = static_cast<const GdipMapCtx*>(raw);
                    const float ds = c->dpiScale;
                    const float iconPx = 28.0f * ds * static_cast<float>(c->st->pinSize);
                    const float half = iconPx * 0.5f;

                    Gdiplus::SolidBrush brMintG(Gdiplus::Color(255, 46, 242, 165));
                    Gdiplus::SolidBrush brPinkG(Gdiplus::Color(255, 255, 121, 174));
                    Gdiplus::SolidBrush brAmberG(Gdiplus::Color(255,255,191,61));
                    Gdiplus::Pen penAmber(Gdiplus::Color(255,255,191,61),2.0f*ds);
                    Gdiplus::SolidBrush brFillG(Gdiplus::Color(235, 49, 30, 59));
                    Gdiplus::SolidBrush brTxtG(Gdiplus::Color(255, 242, 245, 255));
                    Gdiplus::Pen penStroke(Gdiplus::Color(242, 255, 229, 242), 1.6f * ds);
                    Gdiplus::Pen penPink(Gdiplus::Color(255, 255, 121, 174), 2.2f * ds);
                    Gdiplus::Pen penMint(Gdiplus::Color(255, 46, 242, 165), 1.8f * ds);

                    const auto& clip = c->clip;
                    g.SetClip(Gdiplus::RectF(clip.left, clip.top, clip.right-clip.left, clip.bottom-clip.top));

                    for (const auto& sp : *c->singles) {
                        const auto* p = sp.pin;
                        if (!p || !clip.contains(sp.sx, sp.sy)) continue;
                        if (c->atlas && sp.sprite) {
                            const bool useF = p->found && c->st->showCheckmarks;
                            const float sx = useF ? sp.sprite->foundX : sp.sprite->normX;
                            const float sy = useF ? sp.sprite->foundY : sp.sprite->normY;
                            g.DrawImage(c->atlas, Gdiplus::RectF(sp.sx - half, sp.sy - half, iconPx, iconPx),
                                        sx, sy, c->cellSize, c->cellSize, Gdiplus::UnitPixel);
                        } else {
                            g.FillEllipse(p->found ? &brMintG : &brPinkG, sp.sx - 6.0f * ds, sp.sy - 6.0f * ds, 12.0f * ds, 12.0f * ds);
                            g.DrawEllipse(&penStroke, sp.sx - 6.0f * ds, sp.sy - 6.0f * ds, 12.0f * ds, 12.0f * ds);
                        }
                        if (EncounterStarted(*p)) {
                            const float r=(std::max)(8.0f*ds,half),dotR=4.0f*ds;
                            g.DrawEllipse(&penAmber,sp.sx-r,sp.sy-r,r*2,r*2);
                            g.FillEllipse(&brAmberG,sp.sx+r*.7f-dotR,sp.sy+r*.7f-dotR,dotR*2,dotR*2);
                            g.DrawEllipse(&penStroke,sp.sx+r*.7f-dotR,sp.sy+r*.7f-dotR,dotR*2,dotR*2);
                        } else if (IsRandomEncounter(*p) && p->found && (!(c->atlas && sp.sprite) || !c->st->showCheckmarks)) {
                            const float r=(std::max)(8.0f*ds,half);
                            g.DrawEllipse(&penMint,sp.sx-r,sp.sy-r,r*2,r*2);
                            if (c->st->showCheckmarks) {
                                g.DrawLine(&penStroke,sp.sx-4*ds,sp.sy,sp.sx-1*ds,sp.sy+3*ds);
                                g.DrawLine(&penStroke,sp.sx-1*ds,sp.sy+3*ds,sp.sx+4*ds,sp.sy-3*ds);
                            }
                        }
                    }
                    Gdiplus::FontFamily ff(L"Segoe UI");
                    Gdiplus::Font fnt(&ff, 11.5f * ds, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
                    Gdiplus::StringFormat cf;
                    cf.SetAlignment(Gdiplus::StringAlignmentCenter);
                    cf.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                    const float clR = 14.0f * ds * lootgoblin_map::clamp_val(static_cast<float>(c->st->pinSize), 0.85f, 1.25f);
                    for (const auto& cl : *c->clusters) {
                        if (!clip.contains(cl.sx, cl.sy)) continue;
                        g.FillEllipse(&brFillG, cl.sx - clR, cl.sy - clR, clR * 2.0f, clR * 2.0f);
                        g.DrawEllipse(&penStroke, cl.sx - clR, cl.sy - clR, clR * 2.0f, clR * 2.0f);
                        wchar_t cntTxt[16]{};
                        std::swprintf(cntTxt, 16, L"%d", cl.count);
                        g.DrawString(cntTxt, -1, &fnt, Gdiplus::RectF(cl.sx - clR, cl.sy - clR, clR * 2.0f, clR * 2.0f), &cf, &brTxtG);
                    }
                    if (c->wpVisible) {
                        g.DrawEllipse(&penPink, c->wpSx - 20.0f * ds, c->wpSy - 20.0f * ds, 40.0f * ds, 40.0f * ds);
                        g.DrawEllipse(&penMint, c->wpSx - 13.0f * ds, c->wpSy - 13.0f * ds, 26.0f * ds, 26.0f * ds);
                    }

                    if (c->hovered && c->hovered->pin) {
                        const auto* hp = c->hovered->pin;
                        const bool linked=IsLinkedEncounter(*hp);
                        const float cwBox = 236.0f * ds, chBox = (linked?90.0f:IsRandomEncounter(*hp)?72.0f:54.0f)*ds;
                        const auto card = clip.placeCard(c->hovered->sx, c->hovered->sy, cwBox, chBox, 16.f*ds);
                        if (!card.valid()) return;
                        const float bx = card.left, by = card.top;
                        auto* path = CreateRoundRectPath(bx, by, cwBox, chBox, 8.0f * ds);
                        g.FillPath(&brFillG, path);
                        g.DrawPath(&penStroke, path);
                        delete path;
                        g.SetClip(Gdiplus::RectF(bx, by, cwBox, chBox), Gdiplus::CombineModeIntersect);
                        g.DrawString(EncounterDisplayName(*hp).c_str(), -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 10.0f * ds), &brTxtG);
                        const std::wstring status=IsRandomEncounter(*hp)?
                            EncounterStatusLabel(hp->encounterStatus,c->st->lang=="ru"):hp->catW;
                        g.DrawString(status.c_str(), -1, &fnt, Gdiplus::PointF(bx+10.0f*ds,by+29.0f*ds),
                            EncounterStarted(*hp)?&brAmberG:hp->found?&brMintG:&brPinkG);
                        if (IsRandomEncounter(*hp)) {
                            const bool ru=c->st->lang=="ru";
                            if (linked) {
                                const auto linkedLine=EncounterLinkedLabel(*hp,ru);
                                g.DrawString(linkedLine.c_str(),-1,&fnt,Gdiplus::PointF(bx+10.0f*ds,by+47.0f*ds),&brTxtG);
                            }
                            std::wstring hint=L"[Y/\u25b3]";
                            if (c->st->markKey) hint+=L" / ["+NativeKeyLabel(c->st->markKey)+L"]";
                            hint+=ru?L" Статус":L" Next status";
                            g.DrawString(hint.c_str(),-1,&fnt,Gdiplus::PointF(bx+10.0f*ds,by+(linked?66.0f:48.0f)*ds),&brTxtG);
                        }
                    } else if (c->hoveredClusterIdx >= 0) {
                        const auto& cl = (*c->clusters)[static_cast<size_t>(c->hoveredClusterIdx)];
                        const float cwBox = 236.0f * ds, chBox = 54.0f * ds;
                        const auto card = clip.placeCard(cl.sx, cl.sy, cwBox, chBox, 18.f*ds);
                        if (!card.valid()) return;
                        const float bx = card.left, by = card.top;
                        auto* path = CreateRoundRectPath(bx, by, cwBox, chBox, 8.0f * ds);
                        g.FillPath(&brFillG, path);
                        g.DrawPath(&penStroke, path);
                        delete path;
                        g.SetClip(Gdiplus::RectF(bx, by, cwBox, chBox), Gdiplus::CombineModeIntersect);
                        wchar_t clTitle[48]{};
                        std::swprintf(clTitle, 48, (c->st->lang == "ru") ? L"%d меток" : L"%d grouped items", cl.count);
                        g.DrawString(clTitle, -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 10.0f * ds), &brTxtG);
                        const std::wstring clSum = FormatClusterSummary(cl, c->st->lang == "ru");
                        g.DrawString(clSum.c_str(), -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 29.0f * ds), &brPinkG);
                    }
                });
                waitMapSlice(st.lowGpuMode ? 33 : 16);
            }
        }

        if (shmPtr) UnmapViewOfFile(shmPtr);
        if (hShm) CloseHandle(hShm);
        releaseGraphics();
        if (mapHwnd_ && IsWindow(mapHwnd_)) {
            DestroyWindow(mapHwnd_);
            mapHwnd_ = nullptr;
        }
        mapThreadId_.store(0);
        CoUninitialize();
    }
};

#include "overlay_transport.inl"

} // namespace lootgoblin_overlay
