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

struct OverlayPin {
    std::string id;
    std::string gameHash;
    std::string cat;
    std::string iconKey;
    std::wstring nameW;
    std::wstring catW;
    double wx = 0.0;
    double wy = 0.0;
    bool found = false;
};

inline std::string NormalizePinMatchKey(const std::string& raw) {
    size_t start = 0;
    size_t end = raw.size();
    while (start < end && std::isspace(static_cast<unsigned char>(raw[start]))) ++start;
    while (end > start && std::isspace(static_cast<unsigned char>(raw[end - 1]))) --end;
    std::string out = raw.substr(start, end - start);
    if (out.size() >= 2 && out[0] == '0' && (out[1] == 'x' || out[1] == 'X')) {
        out.erase(0, 2);
    }
    for (char& ch : out) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return out;
}

inline bool PinMatchesKey(const OverlayPin& p, const std::string& normKey) {
    return !normKey.empty() &&
        (NormalizePinMatchKey(p.id) == normKey || (!p.gameHash.empty() && p.gameHash == normKey));
}

struct AtlasSpriteRect {
    float normX = 0.0f;
    float normY = 0.0f;
    float foundX = 0.0f;
    float foundY = 0.0f;
};

struct OverlayState {
    bool isNativeMode = false;
    bool gameMapOpen = false;
    bool shmConnected = false;
    bool shmMapActive = false;
    int shmVisibleCount = 0;
    int foundInFilter = 0;
    int totalInFilter = 0;
    int effectiveSyncMs = 40;
    std::string preset = "collectibles";
    bool hideFound = false;
    bool showCheckmarks = true;
    bool clusterEnabled = true;
    int syncDelayMs = -1;
    bool minimapBlips = false;
    bool syncFilters = false;
    bool lowGpuMode = false;
    std::unordered_set<std::string> activeCategories;
    int maxBlips = 40;
    int blipsActive = 0;
    double pinSize = 1.0;
    bool autoOnGameMap = true;
    bool forceShow = false;
    std::string lang = "en";

    bool hasWaypoint = false;
    double wpX = 0.0;
    double wpY = 0.0;
    std::wstring wpNameW;

    bool notifEnabled = true;
    std::string notifPosition = "top-right";
    std::string notifSize = "medium";
    int notifDurationMs = 5000;
    bool notifSound = true;

    double playerX = 0.0;
    double playerY = 0.0;
    bool hasPlayerPos = false;
};

inline std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return L"";
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

inline std::string WideToUtf8(const std::wstring& w) {
    if (w.empty()) return "";
    const int n = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return "";
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), out.data(), n, nullptr, nullptr);
    return out;
}

inline std::string JsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else if (c == '\r') out += "\\r";
        else if (c == '\t') out += "\\t";
        else if (c >= 0x20) out += static_cast<char>(c);
    }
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

inline std::string ReadJsonStringAt(const std::string& json, size_t& pos) {
    if (pos >= json.size() || json[pos] != '"') return "";
    ++pos;
    std::string out;
    while (pos < json.size()) {
        char c = json[pos++];
        if (c == '"') break;
        if (c == '\\' && pos < json.size()) {
            char esc = json[pos++];
            if (esc == 'n') out += '\n';
            else if (esc == 't') out += ' ';
            else if (esc == 'r') {}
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
            } else {
                out += esc;
            }
        } else {
            out += c;
        }
    }
    return out;
}

inline std::string JsonExtractString(const std::string& json, const char* key, size_t start = 0, size_t endLimit = std::string::npos) {
    const size_t lim = (std::min)(json.size(), endLimit);
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat, start);
    if (pos == std::string::npos || pos >= lim) return "";
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos || pos >= lim) return "";
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos || pos >= lim || json[pos] != '"') return "";
    return ReadJsonStringAt(json, pos);
}

inline bool JsonExtractBool(const std::string& json, const char* key, bool fallback, size_t start = 0, size_t endLimit = std::string::npos) {
    const size_t lim = (std::min)(json.size(), endLimit);
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat, start);
    if (pos == std::string::npos || pos >= lim) return fallback;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos || pos >= lim) return fallback;
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos || pos >= lim) return fallback;
    if (json.compare(pos, 4, "true") == 0) return true;
    if (json.compare(pos, 5, "false") == 0) return false;
    return fallback;
}

inline double JsonExtractNumber(const std::string& json, const char* key, double fallback, size_t start = 0, size_t endLimit = std::string::npos) {
    const size_t lim = (std::min)(json.size(), endLimit);
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat, start);
    if (pos == std::string::npos || pos >= lim) return fallback;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos || pos >= lim) return fallback;
    pos = json.find_first_not_of(" \t\r\n", pos + 1);
    if (pos == std::string::npos || pos >= lim) return fallback;
    char* end = nullptr;
    double v = std::strtod(json.c_str() + pos, &end);
    return (end != json.c_str() + pos) ? v : fallback;
}

inline bool JsonExtractStringArray(const std::string& json, const char* key, std::unordered_set<std::string>& out) {
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return false;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return false;
    pos = json.find('[', pos + 1);
    if (pos == std::string::npos) return false;
    ++pos;
    out.clear();
    while (pos < json.size()) {
        while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == ',' || json[pos] == '\r' || json[pos] == '\n')) ++pos;
        if (pos >= json.size() || json[pos] == ']') break;
        if (json[pos] == '"') {
            std::string val = ReadJsonStringAt(json, pos);
            if (!val.empty()) {
                for (char& ch : val) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
                out.insert(std::move(val));
            }
        } else {
            ++pos;
        }
    }
    return true;
}

inline bool IsCollectibleSubcat(const std::string& c) {
    if (c.rfind("cardset:", 0) == 0) return true;
    static const std::unordered_set<std::string> kCollectibles = {
        "flamingos", "street-art", "doubloons", "meteorites", "kenton",
        "watches", "style-magazines", "book-swaps", "reading", "underwater",
        "landmarks", "curiosities", "sculptures", "no-flusher", "billboards",
        "playlists", "murals", "wyman", "effigies", "treasures",
        "yellow-loot-boxes", "scoops", "hidden-packages", "clothing-pickups",
        "bottles", "new-discoveries", "tattoo-magazines",
    };
    return kCollectibles.find(c) != kCollectibles.end();
}

inline bool IsCore100Subcat(const std::string& c) {
    if (c.rfind("cardset:", 0) == 0) return true;
    static const std::unordered_set<std::string> kCore100 = {
        "standouts", "unique-weapons", "flamingos", "watches", "kenton", "treasures",
        "underwater", "landmarks", "sculptures", "curiosities", "billboards",
        "no-flusher", "book-swaps", "reading", "playlists", "style-magazines",
        "wyman", "stunt-jumps", "under-bridges", "knife-flights", "operations",
        "side-missions",
    };
    return kCore100.find(c) != kCore100.end();
}

inline bool MatchesOverlayFilters(const OverlayPin& pin, const OverlayState& st) {
    if (st.preset == "off") return false;
    if (st.hideFound && pin.found) return false;
    if (st.syncFilters) {
        if (st.activeCategories.find(pin.cat) != st.activeCategories.end()) return true;
        if (pin.cat.rfind("cardset:", 0) == 0 && st.activeCategories.find("cards") != st.activeCategories.end()) return true;
        if (pin.cat == "treasures" && st.activeCategories.find("kenton") != st.activeCategories.end()) return true;
        return false;
    }
    if (st.preset == "all") return true;
    if (st.preset == "100only") return IsCore100Subcat(pin.cat);
    if (st.preset == "standouts") return pin.cat == "standouts";
    if (st.preset == "weapons") return pin.cat == "unique-weapons";
    if (st.preset == "flamingos" || st.preset == "street-art" || st.preset == "watches" ||
        st.preset == "doubloons" || st.preset == "meteorites" || st.preset == "yellow-loot-boxes") {
        return pin.cat == st.preset;
    }
    if (st.preset == "collectibles") return IsCollectibleSubcat(pin.cat);
    return true;
}

inline void ParsePinsJson(const std::string& json, std::vector<OverlayPin>& out) {
    out.clear();
    const size_t keyPos = json.find("\"pins\"");
    if (keyPos == std::string::npos) return;
    size_t pos = json.find('[', keyPos + 6);
    if (pos == std::string::npos) return;
    ++pos;
    out.reserve(10000);

    const size_t n = json.size();
    while (pos < n) {
        while (pos < n && json[pos] != '{' && json[pos] != ']') ++pos;
        if (pos >= n || json[pos] == ']') break;
        const size_t objStart = pos;
        bool inStr = false;
        ++pos;
        while (pos < n) {
            char ch = json[pos];
            if (inStr) {
                if (ch == '\\') {
                    pos += 2;
                    continue;
                }
                if (ch == '"') inStr = false;
            } else {
                if (ch == '"') inStr = true;
                else if (ch == '}') {
                    ++pos;
                    break;
                }
            }
            ++pos;
        }
        const size_t objEnd = pos;
        OverlayPin pin;
        pin.id = JsonExtractString(json, "id", objStart, objEnd);
        if (pin.id.empty()) continue;
        pin.gameHash = NormalizePinMatchKey(JsonExtractString(json, "gameHash", objStart, objEnd));
        std::string nm = JsonExtractString(json, "name", objStart, objEnd);
        pin.cat = JsonExtractString(json, "c", objStart, objEnd);
        for (char& ch : pin.cat) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        pin.iconKey = JsonExtractString(json, "ic", objStart, objEnd);
        if (pin.iconKey.empty()) pin.iconKey = "landmark";
        pin.wx = JsonExtractNumber(json, "wx", 0.0, objStart, objEnd);
        pin.wy = JsonExtractNumber(json, "wy", 0.0, objStart, objEnd);
        pin.found = (JsonExtractNumber(json, "f", 0.0, objStart, objEnd) >= 0.5);
        pin.nameW = Utf8ToWide(nm.empty() ? pin.id : nm);
        pin.catW = Utf8ToWide(pin.cat);
        out.push_back(std::move(pin));
    }
}

inline bool LoadAtlasMetaFile(const std::wstring& jsonPath, float& outCellSize, std::unordered_map<std::string, AtlasSpriteRect>& outIcons) {
    outIcons.clear();
    HANDLE hFile = CreateFileW(jsonPath.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return false;
    DWORD sz = GetFileSize(hFile, nullptr);
    std::string text;
    if (sz > 0 && sz < 4 * 1024 * 1024) {
        text.resize(sz);
        DWORD read = 0;
        if (!ReadFile(hFile, text.data(), sz, &read, nullptr)) text.clear();
        else text.resize(read);
    }
    CloseHandle(hFile);
    if (text.empty()) return false;

    outCellSize = static_cast<float>(JsonExtractNumber(text, "cellSize", 56.0));
    if (outCellSize < 16.0f || outCellSize > 256.0f) outCellSize = 56.0f;

    const size_t iconsPos = text.find("\"icons\"");
    if (iconsPos == std::string::npos) return false;
    size_t pos = text.find('{', iconsPos + 7);
    if (pos == std::string::npos) return false;
    ++pos;

    while (pos < text.size()) {
        while (pos < text.size() && text[pos] != '"' && text[pos] != '}') ++pos;
        if (pos >= text.size() || text[pos] == '}') break;
        std::string iconName = ReadJsonStringAt(text, pos);
        const size_t objStart = text.find('{', pos);
        if (objStart == std::string::npos) break;
        int depth = 0;
        size_t p = objStart;
        bool inStr = false;
        while (p < text.size()) {
            char ch = text[p];
            if (inStr) {
                if (ch == '\\') { p += 2; continue; }
                if (ch == '"') inStr = false;
            } else {
                if (ch == '"') inStr = true;
                else if (ch == '{') ++depth;
                else if (ch == '}' && --depth == 0) { ++p; break; }
            }
            ++p;
        }
        auto extractPair = [&](const char* field, float& xOut, float& yOut) -> bool {
            const size_t fp = text.find(std::string("\"") + field + "\"", objStart);
            if (fp == std::string::npos || fp >= p) return false;
            const size_t lb = text.find('[', fp);
            if (lb == std::string::npos || lb >= p) return false;
            char* end1 = nullptr;
            const float x = std::strtof(text.c_str() + lb + 1, &end1);
            if (!end1 || end1 == text.c_str() + lb + 1) return false;
            while (*end1 == ' ' || *end1 == ',' || *end1 == '\t') ++end1;
            char* end2 = nullptr;
            const float y = std::strtof(end1, &end2);
            if (!end2 || end2 == end1) return false;
            xOut = x;
            yOut = y;
            return true;
        };
        AtlasSpriteRect rect{};
        if (!iconName.empty() && extractPair("normal", rect.normX, rect.normY) && extractPair("found", rect.foundX, rect.foundY)) {
            outIcons[iconName] = rect;
        }
        pos = p;
    }
    return !outIcons.empty();
}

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
    static constexpr wchar_t kMapClass[] = L"LootGoblinNative3DMapWnd";
    static constexpr float kBaseDrawerWinW = 296.0f;
    static constexpr float kBaseDrawerWinH = 544.0f;
    static constexpr float kBasePanelW = 264.0f;
    static constexpr float kBasePanelH = 536.0f;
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
    std::atomic<bool> pinsFetchQueued_{false};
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
    std::vector<ButtonRect> drawerButtons_;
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
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            kDrawerClass,
            L"LootGoblin Native Controls",
            WS_POPUP,
            0, 44, static_cast<int>(kBaseDrawerWinW), static_cast<int>(kBaseDrawerWinH),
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
            RenderDrawerWindow();
            if (!nowOpen && gameHwnd && IsWindow(gameHwnd) && GetForegroundWindow() != gameHwnd) {
                SetForegroundWindow(gameHwnd);
            }
            return;
        }
        if (!hitAction) return;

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
                default: break;
            }
            char buf[448];
            std::snprintf(
                buf, sizeof(buf),
                "{\"preset\":\"%s\",\"hideFound\":%s,\"showCheckmarks\":%s,\"clusterEnabled\":%s,"
                "\"minimapBlips\":%s,\"syncFilters\":%s,\"pinSize\":%.2f,\"syncDelayMs\":%d,"
                "\"autoOnGameMap\":%s,\"lowGpuMode\":%s}",
                state_.preset.c_str(),
                state_.hideFound ? "true" : "false",
                state_.showCheckmarks ? "true" : "false",
                state_.clusterEnabled ? "true" : "false",
                state_.minimapBlips ? "true" : "false",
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
        bool hasToasts = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            const bool mapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
            showDrawer = state_.isNativeMode && (!state_.autoOnGameMap || mapShowing || state_.forceShow);
            hasToasts = state_.notifEnabled && !toasts_.empty();
        }
        if (drawerHwnd_ && IsWindow(drawerHwnd_)) {
            if (showDrawer) {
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
                if (list.size() >= 3) break;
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
        std::vector<ButtonRect> newBtns;
        Gdiplus::RectF newPanel(0.0f, 0.0f, kBasePanelW * s, kBasePanelH * s);
        Gdiplus::RectF newTab(0.0f, 0.0f, kBaseTabW * s, kBaseTabH * s);
        {
            std::lock_guard<std::mutex> lk(mu_);
            st = state_;
            openCopy = drawerOpen_;
        }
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
            float s;
            std::vector<ButtonRect>* btns;
            Gdiplus::RectF tabRect;
            Gdiplus::RectF panelRect;
        } ctx{ &st, openCopy, s, &newBtns, newTab, newPanel };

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
                g.DrawString(ru ? L"Нативная 3D-карта [N]" : L"Native 3D Map Overlay [N]", -1, &fontHead,
                             Gdiplus::PointF(12.0f * s, py + 10.0f * s), &txtLight);

                wchar_t stBuf[128]{};
                if (st->preset == "off") {
                    std::swprintf(stBuf, 128, L"%ls", ru ? L"Слой скрыт" : L"Overlay hidden");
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
                    fmt.SetAlignment(Gdiplus::StringAlignmentCenter);
                    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                    g.DrawString(label, -1, &fontBtn, r, &fmt, &bTxt);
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

                g.DrawString(ru ? L"СИНХРОНИЗАЦИЯ КАМЕРЫ [ / ]" : L"CAMERA SYNC DELAY [ / ]", -1, &fontLbl,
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

                g.DrawString(ru ? L"[F7] GPS-маршрут  •  [F8] Найдено  •  [N] Меню"
                                : L"[F7] Set GPS  •  [F8] Toggle Found  •  [N] Drawer",
                             -1, &fontSub, Gdiplus::RectF(12.0f * s, py + 470.0f * s, 240.0f * s, 48.0f * s), nullptr, &txtMuted);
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

    void PostHttpJsonAsync(const wchar_t* pathW, const std::string& json) {
        const unsigned short p = port_;
        const std::wstring endpoint = pathW;
        activeWorkers_.fetch_add(1);
        std::thread([this, p, endpoint, json]() {
            HINTERNET sess = WinHttpOpen(L"LootGoblinOverlay/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
            if (sess) {
                HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", p, 0);
                if (conn) {
                    HINTERNET req = WinHttpOpenRequest(conn, L"POST", endpoint.c_str(), nullptr, nullptr, nullptr, 0);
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

    void FetchPinsAsync() {
        if (pinsFetchQueued_.exchange(true)) return;
        const unsigned short p = port_;
        activeWorkers_.fetch_add(1);
        std::thread([this, p]() {
            std::string body;
            HINTERNET sess = WinHttpOpen(L"LootGoblinPins/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
            if (sess) {
                HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", p, 0);
                if (conn) {
                    HINTERNET req = WinHttpOpenRequest(conn, L"GET", L"/api/overlay/pins?full=1", nullptr, nullptr, nullptr, 0);
                    if (req) {
                        if (WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
                            WinHttpReceiveResponse(req, nullptr)) {
                            char chunk[16384];
                            DWORD avail = 0;
                            while (running_.load() && WinHttpQueryDataAvailable(req, &avail) && avail > 0) {
                                DWORD toRead = (avail > sizeof(chunk)) ? static_cast<DWORD>(sizeof(chunk)) : avail;
                                DWORD read = 0;
                                if (!WinHttpReadData(req, chunk, toRead, &read) || read == 0) break;
                                body.append(chunk, read);
                            }
                        }
                        WinHttpCloseHandle(req);
                    }
                    WinHttpCloseHandle(conn);
                }
                WinHttpCloseHandle(sess);
            }
            if (!body.empty() && running_.load()) {
                std::vector<OverlayPin> parsed;
                ParsePinsJson(body, parsed);
                if (!parsed.empty()) {
                    auto nextSnap = std::make_shared<const std::vector<OverlayPin>>(std::move(parsed));
                    std::lock_guard<std::mutex> lk(mu_);
                    pinsSnapshot_ = std::move(nextSnap);
                }
            }
            pinsFetchQueued_.store(false);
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
        state_.hideFound = JsonExtractBool(json, "hideFound", state_.hideFound);
        state_.showCheckmarks = JsonExtractBool(json, "showCheckmarks", state_.showCheckmarks);
        state_.clusterEnabled = JsonExtractBool(json, "clusterEnabled", state_.clusterEnabled);
        state_.minimapBlips = JsonExtractBool(json, "minimapBlips", state_.minimapBlips);
        state_.syncFilters = JsonExtractBool(json, "syncFilters", state_.syncFilters);
        if (json.find("\"activeCategories\"") != std::string::npos) {
            std::unordered_set<std::string> cats;
            if (JsonExtractStringArray(json, "activeCategories", cats)) {
                state_.activeCategories = std::move(cats);
            }
        }
        if (json.find("\"syncDelayMs\"") != std::string::npos) {
            const int d = static_cast<int>(JsonExtractNumber(json, "syncDelayMs", state_.syncDelayMs));
            state_.syncDelayMs = (d < 0) ? -1 : lootgoblin_map::clamp_val(d, 0, 150);
        }
        state_.maxBlips = lootgoblin_map::clamp_val(static_cast<int>(JsonExtractNumber(json, "maxBlips", state_.maxBlips)), 10, 120);
        state_.pinSize = JsonExtractNumber(json, "pinSize", state_.pinSize);
        state_.autoOnGameMap = JsonExtractBool(json, "autoOnGameMap", state_.autoOnGameMap);
        state_.forceShow = JsonExtractBool(json, "forceShow", state_.forceShow);
        state_.lowGpuMode = JsonExtractBool(json, "lowGpuMode", state_.lowGpuMode);
        std::string lg = JsonExtractString(json, "lang");
        if (lg == "ru" || lg == "en") {
            state_.lang = lg;
            isRu_.store(lg == "ru");
        }
    }

    void ApplyWaypointJson(const std::string& json) {
        const size_t keyPos = json.find("\"waypoint\"");
        if (keyPos == std::string::npos) return;
        size_t pos = json.find(':', keyPos + 10);
        if (pos == std::string::npos) return;
        pos = json.find_first_not_of(" \t\r\n", pos + 1);
        if (pos == std::string::npos) return;
        if (json.compare(pos, 4, "null") == 0) {
            state_.hasWaypoint = false;
            state_.wpNameW.clear();
            return;
        }
        if (json[pos] != '{') return;
        const size_t objStart = pos;
        bool inStr = false;
        ++pos;
        while (pos < json.size()) {
            char c = json[pos];
            if (inStr) {
                if (c == '\\') { pos += 2; continue; }
                if (c == '"') inStr = false;
            } else {
                if (c == '"') inStr = true;
                else if (c == '}') { ++pos; break; }
            }
            ++pos;
        }
        const size_t objEnd = pos;
        double wx = JsonExtractNumber(json, "wx", NAN, objStart, objEnd);
        double wy = JsonExtractNumber(json, "wy", NAN, objStart, objEnd);
        if (!std::isfinite(wx) || !std::isfinite(wy)) {
            wx = JsonExtractNumber(json, "x", NAN, objStart, objEnd);
            wy = JsonExtractNumber(json, "y", NAN, objStart, objEnd);
        }
        if (!std::isfinite(wx) || !std::isfinite(wy)) {
            state_.hasWaypoint = false;
            return;
        }
        state_.hasWaypoint = true;
        state_.wpX = wx;
        state_.wpY = wy;
        std::string nm = JsonExtractString(json, "name", objStart, objEnd);
        state_.wpNameW = Utf8ToWide(nm);
    }

    bool ApplyPinsDeltaJson(const std::string& json) {
        if (!pinsSnapshot_) return false;
        const size_t keyPos = json.find("\"items\"");
        if (keyPos == std::string::npos) return false;
        size_t pos = json.find('[', keyPos + 7);
        if (pos == std::string::npos) return false;
        ++pos;

        std::vector<std::pair<std::string, bool>> updates;
        while (pos < json.size()) {
            while (pos < json.size() && json[pos] != '{' && json[pos] != ']') ++pos;
            if (pos >= json.size() || json[pos] == ']') break;
            const size_t objStart = pos;
            bool inStr = false;
            ++pos;
            while (pos < json.size()) {
                char c = json[pos];
                if (inStr) {
                    if (c == '\\') { pos += 2; continue; }
                    if (c == '"') inStr = false;
                } else {
                    if (c == '"') inStr = true;
                    else if (c == '}') { ++pos; break; }
                }
                ++pos;
            }
            std::string pid = JsonExtractString(json, "id", objStart, pos);
            if (!pid.empty()) {
                const bool found = JsonExtractBool(json, "found", true, objStart, pos);
                updates.emplace_back(std::move(pid), found);
            }
        }
        if (updates.empty()) return false;

        auto copy = std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
        bool changed = false;
        for (const auto& upd : updates) {
            const std::string normUpd = NormalizePinMatchKey(upd.first);
            for (auto& p : *copy) {
                if (PinMatchesKey(p, normUpd) && p.found != upd.second) {
                    p.found = upd.second;
                    changed = true;
                }
            }
        }
        if (changed) {
            pinsSnapshot_ = std::move(copy);
        }
        return changed;
    }

    void HandleSseEvent(const std::string& evName, const std::string& data) {
        bool wake = false;
        bool playBeep = false;
        bool needPinsRefresh = false;
        {
            std::lock_guard<std::mutex> lk(mu_);
            const bool prevMapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
            const bool prevDrawer = state_.isNativeMode && (!state_.autoOnGameMap || prevMapShowing || state_.forceShow);

            if (evName == "init") {
                state_.isNativeMode = (JsonExtractString(data, "mode") == "native");
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", false);
                state_.blipsActive = static_cast<int>(JsonExtractNumber(data, "nativeBlipsActive", state_.blipsActive));
                ApplyOverlayConfigJson(data);
                ApplyNotificationConfigJson(data);
                ApplyWaypointJson(data);
                needPinsRefresh = true;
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
            } else if (evName == "waypoint_updated") {
                ApplyWaypointJson(data);
            } else if (evName == "overlay_pins_delta") {
                if (ApplyPinsDeltaJson(data)) wake = true;
            } else if (evName == "notification_config") {
                ApplyNotificationConfigJson(data);
                wake = true;
            } else if (evName == "progress_update" || evName == "overlay_pins_refresh") {
                needPinsRefresh = true;
            } else if (evName == "overlay_manual_toggle") {
                const std::string normTid = NormalizePinMatchKey(JsonExtractString(data, "id"));
                const bool found = JsonExtractBool(data, "found", false);
                if (!normTid.empty() && pinsSnapshot_) {
                    auto copy = std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
                    bool changed = false;
                    for (auto& p : *copy) {
                        if (PinMatchesKey(p, normTid) && p.found != found) {
                            p.found = found;
                            changed = true;
                        }
                    }
                    if (changed) {
                        pinsSnapshot_ = std::move(copy);
                    }
                }
            } else if (evName == "map_open") {
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                const bool nextMapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
                const bool nextDrawer = state_.isNativeMode && (!state_.autoOnGameMap || nextMapShowing || state_.forceShow);
                if (nextDrawer != prevDrawer) wake = true;
            } else if (evName == "telemetry") {
                state_.gameMapOpen = JsonExtractBool(data, "mapOpen", state_.gameMapOpen);
                if (data.find("\"x\"") != std::string::npos && data.find("\"y\"") != std::string::npos) {
                    state_.playerX = JsonExtractNumber(data, "x", state_.playerX);
                    state_.playerY = JsonExtractNumber(data, "y", state_.playerY);
                    state_.hasPlayerPos = true;
                }
                const bool nextMapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
                const bool nextDrawer = state_.isNativeMode && (!state_.autoOnGameMap || nextMapShowing || state_.forceShow);
                if (nextDrawer != prevDrawer) wake = true;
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
        if (needPinsRefresh) {
            FetchPinsAsync();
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
        int count = 0;
        CachedPin first{};
        const std::wstring* catPtr[3] = { nullptr, nullptr, nullptr };
        int catCnt[3] = { 0, 0, 0 };
        int uniqueCats = 0;

        void add(const CachedPin& cp) noexcept {
            if (count == 0) first = cp;
            sumWx += cp.pin->wx;
            sumWy += cp.pin->wy;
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

    static std::wstring FormatClusterSummary(const DrawClusterItem& cl) {
        std::wstring out;
        for (int i = 0; i < 3 && cl.catPtr[i] != nullptr; ++i) {
            if (!out.empty()) out += L", ";
            out += *cl.catPtr[i] + L" (" + std::to_wstring(cl.catCnt[i]) + L")";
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

        auto pumpMapMessages = [&]() {
            MSG msg{};
            while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        };
        auto waitMapSlice = [&](DWORD ms) {
            pumpMapMessages();
            if (!running_.load()) return;
            MsgWaitForMultipleObjectsEx(0, nullptr, ms, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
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

        const std::vector<OverlayPin>* cachedPinsPtr = nullptr;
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
        lootgoblin_map::Mat4Col lastDrawnComposite{};
        float lastDrawnZPlane = 0.0f;
        int lastDrawCw = 0;
        int lastDrawCh = 0;
        float lastDrawDpi = 0.0f;
        const OverlayPin* lastHoveredPin = nullptr;
        int lastHoveredClusterIdx = -1;
        int lastClusterCount = 0;
        float lastHoveredClusterSx = 0.0f;
        float lastHoveredClusterSy = 0.0f;
        const std::vector<OverlayPin>* lastDrawnPinsPtr = nullptr;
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
        std::wstring lastDrawnWpName;

        POINT prevMouseScreen{-1, -1};
        ULONGLONG lastMouseMoveMs = 0;
        bool prevKeyN = false;
        bool prevKeyF7 = false;
        bool prevKeyF8 = false;
        bool prevKeyLB = false;
        bool prevKeyRB = false;

        auto releaseGraphics = [&]() {
            targetBmp.Reset();
            atlasBmp.Reset();
            brFill.Reset();
            brStroke.Reset();
            brText.Reset();
            brMuted.Reset();
            brMint.Reset();
            brPink.Reset();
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
            }
            return true;
        };

        auto hideMapWindow = [&]() {
            hasPresented = false;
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
                st = state_;
                framePins = pinsSnapshot_;
                drawerOpenSnapshot = drawerOpen_;
            }

            if (!st.isNativeMode) {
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
                if (st.shmConnected) {
                    std::lock_guard<std::mutex> lk(mu_);
                    state_.shmConnected = false;
                }
                hideMapWindow();
                waitMapSlice(50);
                continue;
            }

            lootgoblin_map::NativeMapSnapshot rawSnap{};
            uint32_t gamePid = 0;
            uint64_t gameHwndU64 = 0;
            uint64_t shmTsUs = 0;
            const bool readOk = lootgoblin_map::read_shared_map_cam(shmPtr, rawSnap, gamePid, gameHwndU64, shmTsUs);
            HWND gameHwnd = reinterpret_cast<HWND>(gameHwndU64);

            const bool gameAlive = readOk && rawSnap.supportedBuild && gameHwnd && IsWindow(gameHwnd) &&
                                   IsWindowVisible(gameHwnd) && !IsIconic(gameHwnd);
            {
                const bool shmConnNow = readOk && rawSnap.supportedBuild;
                if (st.shmConnected != shmConnNow) {
                    std::lock_guard<std::mutex> lk(mu_);
                    state_.shmConnected = shmConnNow;
                }
            }
            const HWND fg = GetForegroundWindow();
            const bool gameInForeground = gameAlive && (fg == gameHwnd || fg == drawerHwnd_);
            const bool mapShouldShow = gameInForeground && rawSnap.mapMgrOpen;

            if (!mapShouldShow) {
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }

            RECT crc{};
            POINT tl{0, 0};
            if (!GetClientRect(gameHwnd, &crc) || !ClientToScreen(gameHwnd, &tl)) {
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }
            const int cw = crc.right - crc.left;
            const int ch = crc.bottom - crc.top;
            if (cw < 320 || ch < 200) {
                hideMapWindow();
                waitMapSlice(30);
                continue;
            }

            const double nowSec = std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
            lootgoblin_map::NativeMapSnapshot snap{};
            if (!rawSnap.active) {
                if (!syncBuf.holdLast(nowSec, st.effectiveSyncMs, snap)) {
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
                hideMapWindow();
                waitMapSlice(16);
                continue;
            }

            projExtent.apply(snap, cw, ch);

            const bool usingDcomp = ensureGraphics(cw, ch);
            const bool usingFallback = !usingDcomp && ensureFallbackWindow(cw, ch);
            if (!usingDcomp && !usingFallback) {
                hideMapWindow();
                waitMapSlice(50);
                continue;
            }

            if (!mapHwndVisible || tl.x != lastWinX || tl.y != lastWinY || cw != lastWinW || ch != lastWinH) {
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
            if (framePins.get() != cachedPinsPtr ||
                cachedPreset != st.preset ||
                cachedHideFound != st.hideFound ||
                cachedSyncFilters != st.syncFilters ||
                (st.syncFilters && cachedActiveCats != st.activeCategories)) {
                cachedPinsPtr = framePins.get();
                cachedPreset = st.preset;
                cachedHideFound = st.hideFound;
                cachedSyncFilters = st.syncFilters;
                cachedActiveCats = st.syncFilters ? st.activeCategories : std::unordered_set<std::string>{};
                cachedPins.clear();
                cachedFoundInFilter = 0;
                cachedTotalInFilter = 0;
                if (framePins) {
                    cachedPins.reserve(framePins->size());
                    OverlayState catOnlySt = st;
                    catOnlySt.hideFound = false;
                    for (const auto& p : *framePins) {
                        if (!MatchesOverlayFilters(p, catOnlySt)) continue;
                        ++cachedTotalInFilter;
                        if (p.found) ++cachedFoundInFilter;
                        if (st.hideFound && p.found) continue;
                        const AtlasSpriteRect* spr = fallbackSprite;
                        if (auto it = atlasIcons.find(p.iconKey); it != atlasIcons.end()) {
                            spr = &it->second;
                        }
                        cachedPins.push_back({ &p, spr });
                    }
                }
            }

            double minWx = -100000.0, minWy = -100000.0, maxWx = 100000.0, maxWy = 100000.0;
            const bool hasBounds = snap.visibleWorldRect(viewW, viewH, 260.0f * dpiScale, minWx, minWy, maxWx, maxWy);

            expandedPins.clear();
            screenProjected.clear();
            expandedPins.reserve(512);
            screenProjected.reserve(256);

            size_t onScreenCount = 0;
            for (const auto& cp : cachedPins) {
                const auto* p = cp.pin;
                if (hasBounds && (p->wx < minWx || p->wx > maxWx || p->wy < minWy || p->wy > maxWy)) continue;
                expandedPins.push_back(cp);
                float sx = 0.0f, sy = 0.0f;
                if (snap.projectWorldToDip(p->wx, p->wy, viewW, viewH, sx, sy) &&
                    sx >= -48.0f && sx <= viewW + 48.0f && sy >= -48.0f && sy <= viewH + 48.0f) {
                    ++onScreenCount;
                    screenProjected.push_back({ p, cp.sprite, sx, sy });
                }
            }

            std::vector<ProjectedPin> drawSingles;
            std::vector<DrawClusterItem> drawClusters;
            const double metersPerPx = lootgoblin_map::compute_world_meters_per_px(snap, viewW, viewH);
            double cellMeters = 0.0;
            const bool doCluster = worldClusterGrid.update(
                metersPerPx, dpiScale, cachedPins.size(), onScreenCount,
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
                        if (snap.projectWorldToDip(item.pin->wx, item.pin->wy, viewW, viewH, sx, sy) &&
                            sx >= -48.0f && sx <= viewW + 48.0f && sy >= -48.0f && sy <= viewH + 48.0f) {
                            drawSingles.push_back({ item.pin, item.sprite, sx, sy });
                        }
                    } else if (b.count > 1) {
                        const double inv = 1.0 / static_cast<double>(b.count);
                        float sx = 0.0f, sy = 0.0f;
                        if (snap.projectWorldToDip(b.sumWx * inv, b.sumWy * inv, viewW, viewH, sx, sy) &&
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
            float curX = snap.cursorX * (viewW / (std::max)(1.0f, snap.vpW));
            float curY = snap.cursorY * (viewH / (std::max)(1.0f, snap.vpH));
            if (fg == gameHwnd && (nowMs - lastMouseMoveMs) < 3500ULL) {
                POINT clPt = mousePt;
                if (ScreenToClient(gameHwnd, &clPt) && clPt.x >= 0 && clPt.x <= cw && clPt.y >= 0 && clPt.y <= ch) {
                    curX = static_cast<float>(clPt.x);
                    curY = static_cast<float>(clPt.y);
                }
            }

            // Find hovered singleton pin OR hovered cluster under cursor
            const ProjectedPin* hovered = nullptr;
            float bestDist = 22.0f * dpiScale * static_cast<float>(st.pinSize);
            for (const auto& sp : drawSingles) {
                const float d = std::hypot(sp.sx - curX, sp.sy - curY);
                if (d < bestDist) {
                    bestDist = d;
                    hovered = &sp;
                }
            }
            const float clR = 14.0f * dpiScale * lootgoblin_map::clamp_val(static_cast<float>(st.pinSize), 0.85f, 1.25f);
            int hoveredClusterIdx = -1;
            if (!hovered) {
                float bestClDist = clR + 6.0f * dpiScale;
                for (size_t i = 0; i < drawClusters.size(); ++i) {
                    const float d = std::hypot(drawClusters[i].sx - curX, drawClusters[i].sy - curY);
                    if (d < bestClDist) {
                        bestClDist = d;
                        hoveredClusterIdx = static_cast<int>(i);
                    }
                }
            }

            // Edge-triggered hotkeys ONLY when game has focus and Pause Map is active
            if (fg == gameHwnd) {
                const bool kN  = (GetAsyncKeyState(0x4E) & 0x8000) != 0;  // 'N'
                const bool kF7 = (GetAsyncKeyState(VK_F7) & 0x8000) != 0;
                const bool kF8 = (GetAsyncKeyState(VK_F8) & 0x8000) != 0;
                const bool kLB = (GetAsyncKeyState(VK_OEM_4) & 0x8000) != 0;  // '['
                const bool kRB = (GetAsyncKeyState(VK_OEM_6) & 0x8000) != 0;  // ']'

                if (kN && !prevKeyN) {
                    {
                        std::lock_guard<std::mutex> lk(mu_);
                        drawerOpen_ = !drawerOpen_;
                    }
                    if (trayHwnd_) PostMessageW(trayHwnd_, WM_OVERLAY_WAKE, 0, 0);
                }
                if (kF7 && !prevKeyF7 && hovered && hovered->pin) {
                    const std::string lbl = JsonEscape(WideToUtf8(hovered->pin->nameW));
                    char wpJson[512];
                    std::snprintf(wpJson, sizeof(wpJson),
                        "{\"x\":%.2f,\"y\":%.2f,\"z\":20,\"name\":\"%s\"}",
                        hovered->pin->wx, hovered->pin->wy, lbl.c_str());
                    PostHttpJsonAsync(L"/api/game/waypoint", wpJson);
                }
                if (kF8 && !prevKeyF8 && hovered && hovered->pin) {
                    const bool nextFound = !hovered->pin->found;
                    const std::string pid = hovered->pin->id;
                    {
                        std::lock_guard<std::mutex> lk(mu_);
                        if (pinsSnapshot_) {
                            auto copy = std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
                            for (auto& p : *copy) {
                                if (p.id == pid) p.found = nextFound;
                            }
                            pinsSnapshot_ = std::move(copy);
                        }
                    }
                    char tJson[384];
                    std::snprintf(tJson, sizeof(tJson),
                        "{\"id\":\"%s\",\"found\":%s}",
                        JsonEscape(pid).c_str(), nextFound ? "true" : "false");
                    PostHttpJsonAsync(L"/api/overlay/pin-toggle", tJson);
                }
                if ((kLB && !prevKeyLB) || (kRB && !prevKeyRB)) {
                    const int delta = (kLB && !prevKeyLB) ? -5 : 5;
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
                prevKeyN = kN;
                prevKeyF7 = kF7;
                prevKeyF8 = kF8;
                prevKeyLB = kLB;
                prevKeyRB = kRB;
            } else {
                prevKeyN = prevKeyF7 = prevKeyF8 = prevKeyLB = prevKeyRB = false;
            }

            // Wake drawer once when map opens, OR at most 3x/sec when open drawer needs live count
            bool wakeDrawer = false;
            const int newCnt = static_cast<int>(onScreenCount);
            if (!prevMapActive || lastGameHwnd_ != gameHwnd ||
                (drawerOpenSnapshot && (nowMs - lastDrawerWakeMs) >= 300ULL &&
                 (newCnt != prevVisibleCount || cachedFoundInFilter != st.foundInFilter || cachedTotalInFilter != st.totalInFilter))) {
                wakeDrawer = true;
                lastDrawerWakeMs = nowMs;
            }
            prevVisibleCount = newCnt;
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

            const bool frameDirty = !hasPresented ||
                !lastDrawnComposite.equals(snap.fullComposite) ||
                lastDrawnZPlane != snap.zPlane ||
                lastDrawCw != cw || lastDrawCh != ch ||
                std::fabs(lastDrawDpi - dpiScale) > 1e-4f ||
                lastHoveredPin != hoveredPinPtr ||
                lastHoveredClusterIdx != hoveredClusterIdx ||
                lastClusterCount != hClCnt ||
                std::fabs(lastHoveredClusterSx - hClSx) > 0.5f ||
                std::fabs(lastHoveredClusterSy - hClSy) > 0.5f ||
                lastDrawnPinsPtr != framePins.get() ||
                lastDrawnPreset != st.preset ||
                lastDrawnHideFound != st.hideFound ||
                lastDrawnCheckmarks != st.showCheckmarks ||
                lastDrawnClusterEn != st.clusterEnabled ||
                lastDrawnSyncFilters != st.syncFilters ||
                (st.syncFilters && lastDrawnActiveCats != st.activeCategories) ||
                std::fabs(lastDrawnPinSize - st.pinSize) > 1e-3 ||
                lastDrawnLang != st.lang ||
                lastDrawnHasWp != st.hasWaypoint ||
                (st.hasWaypoint && (std::fabs(lastDrawnWpX - st.wpX) > 0.1 || std::fabs(lastDrawnWpY - st.wpY) > 0.1 || lastDrawnWpName != st.wpNameW));

            if (usingDcomp && !frameDirty) {
                waitMapSlice(st.lowGpuMode ? 33 : 16);
                continue;
            }

            float wpSx = 0.0f, wpSy = 0.0f;
            const bool wpVisible = st.hasWaypoint &&
                snap.projectWorldToDip(st.wpX, st.wpY, viewW, viewH, wpSx, wpSy) &&
                wpSx >= -64.0f && wpSx <= viewW + 64.0f && wpSy >= -64.0f && wpSy <= viewH + 64.0f;

            if (usingDcomp) {
                // Render Direct2D frame
                d2dCtx->BeginDraw();
                d2dCtx->Clear(D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f));

                // Clip pins/clusters outside the Pause Map top tabs & bottom legend bars
                const D2D1_RECT_F hudSafeRect = D2D1::RectF(
                    0.0f,
                    68.0f * dpiScale,
                    viewW,
                    (std::max)(80.0f * dpiScale, viewH - 56.0f * dpiScale));
                d2dCtx->PushAxisAlignedClip(hudSafeRect, D2D1_ANTIALIAS_MODE_ALIASED);

                const float iconDrawPx = 28.0f * dpiScale * static_cast<float>(st.pinSize);
                const float halfIcon = iconDrawPx * 0.5f;

                for (const auto& sp : drawSingles) {
                    const auto* p = sp.pin;
                    if (!p) continue;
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
                }

                // Draw cluster circles with count
                for (const auto& cl : drawClusters) {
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

                d2dCtx->PopAxisAlignedClip();

                // Draw crisp hover card beside hovered singleton pin OR hovered cluster
                if (hovered && hovered->pin && fmtCardTitle && fmtCardSub) {
                    const auto* hp = hovered->pin;
                    const bool ru = (st.lang == "ru");
                    const float cardW = 248.0f * dpiScale;
                    const float cardH = 74.0f * dpiScale;
                    float cx = hovered->sx + 18.0f * dpiScale;
                    float cy = hovered->sy - cardH * 0.5f;
                    if (cx + cardW > viewW - 12.0f) cx = hovered->sx - cardW - 18.0f * dpiScale;
                    cx = lootgoblin_map::clamp_val(cx, 12.0f, (std::max)(12.0f, viewW - cardW - 12.0f));
                    cy = lootgoblin_map::clamp_val(cy, 12.0f, (std::max)(12.0f, viewH - cardH - 12.0f));

                    const D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(cx, cy, cx + cardW, cy + cardH), 9.0f * dpiScale, 9.0f * dpiScale);
                    d2dCtx->FillRoundedRectangle(rr, brFill.Get());
                    d2dCtx->DrawRoundedRectangle(rr, hp->found ? brMint.Get() : brPink.Get(), 1.5f * dpiScale);

                    const D2D1_RECT_F rTitle = D2D1::RectF(cx + 10.0f * dpiScale, cy + 8.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 28.0f * dpiScale);
                    d2dCtx->DrawText(hp->nameW.c_str(), static_cast<UINT32>(hp->nameW.size()), fmtCardTitle.Get(), rTitle, brText.Get());

                    std::wstring statusLine = hp->catW + L"  •  " + (hp->found ? (ru ? L"✓ Найдено" : L"✓ Found") : (ru ? L"☐ Не собрано" : L"☐ Uncollected"));
                    if (st.hasPlayerPos) {
                        const double dist = std::hypot(hp->wx - st.playerX, hp->wy - st.playerY);
                        statusLine += L"  •  " + FormatDistanceText(dist, ru);
                    }
                    const D2D1_RECT_F rSub = D2D1::RectF(cx + 10.0f * dpiScale, cy + 30.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 48.0f * dpiScale);
                    d2dCtx->DrawText(statusLine.c_str(), static_cast<UINT32>(statusLine.size()), fmtCardSub.Get(), rSub, hp->found ? brMint.Get() : brPink.Get());

                    const std::wstring hint = ru ? L"[F7] GPS-маршрут   •   [F8] Переключить" : L"[F7] Set GPS Route   •   [F8] Toggle Found";
                    const D2D1_RECT_F rHint = D2D1::RectF(cx + 10.0f * dpiScale, cy + 49.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 67.0f * dpiScale);
                    d2dCtx->DrawText(hint.c_str(), static_cast<UINT32>(hint.size()), fmtCardSub.Get(), rHint, brMuted.Get());
                } else if (hoveredClusterIdx >= 0 && fmtCardTitle && fmtCardSub) {
                    const auto& cl = drawClusters[static_cast<size_t>(hoveredClusterIdx)];
                    const bool ru = (st.lang == "ru");
                    const float cardW = 248.0f * dpiScale;
                    const float cardH = 74.0f * dpiScale;
                    float cx = cl.sx + 20.0f * dpiScale;
                    float cy = cl.sy - cardH * 0.5f;
                    if (cx + cardW > viewW - 12.0f) cx = cl.sx - cardW - 20.0f * dpiScale;
                    cx = lootgoblin_map::clamp_val(cx, 12.0f, (std::max)(12.0f, viewW - cardW - 12.0f));
                    cy = lootgoblin_map::clamp_val(cy, 12.0f, (std::max)(12.0f, viewH - cardH - 12.0f));

                    const D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(cx, cy, cx + cardW, cy + cardH), 9.0f * dpiScale, 9.0f * dpiScale);
                    d2dCtx->FillRoundedRectangle(rr, brFill.Get());
                    d2dCtx->DrawRoundedRectangle(rr, brStroke.Get(), 1.5f * dpiScale);

                    wchar_t clTitle[64]{};
                    std::swprintf(clTitle, 64, ru ? L"%d меток в группе" : L"%d grouped items", cl.count);
                    const D2D1_RECT_F rTitle = D2D1::RectF(cx + 10.0f * dpiScale, cy + 8.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 28.0f * dpiScale);
                    d2dCtx->DrawText(clTitle, static_cast<UINT32>(wcslen(clTitle)), fmtCardTitle.Get(), rTitle, brText.Get());

                    const std::wstring clSum = FormatClusterSummary(cl);
                    const D2D1_RECT_F rSub = D2D1::RectF(cx + 10.0f * dpiScale, cy + 30.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 48.0f * dpiScale);
                    d2dCtx->DrawText(clSum.c_str(), static_cast<UINT32>(clSum.size()), fmtCardSub.Get(), rSub, brPink.Get());

                    const std::wstring clHint = ru ? L"Приблизьте карту для просмотра" : L"Zoom in to inspect individual pins";
                    const D2D1_RECT_F rHint = D2D1::RectF(cx + 10.0f * dpiScale, cy + 49.0f * dpiScale, cx + cardW - 10.0f * dpiScale, cy + 67.0f * dpiScale);
                    d2dCtx->DrawText(clHint.c_str(), static_cast<UINT32>(clHint.size()), fmtCardSub.Get(), rHint, brMuted.Get());
                }

                const HRESULT hrEnd = d2dCtx->EndDraw();
                if (SUCCEEDED(hrEnd)) {
                    const HRESULT hrPres = swapChain->Present(1, 0);
                    pumpMapMessages();
                    if (hrPres == DXGI_ERROR_DEVICE_REMOVED || hrPres == DXGI_ERROR_DEVICE_RESET) {
                        releaseGraphics();
                    } else if (SUCCEEDED(hrPres)) {
                        hasPresented = true;
                        lastDrawnComposite = snap.fullComposite;
                        lastDrawnZPlane = snap.zPlane;
                        lastDrawCw = cw;
                        lastDrawCh = ch;
                        lastDrawDpi = dpiScale;
                        lastHoveredPin = hoveredPinPtr;
                        lastHoveredClusterIdx = hoveredClusterIdx;
                        lastClusterCount = hClCnt;
                        lastHoveredClusterSx = hClSx;
                        lastHoveredClusterSy = hClSy;
                        lastDrawnPinsPtr = framePins.get();
                        lastDrawnPreset = st.preset;
                        lastDrawnHideFound = st.hideFound;
                        lastDrawnCheckmarks = st.showCheckmarks;
                        lastDrawnClusterEn = st.clusterEnabled;
                        lastDrawnSyncFilters = st.syncFilters;
                        lastDrawnActiveCats = st.activeCategories;
                        lastDrawnPinSize = st.pinSize;
                        lastDrawnLang = st.lang;
                        lastDrawnHasWp = st.hasWaypoint;
                        lastDrawnWpX = st.wpX;
                        lastDrawnWpY = st.wpY;
                        lastDrawnWpName = st.wpNameW;
                        if (st.lowGpuMode) waitMapSlice(17);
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
                    float viewW;
                    float viewH;
                } gctx{ &drawSingles, &drawClusters, hovered, hoveredClusterIdx, wpVisible, wpSx, wpSy, &st, gdipAtlasBmp.get(), atlasCellSize, dpiScale, viewW, viewH };

                DrawPerPixelWindow(mapHwnd_, tl.x, tl.y, cw, ch, &gctx, [](Gdiplus::Graphics& g, int, int, const void* raw) {
                    const auto* c = static_cast<const GdipMapCtx*>(raw);
                    const float ds = c->dpiScale;
                    const float iconPx = 28.0f * ds * static_cast<float>(c->st->pinSize);
                    const float half = iconPx * 0.5f;

                    Gdiplus::SolidBrush brMintG(Gdiplus::Color(255, 46, 242, 165));
                    Gdiplus::SolidBrush brPinkG(Gdiplus::Color(255, 255, 121, 174));
                    Gdiplus::SolidBrush brFillG(Gdiplus::Color(235, 49, 30, 59));
                    Gdiplus::SolidBrush brTxtG(Gdiplus::Color(255, 242, 245, 255));
                    Gdiplus::Pen penStroke(Gdiplus::Color(242, 255, 229, 242), 1.6f * ds);
                    Gdiplus::Pen penPink(Gdiplus::Color(255, 255, 121, 174), 2.2f * ds);
                    Gdiplus::Pen penMint(Gdiplus::Color(255, 46, 242, 165), 1.8f * ds);

                    g.SetClip(Gdiplus::RectF(0.0f, 68.0f * ds, c->viewW, (std::max)(80.0f * ds, c->viewH - 124.0f * ds)));

                    for (const auto& sp : *c->singles) {
                        const auto* p = sp.pin;
                        if (!p) continue;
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
                    }
                    Gdiplus::FontFamily ff(L"Segoe UI");
                    Gdiplus::Font fnt(&ff, 11.5f * ds, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
                    Gdiplus::StringFormat cf;
                    cf.SetAlignment(Gdiplus::StringAlignmentCenter);
                    cf.SetLineAlignment(Gdiplus::StringAlignmentCenter);
                    const float clR = 14.0f * ds * lootgoblin_map::clamp_val(static_cast<float>(c->st->pinSize), 0.85f, 1.25f);
                    for (const auto& cl : *c->clusters) {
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
                    g.ResetClip();

                    if (c->hovered && c->hovered->pin) {
                        const auto* hp = c->hovered->pin;
                        const float cwBox = 236.0f * ds, chBox = 54.0f * ds;
                        const float bx = lootgoblin_map::clamp_val(c->hovered->sx + 16.0f * ds, 10.0f, (std::max)(10.0f, c->viewW - cwBox - 10.0f));
                        const float by = lootgoblin_map::clamp_val(c->hovered->sy - chBox * 0.5f, 10.0f, (std::max)(10.0f, c->viewH - chBox - 10.0f));
                        auto* path = CreateRoundRectPath(bx, by, cwBox, chBox, 8.0f * ds);
                        g.FillPath(&brFillG, path);
                        g.DrawPath(&penStroke, path);
                        delete path;
                        g.DrawString(hp->nameW.c_str(), -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 10.0f * ds), &brTxtG);
                        g.DrawString(hp->catW.c_str(), -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 29.0f * ds), hp->found ? &brMintG : &brPinkG);
                    } else if (c->hoveredClusterIdx >= 0) {
                        const auto& cl = (*c->clusters)[static_cast<size_t>(c->hoveredClusterIdx)];
                        const float cwBox = 236.0f * ds, chBox = 54.0f * ds;
                        const float bx = lootgoblin_map::clamp_val(cl.sx + 18.0f * ds, 10.0f, (std::max)(10.0f, c->viewW - cwBox - 10.0f));
                        const float by = lootgoblin_map::clamp_val(cl.sy - chBox * 0.5f, 10.0f, (std::max)(10.0f, c->viewH - chBox - 10.0f));
                        auto* path = CreateRoundRectPath(bx, by, cwBox, chBox, 8.0f * ds);
                        g.FillPath(&brFillG, path);
                        g.DrawPath(&penStroke, path);
                        delete path;
                        wchar_t clTitle[48]{};
                        std::swprintf(clTitle, 48, (c->st->lang == "ru") ? L"%d меток" : L"%d grouped items", cl.count);
                        g.DrawString(clTitle, -1, &fnt, Gdiplus::PointF(bx + 10.0f * ds, by + 10.0f * ds), &brTxtG);
                        const std::wstring clSum = FormatClusterSummary(cl);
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

} // namespace lootgoblin_overlay
