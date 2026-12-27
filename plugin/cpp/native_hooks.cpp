#include "native_hooks.h"
#include "murmurhash3.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <fstream>
#include <sstream>

namespace lootgoblin {

namespace {

std::string trim(std::string s) {
    auto not_space = [](unsigned char ch) { return !std::isspace(ch); };
    s.erase(s.begin(), std::find_if(s.begin(), s.end(), not_space));
    s.erase(std::find_if(s.rbegin(), s.rend(), not_space).base(), s.end());
    return s;
}

std::vector<std::string> split_csv(const std::string& s) {
    std::vector<std::string> parts;
    std::stringstream ss(s);
    std::string item;
    while (std::getline(ss, item, ',')) {
        parts.push_back(trim(item));
    }
    return parts;
}

std::string read_whole_file(const std::string& path, bool& ok) {
    std::ifstream in(path, std::ios::in | std::ios::binary);
    if (!in.is_open()) {
        ok = false;
        return {};
    }
    std::ostringstream oss;
    oss << in.rdbuf();
    ok = true;
    return oss.str();
}

// Minimal JSON string-field extractor for flat objects inside pickup_natives.json.
bool extract_json_string(const std::string& obj, const std::string& key, std::string& out) {
    const std::string needle = "\"" + key + "\"";
    std::size_t pos = obj.find(needle);
    if (pos == std::string::npos) return false;
    pos = obj.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    ++pos;
    while (pos < obj.size() && std::isspace(static_cast<unsigned char>(obj[pos]))) ++pos;
    if (pos >= obj.size() || obj[pos] != '"') return false;
    ++pos;
    std::string val;
    while (pos < obj.size()) {
        char c = obj[pos++];
        if (c == '\\' && pos < obj.size()) {
            val.push_back(obj[pos++]);
            continue;
        }
        if (c == '"') {
            out = val;
            return true;
        }
        val.push_back(c);
    }
    return false;
}

bool extract_json_int(const std::string& obj, const std::string& key, int& out) {
    const std::string needle = "\"" + key + "\"";
    std::size_t pos = obj.find(needle);
    if (pos == std::string::npos) return false;
    pos = obj.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    ++pos;
    while (pos < obj.size() && std::isspace(static_cast<unsigned char>(obj[pos]))) ++pos;
    char* end = nullptr;
    long v = std::strtol(obj.c_str() + pos, &end, 10);
    if (end == obj.c_str() + pos) return false;
    out = static_cast<int>(v);
    return true;
}

bool extract_json_bool(const std::string& obj, const std::string& key, bool& out) {
    const std::string needle = "\"" + key + "\"";
    std::size_t pos = obj.find(needle);
    if (pos == std::string::npos) return false;
    pos = obj.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    ++pos;
    while (pos < obj.size() && std::isspace(static_cast<unsigned char>(obj[pos]))) ++pos;
    if (obj.compare(pos, 4, "true") == 0) {
        out = true;
        return true;
    }
    if (obj.compare(pos, 5, "false") == 0) {
        out = false;
        return true;
    }
    return false;
}

uint64_t make_dedup_key(uint64_t native_id, uint64_t item_hash) noexcept {
    return native_id ^ (item_hash * 0x9E3779B97F4A7C15ULL);
}

}  // namespace

bool parse_u64_hex(const std::string& s, uint64_t& out) noexcept {
    std::string t = trim(s);
    if (t.empty()) return false;
    int base = 10;
    if (t.size() > 2 && t[0] == '0' && (t[1] == 'x' || t[1] == 'X')) {
        base = 16;
        t = t.substr(2);
    } else {
        // Accept bare 16-char hex strings as hex as well.
        bool all_hex = !t.empty();
        bool has_alpha = false;
        for (char c : t) {
            if (!std::isxdigit(static_cast<unsigned char>(c))) {
                all_hex = false;
                break;
            }
            if (std::isalpha(static_cast<unsigned char>(c))) {
                has_alpha = true;
            }
        }
        if (all_hex && (has_alpha || t.size() == 16)) {
            base = 16;
        }
    }
    if (t.empty()) return false;
    char* end = nullptr;
    unsigned long long v = std::strtoull(t.c_str(), &end, base);
    if (!end || *end != '\0') return false;
    out = static_cast<uint64_t>(v);
    return true;
}

void PickupHookManager::add_binding(const PickupNativeBinding& binding) {
    if (binding.native_id == 0) return;
    PickupNativeBinding copy = binding;
    if (copy.category.empty()) copy.category = "collectible";
    bindings_[copy.native_id] = std::move(copy);
}

void PickupHookManager::clear() noexcept {
    bindings_.clear();
    bound_ids_.clear();
    last_emit_by_key_.clear();
}

const PickupNativeBinding* PickupHookManager::find_binding(uint64_t native_id) const noexcept {
    auto it = bindings_.find(native_id);
    return it == bindings_.end() ? nullptr : &it->second;
}

std::vector<PickupNativeBinding> PickupHookManager::list_bindings() const {
    std::vector<PickupNativeBinding> out;
    out.reserve(bindings_.size());
    for (const auto& kv : bindings_) {
        out.push_back(kv.second);
    }
    std::sort(out.begin(), out.end(), [](const PickupNativeBinding& a, const PickupNativeBinding& b) {
        return a.native_id < b.native_id;
    });
    return out;
}

bool PickupHookManager::load_ini_text(const std::string& content) {
    std::istringstream iss(content);
    std::string line;
    std::size_t loaded = 0;
    while (std::getline(iss, line)) {
        // Strip comments starting with '#' or ';'.
        const std::size_t hash_pos = line.find('#');
        const std::size_t semi_pos = line.find(';');
        const std::size_t cut = std::min(hash_pos, semi_pos);
        if (cut != std::string::npos) {
            line.erase(cut);
        }
        line = trim(line);
        if (line.empty()) continue;
        if (line.front() == '[' && line.back() == ']') continue;

        const std::size_t eq = line.find('=');
        std::string lhs = (eq == std::string::npos) ? line : trim(line.substr(0, eq));
        std::string rhs = (eq == std::string::npos) ? "" : trim(line.substr(eq + 1));

        uint64_t native_id = 0;
        if (!parse_u64_hex(lhs, native_id) || native_id == 0) continue;

        PickupNativeBinding b{};
        b.native_id = native_id;
        b.category = "collectible";
        b.item_arg_index = 0;
        b.arg_is_string = false;

        if (!rhs.empty()) {
            const auto parts = split_csv(rhs);
            if (parts.size() >= 1 && !parts[0].empty()) b.category = parts[0];
            if (parts.size() >= 2 && !parts[1].empty()) b.item_arg_index = std::atoi(parts[1].c_str());
            if (parts.size() >= 3 && !parts[2].empty()) b.name = parts[2];
            if (parts.size() >= 4 && !parts[3].empty()) {
                b.arg_is_string = (parts[3] == "1" || parts[3] == "true" || parts[3] == "str");
            }
        }
        add_binding(b);
        ++loaded;
    }
    return loaded > 0;
}

bool PickupHookManager::load_ini_file(const std::string& path) {
    bool ok = false;
    const std::string text = read_whole_file(path, ok);
    if (!ok) return false;
    return load_ini_text(text);
}

bool PickupHookManager::load_json_text(const std::string& content) {
    const std::size_t arr_key = content.find("\"natives\"");
    if (arr_key == std::string::npos) return false;
    const std::size_t arr_start = content.find('[', arr_key);
    const std::size_t arr_end = content.rfind(']');
    if (arr_start == std::string::npos || arr_end == std::string::npos || arr_end <= arr_start) {
        return false;
    }

    std::size_t loaded = 0;
    std::size_t pos = arr_start + 1;
    while (pos < arr_end) {
        const std::size_t obj_start = content.find('{', pos);
        if (obj_start == std::string::npos || obj_start >= arr_end) break;
        const std::size_t obj_end = content.find('}', obj_start);
        if (obj_end == std::string::npos || obj_end > arr_end) break;

        const std::string obj = content.substr(obj_start, obj_end - obj_start + 1);
        std::string id_str;
        uint64_t native_id = 0;
        if (extract_json_string(obj, "native_id", id_str) && parse_u64_hex(id_str, native_id) && native_id != 0) {
            PickupNativeBinding b{};
            b.native_id = native_id;
            b.category = "collectible";
            extract_json_string(obj, "name", b.name);
            extract_json_string(obj, "category", b.category);
            extract_json_int(obj, "item_arg_index", b.item_arg_index);
            extract_json_bool(obj, "arg_is_string", b.arg_is_string);
            add_binding(b);
            ++loaded;
        }
        pos = obj_end + 1;
    }
    return loaded > 0;
}

bool PickupHookManager::load_json_file(const std::string& path) {
    bool ok = false;
    const std::string text = read_whole_file(path, ok);
    if (!ok) return false;
    return load_json_text(text);
}

bool PickupHookManager::load_config_file(const std::string& path) {
    if (path.size() >= 5 && path.compare(path.size() - 5, 5, ".json") == 0) {
        return load_json_file(path);
    }
    return load_ini_file(path);
}

std::size_t PickupHookManager::bind_all(const NativeDetourInstaller& installer) {
    if (!installer) return 0;
    std::size_t installed = 0;
    for (const auto& kv : bindings_) {
        if (bound_ids_[kv.first]) continue;
        if (installer(kv.second)) {
            bound_ids_[kv.first] = true;
            ++installed;
        }
    }
    return installed;
}

bool PickupHookManager::is_bound(uint64_t native_id) const noexcept {
    auto it = bound_ids_.find(native_id);
    return it != bound_ids_.end() && it->second;
}

bool PickupHookManager::on_native_invoked(
    uint64_t native_id,
    const uint64_t* args,
    uint32_t argc,
    const uint64_t* ret,
    uint32_t retc,
    const Vec3& player_pos,
    uint32_t zone_hash,
    uint64_t ts_ms,
    UdpTelemetrySender& sender,
    ProgressUpdateEvent* out_event) {
    const PickupNativeBinding* binding = find_binding(native_id);
    if (!binding) return false;

    // _COLLECTABLE_CATEGORY_HAS_ITEM is a membership query, not an
    // acquisition. Its requested hash is evidence only on a positive result.
    constexpr uint64_t kCategoryHasItem = 0xCE80C3D0540CAD29ULL;
    if (native_id == kCategoryHasItem && (!ret || retc == 0 || (ret[0] & 0xFFULL) == 0)) return false;
    uint64_t item_hash = 0;
    if (binding->item_arg_index < 0) {
        if (ret && retc > 0) {
            item_hash = ret[0];
        }
    } else if (args && static_cast<uint32_t>(binding->item_arg_index) < argc) {
        const uint64_t raw = args[binding->item_arg_index];
        if (binding->arg_is_string && raw != 0) {
            const char* s = reinterpret_cast<const char*>(static_cast<uintptr_t>(raw));
            item_hash = murmurhash3_64_model(s);
        } else {
            item_hash = raw;
        }
    }

    if (item_hash == 0) return false;
    const uint64_t dedup_key = make_dedup_key(native_id, item_hash);
    auto it = last_emit_by_key_.find(dedup_key);
    if (it != last_emit_by_key_.end() && ts_ms >= it->second && (ts_ms - it->second) < dedup_window_ms_) {
        return false;
    }
    last_emit_by_key_[dedup_key] = ts_ms;

    ProgressUpdateEvent ev{};
    ev.ts_ms = ts_ms;
    ev.native_id = native_id;
    ev.item_hash = item_hash;
    ev.category = binding->category;
    ev.pos = player_pos;
    ev.zone_hash = zone_hash;
    ev.source = "runtime_hook";

    if (out_event) {
        *out_event = ev;
    }
    return sender.send_progress_update(ev);
}

}  // namespace lootgoblin
