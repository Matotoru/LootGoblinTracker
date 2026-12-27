// MIT License attribution:
// Direct2D/DirectComposition 3D map overlay pipeline, CameraSyncBuffer alignment, and AutoSyncDelay
// adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): frame-time auto sync delay formula
#pragma once

// Included after NativeOverlayHost inside lootgoblin_overlay.
inline void NativeOverlayHost::PostHttpJsonAsync(const wchar_t* pathW, const std::string& json, bool refreshManualPins) {
    if (!running_.load()) return;
    const unsigned short p = port_;
    const std::wstring endpoint = pathW;
    activeWorkers_.fetch_add(1);
    std::thread([this, p, endpoint, json, refreshManualPins]() {
        HINTERNET sess = WinHttpOpen(L"LootGoblinOverlay/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
        if (sess && !WinHttpSetTimeouts(sess,1000,1000,1500,1500)) {
            WinHttpCloseHandle(sess); sess=nullptr;
        }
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
        // No optimistic pin edits. Success, stale-scope conflict and
        // transport failure all trigger authoritative readback.
        if (refreshManualPins) {
            {
                std::lock_guard<std::mutex> lk(mu_);
                manualPostPending_=false;
                pinsScope_.valid=false;
            }
            FetchPinsAsync();
        }
        activeWorkers_.fetch_sub(1);
    }).detach();
}

inline void NativeOverlayHost::TogglePinFromSnapshot(const std::shared_ptr<const std::vector<OverlayPin>>& framePins,const OverlayPin& pin) {
    std::string body;
    {
        std::lock_guard<std::mutex> lk(mu_);
        if (!running_.load() || !framePins || framePins!=pinsSnapshot_ || !pinsScope_.valid || manualPostPending_)
            return;
        // Only a stable, exact id from the current immutable pin snapshot.
        const auto actual=std::find_if(framePins->begin(),framePins->end(),[&](const OverlayPin& p){return p.id==pin.id;});
        if (actual==framePins->end()) return;
        body=IsRandomEncounter(*actual) ? EncounterToggleJson(*actual,pinsScope_,NextEncounterStatus(*actual))
            : PinToggleJson(*actual,pinsScope_);
        manualPostPending_=!body.empty();
    }
    if (!body.empty()) PostHttpJsonAsync(L"/api/overlay/pin-toggle",body,true);
}

inline void NativeOverlayHost::FetchPinsAsync() {
    {
        std::lock_guard<std::mutex> lk(mu_);
        if (!running_.load()) return;
        pinsScope_.valid=false;
        if (!pinsFetchState_.request()) return;
    }
    const unsigned short p = port_;
    activeWorkers_.fetch_add(1);
    std::thread([this, p]() {
        for (;;) {
            if (!running_.load()) {
                std::lock_guard<std::mutex> lk(mu_);
                pinsFetchState_.finish(false,false);
                break;
            }
            std::string body;
            bool completeResponse = false;
            HINTERNET sess = WinHttpOpen(L"LootGoblinPins/1.0", WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0);
            if (sess && !WinHttpSetTimeouts(sess,1000,1000,1500,1500)) {
                WinHttpCloseHandle(sess); sess=nullptr;
            }
            if (sess) {
                HINTERNET conn = WinHttpConnect(sess, L"127.0.0.1", p, 0);
                if (conn) {
                    HINTERNET req = WinHttpOpenRequest(conn, L"GET", L"/api/overlay/pins?full=1", nullptr, nullptr, nullptr, 0);
                    if (req) {
                        DWORD status = 0, bytes = sizeof(status);
                        if (WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
                            WinHttpReceiveResponse(req, nullptr) &&
                            WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                WINHTTP_HEADER_NAME_BY_INDEX, &status, &bytes, WINHTTP_NO_HEADER_INDEX) &&
                            status == 200) {
                            char chunk[16384];
                            DWORD avail = 0;
                            while (running_.load() && WinHttpQueryDataAvailable(req, &avail)) {
                                if (!avail) { completeResponse = true; break; }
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
            std::vector<OverlayPin> parsed;
            OverlayPinScope parsedScope;
            const bool usable = completeResponse && running_.load() && ParseFullPinsSnapshot(body,parsed,&parsedScope);
            bool retry = false;
            {
                std::lock_guard<std::mutex> lk(mu_);
                const auto finish = pinsFetchState_.finish(running_.load(), usable);
                if (finish.publish) {
                    pinsSnapshot_ = std::make_shared<const std::vector<OverlayPin>>(std::move(parsed));
                    pinsScope_=std::move(parsedScope);
                }
                retry = finish.retry;
            }
            if (!retry) break;
        }
        activeWorkers_.fetch_sub(1);
    }).detach();
}

inline void NativeOverlayHost::ApplyNotificationConfigJson(const std::string& json) {
    state_.notifEnabled = JsonExtractBool(json, "enabled", state_.notifEnabled);
    std::string pos = JsonExtractString(json, "position");
    if (!pos.empty()) state_.notifPosition = pos;
    std::string sz = JsonExtractString(json, "size");
    if (!sz.empty()) state_.notifSize = sz;
    state_.notifDurationMs = static_cast<int>(JsonExtractNumber(json, "durationMs", state_.notifDurationMs));
    state_.notifSound = JsonExtractBool(json, "sound", state_.notifSound);
}

inline void NativeOverlayHost::ApplyOverlayConfigJson(const std::string& json) {
    state_.filterName = Utf8ToWide(JsonExtractString(json, "filterName"));
    state_.hasFilters = JsonExtractNumber(json, "filterCount", 0) > 0;
    std::string pr = JsonExtractString(json, "preset");
    if (!pr.empty()) state_.preset = pr;
    state_.hideFound = JsonExtractBool(json, "hideFound", state_.hideFound);
    state_.showCheckmarks = JsonExtractBool(json, "showCheckmarks", state_.showCheckmarks);
    state_.clusterEnabled = JsonExtractBool(json, "clusterEnabled", state_.clusterEnabled);
    state_.minimapBlips = JsonExtractBool(json, "minimapBlips", state_.minimapBlips);
    state_.showMinimapIcons = JsonExtractBool(json, "showMinimapIcons", state_.showMinimapIcons);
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
    state_.gpsKey = static_cast<int>(JsonExtractNumber(json, "gpsKey", state_.gpsKey));
    state_.markKey = static_cast<int>(JsonExtractNumber(json, "markKey", state_.markKey));
    state_.menuKey = static_cast<int>(JsonExtractNumber(json, "menuKey", state_.menuKey));
    state_.delayLessKey = static_cast<int>(JsonExtractNumber(json, "delayLessKey", state_.delayLessKey));
    state_.delayMoreKey = static_cast<int>(JsonExtractNumber(json, "delayMoreKey", state_.delayMoreKey));
    state_.lowGpuMode = JsonExtractBool(json, "lowGpuMode", state_.lowGpuMode);
    std::string lg = JsonExtractString(json, "lang");
    if (lg == "ru" || lg == "en") {
        state_.lang = lg;
        isRu_.store(lg == "ru");
    }
}

inline void NativeOverlayHost::ApplyWaypointJson(const std::string& json) {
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
    const double wz = JsonExtractNumber(json, "wz", NAN, objStart, objEnd);
    state_.wpZ = std::isfinite(wz) ? wz : JsonExtractNumber(json, "z", 12.0, objStart, objEnd);
    std::string nm = JsonExtractString(json, "name", objStart, objEnd);
    state_.wpNameW = Utf8ToWide(nm);
}

inline bool NativeOverlayHost::ApplyPinsDeltaJson(const std::string& json) {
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
            std::string encounterToken;
            if (ReadDirectScalar(json,"encounterStatus",objStart,pos,encounterToken)!=ScalarField::Missing) continue;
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
            // The old boolean delta has no occurrence state or manual scope.
            if (!IsRandomEncounter(p) && PinMatchesKey(p, normUpd) && p.found != upd.second) {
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

inline void NativeOverlayHost::HandleSseEvent(const std::string& evName, const std::string& data) {
    bool wake = false;
    bool playBeep = false;
    bool needPinsRefresh = false;
    {
        std::lock_guard<std::mutex> lk(mu_);
        const bool prevMapShowing = state_.shmConnected ? state_.shmMapActive : state_.gameMapOpen;
        const bool prevDrawer = state_.isNativeMode && (!state_.autoOnGameMap || prevMapShowing || state_.forceShow);

        if (evName == "init") {
            pinsScope_.valid=false;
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
            pinsFetchState_.invalidate();
            if (ApplyPinsDeltaJson(data)) wake = true;
            if (!pinsSnapshot_ || data.find("\"encounterStatus\"")!=std::string::npos) {
                pinsScope_.valid=false;
                needPinsRefresh = true;
            }
        } else if (evName == "notification_config") {
            ApplyNotificationConfigJson(data);
            wake = true;
        } else if (evName == "progress_update" || evName == "overlay_pins_refresh") {
            // Marking from a rendered snapshot while profile/slot refresh is
            // pending must not apply to a different manual scope.
            pinsScope_.valid=false;
            needPinsRefresh = true;
        } else if (evName == "overlay_manual_toggle") {
            pinsFetchState_.invalidate();
            if (!pinsSnapshot_) needPinsRefresh = true;
            const std::string normTid = NormalizePinMatchKey(JsonExtractString(data, "id"));
            const bool found = JsonExtractBool(data, "found", false);
            const bool encounterPayload=data.find("\"encounterStatus\"")!=std::string::npos;
            if (encounterPayload || !pinsScope_.valid ||
                JsonExtractString(data,"scopeVersion")!=pinsScope_.scopeVersion) {
                pinsScope_.valid=false;
                needPinsRefresh=true;
            } else if (!normTid.empty() && pinsSnapshot_) {
                auto copy = std::make_shared<std::vector<OverlayPin>>(*pinsSnapshot_);
                bool changed = false;
                for (auto& p : *copy) {
                    if (IsRandomEncounter(p)) {
                        if (NormalizePinMatchKey(p.id)==normTid) {
                            pinsScope_.valid=false;
                            needPinsRefresh=true;
                        }
                        continue;
                    }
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
                for (const auto& queued : toasts_) {
                    if (queued.title == t.title && queued.collection == t.collection &&
                        queued.complete == t.complete && queued.done == t.done && queued.total == t.total) return;
                }
                if (toasts_.size() >= 12) toasts_.erase(toasts_.begin() + 3);
                if (toasts_.size() < 3) t.startedAt = GetTickCount64();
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

inline void NativeOverlayHost::SseLoop() {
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
