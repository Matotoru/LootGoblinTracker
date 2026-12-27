#pragma once
#include "collectible_hashes.h"
#include "progress_hashes.h"
#include <array>
#include <cstdint>
#include <cstddef>
#include <cstring>
#include <type_traits>
#include <optional>
#include <string_view>

namespace lootgoblin::native_vise_progress {
// Source: official VISE v1.1.0 pinned native profile, 1.0.2.1; direct ABI
// status-bearing adapter must verify raw game return_count=4 (tagged
// live_gta6_native_trampoline), then expose only the requested semantic slots.
// No SHVI zero-filled error fallback; no hooks, memory or proximity.
inline constexpr uint64_t kCollectableFound=0xB2C37E9607C2C225ULL;
inline constexpr uint64_t kStatBool=0x518C0B70EE4A192DULL;
inline constexpr uint64_t kStatInt=0x37FD10C1898043D5ULL;
inline constexpr uint64_t kStatValid=0xE368BC003B701E68ULL;
inline constexpr uint32_t kStoryOwner=0x5B5EEFFEu;
inline constexpr uint32_t kHoopBase=0x41F14D28u;
inline constexpr uint32_t kMedalBase=0x88B7A27Fu;

// The caller must additionally prove active story context/identity before
// any call and must discard data after an observed context change. These
// helpers are intentionally not a story-mode proof or a running plugin.
template<class Invoke>
std::optional<uint32_t> read_collectible_count(Invoke&& invoke,uint32_t key){
    bool named=false;
    for(const auto& item:kCollectibleHashes){
        if(item.hash==key && item.name && !std::string_view(item.name).starts_with("Collectible 0x")){
            named=true;break;
        }
    }
    if(!key||!named)return std::nullopt;
    const uint64_t args[]={key};uint64_t ret=0;
    if(!invoke(kCollectableFound,args,1,&ret,1)||ret==0||ret>0x7fffffffull)
        return std::nullopt; // zero, signed negative, garbage or unbound => no positive
    return static_cast<uint32_t>(ret);
}

enum class Activity:uint8_t {Hoop,Stunt,Meditation,Medal};
enum class Validity:uint8_t {Unknown,False,True};
inline constexpr uint32_t joaat_digit(uint32_t hash,char c){
    hash+=static_cast<uint8_t>(c);hash+=hash<<10;hash^=hash>>6;return hash;
}
inline constexpr uint32_t hoop_qualifier(unsigned n){
    uint32_t h=0;
    for(char c:std::string_view("basketballhoop"))h=joaat_digit(h,c);
    if(n>=10)h=joaat_digit(h,static_cast<char>('0'+n/10));
    h=joaat_digit(h,static_cast<char>('0'+n%10));
    h+=h<<3;h^=h>>11;h+=h<<15;return h;
}
inline constexpr std::array<uint32_t,13> kTrialQualifiers{{
    0x1DCF1743u,0x90BFB16Au,0xDB9CC39Du,0x5F1C728Du,0x51FBD5E3u,
    0x83BC934Eu,0xAC802ADFu,0xF1CE4060u,0x4F1F599Eu,0x751CC590u,
    0xE656DED1u,0x9CAAE678u,0x5D16F293u
}};
struct Specification {uint32_t base=0;uint64_t getter=0;uint32_t maxValue=0;bool aerial=false;};
inline Specification specification(Activity a,uint32_t q){
    switch(a){
        case Activity::Hoop:
            for(unsigned n=0;n<100;n++)if(hoop_qualifier(n)==q)return {kHoopBase,kStatBool,1,false};
            break;
        case Activity::Stunt:
            for(size_t n=0;n<kStuntHashCount;n++)if(kStuntHashes[n]==q)
                return {kStatBaseCompletionState,kStatInt,3,n>=kGroundStuntHashCount};
            break;
        case Activity::Meditation:
            // Only the single exact verified live-compatible meditation.
            // Multi-variant locations require same-save combined proof.
            if(q==0x64A7F37Au)return {kStatBaseMeditation,kStatBool,1,false};
            break;
        case Activity::Medal:
            for(auto key:kTrialQualifiers)if(key==q)return {kMedalBase,kStatInt,4,false};
            break;
    }
    return {};
}
// Read-only stock and converted 1.0.2.1 disassembly and 17 independent
// callsites verify this exact three-dword layout. No layout guessing.
struct StatId {
    uint32_t base;
    uint32_t qualifier;
    uint32_t owner;
};
static_assert(std::is_standard_layout_v<StatId> && sizeof(StatId)==12);
static_assert(offsetof(StatId,base)==0 && offsetof(StatId,qualifier)==4 && offsetof(StatId,owner)==8);
inline uintptr_t address(const void* ptr){return reinterpret_cast<uintptr_t>(ptr);}

class StoryStatReader {
public:
    void reset(){} // Stateless: no guessed layout/cache survives a context change.
    template<class Invoke>
    std::optional<uint32_t> read_positive(Invoke&& invoke,Activity activity,uint32_t qual){
        const auto spec=specification(activity,qual);
        if(!spec.base)return std::nullopt;
        const StatId id{spec.base,qual,kStoryOwner};
        auto valid=[&](const StatId& candidate){
            const uint64_t args[]={address(&candidate)};uint64_t ret=2;
            if(!invoke(kStatValid,args,1,&ret,1)||ret>1)return Validity::Unknown;
            return ret==1?Validity::True:Validity::False;
        };
        // Require explicit successful false controls; a failed invocation
        // does not prove that the configured owner or qualifier is invalid.
        if(valid(id)!=Validity::True||
           valid(StatId{spec.base,qual,0xffffffffu})!=Validity::False||
           valid(StatId{spec.base,0xffffffffu,kStoryOwner})!=Validity::False)return std::nullopt;
        // Exact disassembly: bool getter writes only one byte; int getter
        // writes four, including zero on native failure. Use distinct width
        // and canary, require native BOOL success plus strict positive value.
        alignas(uint32_t) std::array<uint8_t,8> value{};
        constexpr uint8_t sentinel=0xa5u;
        value.fill(sentinel);
        uint64_t ret=0;
        const uint64_t args[]={address(&id),address(value.data())};
        if(!invoke(spec.getter,args,2,&ret,1)||ret!=1)return std::nullopt;
        const size_t width=spec.getter==kStatBool?1u:4u;
        for(size_t i=width;i<value.size();i++)if(value[i]!=sentinel)return std::nullopt;
        uint32_t v=0;
        if(width==1)v=value[0];
        else std::memcpy(&v,value.data(),sizeof(v));
        if(v==0||v>spec.maxValue)return std::nullopt;
        if(activity==Activity::Stunt&&v!=1&&(spec.aerial||v!=3))return std::nullopt;
        if(activity==Activity::Medal&&v<2)return std::nullopt;
        return v;
    }
};
static_assert(hoop_qualifier(0)==0x4BB47669u&&hoop_qualifier(99)==0xBC771CC8u);
} // namespace lootgoblin::native_vise_progress
