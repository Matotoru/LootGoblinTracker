cmake_minimum_required(VERSION 3.20)
project(lootgoblin_auto_tracker LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_C_STANDARD 11)

set(WORKSPACE_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../..")
set(SHVI_INCLUDE "${WORKSPACE_ROOT}/vendor/scripthook-vi/sdk/include")
set(G6SDK_INCLUDE "${WORKSPACE_ROOT}/vendor/gta6-modding-sdk/include")
set(G6SDK_RUNTIME_SRC "${WORKSPACE_ROOT}/vendor/gta6-modding-sdk/runtime/src")

add_library(telemetry_core STATIC
    telemetry_core.cpp
    native_hooks.cpp
)
target_include_directories(telemetry_core PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
if(WIN32)
    target_link_libraries(telemetry_core PUBLIC ws2_32)
endif()

# ScriptHook VI / VODKA .asi plugin
add_library(auto_tracker SHARED
    auto_tracker.cpp
)
target_include_directories(auto_tracker PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${SHVI_INCLUDE}"
)
target_link_libraries(auto_tracker PRIVATE telemetry_core)
set_target_properties(auto_tracker PROPERTIES
    PREFIX ""
    SUFFIX ".asi"
)

# Offline unit tests linked against gta6-modding-sdk mock_backend.c
add_executable(plugin_tests
    "${CMAKE_CURRENT_SOURCE_DIR}/../tests/test_plugin.cpp"
    "${G6SDK_RUNTIME_SRC}/mock_backend.c"
)
target_include_directories(plugin_tests PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${SHVI_INCLUDE}"
    "${G6SDK_INCLUDE}"
    "${G6SDK_RUNTIME_SRC}"
)
target_link_libraries(plugin_tests PRIVATE telemetry_core)
if(WIN32)
    target_link_libraries(plugin_tests PRIVATE gdi32 user32)
endif()
