// MIT License attribution:
// Direct2D/DirectComposition 3D map overlay pipeline, CameraSyncBuffer alignment, and AutoSyncDelay
// adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): frame-time auto sync delay formula
#pragma once

#include <windows.h>
#include <string>
#include <cctype>
#include <unordered_set>

namespace lootgoblin_overlay {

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
    std::string filterKey;
    std::string iconKey;
    std::wstring nameW;
    std::wstring catW;
    double wx = 0.0;
    double wy = 0.0;
    double wz = 12.0;
    double gpsZ = 20.0;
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
    std::wstring filterName;
    bool hasFilters = false;
    bool hideFound = false;
    bool showCheckmarks = true;
    bool clusterEnabled = true;
    int gpsKey = 118;
    int markKey = 119;
    int menuKey = 78;
    int delayLessKey = 219;
    int delayMoreKey = 221;
    int syncDelayMs = -1;
    bool minimapBlips = false;
    bool showMinimapIcons = true;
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
    double wpZ = 12.0;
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
        if (!pin.filterKey.empty()) return st.activeCategories.count(pin.filterKey) != 0;
        if (st.activeCategories.find(pin.cat) != st.activeCategories.end()) return true;
        if (pin.cat.rfind("cardset:", 0) == 0 && st.activeCategories.find("cards") != st.activeCategories.end()) return true;
        if (pin.cat == "treasures" && st.activeCategories.find("kenton") != st.activeCategories.end()) return true;
        if (pin.cat == "unique-weapons" && st.activeCategories.find("weapons") != st.activeCategories.end()) return true;
        if (pin.cat == "tattoo-magazines" && st.activeCategories.find("style-magazines") != st.activeCategories.end()) return true;
        if (pin.cat == "gang-operations" && st.activeCategories.find("gangs") != st.activeCategories.end()) return true;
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

} // namespace lootgoblin_overlay
