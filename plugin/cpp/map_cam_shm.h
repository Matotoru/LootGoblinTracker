// MIT License attribution:
// Map camera projection math, sync buffer, and latency delay model adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): frame-time auto sync delay formula & minimap projection math
// Adapted for LootGoblin Tracker shared-memory IPC between auto_tracker.asi and LootGoblinTracker.exe.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <deque>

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

inline constexpr wchar_t kMapCamShmName[] = L"Local\\LootGoblinMapCamV1";
inline constexpr uint32_t kMapCamShmMagic = 0x4C474D43u;  // 'LGMC'
inline constexpr uint32_t kMapCamShmVersion = 2u;

template <typename T>
inline constexpr T clamp_val(T v, T lo, T hi) noexcept {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}

struct Mat4Col {
    // 4 columns of 4 floats (column-major, matching RAGE grcViewport SIMD layout)
    float c[4][4] = {};

    static Mat4Col mul(const Mat4Col& a, const Mat4Col& b) noexcept {
        Mat4Col r{};
        for (int col = 0; col < 4; ++col) {
            for (int row = 0; row < 4; ++row) {
                r.c[col][row] = a.c[0][row] * b.c[col][0] +
                                a.c[1][row] * b.c[col][1] +
                                a.c[2][row] * b.c[col][2] +
                                a.c[3][row] * b.c[col][3];
            }
        }
        return r;
    }

    static Mat4Col lerp(const Mat4Col& a, const Mat4Col& b, float t) noexcept {
        Mat4Col r{};
        for (int col = 0; col < 4; ++col) {
            for (int row = 0; row < 4; ++row) {
                r.c[col][row] = a.c[col][row] + (b.c[col][row] - a.c[col][row]) * t;
            }
        }
        return r;
    }

    bool equals(const Mat4Col& o) const noexcept {
        return std::memcmp(c, o.c, sizeof(c)) == 0;
    }
};

struct NativeMapSnapshot {
    bool supportedBuild = false;
    bool mapMgrOpen = false;
    bool active = false;
    bool inInterior = false;
    bool openingAnim = false;
    bool frameGen = false;

    float vpW = 1920.0f;
    float vpH = 1080.0f;
    float zPlane = 0.0f;
    float camCenterX = 0.0f;
    float camCenterY = 0.0f;
    float camZoom = 1.0f;
    float camHeadingDeg = 0.0f;
    float targetX = 0.0f;
    float targetY = 0.0f;
    float cursorX = 0.0f;
    float cursorY = 0.0f;

    Mat4Col fullComposite{};

    bool projectWorldToNorm(double wx, double wy, double wz, float& outNx, float& outNy) const noexcept {
        if (!active || vpW <= 1.0f || vpH <= 1.0f) return false;
        const float x = static_cast<float>(wx);
        const float y = static_cast<float>(wy);
        const float z = static_cast<float>(wz);

        const float cx = fullComposite.c[0][0] * x + fullComposite.c[1][0] * y +
                         fullComposite.c[2][0] * z + fullComposite.c[3][0];
        const float cy = fullComposite.c[0][1] * x + fullComposite.c[1][1] * y +
                         fullComposite.c[2][1] * z + fullComposite.c[3][1];
        const float cw = fullComposite.c[0][3] * x + fullComposite.c[1][3] * y +
                         fullComposite.c[2][3] * z + fullComposite.c[3][3];

        if (!std::isfinite(cw) || cw <= 1e-4f) return false;
        const float invW = 1.0f / cw;
        outNx = (cx * invW) / vpW;
        outNy = (cy * invW) / vpH;
        return std::isfinite(outNx) && std::isfinite(outNy);
    }

    // Super-ultrawide (32:9): the pause map keeps 16:9 horizontal scaling,
    // centred in the window. Other aspect ratios use the full width as before.
    static void mapSpanX(float viewW, float viewH, float& offX, float& spanW) noexcept {
        spanW = (viewW > viewH * 2.5f) ? viewH * (16.0f / 9.0f) : viewW;
        offX = (viewW - spanW) * 0.5f;
    }

    void normToDip(float nx, float ny, float viewW, float viewH, float& sx, float& sy) const noexcept {
        float offX = 0.0f, spanW = 0.0f;
        mapSpanX(viewW, viewH, offX, spanW);
        sx = offX + nx * spanW;
        sy = ny * viewH;
    }

    bool projectWorldToDip(double wx, double wy, float viewW, float viewH, float& sx, float& sy) const noexcept {
        float nx = 0.0f;
        float ny = 0.0f;
        if (!projectWorldToNorm(wx, wy, static_cast<double>(zPlane), nx, ny)) return false;
        normToDip(nx, ny, viewW, viewH, sx, sy);
        return true;
    }

    bool projectWorldToDipZ(double wx, double wy, double wz, float viewW, float viewH, float& sx, float& sy) const noexcept {
        float nx = 0.0f;
        float ny = 0.0f;
        if (!projectWorldToNorm(wx, wy, wz, nx, ny)) return false;
        normToDip(nx, ny, viewW, viewH, sx, sy);
        return true;
    }

    bool unprojectNormToWorld(float nx, float ny, double& wx, double& wy) const noexcept {
        if (!active || vpW <= 1.0f || vpH <= 1.0f) return false;
        const double z = static_cast<double>(zPlane);
        const double u = static_cast<double>(nx) * vpW;
        const double v = static_cast<double>(ny) * vpH;

        const double a00 = fullComposite.c[0][0], a10 = fullComposite.c[1][0];
        const double a01 = fullComposite.c[0][1], a11 = fullComposite.c[1][1];
        const double a03 = fullComposite.c[0][3], a13 = fullComposite.c[1][3];
        const double b0 = fullComposite.c[2][0] * z + fullComposite.c[3][0];
        const double b1 = fullComposite.c[2][1] * z + fullComposite.c[3][1];
        const double b3 = fullComposite.c[2][3] * z + fullComposite.c[3][3];

        const double p00 = a00 - u * a03;
        const double p01 = a10 - u * a13;
        const double r0 = u * b3 - b0;

        const double p10 = a01 - v * a03;
        const double p11 = a11 - v * a13;
        const double r1 = v * b3 - b1;

        const double det = p00 * p11 - p01 * p10;
        if (!std::isfinite(det) || std::fabs(det) < 1e-12) return false;

        wx = (r0 * p11 - p01 * r1) / det;
        wy = (p00 * r1 - r0 * p10) / det;
        if (!std::isfinite(wx) || !std::isfinite(wy)) return false;

        const double cw = a03 * wx + a13 * wy + b3;
        return std::isfinite(cw) && cw > 1e-4;
    }

    bool visibleWorldRect(float viewW, float viewH, float marginDip,
                          double& minWx, double& minWy, double& maxWx, double& maxWy) const noexcept {
        if (viewW <= 1.0f || viewH <= 1.0f) return false;
        float offX = 0.0f, spanW = 0.0f;
        mapSpanX(viewW, viewH, offX, spanW);
        const float nx0 = (-marginDip - offX) / spanW;
        const float nx1 = (viewW + marginDip - offX) / spanW;
        const float ny0 = -marginDip / viewH;
        const float ny1 = 1.0f + marginDip / viewH;
        const float corners[4][2] = {{nx0, ny0}, {nx1, ny0}, {nx0, ny1}, {nx1, ny1}};
        bool first = true;
        for (const auto& corner : corners) {
            double wx = 0.0;
            double wy = 0.0;
            if (!unprojectNormToWorld(corner[0], corner[1], wx, wy)) return false;
            if (first) {
                minWx = maxWx = wx;
                minWy = maxWy = wy;
                first = false;
            } else {
                minWx = (std::min)(minWx, wx);
                maxWx = (std::max)(maxWx, wx);
                minWy = (std::min)(minWy, wy);
                maxWy = (std::max)(maxWy, wy);
            }
        }
        return true;
    }

    bool resolveProjectionExtent(float clientW, float clientH) noexcept {
        float nx = 0.0f;
        float ny = 0.0f;
        if (!projectWorldToNorm(camCenterX, camCenterY, zPlane, nx, ny)) return false;
        const float projectedW = 2.0f * nx * vpW;
        const float projectedH = 2.0f * ny * vpH;

        auto matchesCenter = [&](float w, float h) noexcept {
            return std::fabs(projectedW - w) <= 8.0f && std::fabs(projectedH - h) <= 8.0f;
        };
        if (matchesCenter(vpW, vpH)) return false;

        const float candidates[][2] = {
            {clientW, clientH},
            {3840.0f, 2160.0f},
            {2560.0f, 1440.0f},
            {1920.0f, 1080.0f},
            {1664.0f, 936.0f},
            {1280.0f, 720.0f},
        };
        for (const auto& extent : candidates) {
            if (extent[0] > 1.0f && extent[1] > 1.0f && matchesCenter(extent[0], extent[1])) {
                vpW = extent[0];
                vpH = extent[1];
                return true;
            }
        }
        return false;
    }
};

class MapProjectionExtent {
public:
    void apply(NativeMapSnapshot& snap, int clientW, int clientH) noexcept {
        if (!snap.active || m_clientW != clientW || m_clientH != clientH ||
            m_viewportW != snap.vpW || m_viewportH != snap.vpH) {
            m_clientW = clientW;
            m_clientH = clientH;
            m_viewportW = snap.vpW;
            m_viewportH = snap.vpH;
            m_projectionW = 0.0f;
            m_projectionH = 0.0f;
        }
        if (!snap.active) return;

        if (m_projectionW > 0.0f) {
            snap.vpW = m_projectionW;
            snap.vpH = m_projectionH;
        } else if (snap.resolveProjectionExtent(static_cast<float>(clientW), static_cast<float>(clientH))) {
            m_projectionW = snap.vpW;
            m_projectionH = snap.vpH;
        }
    }

private:
    int m_clientW = 0;
    int m_clientH = 0;
    float m_viewportW = 0.0f;
    float m_viewportH = 0.0f;
    float m_projectionW = 0.0f;
    float m_projectionH = 0.0f;
};

inline NativeMapSnapshot lerp_snapshot(const NativeMapSnapshot& a, const NativeMapSnapshot& b, float t) noexcept {
    NativeMapSnapshot r = b;
    r.zPlane = a.zPlane + (b.zPlane - a.zPlane) * t;
    r.camCenterX = a.camCenterX + (b.camCenterX - a.camCenterX) * t;
    r.camCenterY = a.camCenterY + (b.camCenterY - a.camCenterY) * t;
    r.camZoom = a.camZoom + (b.camZoom - a.camZoom) * t;
    r.fullComposite = Mat4Col::lerp(a.fullComposite, b.fullComposite, t);
    return r;
}

class AutoSyncDelay {
public:
    static int target(double frameSec, bool frameGen) noexcept {
        const double frameMs = clamp_val(frameSec * 1000.0, 5.0, 66.7);
        return clamp_val(static_cast<int>(std::llround(frameMs * (frameGen ? 1.85 : 1.15) - 6.0)), 0, 150);
    }

    bool update(double nowSec, double frameSec, int frameSamples, bool frameGen) noexcept {
        if (frameSamples < 12) return false;
        if (!m_measured) m_avgFrameSec = frameSec;
        else if (frameSamples != m_lastSamples) m_avgFrameSec += (frameSec - m_avgFrameSec) * 0.04;
        m_lastSamples = frameSamples;
        if (m_measured && nowSec - m_lastSec < 1.0) return false;
        const int wanted = target(m_avgFrameSec, frameGen);
        if (m_measured && std::abs(wanted - m_valueMs) < 4) return false;
        const bool changed = (wanted != m_valueMs) || !m_measured;
        m_valueMs = wanted;
        m_lastSec = nowSec;
        m_measured = true;
        return changed;
    }

    void reset() noexcept {
        m_valueMs = 40;
        m_lastSec = 0.0;
        m_avgFrameSec = 0.0;
        m_lastSamples = 0;
        m_measured = false;
    }

    int valueMs() const noexcept { return m_valueMs; }

private:
    int m_valueMs = 40;
    double m_lastSec = 0.0;
    double m_avgFrameSec = 0.0;
    int m_lastSamples = 0;
    bool m_measured = false;
};

class CameraSyncBuffer {
public:
    static constexpr size_t kMaxSamples = 96;
    static constexpr double kRestSec = 0.15;

    void clear() noexcept {
        m_samples.clear();
        m_lastSeenSameSec = 0.0;
        m_estGameFrameSec = 0.020;
        m_frameSamples = 0;
    }

    void push(double timeSec, const NativeMapSnapshot& snap) {
        if (!snap.active) {
            clear();
            return;
        }
        if (!m_samples.empty() && (m_samples.back().snap.vpW != snap.vpW ||
                                  m_samples.back().snap.vpH != snap.vpH)) {
            clear();
        }
        if (m_samples.empty()) {
            m_samples.push_back({timeSec, snap});
            m_lastSeenSameSec = timeSec;
            return;
        }

        const auto& last = m_samples.back();
        if (last.snap.fullComposite.equals(snap.fullComposite) &&
            last.snap.zPlane == snap.zPlane) {
            m_lastSeenSameSec = timeSec;
            return;
        }

        const double gap = timeSec - last.timeSec;
        if (gap > 0.065) {
            const double anchorT = (gap < kRestSec)
                ? (std::max)(last.timeSec, m_lastSeenSameSec)
                : (timeSec - clamp_val(m_estGameFrameSec, 0.010, 0.035));
            if (anchorT > last.timeSec + 1e-4 && anchorT < timeSec - 1e-4) {
                m_samples.push_back({anchorT, last.snap});
            }
        } else if (gap >= 0.004 && gap <= 0.065) {
            m_estGameFrameSec = m_estGameFrameSec * 0.8 + gap * 0.2;
            ++m_frameSamples;
        }

        m_samples.push_back({timeSec, snap});
        m_lastSeenSameSec = timeSec;
        while (m_samples.size() > kMaxSamples) {
            m_samples.pop_front();
        }
    }

    bool sample(double nowSec, int delayMs, NativeMapSnapshot& out) const noexcept {
        if (m_samples.empty()) return false;
        if (delayMs == 0 || m_samples.size() == 1) {
            out = m_samples.back().snap;
            return true;
        }

        const double targetT = nowSec - (static_cast<double>(delayMs) * 0.001);
        if (delayMs > 0) {
            if (targetT <= m_samples.front().timeSec) {
                out = m_samples.front().snap;
                return true;
            }
            if (targetT >= m_samples.back().timeSec) {
                out = m_samples.back().snap;
                return true;
            }
            for (size_t i = m_samples.size() - 1; i > 0; --i) {
                const auto& prev = m_samples[i - 1];
                const auto& next = m_samples[i];
                if (targetT >= prev.timeSec && targetT <= next.timeSec) {
                    const double span = next.timeSec - prev.timeSec;
                    const float alpha = (span > 1e-6) ? static_cast<float>((targetT - prev.timeSec) / span) : 1.0f;
                    out = lerp_snapshot(prev.snap, next.snap, clamp_val(alpha, 0.0f, 1.0f));
                    return true;
                }
            }
            out = m_samples.back().snap;
            return true;
        }

        const auto& last = m_samples.back();
        const auto& prev = m_samples[m_samples.size() - 2];
        if (prev.snap.fullComposite.equals(last.snap.fullComposite)) {
            out = last.snap;
            return true;
        }
        const double dt = last.timeSec - prev.timeSec;
        const double age = (std::max)(0.0, nowSec - last.timeSec);
        if (dt < 0.003 || dt > 0.12 || age > dt * 2.6) {
            out = last.snap;
            return true;
        }
        double decay = 1.0;
        if (age > dt * 1.2) {
            decay = clamp_val(1.0 - (age - dt * 1.2) / (dt * 1.4), 0.0, 1.0);
        }
        const double leadSec = clamp_val(targetT - last.timeSec, 0.0, 0.060) * decay;
        const float t = 1.0f + static_cast<float>(leadSec / dt);
        out = lerp_snapshot(prev.snap, last.snap, clamp_val(t, 1.0f, 3.0f));
        return true;
    }

    bool holdLast(double nowSec, int delayMs, NativeMapSnapshot& out) const noexcept {
        if (m_samples.empty() || nowSec - m_lastSeenSameSec > 0.10) return false;
        return sample(nowSec, delayMs, out);
    }

    size_t size() const noexcept { return m_samples.size(); }
    double estGameFrameSec() const noexcept { return m_estGameFrameSec; }
    int frameSamples() const noexcept { return m_frameSamples; }

private:
    struct Entry {
        double timeSec = 0.0;
        NativeMapSnapshot snap;
    };
    std::deque<Entry> m_samples;
    double m_lastSeenSameSec = 0.0;
    double m_estGameFrameSec = 0.020;
    int m_frameSamples = 0;
};

enum MapCamFlags : uint32_t {
    kFlagSupportedBuild = 1u << 0,
    kFlagMapMgrOpen     = 1u << 1,
    kFlagActive         = 1u << 2,
    kFlagInInterior     = 1u << 3,
    kFlagOpeningAnim    = 1u << 4,
    kFlagFrameGen       = 1u << 5,
};

struct MinimapSnapshot {
    bool active = false;
    bool hasCrop = false;
    float vpW = 0.0f;
    float vpH = 0.0f;
    float cropX = 0.0f;
    float cropY = 0.0f;
    float cropW = 0.0f;
    float cropH = 0.0f;
    float zPlane = 0.0f;
    float zScale = -1.0f;
    float playerWx = 0.0f;
    float playerWy = 0.0f;
    float playerWz = 0.0f;
    Mat4Col fullComposite{};

    double projZ(double wz) const noexcept {
        return (zScale >= 0.0f) ? (wz * static_cast<double>(zScale)) : static_cast<double>(zPlane);
    }

    bool projectWorldToNorm(double wx, double wy, double wz, float& outNx, float& outNy) const noexcept {
        if (!active || vpW <= 1.0f || vpH <= 1.0f) return false;
        const float x = static_cast<float>(wx);
        const float y = static_cast<float>(wy);
        const float z = static_cast<float>(wz);

        const float cx = fullComposite.c[0][0] * x + fullComposite.c[1][0] * y +
                         fullComposite.c[2][0] * z + fullComposite.c[3][0];
        const float cy = fullComposite.c[0][1] * x + fullComposite.c[1][1] * y +
                         fullComposite.c[2][1] * z + fullComposite.c[3][1];
        const float cw = fullComposite.c[0][3] * x + fullComposite.c[1][3] * y +
                         fullComposite.c[2][3] * z + fullComposite.c[3][3];

        if (!std::isfinite(cw) || cw <= 1e-4f) return false;
        const float invW = 1.0f / cw;
        outNx = (cx * invW) / vpW;
        outNy = (cy * invW) / vpH;
        return std::isfinite(outNx) && std::isfinite(outNy);
    }

    bool projectWorldToCropNorm(double wx, double wy, double wz, float& outNx, float& outNy) const noexcept {
        if (!projectWorldToNorm(wx, wy, wz, outNx, outNy)) return false;
        if (hasCrop && cropW > 1.0f && cropH > 1.0f) {
            outNx = (outNx * vpW - cropX) / cropW;
            outNy = (outNy * vpH - cropY) / cropH;
        }
        return std::isfinite(outNx) && std::isfinite(outNy);
    }
};

struct SharedMapCamBlock {
    volatile LONG seq;
    uint32_t magic;
    uint32_t version;
    uint32_t gamePid;
    uint64_t gameHwnd;
    uint64_t timestampUs;
    uint32_t flags;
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
    float fullComposite[16];
    uint32_t mmActive;
    uint32_t mmHasCrop;
    float mmVpW;
    float mmVpH;
    float mmCropX;
    float mmCropY;
    float mmCropW;
    float mmCropH;
    float mmZPlane;
    float mmZScale;
    float mmPlayerWx;
    float mmPlayerWy;
    float mmPlayerWz;
    float mmComposite[16];
};

inline void write_shared_map_cam(
    SharedMapCamBlock* blk,
    const NativeMapSnapshot& snap,
    uint32_t pid,
    uint64_t hwnd,
    uint64_t tsUs,
    const MinimapSnapshot* mm = nullptr) noexcept {
    if (!blk) return;
#if defined(_WIN32)
    InterlockedIncrement(&blk->seq);
    MemoryBarrier();
#else
    blk->seq += 1;
#endif
    blk->magic = kMapCamShmMagic;
    blk->version = kMapCamShmVersion;
    blk->gamePid = pid;
    blk->gameHwnd = hwnd;
    blk->timestampUs = tsUs;

    uint32_t fl = 0u;
    if (snap.supportedBuild) fl |= kFlagSupportedBuild;
    if (snap.mapMgrOpen)     fl |= kFlagMapMgrOpen;
    if (snap.active)         fl |= kFlagActive;
    if (snap.inInterior)     fl |= kFlagInInterior;
    if (snap.openingAnim)    fl |= kFlagOpeningAnim;
    if (snap.frameGen)       fl |= kFlagFrameGen;
    blk->flags = fl;

    blk->vpW = snap.vpW;
    blk->vpH = snap.vpH;
    blk->zPlane = snap.zPlane;
    blk->camCenterX = snap.camCenterX;
    blk->camCenterY = snap.camCenterY;
    blk->camZoom = snap.camZoom;
    blk->camHeadingDeg = snap.camHeadingDeg;
    blk->targetX = snap.targetX;
    blk->targetY = snap.targetY;
    blk->cursorX = snap.cursorX;
    blk->cursorY = snap.cursorY;
    std::memcpy(blk->fullComposite, snap.fullComposite.c, sizeof(blk->fullComposite));

    if (mm && mm->active) {
        blk->mmActive = 1u;
        blk->mmHasCrop = mm->hasCrop ? 1u : 0u;
        blk->mmVpW = mm->vpW;
        blk->mmVpH = mm->vpH;
        blk->mmCropX = mm->cropX;
        blk->mmCropY = mm->cropY;
        blk->mmCropW = mm->cropW;
        blk->mmCropH = mm->cropH;
        blk->mmZPlane = mm->zPlane;
        blk->mmZScale = mm->zScale;
        blk->mmPlayerWx = mm->playerWx;
        blk->mmPlayerWy = mm->playerWy;
        blk->mmPlayerWz = mm->playerWz;
        std::memcpy(blk->mmComposite, mm->fullComposite.c, sizeof(blk->mmComposite));
    } else {
        blk->mmActive = 0u;
        blk->mmHasCrop = 0u;
        blk->mmVpW = 0.0f;
        blk->mmVpH = 0.0f;
        blk->mmCropX = 0.0f;
        blk->mmCropY = 0.0f;
        blk->mmCropW = 0.0f;
        blk->mmCropH = 0.0f;
        blk->mmZPlane = 0.0f;
        blk->mmZScale = -1.0f;
        blk->mmPlayerWx = 0.0f;
        blk->mmPlayerWy = 0.0f;
        blk->mmPlayerWz = 0.0f;
        std::memset(blk->mmComposite, 0, sizeof(blk->mmComposite));
    }

#if defined(_WIN32)
    MemoryBarrier();
    InterlockedIncrement(&blk->seq);
#else
    blk->seq += 1;
#endif
}

inline bool read_shared_map_cam(
    const SharedMapCamBlock* blk,
    NativeMapSnapshot& outSnap,
    uint32_t& outPid,
    uint64_t& outHwnd,
    uint64_t& outTsUs,
    MinimapSnapshot* outMm = nullptr) noexcept {
    if (!blk) return false;
    for (int attempt = 0; attempt < 4; ++attempt) {
        const LONG s1 = blk->seq;
        if ((s1 & 1L) != 0L) {
#if defined(_WIN32)
            YieldProcessor();
#endif
            continue;
        }
#if defined(_WIN32)
        MemoryBarrier();
#endif
        SharedMapCamBlock copy{};
        std::memcpy(&copy, const_cast<const SharedMapCamBlock*>(blk), sizeof(copy));
#if defined(_WIN32)
        MemoryBarrier();
#endif
        const LONG s2 = blk->seq;
        if (s1 != s2) {
            continue;
        }
        if (copy.magic != kMapCamShmMagic || copy.version != kMapCamShmVersion) {
            return false;
        }
        outPid = copy.gamePid;
        outHwnd = copy.gameHwnd;
        outTsUs = copy.timestampUs;
        outSnap = NativeMapSnapshot{};
        outSnap.supportedBuild = (copy.flags & kFlagSupportedBuild) != 0;
        outSnap.mapMgrOpen     = (copy.flags & kFlagMapMgrOpen) != 0;
        outSnap.active         = (copy.flags & kFlagActive) != 0;
        outSnap.inInterior     = (copy.flags & kFlagInInterior) != 0;
        outSnap.openingAnim    = (copy.flags & kFlagOpeningAnim) != 0;
        outSnap.frameGen       = (copy.flags & kFlagFrameGen) != 0;
        outSnap.vpW            = copy.vpW;
        outSnap.vpH            = copy.vpH;
        outSnap.zPlane         = copy.zPlane;
        outSnap.camCenterX     = copy.camCenterX;
        outSnap.camCenterY     = copy.camCenterY;
        outSnap.camZoom        = copy.camZoom;
        outSnap.camHeadingDeg  = copy.camHeadingDeg;
        outSnap.targetX        = copy.targetX;
        outSnap.targetY        = copy.targetY;
        outSnap.cursorX        = copy.cursorX;
        outSnap.cursorY        = copy.cursorY;
        std::memcpy(outSnap.fullComposite.c, copy.fullComposite, sizeof(outSnap.fullComposite.c));
        if (outMm) {
            *outMm = MinimapSnapshot{};
            outMm->active   = (copy.mmActive != 0u);
            outMm->hasCrop  = (copy.mmHasCrop != 0u);
            outMm->vpW      = copy.mmVpW;
            outMm->vpH      = copy.mmVpH;
            outMm->cropX    = copy.mmCropX;
            outMm->cropY    = copy.mmCropY;
            outMm->cropW    = copy.mmCropW;
            outMm->cropH    = copy.mmCropH;
            outMm->zPlane   = copy.mmZPlane;
            outMm->zScale   = copy.mmZScale;
            outMm->playerWx = copy.mmPlayerWx;
            outMm->playerWy = copy.mmPlayerWy;
            outMm->playerWz = copy.mmPlayerWz;
            std::memcpy(outMm->fullComposite.c, copy.mmComposite, sizeof(outMm->fullComposite.c));
        }
        return true;
    }
    return false;
}

inline double compute_world_meters_per_px(
    const NativeMapSnapshot& snap,
    float viewW,
    float viewH) noexcept {
    if (!snap.active || viewW <= 1.0f || viewH <= 1.0f) return 0.0;
    double wx1 = 0.0, wy1 = 0.0, wx2 = 0.0, wy2 = 0.0;
    if (snap.unprojectNormToWorld(0.4f, 0.5f, wx1, wy1) &&
        snap.unprojectNormToWorld(0.6f, 0.5f, wx2, wy2)) {
        const double pxSpan = 0.2 * static_cast<double>(viewW);
        const double dist = std::hypot(wx2 - wx1, wy2 - wy1);
        if (pxSpan > 1e-3 && std::isfinite(dist) && dist > 1e-4) {
            return dist / pxSpan;
        }
    }
    if (snap.unprojectNormToWorld(0.5f, 0.4f, wx1, wy1) &&
        snap.unprojectNormToWorld(0.5f, 0.6f, wx2, wy2)) {
        const double pxSpan = 0.2 * static_cast<double>(viewH);
        const double dist = std::hypot(wx2 - wx1, wy2 - wy1);
        if (pxSpan > 1e-3 && std::isfinite(dist) && dist > 1e-4) {
            return dist / pxSpan;
        }
    }
    return 0.0;
}

class WorldClusterGrid {
public:
    void reset() noexcept {
        m_cellMeters = 0.0;
        m_clusteringActive = false;
    }

    bool update(
        double metersPerPx,
        float dpiScale,
        size_t filteredPinCount,
        size_t visiblePinCount,
        bool clusterEnabled,
        double& outCellMeters) noexcept {
        if (!clusterEnabled || metersPerPx <= 1e-6 || !std::isfinite(metersPerPx)) {
            m_clusteringActive = false;
            m_cellMeters = 0.0;
            outCellMeters = 0.0;
            return false;
        }

        const bool denseDataset = (filteredPinCount > 350);
        if (!m_clusteringActive) {
            if (denseDataset) {
                if (metersPerPx > 0.30 || visiblePinCount > 140) {
                    m_clusteringActive = true;
                }
            } else if (visiblePinCount > 140 || metersPerPx > 1.35) {
                m_clusteringActive = true;
            }
        } else {
            if (denseDataset) {
                if (metersPerPx < 0.22 && visiblePinCount < 90) {
                    m_clusteringActive = false;
                }
            } else if (visiblePinCount < 100 && metersPerPx < 1.05) {
                m_clusteringActive = false;
            }
        }

        if (!m_clusteringActive) {
            m_cellMeters = 0.0;
            outCellMeters = 0.0;
            return false;
        }

        const double targetPx = (filteredPinCount > 600 ? 96.0 : 74.0) * static_cast<double>(clamp_val(dpiScale, 0.75f, 3.0f));
        const double desiredMeters = metersPerPx * targetPx;

        if (m_cellMeters <= 0.0) {
            static constexpr double kTiers[] = {32.0, 64.0, 128.0, 256.0, 512.0, 1024.0, 2048.0, 4096.0};
            double chosen = 4096.0;
            for (double tier : kTiers) {
                if (tier >= desiredMeters * 0.85) {
                    chosen = tier;
                    break;
                }
            }
            m_cellMeters = clamp_val(chosen, 32.0, 4096.0);
        } else {
            while (desiredMeters > m_cellMeters * 1.40 && m_cellMeters < 4096.0) {
                m_cellMeters *= 2.0;
            }
            while (desiredMeters < m_cellMeters * 0.62 && m_cellMeters > 32.0) {
                m_cellMeters *= 0.5;
            }
            m_cellMeters = clamp_val(m_cellMeters, 32.0, 4096.0);
        }

        outCellMeters = m_cellMeters;
        return true;
    }

    static uint64_t worldCellKey(double wx, double wy, double cellMeters) noexcept {
        if (cellMeters <= 1e-6 || !std::isfinite(wx) || !std::isfinite(wy)) return 0ULL;
        const int64_t gx = static_cast<int64_t>(std::floor(wx / cellMeters));
        const int64_t gy = static_cast<int64_t>(std::floor(wy / cellMeters));
        return (static_cast<uint64_t>(static_cast<uint32_t>(gx)) << 32) |
               static_cast<uint64_t>(static_cast<uint32_t>(gy));
    }

private:
    double m_cellMeters = 0.0;
    bool m_clusteringActive = false;
};

}  // namespace lootgoblin_map
