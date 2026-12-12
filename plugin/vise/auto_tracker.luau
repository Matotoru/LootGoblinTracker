-- GTA VI (1.0.2.1 Scarlett / VODKA) 100% Auto-Tracker — VISE v0.4.0 Luau Plugin
--
-- Hot-reloadable telemetry & collectible progress forwarder.
-- Drop into <runner>/scripts/auto_tracker.luau.
--
-- Telemetry JSON schema (written to vise.storage["telemetry_json"] & emitted via
-- vise.events "auto_tracker:telemetry" every 150 ms):
--   {"type":"telemetry","ts":<ms>,"pos":{"x":<f>,"y":<f>,"z":<f>},"heading_rad":<f>,"in_vehicle":<bool>,"zone_hash":"0x..."}
--
-- Collectible delta events (written to vise.storage["last_progress_json"] & emitted
-- via vise.events "auto_tracker:progress_update"):
--   {"type":"progress_update","ts":<ms>,"source":"runtime_hook","native_id":"0x...","item_hash":"0x...","category":"...","pos":{"x":<f>,"y":<f>,"z":<f>},"zone_hash":"0x..."}
--
-- Controls:
--   F9  : Toggle compact telemetry HUD overlay
--   F10 : Force immediate telemetry + collectible snapshot emit

local TELEMETRY_INTERVAL_S = 0.15
local COLLECTABLE_POLL_INTERVAL_S = 0.75
local ZONE_TYPE_WORLD = 0x9099ABE4 -- joaat32("WORLD")

local COLLECTABLE_CATEGORY_GET_NUM_COLLECTED_ID = "0x750584A25925483D"

-- Default collectible category keys hashed via GTA VI 1.0.2.1 MM3-64 / JOAAT32.
local WATCHED_CATEGORIES: { string } = {
    "collectible_hidden_package",
    "collectible_stunt_jump",
    "collectible_letter_scrap",
    "collectible_spaceship_part",
    "collectible_treasure",
}

type TrackerState = {
    online: boolean,
    ts_ms: number,
    x: number,
    y: number,
    z: number,
    heading_rad: number,
    in_vehicle: boolean,
    zone_hash: number,
    emitted_count: number,
    progress_events: number,
    last_telemetry_json: string,
    last_progress_json: string,
}

local function sanitize_num(v: number?): number
    if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then
        return 0.0
    end
    if v == 0.0 then
        return 0.0
    end
    return v
end

local function load_bool_pref(key: string, fallback: boolean): boolean
    local v = vise.storage.get(key)
    if type(v) == "boolean" then
        return v
    end
    return fallback
end

local show_hud: boolean = load_bool_pref("show_hud", true)
local enabled: boolean = load_bool_pref("enabled", true)

local state: TrackerState = {
    online = false,
    ts_ms = 0,
    x = 0.0,
    y = 0.0,
    z = 0.0,
    heading_rad = 0.0,
    in_vehicle = false,
    zone_hash = 0,
    emitted_count = 0,
    progress_events = 0,
    last_telemetry_json = "",
    last_progress_json = "",
}

local prev_category_counts: { [string]: number } = {}
local telemetry_accum_s = 0.0
local collectable_accum_s = 0.0
local pending_force_emit = false
local pending_save_prefs = false

-- Reusable 17 * 8-byte script-array buffer for MAP::_GET_ALL_ZONES_OF_TYPE_AT_COORD.
local zone_buf = buffer.create(17 * 8)

local function format_hex32(val: number): string
    local u = math.floor(val) % 4294967296
    return string.format("0x%08X", u)
end

local function current_ts_ms(): number
    local stats = vise.stats()
    if type(stats) == "table" and type(stats.uptime_ms) == "number" then
        return math.floor(stats.uptime_ms)
    end
    return math.floor(os.clock() * 1000.0)
end

local function serialize_telemetry(): string
    return string.format(
        '{"type":"telemetry","ts":%d,"pos":{"x":%.4f,"y":%.4f,"z":%.4f},"heading_rad":%.6f,"in_vehicle":%s,"zone_hash":"%s"}',
        state.ts_ms,
        sanitize_num(state.x),
        sanitize_num(state.y),
        sanitize_num(state.z),
        sanitize_num(state.heading_rad),
        if state.in_vehicle then "true" else "false",
        format_hex32(state.zone_hash)
    )
end

local function serialize_progress_update(category: string, item_hash_hex: string, native_id_hex: string): string
    return string.format(
        '{"type":"progress_update","ts":%d,"source":"runtime_hook","native_id":"%s","item_hash":"%s","category":"%s","pos":{"x":%.4f,"y":%.4f,"z":%.4f},"zone_hash":"%s"}',
        state.ts_ms,
        native_id_hex,
        item_hash_hex,
        category,
        sanitize_num(state.x),
        sanitize_num(state.y),
        sanitize_num(state.z),
        format_hex32(state.zone_hash)
    )
end

local function get_player_ped(): string?
    local ok, ped = pcall(vise.native.call, "PLAYER::GET_PLAYER_PED", "i32->h", 0)
    if ok and vise.native.handle_valid(ped) then
        return ped
    end
    local ok2, ped2 = pcall(vise.native.call, "PLAYER::PLAYER_PED_ID", "->h")
    if ok2 and vise.native.handle_valid(ped2) then
        return ped2
    end
    return nil
end

local function is_ped_in_vehicle(ped: string): boolean
    local ok_v, veh = pcall(vise.native.call, "PED::GET_VEHICLE_PED_IS_USING", "h,b->h", ped, false)
    if ok_v and vise.native.handle_valid(veh) then
        local ok_ex, exists = pcall(vise.native.call, "ENTITY::DOES_ENTITY_EXIST", "h->b", veh)
        if ok_ex and exists == true then
            return true
        end
    end
    return false
end

local function query_zone_hash(x: number, y: number, z: number): number
    buffer.fill(zone_buf, 0, 0, 17 * 8)
    buffer.writeu32(zone_buf, 0, 16)
    local ok = pcall(
        vise.native.call,
        "MAP::_GET_ALL_ZONES_OF_TYPE_AT_COORD",
        "v3,u32,buf->",
        x,
        y,
        z,
        ZONE_TYPE_WORLD,
        zone_buf
    )
    if ok then
        local h = buffer.readu32(zone_buf, 8)
        if type(h) == "number" and h ~= 0 then
            return h
        end
    end
    return 0
end

local function emit_telemetry(): boolean
    if not vise.native.available() then
        state.online = false
        return false
    end

    local ped = get_player_ped()
    if ped == nil then
        state.online = false
        return false
    end

    local ok_pos, x, y, z = pcall(vise.native.call, "ENTITY::GET_ENTITY_COORDS", "h,b->v3", ped, true)
    if not ok_pos or type(x) ~= "number" or type(y) ~= "number" or type(z) ~= "number" then
        return false
    end

    -- GTA VI 1.0.2.1 ENTITY::GET_ENTITY_HEADING returns radians directly.
    local ok_hdg, hdg_rad = pcall(vise.native.call, "ENTITY::GET_ENTITY_HEADING", "h->f32", ped)
    local heading_rad = if ok_hdg and type(hdg_rad) == "number" then sanitize_num(hdg_rad) else 0.0

    state.online = true
    state.ts_ms = current_ts_ms()
    state.x = sanitize_num(x)
    state.y = sanitize_num(y)
    state.z = sanitize_num(z)
    state.heading_rad = heading_rad
    state.in_vehicle = is_ped_in_vehicle(ped)
    state.zone_hash = query_zone_hash(state.x, state.y, state.z)
    state.emitted_count += 1

    local payload_json = serialize_telemetry()
    state.last_telemetry_json = payload_json

    -- Persist latest telemetry atomically to <scripts>/.data/auto_tracker.json
    -- for companion bridge consumption, and broadcast on VISE cross-script bus.
    vise.storage.set("telemetry_json", payload_json)
    vise.storage.set("telemetry", {
        type = "telemetry",
        ts = state.ts_ms,
        pos = { x = state.x, y = state.y, z = state.z },
        heading_rad = state.heading_rad,
        in_vehicle = state.in_vehicle,
        zone_hash = format_hex32(state.zone_hash),
    })

    vise.events.emit("auto_tracker:telemetry", {
        type = "telemetry",
        ts = state.ts_ms,
        pos = { x = state.x, y = state.y, z = state.z },
        heading_rad = state.heading_rad,
        in_vehicle = state.in_vehicle,
        zone_hash = format_hex32(state.zone_hash),
    })

    return true
end

local function poll_collectables()
    if not vise.native.available() or not state.online then
        return
    end

    for _, category in ipairs(WATCHED_CATEGORIES) do
        local cat_hash = vise.joaat(category)
        local ok, count = pcall(
            vise.native.call,
            "COLLECTABLE::_COLLECTABLE_CATEGORY_GET_NUM_COLLECTED",
            "u32->i32",
            cat_hash
        )
        if ok and type(count) == "number" then
            local prev = prev_category_counts[category]
            if prev ~= nil and count > prev then
                local item_hash = vise.mm3_64(string.format("%s_%d", category, count))
                local progress_json = serialize_progress_update(
                    category,
                    item_hash,
                    COLLECTABLE_CATEGORY_GET_NUM_COLLECTED_ID
                )
                state.progress_events += 1
                state.last_progress_json = progress_json
                vise.storage.set("last_progress_json", progress_json)
                vise.events.emit("auto_tracker:progress_update", {
                    type = "progress_update",
                    ts = state.ts_ms,
                    source = "runtime_hook",
                    native_id = COLLECTABLE_CATEGORY_GET_NUM_COLLECTED_ID,
                    item_hash = item_hash,
                    category = category,
                    pos = { x = state.x, y = state.y, z = state.z },
                    zone_hash = format_hex32(state.zone_hash),
                })
                vise.log(string.format("auto_tracker: pickup %s (%d -> %d)", category, prev, count))
            end
            prev_category_counts[category] = count
        end
    end
end

-- Allow other VISE scripts or native bridges to forward custom pickup events.
vise.events.on("auto_tracker:pickup_hook", function(payload: any)
    if type(payload) ~= "table" then
        return
    end
    local category = if type(payload.category) == "string" then payload.category else "collectible"
    local native_id = if type(payload.native_id) == "string" then payload.native_id else "0x0000000000000000"
    local item_hash = if type(payload.item_hash) == "string"
        then payload.item_hash
        elseif type(payload.item_name) == "string" then vise.mm3_64(payload.item_name)
        else "0x0000000000000000"

    state.ts_ms = current_ts_ms()
    local progress_json = serialize_progress_update(category, item_hash, native_id)
    state.progress_events += 1
    state.last_progress_json = progress_json
    vise.storage.set("last_progress_json", progress_json)
    vise.events.emit("auto_tracker:progress_update", {
        type = "progress_update",
        ts = state.ts_ms,
        source = "runtime_hook",
        native_id = native_id,
        item_hash = item_hash,
        category = category,
        pos = { x = state.x, y = state.y, z = state.z },
        zone_hash = format_hex32(state.zone_hash),
    })
end)

vise.on_unload(function(reason: "reload" | "removed" | "shutdown")
    vise.log("auto_tracker: unloading (" .. reason .. ")")
end)

vise.log("auto_tracker: loaded (VISE v0.4.0 | F9 HUD | F10 Force Emit)")

vise.on_tick(function(dt: number)
    local step_dt = if dt > 0.0 and dt < 0.5 then dt else (1.0 / 60.0)

    if pending_save_prefs then
        pending_save_prefs = false
        vise.storage.set("show_hud", show_hud)
        vise.storage.set("enabled", enabled)
    end

    if vise.input.just_pressed("F9") then
        show_hud = not show_hud
        pending_save_prefs = true
    end
    if vise.input.just_pressed("F10") then
        pending_force_emit = true
    end

    if not enabled then
        return
    end

    if pending_force_emit then
        pending_force_emit = false
        emit_telemetry()
        poll_collectables()
        return
    end

    telemetry_accum_s += step_dt
    if telemetry_accum_s >= TELEMETRY_INTERVAL_S then
        telemetry_accum_s = 0.0
        emit_telemetry()
    end

    collectable_accum_s += step_dt
    if collectable_accum_s >= COLLECTABLE_POLL_INTERVAL_S then
        collectable_accum_s = 0.0
        poll_collectables()
    end
end)

vise.ui.on_menu(function()
    vise.ui.window("LootGoblin 100% Auto-Tracker", function()
        vise.ui.text(string.format("Status: %s | Packets: %d | Pickups: %d", if state.online then "LIVE" else "OFFLINE", state.emitted_count, state.progress_events))
        vise.ui.text(string.format("Pos: (%.1f, %.1f, %.1f) | Hdg: %.3f rad", state.x, state.y, state.z, state.heading_rad))
        vise.ui.text(string.format("Vehicle: %s | Zone: %s", if state.in_vehicle then "Yes" else "No", format_hex32(state.zone_hash)))
        vise.ui.separator()

        local next_en, ch_en = vise.ui.checkbox("Enable Telemetry", enabled)
        if ch_en then
            enabled = next_en
            pending_save_prefs = true
        end
        local next_hud, ch_hud = vise.ui.checkbox("Show Compact HUD (F9)", show_hud)
        if ch_hud then
            show_hud = next_hud
            pending_save_prefs = true
        end
        if vise.ui.button("Emit Snapshot Now (F10)") then
            pending_force_emit = true
        end
    end, {
        x = 32,
        y = 320,
        w = 340,
        auto_resize = true,
    })
end)

vise.ui.on_hud(function()
    if not show_hud then
        return
    end
    local x, y, w, h = 24, 24, 332, 64
    vise.ui.draw_rect(x, y, w, h, 0.05, 0.08, 0.11, 0.84, 6.0)
    vise.ui.draw_rect(x, y, w, 3, 0.18, 0.85, 0.56, 0.95, 2.0)

    local line1 = string.format(
        "AUTO-TRACKER [%s] | PKT %d | PICKUP %d",
        if state.online then "LIVE" else "WAIT",
        state.emitted_count,
        state.progress_events
    )
    local line2 = string.format(
        "(%.1f, %.1f, %.1f) %.2frad %s %s",
        state.x,
        state.y,
        state.z,
        state.heading_rad,
        if state.in_vehicle then "VEH" else "FOOT",
        format_hex32(state.zone_hash)
    )
    vise.ui.draw_text(x + 10, y + 10, line1, 0.30, 0.94, 0.68, 1.0)
    vise.ui.draw_text(x + 10, y + 32, line2, 0.94, 0.96, 0.98, 1.0)
end)
