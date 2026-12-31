// Separate opt-in artifact. DO NOT link this entrypoint into regular
// auto_tracker.asi: native VISE export takes priority over SHVI compatibility.
#include "native_lmb_capabilities.h"
#include "native_lmb_guard.h"
#include <atomic>
#include <mutex>
#if defined(_WIN32)
#include <windows.h>
#endif

namespace {
using namespace lootgoblin;
std::mutex runtimeMutex;
std::atomic<bool> active{false};
native_vise::PositionReader reader;
UdpTelemetrySender sender;
TelemetryCadence cadence(100);
const vise_host_api_v1* boundHost=nullptr;
vise_handle_t tickHandle{};

#ifdef LGT_POSITION_ONLY
// Official VISE 1.2.1, profile 1.0.2.1. The host identifies the title,
// which may differ from the loader module. No scanning or address inference.
uint64_t matched_title(const vise_host_api_v1* api) noexcept {
    if(!vise_host_compatible(api)||api->abi_minor!=11||!api->ctx||!api->target_image||
       !api->query_capability||!native_vise::capability(*api,"target_image")) return 0;
    vise_target_image_info_v1 info{};
    info.size=sizeof info;
    if(api->target_image(api->ctx,&info)!=VISE_OK||info.size!=sizeof info||
       info.coff_timestamp!=0x6AF783D4u||info.image_size<184995840ull||
       !info.build.data||info.build.len!=7||std::memcmp(info.build.data,"1.0.2.1",7)!=0) return 0;
    return info.base_address;
}
uint64_t boundImage=0;
#else
// Bounded image header only. No raw gameplay memory touched.
uint64_t native_main_base() noexcept {
#if defined(_WIN32)
    const auto base=GetModuleHandleW(nullptr);
    if(!base)return 0;
    std::array<uint8_t,65536> bytes{};
    SIZE_T got=0;
    if(!ReadProcessMemory(GetCurrentProcess(),base,bytes.data(),bytes.size(),&got) && got<4096) {
        got=0;
        if(!ReadProcessMemory(GetCurrentProcess(),base,bytes.data(),4096,&got))return 0;
    }
    if(!is_native_lmb_pe(bytes.data(),static_cast<size_t>(got)))return 0;
    return reinterpret_cast<uint64_t>(base);
#else
    return 0;
#endif
}
#endif
uint64_t monotonic_ms() noexcept {
#if defined(_WIN32)
    return GetTickCount64();
#else
    return now_epoch_ms();
#endif
}
void VISE_CALL on_tick(void*,double) noexcept {
    if(!active.load(std::memory_order_acquire))return;
    std::lock_guard<std::mutex> lock(runtimeMutex);
    if(!active.load(std::memory_order_relaxed)||!cadence.should_emit(monotonic_ms()))return;
    try {
#ifdef LGT_POSITION_ONLY
        if(!boundImage||matched_title(boundHost)!=boundImage)return;
#endif
        TelemetrySample sample{};
        if(reader.capture(now_epoch_ms(),sample)) (void)sender.send_telemetry(sample);
    } catch(...) {
        // Do not allow host callback exception escapes, or fallback to legacy.
        active.store(false,std::memory_order_release);
    }
}
} // namespace

VISE_PLUGIN_ENTRY(const vise_host_api_v1* host,vise_plugin_info_v1* info) {
    // VISE supplies an output record, zero-initialized by the host.
    if(!info||!host)return VISE_ERR_INVALID_ARG;
#ifdef LGT_POSITION_ONLY
    const auto base=matched_title(host);
#else
    const auto base=native_main_base();
#endif
    if(!base)return VISE_ERR_NOT_SUPPORTED;
    std::lock_guard<std::mutex> lock(runtimeMutex);
    if(boundHost)return VISE_ERR_ALREADY_REGISTERED;
    if(!reader.bind(host,base))return VISE_ERR_NOT_SUPPORTED;
    try {
        // No anonymous legacy telemetry fallback for an opt-in runtime.
        if(!sender.begin_stream()||!sender.open(UdpTelemetrySender::kDefaultHost,UdpTelemetrySender::kDefaultPort)) {
            reader.reset();sender.close();return VISE_ERR_UNAVAILABLE;
        }
        vise_handle_t handle{};
        const auto status=host->register_tick(host->ctx,on_tick,nullptr,&handle);
        if(status!=VISE_OK || !vise_handle_valid(handle)) {
            reader.reset();sender.close();return status==VISE_OK?VISE_ERR_INTERNAL:status;
        }
        boundHost=host;tickHandle=handle;cadence=TelemetryCadence(100);
        info->size=sizeof(*info);info->abi_major=VISE_ABI_MAJOR;info->abi_minor=VISE_ABI_MINOR;
#ifdef LGT_POSITION_ONLY
        boundImage=base;
        info->name=native_vise::view("LootGoblin Companion Position");
#else
        info->name=native_vise::view("LootGoblin NativeDirect Position");
#endif
        info->version=native_vise::view("1.7-experimental");info->author=native_vise::view("Matotoru");
        active.store(true,std::memory_order_release);
        return VISE_OK;
    } catch(...) {
        reader.reset();sender.close();return VISE_ERR_INTERNAL;
    }
}
VISE_PLUGIN_SHUTDOWN(const vise_host_api_v1* host) {
    active.store(false,std::memory_order_release);
    vise_handle_t handle{};
    {
        std::lock_guard<std::mutex> lock(runtimeMutex);
        if(!boundHost||host!=boundHost)return;
        handle=tickHandle;tickHandle={};
        reader.reset();sender.close();boundHost=nullptr;
    }
    // Official host may already have removed plugin callbacks before shutdown.
    if(vise_handle_valid(handle)) (void)host->unregister_tick(host->ctx,handle);
}

