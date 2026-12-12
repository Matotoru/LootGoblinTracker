#pragma once

#include "telemetry_core.h"

#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <unordered_map>
#include <vector>

namespace lootgoblin {

// Describes a single collectible / pickup native to watch.
struct PickupNativeBinding {
    uint64_t native_id = 0;         // 64-bit GTA VI 1.0.2.1 native hash
    std::string name;               // Optional symbolic name (e.g. COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM)
    std::string category;           // Tracker category (e.g. "collectible", "pickup", "stash")
    int item_arg_index = 0;         // Argument slot carrying item hash (-1 = use return slot 0)
    bool arg_is_string = false;     // If true, hash C-string arg with MurmurHash3-64 (seed=0)
};

// Host-agnostic hook installation callback.
// Given a 64-bit native_id, a host (e.g. ViceHook/MinHook/VODKA) installs a detour
// that forwards invocations to PickupHookManager::on_native_invoked.
using NativeDetourInstaller = std::function<bool(const PickupNativeBinding& binding)>;

class PickupHookManager {
public:
    explicit PickupHookManager(uint64_t dedup_window_ms = 500) noexcept
        : dedup_window_ms_(dedup_window_ms) {}

    // Load bindings from INI format:
    //   [pickup_natives]
    //   0x102D596C28D54642 = collectible,0,COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM
    //   (or simply: 0x102D596C28D54642 = collectible)
    bool load_ini_text(const std::string& content);
    bool load_ini_file(const std::string& path);

    // Load bindings from JSON format:
    //   {"natives":[{"native_id":"0x...","name":"...","category":"...","item_arg_index":0,"arg_is_string":false}]}
    bool load_json_text(const std::string& content);
    bool load_json_file(const std::string& path);

    // Auto-detects .json vs .ini by extension (or tries both in directory).
    bool load_config_file(const std::string& path);

    void add_binding(const PickupNativeBinding& binding);
    void clear() noexcept;

    std::size_t binding_count() const noexcept { return bindings_.size(); }
    const PickupNativeBinding* find_binding(uint64_t native_id) const noexcept;
    std::vector<PickupNativeBinding> list_bindings() const;

    // Bind all registered natives through a host-provided detour installer.
    // Returns number of hooks successfully installed.
    std::size_t bind_all(const NativeDetourInstaller& installer);
    std::size_t bound_count() const noexcept { return bound_ids_.size(); }
    bool is_bound(uint64_t native_id) const noexcept;

    // Dispatch a runtime native invocation. If native_id is registered and not a
    // duplicate within dedup_window_ms_, builds a ProgressUpdateEvent (source = "runtime_hook")
    // and emits it via sender. Returns true if an event was emitted.
    bool on_native_invoked(
        uint64_t native_id,
        const uint64_t* args,
        uint32_t argc,
        const uint64_t* ret,
        uint32_t retc,
        const Vec3& player_pos,
        uint32_t zone_hash,
        uint64_t ts_ms,
        UdpTelemetrySender& sender,
        ProgressUpdateEvent* out_event = nullptr);

private:
    uint64_t dedup_window_ms_ = 500;
    std::unordered_map<uint64_t, PickupNativeBinding> bindings_;
    std::unordered_map<uint64_t, bool> bound_ids_;
    std::unordered_map<uint64_t, uint64_t> last_emit_by_key_;
};

// Parse a hex or decimal uint64 string (e.g. "0x102D596C28D54642").
bool parse_u64_hex(const std::string& s, uint64_t& out) noexcept;

}  // namespace lootgoblin
