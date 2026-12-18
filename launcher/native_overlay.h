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
    std::string preset = "collectibles";
    int maxBlips = 40;
    int blipsActive = 0;
    double pinSize = 1.0;
    bool autoOnGameMap = true;
    bool forceShow = false;
    std::string lang = "en";

    bool notifEnabled = true;
    std::string notifPosition = "top-right";
    std::string notifSize = "medium";
    int notifDurationMs = 5000;
    bool notifSound = true;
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
        if (drawerHwnd_ && IsWindow(drawerHwnd_)) {
            DestroyWindow(drawerHwnd_);
            drawerHwnd_ = nullptr;
        }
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
    static constexpr wchar_t kDrawerClass[] = L"LootGoblinNativeDrawerWnd";
    static constexpr int kDrawerOriginX = 0;
    static constexpr int kDrawerOriginY = 40;
    static constexpr int kDrawerWinW = 280;
    static constexpr int kDrawerWinH = 404;

    struct ButtonRect {
        Gdiplus::RectF rect;
        int action = 0;
    };

    HINSTANCE hInst_ = nullptr;
    HWND trayHwnd_ = nullptr;
    HWND toastHwnd_ = nullptr;
    HWND drawerHwnd_ = nullptr;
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
    std::deque<ToastItem> toasts_;
    bool drawerOpen_ = false;
    std::vector<ButtonRect> drawerButtons_;
    Gdiplus::RectF tabRect_{0.0f, 80.0f, 26.0f, 76.0f};
    Gdiplus::RectF panelRect_{0.0f, 0.0f, 248.0f, 396.0f};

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
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kDrawerClass,
            L"LootGoblin Native Controls",
            WS_POPUP,
            kDrawerOriginX, kDrawerOriginY, kDrawerWinW, kDrawerWinH,
            nullptr, nullptr, hInst_, this);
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
            RenderDrawerWindow();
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
        {
            std::lock_guard<std::mutex> lk(mu_);
            switch (hitAction) {
                case 1: state_.preset = "flamingos"; break;
                case 2: state_.preset = "weapons"; break;
                case 3: state_.preset = "standouts"; break;
                case 4: state_.preset = "street-art"; break;
                case 5: state_.preset = "collectibles"; break;
                case 6: state_.preset = "watches"; break;
                case 7: state_.preset = "doubloons"; break;
                case 8: state_.preset = "off"; break;
                case 9: state_.maxBlips = 20; break;
                case 10: state_.maxBlips = 35; break;
                case 11: state_.maxBlips = 48; break;
                case 12: state_.pinSize = 0.75; break;
                case 13: state_.pinSize = 1.0; break;
                case 14: state_.pinSize = 1.3; break;
                case 15: state_.autoOnGameMap = !state_.autoOnGameMap; break;
                default: break;
            }
            char buf[256];
            std::snprintf(
                buf, sizeof(buf),
                "{\"preset\":\"%s\",\"maxBlips\":%d,\"pinSize\":%.2f,\"autoOnGameMap\":%s}",
                state_.preset.c_str(),
                state_.maxBlips,
                state_.pinSize,
                state_.autoOnGameMap ? "true" : "false");
            jsonBody = buf;
        }
        PostConfigAsync(jsonBody);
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
        bool hasToasts = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            showDrawer = state_.isNativeMode && (!state_.autoOnGameMap || state_.gameMapOpen || state_.forceShow);
            hasToasts = state_.notifEnabled && !toasts_.empty();
        }
        if (drawerHwnd_ && IsWindow(drawerHwnd_)) {
            if (showDrawer) {
                RenderDrawerWindow();
                ShowWindow(drawerHwnd_, SW_SHOWNOACTIVATE);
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

    void RenderDrawerWindow() {
        if (!drawerHwnd_ || !IsWindow(drawerHwnd_)) return;

        OverlayState st;
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
        }

        drawerButtons_.clear();
        struct DrawerCtx {
            OverlayState* st;
            bool drawerOpen;
            std::vector<ButtonRect>* btns;
            Gdiplus::RectF tabRect;
            Gdiplus::RectF panelRect;
        } ctx{ &st, drawerOpen_, &drawerButtons_, tabRect_, panelRect_ };

        DrawPerPixelWindow(drawerHwnd_, kDrawerOriginX, kDrawerOriginY, kDrawerWinW, kDrawerWinH, &ctx,
                           [](Gdiplus::Graphics& g, int, int, const void* raw) {
            auto* c = const_cast<DrawerCtx*>(static_cast<const DrawerCtx*>(raw));
            const auto* st = c->st;
            const bool ru = (st->lang == "ru");

            Gdiplus::FontFamily ff(L"Segoe UI");
            Gdiplus::Font fontHead(&ff, 13.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
            Gdiplus::Font fontSub(&ff, 11.0f, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
            Gdiplus::Font fontLbl(&ff, 10.5f, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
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

                Gdiplus::SolidBrush txtLight(Gdiplus::Color(255, 242, 245, 255));
                Gdiplus::SolidBrush txtMint(Gdiplus::Color(255, 46, 242, 165));
                Gdiplus::SolidBrush txtMuted(Gdiplus::Color(255, 207, 194, 214));
                g.DrawString(ru ? L"Нативная карта игры" : L"LootGoblin Native Blips", -1, &fontHead,
                             Gdiplus::PointF(14.0f, py + 11.0f), &txtLight);

                const std::wstring statusTxt = (st->preset == "off")
                    ? (ru ? L"Метки в игре скрыты" : L"In-game blips hidden")
                    : ((ru ? L"На карте игры: " : L"In-game blips: ") + std::to_wstring(st->blipsActive));
                g.DrawString(statusTxt.c_str(), -1, &fontSub, Gdiplus::PointF(14.0f, py + 31.0f),
                             st->blipsActive > 0 && st->preset != "off" ? &txtMint : &txtMuted);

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

                g.DrawString(ru ? L"КАТЕГОРИЯ (БЛИЖАЙШИЕ)" : L"IN-GAME CATEGORY", -1, &fontLbl,
                             Gdiplus::PointF(14.0f, py + 54.0f), &txtMuted);
                addBtn(14.0f,  py + 72.0f,  106.0f, 24.0f, ru ? L"Фламинго" : L"Flamingos", st->preset == "flamingos", 1);
                addBtn(126.0f, py + 72.0f,  106.0f, 24.0f, ru ? L"Оружие" : L"Weapons", st->preset == "weapons", 2);
                addBtn(14.0f,  py + 102.0f, 106.0f, 24.0f, ru ? L"Особые авто" : L"Standouts", st->preset == "standouts", 3);
                addBtn(126.0f, py + 102.0f, 106.0f, 24.0f, ru ? L"Граффити" : L"Street Art", st->preset == "street-art", 4);
                addBtn(14.0f,  py + 132.0f, 106.0f, 24.0f, ru ? L"Коллекции" : L"Collectibles", st->preset == "collectibles", 5);
                addBtn(126.0f, py + 132.0f, 106.0f, 24.0f, ru ? L"Часы" : L"Watches", st->preset == "watches", 6);
                addBtn(14.0f,  py + 162.0f, 106.0f, 24.0f, ru ? L"Дублоны" : L"Doubloons", st->preset == "doubloons", 7);
                addBtn(126.0f, py + 162.0f, 106.0f, 24.0f, ru ? L"Скрыть все" : L"Hide Blips", st->preset == "off", 8);

                g.DrawString(ru ? L"ЛИМИТ МЕТОК НА КАРТЕ" : L"MAX NEARBY BLIPS", -1, &fontLbl,
                             Gdiplus::PointF(14.0f, py + 198.0f), &txtMuted);
                addBtn(14.0f,  py + 216.0f, 68.0f, 24.0f, L"20", st->maxBlips <= 25, 9);
                addBtn(88.0f,  py + 216.0f, 68.0f, 24.0f, L"35", st->maxBlips > 25 && st->maxBlips <= 40, 10);
                addBtn(162.0f, py + 216.0f, 70.0f, 24.0f, L"48", st->maxBlips > 40, 11);

                g.DrawString(ru ? L"РАЗМЕР МЕТОК" : L"BLIP SIZE", -1, &fontLbl,
                             Gdiplus::PointF(14.0f, py + 252.0f), &txtMuted);
                addBtn(14.0f,  py + 270.0f, 68.0f, 24.0f, ru ? L"Мелкий" : L"Small", st->pinSize < 0.9, 12);
                addBtn(88.0f,  py + 270.0f, 68.0f, 24.0f, ru ? L"Обычный" : L"Normal", st->pinSize >= 0.9 && st->pinSize <= 1.15, 13);
                addBtn(162.0f, py + 270.0f, 70.0f, 24.0f, ru ? L"Крупный" : L"Large", st->pinSize > 1.15, 14);

                g.DrawString(ru ? L"ШТОРКА НАСТРОЕК" : L"DRAWER", -1, &fontLbl,
                             Gdiplus::PointF(14.0f, py + 306.0f), &txtMuted);
                addBtn(14.0f,  py + 324.0f, 218.0f, 24.0f,
                       ru ? L"Показывать только на карте" : L"Show tab only on Game Map",
                       st->autoOnGameMap, 15);

                g.DrawString(ru ? L"Метки ставятся в самой игре и ездят с картой."
                                : L"Real engine blips lock to 3D map zoom/pan.",
                             -1, &fontSub, Gdiplus::RectF(14.0f, py + 356.0f, 220.0f, 32.0f), nullptr, &txtMuted);
            }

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

    void PostConfigAsync(const std::string& json) {
        const unsigned short p = port_;
        activeWorkers_.fetch_add(1);
        std::thread([this, p, json]() {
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
            activeWorkers_.fetch_sub(1);
        }).detach();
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
        if (!pr.empty()) state_.preset = pr;
        state_.maxBlips = (std::max)(10, (std::min)(48, static_cast<int>(JsonExtractNumber(json, "maxBlips", state_.maxBlips))));
        state_.pinSize = JsonExtractNumber(json, "pinSize", state_.pinSize);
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
                state_.blipsActive = static_cast<int>(JsonExtractNumber(data, "nativeBlipsActive", state_.blipsActive));
                ApplyOverlayConfigJson(data);
                ApplyNotificationConfigJson(data);
                wake = true;
            } else if (evName == "overlay_mode") {
                state_.isNativeMode = (JsonExtractString(data, "mode") == "native");
                wake = true;
            } else if (evName == "overlay_config") {
                ApplyOverlayConfigJson(data);
                wake = true;
            } else if (evName == "overlay_blips_ack") {
                state_.blipsActive = static_cast<int>(JsonExtractNumber(data, "active", state_.blipsActive));
                wake = true;
            } else if (evName == "notification_config") {
                ApplyNotificationConfigJson(data);
                wake = true;
            } else if (evName == "map_open") {
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                wake = true;
            } else if (evName == "telemetry") {
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                if (state_.isNativeMode && (!state_.autoOnGameMap || state_.gameMapOpen || state_.forceShow)) {
                    wake = true;
                }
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
