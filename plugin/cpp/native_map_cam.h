// MIT License attribution:
// Build 1.0.2.1 (1794606036) MapManager / EventHub / grcViewport memory offsets and capture routine
// adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): read-only minimap radar camera offsets for build 1794606036
#pragma once

#include "map_cam_shm.h"

#include <cmath>
#include <cstdint>
#include <cstring>

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  ifndef NOMINMAX
#    define NOMINMAX
#  endif
#  include <windows.h>
#endif

namespace lootgoblin_map {

inline constexpr uint32_t kKnownGameBuild = 1794606036u;

inline constexpr uintptr_t kRvaMapMgr              = 0x074FC260ull;
inline constexpr uintptr_t kRvaEventHub            = 0x07F00518ull;
inline constexpr uintptr_t kRvaNormToWorldFn       = 0x022DA8C0ull;
inline constexpr uint32_t  kMapCamChannelId        = 0x23u;
inline constexpr uintptr_t kMapCamListenerOffset   = 0x2B0ull;
inline constexpr uintptr_t kMapCamVpCtxOffset      = 0x1C0ull;
inline constexpr uintptr_t kMapCamHeadingOffset    = 0x238ull;
inline constexpr uintptr_t kMapCamCenterOffset     = 0x300ull;
inline constexpr uintptr_t kMapCamZoomOffset       = 0x314ull;
inline constexpr uintptr_t kMapCamInteriorOffset   = 0x3CCull;
inline constexpr uintptr_t kMapCamOpeningOffset    = 0x450ull;
inline constexpr uintptr_t kMapMgrOpenFlagOffset   = 0x40Dull;
inline constexpr uintptr_t kMapMgrTargetOffset     = 0x430ull;
inline constexpr uintptr_t kVpCtxSizeOffset        = 0x19A44ull;
inline constexpr uintptr_t kVpCtxCursorOffset      = 0x19A58ull;
inline constexpr uintptr_t kVpCtxGrcViewportOffset = 0x1A4E0ull;
inline constexpr uintptr_t kVpCtxValidFlagOffset   = 0x1ABF4ull;

// Read-only minimap radar viewport constants for build 1794606036 (Logard0 / Leonida-Map-Tracker-3D, MIT)
inline constexpr uintptr_t kRvaMapViewportMgr        = 0x07BC7E60ull;
inline constexpr uintptr_t kRvaVpCtxVtable           = 0x0630EBF8ull;
inline constexpr uintptr_t kVpMgrActivePtrsOffset    = 0x148ull;
inline constexpr uintptr_t kVpMgrActiveCountOffset   = 0x158ull;
inline constexpr uintptr_t kVpMgrRenderPtrsOffset    = 0x228ull;
inline constexpr uintptr_t kVpCtxIdOffset            = 0x19A30ull;
inline constexpr uintptr_t kVpCtxZScaleOffset        = 0x19A90ull;
inline constexpr uintptr_t kVpCtxScissorActiveOffset = 0x19AADull;
inline constexpr uintptr_t kGrcVpSizeOffset          = 0x404ull;
inline constexpr uintptr_t kGrcVpCamZOffset          = 0x738ull;
inline constexpr uintptr_t kGrcVpCropRectOffset      = 0x940ull;
inline constexpr uint32_t  kPauseMapId               = 0x0D90A8D1u;

struct RawMapCapture {
    bool mapMgrOpen;
    bool foundCam;
    bool inInterior;
    bool openingAnim;
    float vpW;
    float vpH;
    float zPlane;
    float camCenterX;
    float camCenterY;
    float camZoom;
    float camHeadingDeg;
    float targetX;
    float targetY;
    float cursorX;
    float cursorY;
    uint64_t mapMgrPtr;
    uint64_t mapCamPtr;
    uint64_t vpCtxPtr;
    float m00[16];
    float m40[16];
    float m80[16];
    float m200[16];
};

inline bool ptr_ok(uint64_t p) noexcept {
    return p >= 0x10000ull && (p >> 47) == 0 && (p & 3ull) == 0;
}

inline bool probe_build_prologue_seh(uintptr_t base, size_t* outImageSize) noexcept {
    if (!base) return false;
#if defined(_WIN32)
    __try {
        const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
        if (dos->e_magic != IMAGE_DOS_SIGNATURE) return false;
        if (dos->e_lfanew <= 0 || dos->e_lfanew > 0x1000) return false;
        const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + static_cast<size_t>(dos->e_lfanew));
        if (nt->Signature != IMAGE_NT_SIGNATURE) return false;
        const size_t imgSz = nt->OptionalHeader.SizeOfImage;
        if (outImageSize) *outImageSize = imgSz;
        if (kRvaEventHub + 8 > imgSz || kRvaMapMgr + 8 > imgSz || kRvaNormToWorldFn + 8 > imgSz) {
            return false;
        }
        const uint8_t expected[8] = {0x56, 0x48, 0x83, 0xEC, 0x30, 0x48, 0x89, 0xCE};
        const auto* p = reinterpret_cast<const uint8_t*>(base + kRvaNormToWorldFn);
        return std::memcmp(p, expected, 8) == 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    (void)outImageSize;
    return false;
#endif
}

inline bool read_live_map_cam_seh(uintptr_t base, RawMapCapture* out) noexcept {
    std::memset(out, 0, sizeof(*out));
    if (!base) return false;
#if defined(_WIN32)
    __try {
        const uint64_t mapMgr = *reinterpret_cast<const uint64_t*>(base + kRvaMapMgr);
        out->mapMgrPtr = mapMgr;
        if (!ptr_ok(mapMgr)) return false;

        const uint8_t openByte = *reinterpret_cast<const uint8_t*>(mapMgr + kMapMgrOpenFlagOffset);
        out->mapMgrOpen = (openByte == 1);
        if (!out->mapMgrOpen) return true;
        out->targetX = *reinterpret_cast<const float*>(mapMgr + kMapMgrTargetOffset);
        out->targetY = *reinterpret_cast<const float*>(mapMgr + kMapMgrTargetOffset + 4);

        const uint64_t hub = *reinterpret_cast<const uint64_t*>(base + kRvaEventHub);
        if (!ptr_ok(hub)) return true;

        const uint32_t bucketCount = *reinterpret_cast<const uint32_t*>(hub + 0x28);
        const uint64_t buckets = *reinterpret_cast<const uint64_t*>(hub + 0x20);
        if (bucketCount == 0 || bucketCount > 65536 || !ptr_ok(buckets)) return true;

        const uint32_t bIdx = kMapCamChannelId % bucketCount;
        uint64_t entry = *reinterpret_cast<const uint64_t*>(buckets + static_cast<uintptr_t>(bIdx) * 8ull);
        uint64_t listHead = 0;
        for (int hops = 0; hops < 32 && ptr_ok(entry); ++hops) {
            if (*reinterpret_cast<const uint32_t*>(entry) == kMapCamChannelId) {
                listHead = *reinterpret_cast<const uint64_t*>(entry + 0x08);
                break;
            }
            entry = *reinterpret_cast<const uint64_t*>(entry + 0x28);
        }
        if (!ptr_ok(listHead)) return true;

        uint64_t cur = listHead;
        for (int nodes = 0; nodes < 16 && ptr_ok(cur); ++nodes) {
            const uint64_t candCam = cur - kMapCamListenerOffset;
            if (ptr_ok(candCam) && (candCam & 0x0Full) == 0) {
                const uint64_t vtbl = *reinterpret_cast<const uint64_t*>(candCam);
                const uint32_t wflags = *reinterpret_cast<const uint32_t*>(candCam + 0x148);
                const uint8_t vis1 = *reinterpret_cast<const uint8_t*>(candCam + 0x153);
                const uint8_t vis2 = *reinterpret_cast<const uint8_t*>(candCam + 0x155);
                const uint64_t vpCtx = *reinterpret_cast<const uint64_t*>(candCam + kMapCamVpCtxOffset);

                if (ptr_ok(vtbl) && (wflags & 0x400u) == 0 && vis1 == 1 && vis2 == 1 && ptr_ok(vpCtx)) {
                    const uint8_t vpValid = *reinterpret_cast<const uint8_t*>(vpCtx + kVpCtxValidFlagOffset);
                    const float vpW = *reinterpret_cast<const float*>(vpCtx + kVpCtxSizeOffset);
                    const float vpH = *reinterpret_cast<const float*>(vpCtx + kVpCtxSizeOffset + 4);
                    if (vpValid == 1 && vpW >= 100.0f && vpW <= 16384.0f && vpH >= 100.0f && vpH <= 16384.0f) {
                        const uintptr_t vp = static_cast<uintptr_t>(vpCtx + kVpCtxGrcViewportOffset);

                        float a00[16], a40[16], a80[16], a200[16], aCenter[3];
                        float b00[16], b40[16], b80[16], b200[16], bCenter[3];
                        bool consistent = false;
                        for (int attempt = 0; attempt < 8; ++attempt) {
                            std::memcpy(a00, reinterpret_cast<const void*>(vp + 0x000), 64);
                            std::memcpy(a40, reinterpret_cast<const void*>(vp + 0x040), 64);
                            std::memcpy(a80, reinterpret_cast<const void*>(vp + 0x080), 64);
                            std::memcpy(a200, reinterpret_cast<const void*>(vp + 0x200), 64);
                            std::memcpy(aCenter, reinterpret_cast<const void*>(candCam + kMapCamCenterOffset), 12);
                            MemoryBarrier();
                            std::memcpy(b00, reinterpret_cast<const void*>(vp + 0x000), 64);
                            std::memcpy(b40, reinterpret_cast<const void*>(vp + 0x040), 64);
                            std::memcpy(b80, reinterpret_cast<const void*>(vp + 0x080), 64);
                            std::memcpy(b200, reinterpret_cast<const void*>(vp + 0x200), 64);
                            std::memcpy(bCenter, reinterpret_cast<const void*>(candCam + kMapCamCenterOffset), 12);
                            if (std::memcmp(a00, b00, 64) == 0 && std::memcmp(a40, b40, 64) == 0 &&
                                std::memcmp(a80, b80, 64) == 0 && std::memcmp(a200, b200, 64) == 0 &&
                                std::memcmp(aCenter, bCenter, 12) == 0) {
                                consistent = true;
                                break;
                            }
                            YieldProcessor();
                        }
                        if (!consistent) return true;

                        out->foundCam = true;
                        out->mapCamPtr = candCam;
                        out->vpCtxPtr = vpCtx;
                        out->vpW = vpW;
                        out->vpH = vpH;
                        out->camCenterX = bCenter[0];
                        out->camCenterY = bCenter[1];
                        out->zPlane = bCenter[2];
                        out->cursorX = *reinterpret_cast<const float*>(vpCtx + kVpCtxCursorOffset);
                        out->cursorY = *reinterpret_cast<const float*>(vpCtx + kVpCtxCursorOffset + 4);
                        out->camZoom = *reinterpret_cast<const float*>(candCam + kMapCamZoomOffset);
                        out->camHeadingDeg = *reinterpret_cast<const float*>(candCam + kMapCamHeadingOffset);
                        out->inInterior = (*reinterpret_cast<const uint8_t*>(candCam + kMapCamInteriorOffset) != 0);
                        out->openingAnim = (*reinterpret_cast<const uint32_t*>(candCam + kMapCamOpeningOffset) != 0);

                        std::memcpy(out->m00, b00, 64);
                        std::memcpy(out->m40, b40, 64);
                        std::memcpy(out->m80, b80, 64);
                        std::memcpy(out->m200, b200, 64);
                        return true;
                    }
                }
            }
            cur = *reinterpret_cast<const uint64_t*>(cur + 0x10);
        }
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    return false;
#endif
}

inline uintptr_t find_game_image_base() noexcept {
#if defined(_WIN32)
    // 1. ViceHook export if loaded
    if (HMODULE vh = GetModuleHandleW(L"ViceHook.dll")) {
        using GetGameBaseFn = void* (*)();
        const auto fn = reinterpret_cast<GetGameBaseFn>(GetProcAddress(vh, "getGameBase"));
        if (fn) {
            const uintptr_t candidate = reinterpret_cast<uintptr_t>(fn());
            if (probe_build_prologue_seh(candidate, nullptr)) return candidate;
        }
    }

    // 2. Direct title / process executable
    for (const wchar_t* modName : {L"game_scarlett_master.exe", static_cast<const wchar_t*>(nullptr)}) {
        if (HMODULE mod = GetModuleHandleW(modName)) {
            const uintptr_t candidate = reinterpret_cast<uintptr_t>(mod);
            if (probe_build_prologue_seh(candidate, nullptr)) return candidate;
        }
    }

    // 3. Scan committed user-space PE mappings >= 64 MB (matches VODKA/SHVI/LARPCity mapped title image)
    uintptr_t addr = 0x10000ull;
    MEMORY_BASIC_INFORMATION mbi{};
    while (addr < 0x00007FFFFFFFFFFFull && VirtualQuery(reinterpret_cast<LPCVOID>(addr), &mbi, sizeof(mbi)) == sizeof(mbi)) {
        const uintptr_t regionEnd = reinterpret_cast<uintptr_t>(mbi.BaseAddress) + mbi.RegionSize;
        if (mbi.State == MEM_COMMIT &&
            mbi.AllocationBase == mbi.BaseAddress &&
            (mbi.Protect & (PAGE_READONLY | PAGE_READWRITE | PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY)) != 0) {
            size_t imgSz = 0;
            const uintptr_t base = reinterpret_cast<uintptr_t>(mbi.AllocationBase);
            if (probe_build_prologue_seh(base, &imgSz) && imgSz >= (64u << 20)) {
                return base;
            }
        }
        if (regionEnd <= addr) break;
        addr = regionEnd;
    }
#endif
    return 0;
}

inline bool detect_frame_gen_loaded() noexcept {
#if defined(_WIN32)
    for (const wchar_t* name : {L"sl.dlss_g.dll", L"nvngx_dlssg.dll", L"libxess_fg.dll",
                                L"amd_fidelityfx_framegeneration_dx12.dll",
                                L"MFGUnlocker.dll", L"MFGUnlocker64.dll"}) {
        if (GetModuleHandleW(name) != nullptr) return true;
    }
#endif
    return false;
}

struct FindGameHwndCtx {
    DWORD pid = 0;
    HWND sgaMatch = nullptr;
    HWND fallback = nullptr;
    LONG bestArea = 0;
};

inline BOOL CALLBACK enum_game_hwnd_proc(HWND hwnd, LPARAM lParam) {
    auto* ctx = reinterpret_cast<FindGameHwndCtx*>(lParam);
    if (!IsWindowVisible(hwnd)) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid != ctx->pid) return TRUE;

    wchar_t cls[128] = {};
    GetClassNameW(hwnd, cls, 128);
    if (_wcsicmp(cls, L"sgaWindowClass") == 0) {
        ctx->sgaMatch = hwnd;
        return FALSE;
    }
    if (wcsstr(cls, L"LootGoblin") != nullptr || wcsstr(cls, L"ViceHook") != nullptr) {
        return TRUE;
    }

    RECT rc{};
    if (GetClientRect(hwnd, &rc)) {
        const LONG w = rc.right - rc.left;
        const LONG h = rc.bottom - rc.top;
        const LONG area = w * h;
        if (w >= 640 && h >= 360 && area > ctx->bestArea) {
            ctx->bestArea = area;
            ctx->fallback = hwnd;
        }
    }
    return TRUE;
}

inline uint64_t find_current_process_game_hwnd() noexcept {
#if defined(_WIN32)
    FindGameHwndCtx ctx{};
    ctx.pid = GetCurrentProcessId();
    EnumWindows(enum_game_hwnd_proc, reinterpret_cast<LPARAM>(&ctx));
    HWND chosen = ctx.sgaMatch ? ctx.sgaMatch : ctx.fallback;
    return chosen ? reinterpret_cast<uint64_t>(chosen) : 0ULL;
#else
    return 0ULL;
#endif
}

class NativeMapCamReader {
public:
    static Mat4Col computeFullComposite(
        const Mat4Col& m00,
        const Mat4Col& m40,
        const Mat4Col& m80,
        const Mat4Col& m200) noexcept {
        const Mat4Col a = Mat4Col::mul(m80, m40);
        const Mat4Col b = Mat4Col::mul(a, m00);
        return Mat4Col::mul(m200, b);
    }

    bool init(uint32_t gameBuild) noexcept {
        m_verified = false;
        m_base = 0;
        m_imageSize = 0;
        if (gameBuild != 0 && gameBuild != kKnownGameBuild) {
            return false;
        }
        m_base = find_game_image_base();
        if (!m_base) return false;
        m_verified = probe_build_prologue_seh(m_base, &m_imageSize);
        return m_verified;
    }

    bool isVerified() const noexcept { return m_verified; }
    uintptr_t imageBase() const noexcept { return m_base; }

    bool poll(NativeMapSnapshot& out) const noexcept {
        out = NativeMapSnapshot{};
        out.supportedBuild = m_verified;
        if (!m_verified || !m_base) return false;

        RawMapCapture raw{};
        const bool captured = read_live_map_cam_seh(m_base, &raw);
        out.mapMgrOpen = raw.mapMgrOpen;
        if (!captured || !raw.foundCam) return captured;

        Mat4Col m00{}, m40{}, m80{}, m200{};
        std::memcpy(m00.c, raw.m00, 64);
        std::memcpy(m40.c, raw.m40, 64);
        std::memcpy(m80.c, raw.m80, 64);
        std::memcpy(m200.c, raw.m200, 64);

        out.vpW = raw.vpW;
        out.vpH = raw.vpH;
        out.zPlane = std::isfinite(raw.zPlane) ? raw.zPlane : 0.0f;
        out.camCenterX = std::isfinite(raw.camCenterX) ? raw.camCenterX : 0.0f;
        out.camCenterY = std::isfinite(raw.camCenterY) ? raw.camCenterY : 0.0f;
        out.targetX = std::isfinite(raw.targetX) ? raw.targetX : out.camCenterX;
        out.targetY = std::isfinite(raw.targetY) ? raw.targetY : out.camCenterY;
        out.cursorX = std::isfinite(raw.cursorX) ? raw.cursorX : 0.0f;
        out.cursorY = std::isfinite(raw.cursorY) ? raw.cursorY : 0.0f;
        out.camZoom = (std::isfinite(raw.camZoom) && raw.camZoom > 0.0f) ? raw.camZoom : 1.0f;
        out.camHeadingDeg = std::isfinite(raw.camHeadingDeg) ? raw.camHeadingDeg : 0.0f;
        out.inInterior = raw.inInterior;
        out.openingAnim = raw.openingAnim;
        out.frameGen = detect_frame_gen_loaded();
        out.fullComposite = computeFullComposite(m00, m40, m80, m200);
        out.active = true;
        return true;
    }

private:
    uintptr_t m_base = 0;
    size_t m_imageSize = 0;
    bool m_verified = false;
};

struct RawMinimapCapture {
    uint32_t id;
    float vpW;
    float vpH;
    float zPlane;
    float zScale;
    uint8_t scissor;
    float crop[4];
    float m00[16];
    float m40[16];
    float m80[16];
    float m200[16];
};

inline bool minimap_valid_size(float w, float h) noexcept {
    return std::isfinite(w) && std::isfinite(h) && w > 1.0f && w <= 16384.0f && h > 1.0f && h <= 16384.0f;
}

inline bool collect_minimap_viewports_seh(uintptr_t base, uint64_t out[4], int* count, int* outActiveCount = nullptr) noexcept {
    *count = 0;
    if (outActiveCount) *outActiveCount = -1;
#if defined(_WIN32)
    __try {
        const uint64_t mapMgr = *reinterpret_cast<const uint64_t*>(base + kRvaMapMgr);
        if (ptr_ok(mapMgr) && *reinterpret_cast<const uint8_t*>(mapMgr + kMapMgrOpenFlagOffset) == 1) {
            return false;
        }
        const uint64_t vpMgr = *reinterpret_cast<const uint64_t*>(base + kRvaMapViewportMgr);
        if (!ptr_ok(vpMgr)) return false;
        auto add = [&](uint64_t p) {
            if (!ptr_ok(p) || *count >= 4) return;
            for (int i = 0; i < *count; ++i) if (out[i] == p) return;
            out[(*count)++] = p;
        };
        const int32_t rawActive = *reinterpret_cast<const int32_t*>(vpMgr + kVpMgrActiveCountOffset);
        if (outActiveCount) *outActiveCount = static_cast<int>(rawActive);
        // Never fall back to stale cached renderPtrs (0x228) when no map viewport is active.
        if (rawActive <= 0) {
            return false;
        }
        const int active = (rawActive > 2) ? 2 : static_cast<int>(rawActive);
        for (int i = 0; i < active; ++i) {
            add(*reinterpret_cast<const uint64_t*>(vpMgr + kVpMgrActivePtrsOffset + static_cast<uintptr_t>(i) * 8ull));
        }
        return *count > 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *count = 0;
        if (outActiveCount) *outActiveCount = -1;
        return false;
    }
#else
    (void)base;
    (void)out;
    return false;
#endif
}

inline bool read_minimap_viewport_seh(uintptr_t base, uint64_t vpCtx, RawMinimapCapture* out) noexcept {
    std::memset(out, 0, sizeof(*out));
#if defined(_WIN32)
    __try {
        if (*reinterpret_cast<const uint64_t*>(vpCtx) != static_cast<uint64_t>(base + kRvaVpCtxVtable)) {
            return false;
        }
        if (*reinterpret_cast<const uint8_t*>(vpCtx + kVpCtxValidFlagOffset) == 0) {
            return false;
        }
        const uintptr_t vp = static_cast<uintptr_t>(vpCtx + kVpCtxGrcViewportOffset);
        float w = *reinterpret_cast<const float*>(vpCtx + kVpCtxSizeOffset);
        float h = *reinterpret_cast<const float*>(vpCtx + kVpCtxSizeOffset + 4);
        if (!minimap_valid_size(w, h)) {
            w = *reinterpret_cast<const float*>(vp + kGrcVpSizeOffset);
            h = *reinterpret_cast<const float*>(vp + kGrcVpSizeOffset + 4);
            if (!minimap_valid_size(w, h)) return false;
        }
        float b[4][16];
        bool same = false;
        for (int attempt = 0; attempt < 8 && !same; ++attempt) {
            std::memcpy(out->m00, reinterpret_cast<const void*>(vp + 0x000), 64);
            std::memcpy(out->m40, reinterpret_cast<const void*>(vp + 0x040), 64);
            std::memcpy(out->m80, reinterpret_cast<const void*>(vp + 0x080), 64);
            std::memcpy(out->m200, reinterpret_cast<const void*>(vp + 0x200), 64);
            MemoryBarrier();
            std::memcpy(b[0], reinterpret_cast<const void*>(vp + 0x000), 64);
            std::memcpy(b[1], reinterpret_cast<const void*>(vp + 0x040), 64);
            std::memcpy(b[2], reinterpret_cast<const void*>(vp + 0x080), 64);
            std::memcpy(b[3], reinterpret_cast<const void*>(vp + 0x200), 64);
            same = std::memcmp(out->m00, b[0], 64) == 0 &&
                   std::memcmp(out->m40, b[1], 64) == 0 &&
                   std::memcmp(out->m80, b[2], 64) == 0 &&
                   std::memcmp(out->m200, b[3], 64) == 0;
            if (!same) YieldProcessor();
        }
        if (!same) return false;
        out->id = *reinterpret_cast<const uint32_t*>(vpCtx + kVpCtxIdOffset);
        out->vpW = w;
        out->vpH = h;
        out->zPlane = *reinterpret_cast<const float*>(vp + kGrcVpCamZOffset);
        out->zScale = *reinterpret_cast<const float*>(vpCtx + kVpCtxZScaleOffset);
        out->scissor = *reinterpret_cast<const uint8_t*>(vpCtx + kVpCtxScissorActiveOffset);
        std::memcpy(out->crop, reinterpret_cast<const void*>(vp + kGrcVpCropRectOffset), 16);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    (void)base;
    (void)vpCtx;
    return false;
#endif
}

class MinimapCamReader {
public:
    void init(uintptr_t imageBase, bool verified) noexcept {
        m_base = imageBase;
        m_verified = verified && imageBase != 0;
    }

    bool poll(double playerWx, double playerWy, double playerWz, MinimapSnapshot& out, int* outActiveCount = nullptr) const noexcept {
        out = MinimapSnapshot{};
        if (outActiveCount) *outActiveCount = -1;
        if (!m_verified || !m_base) return false;
        uint64_t candidates[4] = {};
        int count = 0;
        if (!collect_minimap_viewports_seh(m_base, candidates, &count, outActiveCount)) return false;

        MinimapSnapshot best{};
        int bestScore = -1;
        for (int i = 0; i < count; ++i) {
            RawMinimapCapture raw{};
            if (!read_minimap_viewport_seh(m_base, candidates[i], &raw) || raw.id == kPauseMapId) continue;

            MinimapSnapshot cand{};
            cand.active = true;
            cand.vpW = raw.vpW;
            cand.vpH = raw.vpH;
            cand.zPlane = std::isfinite(raw.zPlane) ? raw.zPlane : 0.0f;
            cand.zScale = std::isfinite(raw.zScale) ? raw.zScale : -1.0f;
            cand.playerWx = static_cast<float>(playerWx);
            cand.playerWy = static_cast<float>(playerWy);
            cand.playerWz = static_cast<float>(playerWz);

            Mat4Col m00{}, m40{}, m80{}, m200{};
            std::memcpy(m00.c, raw.m00, 64);
            std::memcpy(m40.c, raw.m40, 64);
            std::memcpy(m80.c, raw.m80, 64);
            std::memcpy(m200.c, raw.m200, 64);
            cand.fullComposite = NativeMapCamReader::computeFullComposite(m00, m40, m80, m200);

            const float l = raw.crop[0], bottom = raw.crop[1], r = raw.crop[2], t = raw.crop[3];
            if (raw.scissor != 0 && std::isfinite(l) && std::isfinite(bottom) && std::isfinite(r) && std::isfinite(t) &&
                r > l + 1.0f && bottom > t + 1.0f && l >= -1.0f && t >= -1.0f &&
                r <= cand.vpW + 1.0f && bottom <= cand.vpH + 1.0f) {
                cand.hasCrop = true;
                cand.cropX = l;
                cand.cropY = t;
                cand.cropW = r - l;
                cand.cropH = bottom - t;
            }

            float nx = 0.0f, ny = 0.0f;
            if (!cand.projectWorldToNorm(playerWx, playerWy, cand.projZ(playerWz), nx, ny)) continue;
            if (nx < -0.15f || nx > 1.15f || ny < -0.15f || ny > 1.15f) continue;

            int score = 0;
            if (nx >= 0.0f && nx <= 1.0f && ny >= 0.0f && ny <= 1.0f) score += 2;
            if (std::fabs(cand.vpW - 994.0f) < 2.0f && std::fabs(cand.vpH - 624.0f) < 2.0f) score += 4;
            if (score > bestScore) {
                best = cand;
                bestScore = score;
            }
        }
        if (!best.active) return false;
        out = best;
        return true;
    }

private:
    uintptr_t m_base = 0;
    bool m_verified = false;
};

}  // namespace lootgoblin_map
