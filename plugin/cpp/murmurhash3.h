#pragma once

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace lootgoblin {

namespace detail {

constexpr uint64_t rotl64(uint64_t x, unsigned r) noexcept {
    return (x << r) | (x >> (64u - r));
}

constexpr uint64_t fmix64(uint64_t k) noexcept {
    k ^= k >> 33u;
    k *= 0xff51afd7ed558ccdULL;
    k ^= k >> 33u;
    k *= 0xc4ceb9fe1a85ec53ULL;
    k ^= k >> 33u;
    return k;
}

constexpr uint8_t ascii_lower(char c) noexcept {
    if (c >= 'A' && c <= 'Z') {
        return static_cast<uint8_t>(c - 'A' + 'a');
    }
    return static_cast<uint8_t>(c);
}

constexpr uint8_t model_lower(char c) noexcept {
    if (c >= 'A' && c <= 'Z') {
        return static_cast<uint8_t>(c - 'A' + 'a');
    }
    if (c == '\\') {
        return static_cast<uint8_t>('/');
    }
    return static_cast<uint8_t>(c);
}

}  // namespace detail

struct Hash128 {
    uint64_t lo = 0;
    uint64_t hi = 0;
};

// Standard Austin Appleby MurmurHash3_x64_128 over raw bytes.
inline Hash128 murmurhash3_x64_128(const void* data, std::size_t len, uint32_t seed = 0u) noexcept {
    constexpr uint64_t c1 = 0x87c37b91114253d5ULL;
    constexpr uint64_t c2 = 0x4cf5ad432745937fULL;

    const auto* bytes = static_cast<const uint8_t*>(data);
    const std::size_t nblocks = len / 16u;

    uint64_t h1 = seed;
    uint64_t h2 = seed;

    for (std::size_t i = 0; i < nblocks; ++i) {
        const std::size_t base = i * 16u;
        uint64_t k1 = 0;
        uint64_t k2 = 0;
        for (std::size_t b = 0; b < 8u; ++b) {
            k1 |= static_cast<uint64_t>(bytes[base + b]) << (b * 8u);
            k2 |= static_cast<uint64_t>(bytes[base + 8u + b]) << (b * 8u);
        }

        k1 *= c1;
        k1 = detail::rotl64(k1, 31u);
        k1 *= c2;
        h1 ^= k1;

        h1 = detail::rotl64(h1, 27u);
        h1 += h2;
        h1 = h1 * 5u + 0x52dce729ULL;

        k2 *= c2;
        k2 = detail::rotl64(k2, 33u);
        k2 *= c1;
        h2 ^= k2;

        h2 = detail::rotl64(h2, 31u);
        h2 += h1;
        h2 = h2 * 5u + 0x38495ab5ULL;
    }

    const uint8_t* tail = bytes + nblocks * 16u;
    uint64_t k1 = 0;
    uint64_t k2 = 0;

    switch (len & 15u) {
        case 15: k2 ^= static_cast<uint64_t>(tail[14]) << 48u; [[fallthrough]];
        case 14: k2 ^= static_cast<uint64_t>(tail[13]) << 40u; [[fallthrough]];
        case 13: k2 ^= static_cast<uint64_t>(tail[12]) << 32u; [[fallthrough]];
        case 12: k2 ^= static_cast<uint64_t>(tail[11]) << 24u; [[fallthrough]];
        case 11: k2 ^= static_cast<uint64_t>(tail[10]) << 16u; [[fallthrough]];
        case 10: k2 ^= static_cast<uint64_t>(tail[9]) << 8u; [[fallthrough]];
        case 9:
            k2 ^= static_cast<uint64_t>(tail[8]);
            k2 *= c2;
            k2 = detail::rotl64(k2, 33u);
            k2 *= c1;
            h2 ^= k2;
            [[fallthrough]];
        case 8: k1 ^= static_cast<uint64_t>(tail[7]) << 56u; [[fallthrough]];
        case 7: k1 ^= static_cast<uint64_t>(tail[6]) << 48u; [[fallthrough]];
        case 6: k1 ^= static_cast<uint64_t>(tail[5]) << 40u; [[fallthrough]];
        case 5: k1 ^= static_cast<uint64_t>(tail[4]) << 32u; [[fallthrough]];
        case 4: k1 ^= static_cast<uint64_t>(tail[3]) << 24u; [[fallthrough]];
        case 3: k1 ^= static_cast<uint64_t>(tail[2]) << 16u; [[fallthrough]];
        case 2: k1 ^= static_cast<uint64_t>(tail[1]) << 8u; [[fallthrough]];
        case 1:
            k1 ^= static_cast<uint64_t>(tail[0]);
            k1 *= c1;
            k1 = detail::rotl64(k1, 31u);
            k1 *= c2;
            h1 ^= k1;
            break;
        default:
            break;
    }

    h1 ^= static_cast<uint64_t>(len);
    h2 ^= static_cast<uint64_t>(len);

    h1 += h2;
    h2 += h1;

    h1 = detail::fmix64(h1);
    h2 = detail::fmix64(h2);

    h1 += h2;
    h2 += h1;

    return Hash128{h1, h2};
}

// Lower 64 bits of MurmurHash3_x64_128 (seed = 0) over raw string bytes.
inline uint64_t murmurhash3_64_raw(std::string_view text, uint32_t seed = 0u) noexcept {
    return murmurhash3_x64_128(text.data(), text.size(), seed).lo;
}

// GTA VI 1.0.2.1 64-bit model/item key: lower 64 bits of MurmurHash3_x64_128
// with seed = 0 over ASCII-lowercased text (with '\' normalized to '/').
constexpr uint64_t murmurhash3_64_model(std::string_view text) noexcept {
    constexpr uint64_t c1 = 0x87c37b91114253d5ULL;
    constexpr uint64_t c2 = 0x4cf5ad432745937fULL;

    const std::size_t len = text.size();
    const std::size_t nblocks = len / 16u;
    uint64_t h1 = 0;
    uint64_t h2 = 0;

    for (std::size_t i = 0; i < nblocks; ++i) {
        const std::size_t base = i * 16u;
        uint64_t k1 = 0;
        uint64_t k2 = 0;
        for (std::size_t b = 0; b < 8u; ++b) {
            k1 |= static_cast<uint64_t>(detail::model_lower(text[base + b])) << (b * 8u);
            k2 |= static_cast<uint64_t>(detail::model_lower(text[base + 8u + b])) << (b * 8u);
        }

        k1 *= c1;
        k1 = detail::rotl64(k1, 31u);
        k1 *= c2;
        h1 ^= k1;

        h1 = detail::rotl64(h1, 27u);
        h1 += h2;
        h1 = h1 * 5u + 0x52dce729ULL;

        k2 *= c2;
        k2 = detail::rotl64(k2, 33u);
        k2 *= c1;
        h2 ^= k2;

        h2 = detail::rotl64(h2, 31u);
        h2 += h1;
        h2 = h2 * 5u + 0x38495ab5ULL;
    }

    const std::size_t tail = nblocks * 16u;
    uint64_t k1 = 0;
    uint64_t k2 = 0;

    switch (len & 15u) {
        case 15: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 14u])) << 48u; [[fallthrough]];
        case 14: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 13u])) << 40u; [[fallthrough]];
        case 13: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 12u])) << 32u; [[fallthrough]];
        case 12: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 11u])) << 24u; [[fallthrough]];
        case 11: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 10u])) << 16u; [[fallthrough]];
        case 10: k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 9u])) << 8u; [[fallthrough]];
        case 9:
            k2 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 8u]));
            k2 *= c2;
            k2 = detail::rotl64(k2, 33u);
            k2 *= c1;
            h2 ^= k2;
            [[fallthrough]];
        case 8: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 7u])) << 56u; [[fallthrough]];
        case 7: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 6u])) << 48u; [[fallthrough]];
        case 6: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 5u])) << 40u; [[fallthrough]];
        case 5: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 4u])) << 32u; [[fallthrough]];
        case 4: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 3u])) << 24u; [[fallthrough]];
        case 3: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 2u])) << 16u; [[fallthrough]];
        case 2: k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail + 1u])) << 8u; [[fallthrough]];
        case 1:
            k1 ^= static_cast<uint64_t>(detail::model_lower(text[tail]));
            k1 *= c1;
            k1 = detail::rotl64(k1, 31u);
            k1 *= c2;
            h1 ^= k1;
            break;
        default:
            break;
    }

    h1 ^= static_cast<uint64_t>(len);
    h2 ^= static_cast<uint64_t>(len);

    h1 += h2;
    h2 += h1;

    h1 = detail::fmix64(h1);
    h2 = detail::fmix64(h2);

    h1 += h2;
    return h1;
}

// Case-insensitive RAGE Jenkins One-At-A-Time 32-bit hash (for zone / control hashes).
constexpr uint32_t joaat32(std::string_view text) noexcept {
    uint32_t h = 0;
    for (char c : text) {
        h += static_cast<uint32_t>(detail::ascii_lower(c));
        h += (h << 10u);
        h ^= (h >> 6u);
    }
    h += (h << 3u);
    h ^= (h >> 11u);
    h += (h << 15u);
    return h;
}

}  // namespace lootgoblin
