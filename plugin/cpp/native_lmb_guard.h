#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace lootgoblin {
// Match the converter's exact .nvi* section prefix in a bounded PE32+
// header. Never infer NativeDirect from a filename or an ordinary .text.
inline bool is_native_lmb_pe(const uint8_t* bytes, size_t size) noexcept {
    if (!bytes || size < 64 || size > 65536 || bytes[0] != 'M' || bytes[1] != 'Z') return false;
    auto u16 = [bytes](size_t at) { uint16_t n; std::memcpy(&n, bytes+at, 2); return n; };
    auto u32 = [bytes](size_t at) { uint32_t n; std::memcpy(&n, bytes+at, 4); return n; };
    const size_t pe = u32(0x3c);
    if (pe < 64 || pe > size-26 || u32(pe) != 0x4550 || u16(pe+4) != 0x8664) return false;
    const auto count = u16(pe+6), optSize = u16(pe+20);
    if (!count || optSize < 2 || u16(pe+24) != 0x20b || optSize > size-pe-24) return false;
    const size_t sections = pe+24+optSize;
    if (count > (size-sections)/40) return false;
    for (size_t i=0; i<count; ++i)
        if (std::memcmp(bytes+sections+i*40, ".nvi", 4) == 0) return true;
    return false;
}
} // namespace lootgoblin
