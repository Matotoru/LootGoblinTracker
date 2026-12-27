// MIT License attribution:
// Direct2D/DirectComposition 3D map overlay pipeline, CameraSyncBuffer alignment, and AutoSyncDelay
// adapted from:
//   - LeonidaInteractiveMap Contributors (MIT)
//   - Dimouch-Mod / Leonida-Map-Tracker (MIT): https://github.com/dimouch-design/Leonida-Map-Tracker
//   - Logard0 / Leonida-Map-Tracker-3D (MIT): frame-time auto sync delay formula
#pragma once

#include "overlay_state.h"
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <unordered_map>
#include <vector>
#include <string_view>

namespace lootgoblin_overlay {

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

// Read exactly one direct JSON scalar, distinguishing an absent legacy field
// from duplicate/malformed data. Token comparison does not coerce strings,
// fractions, booleans or prefixes into integer status flags.
enum class ScalarField { Missing, Invalid, Valid };
inline ScalarField ReadDirectScalar(const std::string& json, const char* key,
                                    size_t start, size_t limit, std::string& token) {
    const auto lim=(std::min)(json.size(),limit);
    size_t i=start;
    int depth=0, arrays=0;
    bool seen=false;
    token.clear();
    while (i<lim) {
        const char ch=json[i];
        if (ch=='{') { ++depth; ++i; continue; }
        if (ch=='}') { --depth; ++i; continue; }
        if (ch=='[') { ++arrays; ++i; continue; }
        if (ch==']') { --arrays; ++i; continue; }
        if (ch!='"') { ++i; continue; }
        const auto name=ReadJsonStringAt(json,i);
        if (i>lim) return ScalarField::Invalid;
        if (depth!=1 || arrays!=0 || name!=key) continue;
        auto colon=json.find_first_not_of(" \t\r\n",i);
        if (colon==std::string::npos || colon>=lim || json[colon]!=':') continue;
        if (seen) return ScalarField::Invalid;
        seen=true;
        const auto value=json.find_first_not_of(" \t\r\n",colon+1);
        if (value==std::string::npos || value>=lim) return ScalarField::Invalid;
        size_t end=value;
        if (json[value]=='"') {
            ReadJsonStringAt(json,end);
            if (end<=value+1 || end>lim || json[end-1]!='"') return ScalarField::Invalid;
        } else {
            end=json.find_first_of(" \t\r\n,}",value);
            if (end==std::string::npos || end>lim || end==value) return ScalarField::Invalid;
        }
        const auto delim=json.find_first_not_of(" \t\r\n",end);
        if (delim==std::string::npos || delim>=lim || (json[delim]!=',' && json[delim]!='}'))
            return ScalarField::Invalid;
        token=json.substr(value,end-value);
        i=end;
    }
    return seen ? ScalarField::Valid : ScalarField::Missing;
}

inline size_t FindPinsArrayKey(const std::string& json) {
    // Match a direct property, not a quoted profile/slot value named "pins".
    size_t i=0;
    int depth=0, arrays=0;
    while (i<json.size()) {
        const auto start=i;
        const char ch=json[i];
        if (ch=='{') { ++depth; ++i; continue; }
        if (ch=='}') { --depth; ++i; continue; }
        if (ch=='[') { ++arrays; ++i; continue; }
        if (ch==']') { --arrays; ++i; continue; }
        if (ch!='"') { ++i; continue; }
        const auto name=ReadJsonStringAt(json,i);
        if (depth!=1 || arrays!=0 || name!="pins") continue;
        const auto colon=json.find_first_not_of(" \t\r\n",i);
        if (colon==std::string::npos || json[colon]!=':') continue;
        const auto value=json.find_first_not_of(" \t\r\n",colon+1);
        if (value==std::string::npos || json[value]!='[') return std::string::npos;
        return start;
    }
    return std::string::npos;
}

inline bool ReadOverlayPinScope(const std::string& json, OverlayPinScope& scope) {
    scope={};
    std::string profile,slot,sync,version;
    // The full pins array is last on the wire. Restrict scope parsing to its
    // short header rather than re-scanning thousands of pin objects.
    const auto end=FindPinsArrayKey(json);
    const auto a=ReadDirectScalar(json,"profile",0,end,profile);
    const auto b=ReadDirectScalar(json,"slot",0,end,slot);
    const auto c=ReadDirectScalar(json,"gameSync",0,end,sync);
    const auto d=ReadDirectScalar(json,"scopeVersion",0,end,version);
    if (a==ScalarField::Missing && b==ScalarField::Missing && c==ScalarField::Missing && d==ScalarField::Missing) return true;
    if (a!=ScalarField::Valid || b!=ScalarField::Valid || c!=ScalarField::Valid ||
        profile.empty() || profile.front()!='"' || (sync!="true" && sync!="false")) return false;
    size_t pos=0;
    scope.profile=ReadJsonStringAt(profile,pos);
    if (scope.profile.empty() || scope.profile.size()>256 ||
        scope.profile.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")!=std::string::npos)
        return false;
    scope.slotIsNull=slot=="null";
    if (!scope.slotIsNull) {
        if (slot.empty() || slot.front()!='"') return false;
        pos=0;
        scope.slot=ReadJsonStringAt(slot,pos);
        if (scope.slot.empty() || scope.slot.size()>4096) return false;
    }
    scope.gameSync=sync=="true";
    if (d==ScalarField::Missing) return true; // legacy read-only
    if (d!=ScalarField::Valid || version.empty() || version.front()!='"') return false;
    pos=0;
    scope.scopeVersion=ReadJsonStringAt(version,pos);
    if (scope.scopeVersion.empty() || scope.scopeVersion.size()>256) return false;
    scope.valid=true;
    return true;
}
inline std::string ScopedMarkFields(const OverlayPinScope& scope,bool found) {
    return std::string(",\"found\":")+(found?"true":"false")+",\"profile\":\""+JsonEscape(scope.profile)+
        "\",\"slot\":"+(scope.slotIsNull?"null":"\""+JsonEscape(scope.slot)+"\"")+
        ",\"gameSync\":"+(scope.gameSync?"true":"false")+",\"scopeVersion\":\""+
            JsonEscape(scope.scopeVersion)+"\"}";
}
inline std::string EncounterToggleJson(const OverlayPin& pin,const OverlayPinScope& scope,int status) {
    if (!scope.valid || scope.scopeVersion.empty() || !IsRandomEncounter(pin) || pin.id.empty() || status<0 || status>2) return {};
    return "{\"id\":\""+JsonEscape(pin.id)+"\",\"encounterStatus\":"+std::to_string(status)+
        ScopedMarkFields(scope,status==2);
}
inline std::string PinToggleJson(const OverlayPin& pin,const OverlayPinScope& scope) {
    if (!scope.valid || scope.scopeVersion.empty() || IsRandomEncounter(pin) || pin.id.empty()) return {};
    return "{\"id\":\""+JsonEscape(pin.id)+"\""+ScopedMarkFields(scope,!pin.found);
}

inline bool ReadEncounterGroup(const std::string& json,size_t start,size_t end,OverlayPin& pin,bool typedStatus) {
    // Usual non-group pins need not be re-scanned three extra times.
    const std::string_view obj(json.data()+start,end-start);
    if (obj.find("\"encounterGroup")==std::string_view::npos && obj.find("\\u")==std::string_view::npos)
        return true;
    std::string id,name,size;
    const auto a=ReadDirectScalar(json,"encounterGroupId",start,end,id);
    const auto b=ReadDirectScalar(json,"encounterGroupName",start,end,name);
    const auto c=ReadDirectScalar(json,"encounterGroupSize",start,end,size);
    if (a==ScalarField::Missing && b==ScalarField::Missing && c==ScalarField::Missing) return true;
    if (!IsRandomEncounter(pin) || !typedStatus || a!=ScalarField::Valid || id.empty() || id.front()!='"')
        return false;
    size_t pos=0;
    const auto group=ReadJsonStringAt(id,pos);
    if (group.empty() || group.size()>128 ||
        group.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789._:-")!=std::string::npos ||
        group.find_first_of("abcdefghijklmnopqrstuvwxyz0123456789")!=0)
        return false;
    pin.encounterGroupId=group;
    if (b!=ScalarField::Missing) {
        if (b!=ScalarField::Valid || name.empty() || name.front()!='"') return false;
        pos=0;
        const auto label=ReadJsonStringAt(name,pos);
        if (label.empty() || label.size()>1024 ||
            std::any_of(label.begin(),label.end(),[](unsigned char ch){return ch<0x20||ch==0x7f;}))
            return false;
        pin.encounterGroupNameW=Utf8ToWide(label);
        if (pin.encounterGroupNameW.empty()) return false;
    }
    if (c!=ScalarField::Missing) {
        if (c!=ScalarField::Valid || size.empty() || size.size()>6 || size[0]=='0' ||
            size.find_first_not_of("0123456789")!=std::string::npos)
            return false;
        const int n=std::stoi(size);
        if (n<2 || n>100000) return false;
        pin.encounterGroupSize=n;
    }
    return true;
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

inline void ParsePinsJson(const std::string& json, std::vector<OverlayPin>& out) {
    out.clear();
    const size_t keyPos=FindPinsArrayKey(json);
    if (keyPos==std::string::npos) return;
    size_t pos = json.find('[',keyPos+6);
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
        pin.filterKey = JsonExtractString(json, "filterKey", objStart, objEnd);
        pin.cat = JsonExtractString(json, "c", objStart, objEnd);
        for (char& ch : pin.cat) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        pin.iconKey = JsonExtractString(json, "ic", objStart, objEnd);
        if (pin.iconKey.empty()) pin.iconKey = "landmark";
        pin.wx = JsonExtractNumber(json, "wx", 0.0, objStart, objEnd);
        pin.wy = JsonExtractNumber(json, "wy", 0.0, objStart, objEnd);
        pin.wz = JsonExtractNumber(json, "wz", 12.0, objStart, objEnd);
        pin.gpsZ = JsonExtractNumber(json, "gpsZ", 20.0, objStart, objEnd);
        pin.found = (JsonExtractNumber(json, "f", 0.0, objStart, objEnd) >= 0.5);
        bool typedStatus=false;
        if (IsRandomEncounter(pin)) {
            std::string token;
            const auto field=ReadDirectScalar(json,"encounterStatus",objStart,objEnd,token);
            if (field==ScalarField::Missing) {
                std::string foundToken;
                const auto old=ReadDirectScalar(json,"f",objStart,objEnd,foundToken);
                if (old==ScalarField::Invalid ||
                    (old==ScalarField::Valid && foundToken!="0" && foundToken!="1")) continue;
                SetEncounterStatus(pin,old==ScalarField::Valid && foundToken=="1"?2:0);
            } else {
                if (field!=ScalarField::Valid || (token!="0" && token!="1" && token!="2")) continue;
                const int status=token[0]-'0';
                std::string foundToken;
                if (ReadDirectScalar(json,"f",objStart,objEnd,foundToken)!=ScalarField::Valid ||
                    foundToken!=(status==2?"1":"0")) continue;
                SetEncounterStatus(pin,status);
                typedStatus=true;
            }
        }
        else {
            // Do not silently interpret an encounter-only field on a normal pin.
            std::string unused;
            if (ReadDirectScalar(json,"encounterStatus",objStart,objEnd,unused)!=ScalarField::Missing) continue;
        }
        if (!ReadEncounterGroup(json,objStart,objEnd,pin,typedStatus)) continue;
        pin.nameW = Utf8ToWide(nm.empty() ? pin.id : nm);
        pin.catW = Utf8ToWide(pin.cat);
        out.push_back(std::move(pin));
    }
}

// Full HTTP API returns {ok:true,count:N,pins:[...]}. Never replace the
// existing snapshot with the prefix of a failed or incomplete response.
inline bool ParseFullPinsSnapshot(const std::string& json, std::vector<OverlayPin>& out, OverlayPinScope* scope=nullptr) {
    out.clear();
    if (scope) *scope={};
    const auto tail=json.find_last_not_of(" \t\r\n");
    if (tail==std::string::npos || json[tail]!='}' || !tail ||
        !JsonExtractBool(json,"ok",false)) return false;
    const auto endArray=json.find_last_not_of(" \t\r\n",tail-1);
    if (endArray==std::string::npos || json[endArray]!=']') return false;
    const double count=JsonExtractNumber(json,"count",-1);
    if (!std::isfinite(count) || count<=0) return false;
    ParsePinsJson(json,out);
    if (static_cast<double>(out.size())!=count) { out.clear(); return false; }
    // A Full snapshot always contains every physical alternative. Never use
    // incomplete, conflicting or duplicate member rows as a logical event.
    struct GroupCheck {const OverlayPin* first;size_t count;};
    std::unordered_set<std::string> seenIds;
    std::unordered_map<std::string,GroupCheck> groups;
    seenIds.reserve(out.size());
    for (const auto& pin:out) {
        if (!seenIds.emplace(pin.id).second) { out.clear(); return false; }
        if (!IsLinkedEncounter(pin)) continue;
        const auto inserted=groups.emplace(pin.encounterGroupId,GroupCheck{&pin,1});
        if (!inserted.second) {
            auto& g=inserted.first->second;
            if (g.first->encounterStatus!=pin.encounterStatus ||
                g.first->encounterGroupNameW!=pin.encounterGroupNameW ||
                g.first->encounterGroupSize!=pin.encounterGroupSize) { out.clear(); return false; }
            ++g.count;
        }
    }
    for (const auto& group:groups) {
        const auto& g=group.second;
        if (g.count<2 || (g.first->encounterGroupSize>0 &&
            g.count!=static_cast<size_t>(g.first->encounterGroupSize))) { out.clear(); return false; }
    }
    OverlayPinScope decoded;
    if (!ReadOverlayPinScope(json,decoded)) { out.clear(); return false; }
    if (scope) *scope=std::move(decoded);
    return true;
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

} // namespace lootgoblin_overlay
