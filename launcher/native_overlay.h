#pragma once

#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <winhttp.h>
#include <mmsystem.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace lootgoblin_overlay {

constexpr UINT WM_OVERLAY_WAKE = WM_APP + 21;

struct PinPoint {
    int x = 0;
    int y = 0;
    int kind = 0; // 0=collectible, 1=standout, 2=weapon, 3=other
    bool found = false;
};

struct ToastItem {
    std::wstring title;
    std::wstring collection;
    int done = 0;
    int total = 0;
    bool complete = false;
    ULONGLONG startedAt = 0;
};

struct OverlayState {
    bool isNativeMode = false;
    bool gameMapOpen = false;
    std::string preset = "all";
    bool hideFound = false;
    bool showCheckmarks = true;
    double pinSize = 1.0;
    double opacity = 0.92;
    double offsetX = 0.0;
    double offsetY = 0.0;
    double scale = 1.0;
    bool autoOnGameMap = true;
    bool forceShow = false;
    std::string lang = "en";

    bool notifEnabled = true;
    std::string notifPosition = "top-right";
    std::string notifSize = "medium";
    int notifDurationMs = 5000;
    bool notifSound = true;

    double playerX = 0.0;
    double playerY = 0.0;
    bool hasPlayer = false;
};

inline std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return L"";
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

inline void AppendCodePointUtf8(std::string& out, unsigned int cp) {
    if (cp <= 0x7Fu) {
        out += static_cast<char>(cp);
    } else if (cp <= 0x7FFu) {
        out += static_cast<char>(0xC0u | (cp >> 6));
        out += static_cast<char>(0x80u | (cp & 0x3Fu));
    } else if (cp <= 0xFFFFu) {
        out += static_cast<char>(0xE0u | (cp >> 12));
        out += static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu));
        out += static_cast<char>(0x80u | (cp & 0x3Fu));
    } else if (cp <= 0x10FFFFu) {
        out += static_cast<char>(0xF0u | (cp >> 18));
        out += static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu));
        out += static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu));
        out += static_cast<char>(0x80u | (cp & 0x3Fu));
    }
}

inline int HexDigitVal(char ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return 10 + (ch - 'a');
    if (ch >= 'A' && ch <= 'F') return 10 + (ch - 'A');
    return -1;
}

inline std::string JsonExtractString(const std::string& json, const char* key) {
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return "";
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return "";
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos || json[pos] != '"') return "";
    ++pos;
    std::string out;
    while (pos < json.size()) {
        char c = json[pos++];
        if (c == '"') break;
        if (c == '\\' && pos < json.size()) {
            char esc = json[pos++];
            if (esc == 'n') out += '\n';
            else if (esc == 't') out += ' ';
            else if (esc == 'u' && pos + 4 <= json.size()) {
                unsigned int cp = 0;
                bool ok = true;
                for (int i = 0; i < 4; ++i) {
                    int v = HexDigitVal(json[pos + i]);
                    if (v < 0) { ok = false; break; }
                    cp = (cp << 4) | static_cast<unsigned int>(v);
                }
                if (ok) {
                    pos += 4;
                    if (cp >= 0xD800u && cp <= 0xDBFFu && pos + 6 <= json.size() &&
                        json[pos] == '\\' && json[pos + 1] == 'u') {
                        unsigned int lo = 0;
                        bool ok2 = true;
                        for (int i = 0; i < 4; ++i) {
                            int v = HexDigitVal(json[pos + 2 + i]);
                            if (v < 0) { ok2 = false; break; }
                            lo = (lo << 4) | static_cast<unsigned int>(v);
                        }
                        if (ok2 && lo >= 0xDC00u && lo <= 0xDFFFu) {
                            pos += 6;
                            cp = 0x10000u + (((cp - 0xD800u) << 10) | (lo - 0xDC00u));
                        }
                    }
                    AppendCodePointUtf8(out, cp);
                }
            } else out += esc;
        } else {
            out += c;
        }
    }
    return out;
}

inline bool JsonExtractBool(const std::string& json, const char* key, bool fallback) {
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos) return fallback;
    if (json.compare(pos, 4, "true") == 0) return true;
    if (json.compare(pos, 5, "false") == 0) return false;
    return fallback;
}

inline double JsonExtractNumber(const std::string& json, const char* key, double fallback) {
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos) return fallback;
    char* end = nullptr;
    double v = std::strtod(json.c_str() + pos, &end);
    return (end != json.c_str() + pos) ? v : fallback;
}

class NativeOverlayHost {
public:
    bool Start(HINSTANCE hInst, HWND trayHwnd, unsigned short httpPort) {
        if (running_.load()) return true;
        hInst_ = hInst;
        trayHwnd_ = trayHwnd;
        port_ = httpPort;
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
        RefreshPinsAsync();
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
        for (int i = 0; i < 60 && activeWorkers_.load() > 0; ++i) {
            Sleep(25);
        }
        if (toastHwnd_ && IsWindow(toastHwnd_)) {
            DestroyWindow(toastHwnd_);
            toastHwnd_ = nullptr;
        }
        if (mapHwnd_ && IsWindow(mapHwnd_)) {
            DestroyWindow(mapHwnd_);
            mapHwnd_ = nullptr;
        }
        if (gdipStarted_) {
            Gdiplus::GdiplusShutdown(gdipToken_);
            gdipStarted_ = false;
        }
    }

    void OnWakeMessage() {
        bool refreshPins = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            if (needPinsRefresh_) {
                needPinsRefresh_ = false;
                refreshPins = true;
            }
        }
        if (refreshPins) {
            RefreshPinsAsync();
        }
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
            while (!toasts_.empty() && now >= toasts_.front().startedAt && (now - toasts_.front().startedAt) >= dur) {
                toasts_.pop_front();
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
    static constexpr UINT_PTR kTimerAnim = 3001;
    static constexpr wchar_t kToastClass[] = L"LootGoblinNativeToastWnd";
    static constexpr wchar_t kMapClass[] = L"LootGoblinNativeMapWnd";

    struct ButtonRect {
        Gdiplus::RectF rect;
        int action = 0;
    };

    HINSTANCE hInst_ = nullptr;
    HWND trayHwnd_ = nullptr;
    HWND toastHwnd_ = nullptr;
    HWND mapHwnd_ = nullptr;
    unsigned short port_ = 0;

    ULONG_PTR gdipToken_ = 0;
    bool gdipStarted_ = false;
    std::atomic<bool> running_{false};
    std::atomic<bool> isRu_{false};
    std::atomic<int> activeWorkers_{0};
    std::thread sseThread_;
    std::mutex sseMu_;
    HINTERNET sseRequest_ = nullptr;

    std::mutex mu_;
    OverlayState state_{};
    std::vector<PinPoint> pins_;
    std::deque<ToastItem> toasts_;
    bool needPinsRefresh_ = false;
    bool drawerOpen_ = false;
    std::vector<ButtonRect> drawerButtons_;
    Gdiplus::RectF tabRect_{0.0f, 120.0f, 26.0f, 76.0f};
    Gdiplus::RectF panelRect_{0.0f, 40.0f, 248.0f, 344.0f};

    void RegisterClasses() {
        WNDCLASSEXW wcT{};
        wcT.cbSize = sizeof(wcT);
        wcT.lpfnWndProc = DefWindowProcW;
        wcT.hInstance = hInst_;
        wcT.lpszClassName = kToastClass;
        RegisterClassExW(&wcT);

        WNDCLASSEXW wcM{};
        wcM.cbSize = sizeof(wcM);
        wcM.lpfnWndProc = MapWndProcThunk;
        wcM.hInstance = hInst_;
        wcM.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wcM.lpszClassName = kMapClass;
        RegisterClassExW(&wcM);
    }

    void CreateWindows() {
        toastHwnd_ = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kToastClass,
            L"LootGoblin Toast",
            WS_POPUP,
            0, 0, 420, 320,
            nullptr, nullptr, hInst_, nullptr);

        const int sw = GetSystemMetrics(SM_CXSCREEN);
        const int sh = GetSystemMetrics(SM_CYSCREEN);
        mapHwnd_ = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kMapClass,
            L"LootGoblin Map",
            WS_POPUP,
            0, 0, sw, sh,
            nullptr, nullptr, hInst_, this);
    }

    static LRESULT CALLBACK MapWndProcThunk(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        NativeOverlayHost* self = nullptr;
        if (msg == WM_NCCREATE) {
            auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
            self = static_cast<NativeOverlayHost*>(cs->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        } else {
            self = reinterpret_cast<NativeOverlayHost*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        }
        if (self) return self->MapWndProc(hwnd, msg, wParam, lParam);
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    LRESULT MapWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        switch (msg) {
            case WM_NCHITTEST: {
                POINT pt{ static_cast<short>(LOWORD(lParam)), static_cast<short>(HIWORD(lParam)) };
                ScreenToClient(hwnd, &pt);
                if (IsPointInDrawer(static_cast<float>(pt.x), static_cast<float>(pt.y))) {
                    return HTCLIENT;
                }
                return HTTRANSPARENT;
            }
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

    bool IsPointInDrawer(float x, float y) const {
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
        if (x >= tabRect_.X && x <= (tabRect_.X + tabRect_.Width) &&
            y >= tabRect_.Y && y <= (tabRect_.Y + tabRect_.Height)) {
            drawerOpen_ = !drawerOpen_;
            RenderMapWindow();
            return;
        }
        if (!drawerOpen_) return;

        int hitAction = 0;
        for (const auto& b : drawerButtons_) {
            if (b.rect.Contains(x, y)) {
                hitAction = b.action;
                break;
            }
        }
        if (!hitAction) return;

        std::string jsonBody;
        bool doRefreshPins = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            switch (hitAction) {
                case 1: state_.preset = "all"; doRefreshPins = true; break;
                case 2: state_.preset = "collectibles"; doRefreshPins = true; break;
                case 3: state_.preset = "standouts"; doRefreshPins = true; break;
                case 4: state_.preset = "weapons"; doRefreshPins = true; break;
                case 5: state_.hideFound = !state_.hideFound; doRefreshPins = true; break;
                case 6: state_.showCheckmarks = !state_.showCheckmarks; break;
                case 7: state_.autoOnGameMap = !state_.autoOnGameMap; break;
                case 8: state_.offsetX -= 20.0; break;
                case 9: state_.offsetX += 20.0; break;
                case 10: state_.offsetY -= 20.0; break;
                case 11: state_.offsetY += 20.0; break;
                case 12: state_.scale = (std::max)(0.5, state_.scale - 0.05); break;
                case 13: state_.scale = (std::min)(2.0, state_.scale + 0.05); break;
                case 14: state_.offsetX = 0.0; state_.offsetY = 0.0; state_.scale = 1.0; break;
                case 15: state_.pinSize = 0.75; break;
                case 16: state_.pinSize = 1.0; break;
                case 17: state_.pinSize = 1.35; break;
                default: break;
            }
            char buf[384];
            std::snprintf(
                buf, sizeof(buf),
                "{\"preset\":\"%s\",\"hideFound\":%s,\"showCheckmarks\":%s,"
                "\"pinSize\":%.2f,\"offsetX\":%.1f,\"offsetY\":%.1f,\"scale\":%.2f,\"autoOnGameMap\":%s}",
                state_.preset.c_str(),
                state_.hideFound ? "true" : "false",
                state_.showCheckmarks ? "true" : "false",
                state_.pinSize,
                state_.offsetX,
                state_.offsetY,
                state_.scale,
                state_.autoOnGameMap ? "true" : "false");
            jsonBody = buf;
        }
        PostConfigAsync(jsonBody, doRefreshPins);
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
        bool showMap = false;
        bool hasToasts = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            showMap = state_.isNativeMode && (!state_.autoOnGameMap || state_.gameMapOpen || state_.forceShow);
            hasToasts = state_.notifEnabled && !toasts_.empty();
        }
        if (mapHwnd_ && IsWindow(mapHwnd_)) {
            if (showMap) {
                RenderMapWindow();
                ShowWindow(mapHwnd_, SW_SHOWNOACTIVATE);
            } else {
                ShowWindow(mapHwnd_, SW_HIDE);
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
        std::vector<ToastItem> list;
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
            for (const auto& t : toasts_) {
                if (list.size() >= 3) break;
                list.push_back(t);
            }
        }
        if (list.empty()) return;

        const float scale = st.notifSize == "small" ? 0.85f : (st.notifSize == "large" ? 1.18f : 1.0f);
        const int cardW = static_cast<int>(360.0f * scale);
        const int cardH = static_cast<int>(76.0f * scale);
        const int gap = 10;
        const int pad = 16;
        const int winW = cardW + pad * 2;
        const int winH = static_cast<int>(list.size()) * (cardH + gap) + pad * 2;

        const int sw = GetSystemMetrics(SM_CXSCREEN);
        const int sh = GetSystemMetrics(SM_CYSCREEN);
        const bool isLeft = (st.notifPosition == "top-left" || st.notifPosition == "bottom-left");
        const bool isBottom = (st.notifPosition == "bottom-left" || st.notifPosition == "bottom-right");
        const int wx = isLeft ? 8 : (sw - winW - 8);
        const int wy = isBottom ? (sh - winH - 20) : 12;

        struct ToastCtx {
            std::vector<ToastItem>* items;
            int cardW;
            int cardH;
            int gap;
            int pad;
            int durationMs;
        } ctx{ &list, cardW, cardH, gap, pad, (std::max)(2000, st.notifDurationMs) };

        DrawPerPixelWindow(toastHwnd_, wx, wy, winW, winH, &ctx, [](Gdiplus::Graphics& g, int, int, const void* raw) {
            const auto* c = static_cast<const ToastCtx*>(raw);
            const ULONGLONG now = GetTickCount64();
            Gdiplus::FontFamily ff(L"Segoe UI");
            Gdiplus::Font fontKicker(&ff, 10.5f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontTitle(&ff, 14.5f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontBadge(&ff, 18.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);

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

                auto* bgPath = CreateRoundRectPath(cx, cy, cw, ch, 12.0f);
                Gdiplus::LinearGradientBrush bgBrush(
                    Gdiplus::PointF(cx, cy),
                    Gdiplus::PointF(cx + cw, cy + ch),
                    t.complete ? Gdiplus::Color(aBg, 54, 34, 24) : Gdiplus::Color(aBg, 43, 32, 52),
                    Gdiplus::Color(aBg, 56, 41, 64));
                g.FillPath(&bgBrush, bgPath);

                Gdiplus::Pen borderPen(
                    t.complete ? Gdiplus::Color(aStroke, 255, 183, 3) : Gdiplus::Color(aStroke, 255, 121, 174),
                    1.5f);
                g.DrawPath(&borderPen, bgPath);
                delete bgPath;

                // Icon badge box
                const float bSize = ch - 20.0f;
                auto* boxPath = CreateRoundRectPath(cx + 12.0f, cy + 10.0f, bSize, bSize, 9.0f);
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
                             Gdiplus::RectF(cx + 12.0f, cy + 10.0f, bSize, bSize), &centerFmt, &badgeTxtBrush);

                const float tx = cx + 22.0f + bSize;
                const float tw = cw - (22.0f + bSize + 14.0f);

                Gdiplus::SolidBrush kickerBrush(
                    t.complete ? Gdiplus::Color(aText, 255, 183, 3) : Gdiplus::Color(aText, 255, 121, 174));
                std::wstring kicker = t.collection;
                if (t.total > 0) {
                    kicker += L"   •   " + std::to_wstring(t.done) + L" / " + std::to_wstring(t.total);
                }
                g.DrawString(kicker.c_str(), -1, &fontKicker, Gdiplus::PointF(tx, cy + 11.0f), &kickerBrush);

                Gdiplus::SolidBrush titleBrush(Gdiplus::Color(aText, 242, 245, 255));
                Gdiplus::StringFormat clipFmt;
                clipFmt.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
                clipFmt.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap);
                g.DrawString(t.title.c_str(), -1, &fontTitle,
                             Gdiplus::RectF(tx, cy + 28.0f, tw, 22.0f), &clipFmt, &titleBrush);

                if (t.total > 0) {
                    const float barY = cy + ch - 15.0f;
                    auto* track = CreateRoundRectPath(tx, barY, tw, 5.0f, 2.5f);
                    Gdiplus::SolidBrush trackBr(Gdiplus::Color(static_cast<BYTE>(55 * alpha), 255, 255, 255));
                    g.FillPath(&trackBr, track);
                    delete track;

                    const float pct = (std::max)(0.05f, (std::min)(1.0f, static_cast<float>(t.done) / static_cast<float>(t.total)));
                    auto* fill = CreateRoundRectPath(tx, barY, tw * pct, 5.0f, 2.5f);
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

    void RenderMapWindow() {
        if (!mapHwnd_ || !IsWindow(mapHwnd_)) return;
        const int sw = GetSystemMetrics(SM_CXSCREEN);
        const int sh = GetSystemMetrics(SM_CYSCREEN);

        OverlayState st;
        std::vector<PinPoint> pinsCopy;
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
            pinsCopy = pins_;
        }

        drawerButtons_.clear();
        struct MapCtx {
            OverlayState* st;
            std::vector<PinPoint>* pins;
            bool drawerOpen;
            std::vector<ButtonRect>* btns;
            Gdiplus::RectF tabRect;
            Gdiplus::RectF panelRect;
        } ctx{ &st, &pinsCopy, drawerOpen_, &drawerButtons_, tabRect_, panelRect_ };

        DrawPerPixelWindow(mapHwnd_, 0, 0, sw, sh, &ctx, [](Gdiplus::Graphics& g, int w, int h, const void* raw) {
            auto* c = const_cast<MapCtx*>(static_cast<const MapCtx*>(raw));
            const auto* st = c->st;

            // Project world coords [-11344..4072, -9680..11216] onto screen with user offset & scale
            const float worldCenterX = -3636.0f;
            const float worldCenterY = 768.0f;
            const float baseFit = (static_cast<float>(h) * 0.86f) / 20896.0f;
            const float pxScale = baseFit * static_cast<float>(st->scale);
            const float originX = static_cast<float>(w) * 0.5f + static_cast<float>(st->offsetX);
            const float originY = static_cast<float>(h) * 0.5f + static_cast<float>(st->offsetY);
            const float pinR = 5.5f * static_cast<float>(st->pinSize);

            Gdiplus::Pen outlinePen(Gdiplus::Color(225, 18, 12, 24), 1.4f);
            Gdiplus::SolidBrush standBrush(Gdiplus::Color(235, 255, 183, 3));
            Gdiplus::SolidBrush weapBrush(Gdiplus::Color(235, 255, 121, 174));
            Gdiplus::SolidBrush colBrush(Gdiplus::Color(235, 245, 189, 217));
            Gdiplus::SolidBrush otherBrush(Gdiplus::Color(215, 207, 194, 214));
            Gdiplus::SolidBrush checkBg(Gdiplus::Color(250, 16, 185, 129));
            Gdiplus::Pen checkTick(Gdiplus::Color(255, 255, 255, 255), 1.6f);

            for (const auto& p : *c->pins) {
                const float sx = originX + (static_cast<float>(p.x) - worldCenterX) * pxScale;
                const float sy = originY - (static_cast<float>(p.y) - worldCenterY) * pxScale;
                if (sx < -16 || sy < -16 || sx > w + 16 || sy > h + 16) continue;

                const Gdiplus::Brush* b = &otherBrush;
                if (p.kind == 1) b = &standBrush;
                else if (p.kind == 2) b = &weapBrush;
                else if (p.kind == 0) b = &colBrush;

                g.FillEllipse(b, sx - pinR, sy - pinR, pinR * 2.0f, pinR * 2.0f);
                g.DrawEllipse(&outlinePen, sx - pinR, sy - pinR, pinR * 2.0f, pinR * 2.0f);

                if (p.found && st->showCheckmarks) {
                    const float br = pinR * 0.68f;
                    const float bx = sx + pinR * 0.55f;
                    const float by = sy + pinR * 0.55f;
                    g.FillEllipse(&checkBg, bx - br, by - br, br * 2.0f, br * 2.0f);
                    g.DrawEllipse(&outlinePen, bx - br, by - br, br * 2.0f, br * 2.0f);
                    g.DrawLine(&checkTick, bx - br * 0.45f, by, bx - br * 0.08f, by + br * 0.42f);
                    g.DrawLine(&checkTick, bx - br * 0.08f, by + br * 0.42f, bx + br * 0.48f, by - br * 0.38f);
                }
            }

            if (st->hasPlayer) {
                const float px = originX + (static_cast<float>(st->playerX) - worldCenterX) * pxScale;
                const float py = originY - (static_cast<float>(st->playerY) - worldCenterY) * pxScale;
                Gdiplus::SolidBrush pGlow(Gdiplus::Color(90, 255, 121, 174));
                Gdiplus::SolidBrush pDot(Gdiplus::Color(255, 46, 242, 165));
                Gdiplus::Pen pRing(Gdiplus::Color(255, 255, 255, 255), 2.0f);
                g.FillEllipse(&pGlow, px - 12.0f, py - 12.0f, 24.0f, 24.0f);
                g.FillEllipse(&pDot, px - 6.0f, py - 6.0f, 12.0f, 12.0f);
                g.DrawEllipse(&pRing, px - 6.0f, py - 6.0f, 12.0f, 12.0f);
            }

            // Left slide-out settings drawer (Leonida palette)
            Gdiplus::FontFamily ff(L"Segoe UI");
            Gdiplus::Font fontHead(&ff, 13.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontLbl(&ff, 11.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontBtn(&ff, 11.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);

            if (c->drawerOpen) {
                const float pw = c->panelRect.Width;
                const float ph = c->panelRect.Height;
                const float py = c->panelRect.Y;
                auto* pPath = CreateRoundRectPath(0.0f, py, pw, ph, 10.0f);
                Gdiplus::SolidBrush pBg(Gdiplus::Color(242, 43, 32, 52));
                Gdiplus::Pen pBorder(Gdiplus::Color(215, 255, 121, 174), 1.4f);
                g.FillPath(&pBg, pPath);
                g.DrawPath(&pBorder, pPath);
                delete pPath;

                const bool ru = (st->lang == "ru");
                Gdiplus::SolidBrush txtLight(Gdiplus::Color(255, 242, 245, 255));
                Gdiplus::SolidBrush txtMuted(Gdiplus::Color(255, 207, 194, 214));
                g.DrawString(ru ? L"Нативная карта LootGoblin" : L"LootGoblin Native Map", -1, &fontHead, Gdiplus::PointF(14.0f, py + 12.0f), &txtLight);

                auto addBtn = [&](float bx, float by, float bw, float bh, const wchar_t* label, bool active, int act) {
                    Gdiplus::RectF r(bx, by, bw, bh);
                    auto* bp = CreateRoundRectPath(bx, by, bw, bh, 6.0f);
                    Gdiplus::SolidBrush bBg(active ? Gdiplus::Color(255, 255, 229, 239) : Gdiplus::Color(220, 73, 52, 81));
                    g.FillPath(&bBg, bp);
                    if (!active) {
                        Gdiplus::Pen bPen(Gdiplus::Color(110, 255, 121, 174), 1.0f);
                        g.DrawPath(&bPen, bp);
                    }
                    delete bp;

                    Gdiplus::SolidBrush bTxt(active ? Gdiplus::Color(255, 49, 24, 51) : Gdiplus::Color(255, 242, 245, 255));
                    Gdiplus::StringFormat fmt;
                    fmt.SetAlignment(Gdiplus::StringAlignmentCenter);
                    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                    g.DrawString(label, -1, &fontBtn, r, &fmt, &bTxt);
                    c->btns->push_back({ r, act });
                };

                g.DrawString(ru ? L"ФИЛЬТР" : L"FILTER", -1, &fontLbl, Gdiplus::PointF(14.0f, py + 40.0f), &txtMuted);
                addBtn(14.0f, py + 58.0f, 106.0f, 24.0f, ru ? L"Все точки" : L"All Pins", st->preset == "all", 1);
                addBtn(126.0f, py + 58.0f, 106.0f, 24.0f, ru ? L"Коллекции" : L"Collectibles", st->preset == "collectibles", 2);
                addBtn(14.0f, py + 88.0f, 106.0f, 24.0f, ru ? L"Особые авто" : L"Standouts", st->preset == "standouts", 3);
                addBtn(126.0f, py + 88.0f, 106.0f, 24.0f, ru ? L"Оружие" : L"Weapons", st->preset == "weapons", 4);

                g.DrawString(ru ? L"ОТОБРАЖЕНИЕ" : L"DISPLAY", -1, &fontLbl, Gdiplus::PointF(14.0f, py + 124.0f), &txtMuted);
                addBtn(14.0f, py + 142.0f, 106.0f, 24.0f, ru ? L"Скрыть" : L"Hide Found", st->hideFound, 5);
                addBtn(126.0f, py + 142.0f, 106.0f, 24.0f, ru ? L"Галочки" : L"Checkmarks", st->showCheckmarks, 6);
                addBtn(14.0f, py + 172.0f, 218.0f, 24.0f, ru ? L"Только при открытой карте" : L"Auto-show only on Game Map", st->autoOnGameMap, 7);

                g.DrawString(ru ? L"ПОЗИЦИЯ" : L"ALIGNMENT", -1, &fontLbl, Gdiplus::PointF(14.0f, py + 208.0f), &txtMuted);
                addBtn(14.0f, py + 226.0f, 50.0f, 24.0f, L"X -", false, 8);
                addBtn(70.0f, py + 226.0f, 50.0f, 24.0f, L"X +", false, 9);
                addBtn(126.0f, py + 226.0f, 50.0f, 24.0f, L"Y -", false, 10);
                addBtn(182.0f, py + 226.0f, 50.0f, 24.0f, L"Y +", false, 11);
                addBtn(14.0f, py + 256.0f, 68.0f, 24.0f, ru ? L"Масштаб -" : L"Scale -", false, 12);
                addBtn(88.0f, py + 256.0f, 68.0f, 24.0f, ru ? L"Масштаб +" : L"Scale +", false, 13);
                addBtn(162.0f, py + 256.0f, 70.0f, 24.0f, ru ? L"Сброс" : L"Reset", false, 14);

                g.DrawString(ru ? L"РАЗМЕР МЕТОК" : L"PIN SIZE", -1, &fontLbl, Gdiplus::PointF(14.0f, py + 292.0f), &txtMuted);
                addBtn(14.0f, py + 310.0f, 68.0f, 24.0f, ru ? L"Мелкий" : L"Small", st->pinSize < 0.9, 15);
                addBtn(88.0f, py + 310.0f, 68.0f, 24.0f, ru ? L"Средний" : L"Medium", st->pinSize >= 0.9 && st->pinSize <= 1.15, 16);
                addBtn(162.0f, py + 310.0f, 70.0f, 24.0f, ru ? L"Крупный" : L"Large", st->pinSize > 1.15, 17);
            }

            // Pull tab
            const float tx = c->drawerOpen ? c->panelRect.Width : 0.0f;
            const float ty = c->tabRect.Y;
            const float tw = c->tabRect.Width;
            const float th = c->tabRect.Height;
            auto* tPath = CreateRoundRectPath(tx, ty, tw, th, 8.0f);
            Gdiplus::SolidBrush tBg(Gdiplus::Color(240, 43, 32, 52));
            Gdiplus::Pen tBorder(Gdiplus::Color(220, 255, 121, 174), 1.4f);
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
        tabRect_.X = drawerOpen_ ? panelRect_.Width : 0.0f;
    }

    static int ClassifyCat(const std::string& c) {
        if (c == "standouts") return 1;
        if (c == "unique-weapons") return 2;
        if (c.rfind("cardset:", 0) == 0 || c == "flamingos" || c == "street-art" || c == "doubloons" ||
            c == "meteorites" || c == "kenton" || c == "watches" || c == "style-magazines" ||
            c == "book-swaps" || c == "reading" || c == "underwater" || c == "landmarks" ||
            c == "curiosities" || c == "sculptures" || c == "no-flusher" || c == "billboards" ||
            c == "playlists" || c == "murals" || c == "wyman" || c == "effigies" || c == "treasures" ||
            c == "yellow-loot-boxes" || c == "scoops" || c == "hidden-packages" ||
            c == "clothing-pickups" || c == "bottles") {
            return 0;
        }
        return 3;
    }

    void RefreshPinsSync(unsigned short p) {
        if (!running_.load()) return;
        std::string body = HttpGetLoopback(p, L"/api/overlay/pins");
        if (!running_.load() || body.empty()) return;
        std::vector<PinPoint> parsed;
        size_t pos = body.find("\"pins\"");
        if (pos == std::string::npos) return;
        while ((pos = body.find("{\"x\":", pos)) != std::string::npos) {
            size_t end = body.find('}', pos);
            if (end == std::string::npos) break;
            const std::string obj = body.substr(pos, end - pos + 1);
            PinPoint pt;
            pt.x = static_cast<int>(JsonExtractNumber(obj, "x", 0.0));
            pt.y = static_cast<int>(JsonExtractNumber(obj, "y", 0.0));
            pt.kind = ClassifyCat(JsonExtractString(obj, "c"));
            pt.found = static_cast<int>(JsonExtractNumber(obj, "f", 0.0)) != 0;
            parsed.push_back(pt);
            pos = end + 1;
        }
        if (!running_.load()) return;
        {
            std::lock_guard<std::mutex> lk(mu_);
            pins_ = std::move(parsed);
        }
        if (running_.load() && trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
    }

    void RefreshPinsAsync() {
        const unsigned short p = port_;
        activeWorkers_.fetch_add(1);
        std::thread([this, p]() {
            RefreshPinsSync(p);
            activeWorkers_.fetch_sub(1);
        }).detach();
    }

    void PostConfigAsync(const std::string& json, bool refreshAfter = false) {
        const unsigned short p = port_;
        activeWorkers_.fetch_add(1);
        std::thread([this, p, json, refreshAfter]() {
            HINTERNET sess = WinHttpOpen(L"LootGoblinOverlay/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
            if (sess) {
                HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", p, 0);
                if (conn) {
                    HINTERNET req = WinHttpOpenRequest(conn, L"POST", L"/api/overlay/config", nullptr, nullptr, nullptr, 0);
                    if (req) {
                        wchar_t hdrs[160];
                        swprintf_s(hdrs, L"Content-Type: application/json\r\nOrigin: http://127.0.0.1:%u\r\n", static_cast<unsigned>(p));
                        WinHttpSendRequest(req, hdrs, static_cast<DWORD>(wcslen(hdrs)),
                                           const_cast<char*>(json.data()), static_cast<DWORD>(json.size()),
                                           static_cast<DWORD>(json.size()), 0);
                        WinHttpReceiveResponse(req, nullptr);
                        WinHttpCloseHandle(req);
                    }
                    WinHttpCloseHandle(conn);
                }
                WinHttpCloseHandle(sess);
            }
            if (refreshAfter && running_.load()) {
                RefreshPinsSync(p);
            }
            activeWorkers_.fetch_sub(1);
        }).detach();
    }

    static std::string HttpGetLoopback(unsigned short port, const wchar_t* path) {
        std::string out;
        HINTERNET sess = WinHttpOpen(L"LootGoblinOverlay/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
        if (!sess) return out;
        HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", port, 0);
        if (conn) {
            HINTERNET req = WinHttpOpenRequest(conn, L"GET", path, nullptr, nullptr, nullptr, 0);
            if (req) {
                if (WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
                    WinHttpReceiveResponse(req, nullptr)) {
                    DWORD avail = 0;
                    char buf[8192];
                    while (WinHttpQueryDataAvailable(req, &avail) && avail > 0) {
                        DWORD read = 0;
                        const DWORD toRead = (std::min)(avail, static_cast<DWORD>(sizeof(buf)));
                        if (WinHttpReadData(req, buf, toRead, &read) && read > 0) {
                            out.append(buf, read);
                        } else {
                            break;
                        }
                    }
                }
                WinHttpCloseHandle(req);
            }
            WinHttpCloseHandle(conn);
        }
        WinHttpCloseHandle(sess);
        return out;
    }

    void ApplyNotificationConfigJson(const std::string& json) {
        state_.notifEnabled = JsonExtractBool(json, "enabled", state_.notifEnabled);
        std::string pos = JsonExtractString(json, "position");
        if (!pos.empty()) state_.notifPosition = pos;
        std::string sz = JsonExtractString(json, "size");
        if (!sz.empty()) state_.notifSize = sz;
        state_.notifDurationMs = static_cast<int>(JsonExtractNumber(json, "durationMs", state_.notifDurationMs));
        state_.notifSound = JsonExtractBool(json, "sound", state_.notifSound);
    }

    void ApplyOverlayConfigJson(const std::string& json) {
        std::string pr = JsonExtractString(json, "preset");
        if (!pr.empty() && pr != state_.preset) {
            state_.preset = pr;
            needPinsRefresh_ = true;
        }
        const bool nextHide = JsonExtractBool(json, "hideFound", state_.hideFound);
        if (nextHide != state_.hideFound) {
            state_.hideFound = nextHide;
            needPinsRefresh_ = true;
        }
        state_.showCheckmarks = JsonExtractBool(json, "showCheckmarks", state_.showCheckmarks);
        state_.pinSize = JsonExtractNumber(json, "pinSize", state_.pinSize);
        state_.opacity = JsonExtractNumber(json, "opacity", state_.opacity);
        state_.offsetX = JsonExtractNumber(json, "offsetX", state_.offsetX);
        state_.offsetY = JsonExtractNumber(json, "offsetY", state_.offsetY);
        state_.scale = JsonExtractNumber(json, "scale", state_.scale);
        state_.autoOnGameMap = JsonExtractBool(json, "autoOnGameMap", state_.autoOnGameMap);
        state_.forceShow = JsonExtractBool(json, "forceShow", state_.forceShow);
        std::string lg = JsonExtractString(json, "lang");
        if (lg == "ru" || lg == "en") {
            state_.lang = lg;
            isRu_.store(lg == "ru");
        }
    }

    void HandleSseEvent(const std::string& evName, const std::string& data) {
        bool wake = false;
        bool playBeep = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            if (evName == "init") {
                state_.isNativeMode = (JsonExtractString(data, "mode") == "native");
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", false);
                ApplyOverlayConfigJson(data);
                ApplyNotificationConfigJson(data);
                needPinsRefresh_ = true;
                wake = true;
            } else if (evName == "overlay_mode") {
                state_.isNativeMode = (JsonExtractString(data, "mode") == "native");
                if (state_.isNativeMode) needPinsRefresh_ = true;
                wake = true;
            } else if (evName == "overlay_config") {
                ApplyOverlayConfigJson(data);
                wake = true;
            } else if (evName == "notification_config") {
                ApplyNotificationConfigJson(data);
                wake = true;
            } else if (evName == "map_open") {
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                wake = true;
            } else if (evName == "telemetry") {
                const double x = JsonExtractNumber(data, "x", state_.playerX);
                const double y = JsonExtractNumber(data, "y", state_.playerY);
                state_.playerX = x;
                state_.playerY = y;
                state_.hasPlayer = true;
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                if (state_.isNativeMode && (!state_.autoOnGameMap || state_.gameMapOpen || state_.forceShow)) {
                    wake = true;
                }
            } else if (evName == "progress_update") {
                if (state_.isNativeMode) needPinsRefresh_ = true;
                wake = true;
            } else if (evName == "live_notification") {
                if (state_.notifEnabled || JsonExtractBool(data, "isTest", false)) {
                    ToastItem t;
                    t.complete = (JsonExtractString(data, "kind") == "collection_complete");
                    std::string col = (state_.lang == "ru")
                        ? JsonExtractString(data, "collectionRu")
                        : JsonExtractString(data, "collectionEn");
                    if (col.empty()) col = JsonExtractString(data, "collectionEn");
                    std::string ttl = JsonExtractString(data, "title");
                    t.collection = Utf8ToWide(col.empty() ? (state_.lang == "ru" ? "Коллекция" : "Collection") : col);
                    t.title = Utf8ToWide(t.complete ? (col + " — 100%!") : ttl);
                    t.done = static_cast<int>(JsonExtractNumber(data, "done", 0));
                    t.total = static_cast<int>(JsonExtractNumber(data, "total", 0));
                    t.startedAt = GetTickCount64();
                    toasts_.push_back(std::move(t));
                    playBeep = state_.notifSound;
                    wake = true;
                }
            }
        }
        if (playBeep) {
            PlaySoundW(reinterpret_cast<LPCWSTR>(SND_ALIAS_SYSTEMASTERISK), nullptr, SND_ALIAS_ID | SND_ASYNC);
        }
        if (wake && trayHwnd_) {
            PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
        }
    }

    void SseLoop() {
        while (running_.load()) {
            HINTERNET sess = WinHttpOpen(L"LootGoblinOverlaySSE/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
            if (!sess) {
                Sleep(1500);
                continue;
            }
            HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", port_, 0);
            if (conn) {
                HINTERNET req = WinHttpOpenRequest(conn, L"GET", L"/api/overlay/stream", nullptr, nullptr, nullptr, 0);
                if (req) {
                    {
                        std::lock_guard<std::mutex> slk(sseMu_);
                        if (!running_.load()) {
                            WinHttpCloseHandle(req);
                            WinHttpCloseHandle(conn);
                            WinHttpCloseHandle(sess);
                            return;
                        }
                        sseRequest_ = req;
                    }
                    if (WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
                        WinHttpReceiveResponse(req, nullptr)) {
                        std::string buf;
                        char chunk[4096];
                        DWORD read = 0;
                        while (running_.load() && WinHttpReadData(req, chunk, sizeof(chunk), &read) && read > 0) {
                            buf.append(chunk, read);
                            size_t sep = std::string::npos;
                            while ((sep = buf.find("\n\n")) != std::string::npos) {
                                const std::string frame = buf.substr(0, sep);
                                buf.erase(0, sep + 2);
                                std::string evName;
                                std::string data;
                                size_t lineStart = 0;
                                while (lineStart < frame.size()) {
                                    size_t nl = frame.find('\n', lineStart);
                                    const std::string line = (nl == std::string::npos)
                                        ? frame.substr(lineStart)
                                        : frame.substr(lineStart, nl - lineStart);
                                    if (line.rfind("event:", 0) == 0) {
                                        size_t s = line.find_first_not_of(" \t", 6);
                                        if (s != std::string::npos) evName = line.substr(s);
                                    } else if (line.rfind("data:", 0) == 0) {
                                        size_t s = line.find_first_not_of(" \t", 5);
                                        if (s != std::string::npos) data = line.substr(s);
                                    }
                                    if (nl == std::string::npos) break;
                                    lineStart = nl + 1;
                                }
                                if (!evName.empty() && !data.empty()) {
                                    HandleSseEvent(evName, data);
                                }
                            }
                        }
                    }
                    {
                        std::lock_guard<std::mutex> slk(sseMu_);
                        if (sseRequest_) {
                            WinHttpCloseHandle(sseRequest_);
                            sseRequest_ = nullptr;
                        }
                    }
                }
                WinHttpCloseHandle(conn);
            }
            WinHttpCloseHandle(sess);
            if (running_.load()) Sleep(1500);
        }
    }
};

} // namespace lootgoblin_overlay
