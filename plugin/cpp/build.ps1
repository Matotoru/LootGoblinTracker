# Builds auto_tracker.asi and plugin_tests.exe with MSVC (Visual Studio 18 Community)
# and runs the unit test suite.
param(
    [string]$VcVars = "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat",
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"

$CppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginDir = Split-Path -Parent $CppDir
$RepoRoot = Split-Path -Parent $PluginDir
$OutDir = Join-Path $PluginDir "build"

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir | Out-Null
}

if (-not (Test-Path $VcVars)) {
    throw "vcvars64.bat not found at $VcVars"
}

$ShviInc = Join-Path $RepoRoot "vendor\scripthook-vi\sdk\include"
$G6Inc = Join-Path $RepoRoot "vendor\gta6-modding-sdk\include"
$G6RtSrc = Join-Path $RepoRoot "vendor\gta6-modding-sdk\runtime\src"
$MockC = Join-Path $G6RtSrc "mock_backend.c"
$TestCpp = Join-Path $PluginDir "tests\test_plugin.cpp"

$BatPath = Join-Path $OutDir "do_build.cmd"
@"
@echo off
call "$VcVars" >nul
if errorlevel 1 exit /b 1

echo [1/3] Compiling telemetry_core + native_hooks...
cl.exe /nologo /std:c++20 /EHsc /W4 /O2 /MD /I"$CppDir" /c "$CppDir\telemetry_core.cpp" /Fo"$OutDir\telemetry_core.obj"
if errorlevel 1 exit /b 1
cl.exe /nologo /std:c++20 /EHsc /W4 /O2 /MD /I"$CppDir" /c "$CppDir\native_hooks.cpp" /Fo"$OutDir\native_hooks.obj"
if errorlevel 1 exit /b 1

echo [2/3] Building auto_tracker.asi...
cl.exe /nologo /std:c++20 /EHsc /W4 /O2 /MD /LD /I"$CppDir" /I"$ShviInc" "$CppDir\auto_tracker.cpp" "$OutDir\telemetry_core.obj" "$OutDir\native_hooks.obj" /Fe:"$OutDir\auto_tracker.asi" /Fo"$OutDir\auto_tracker.obj" /link ws2_32.lib user32.lib
if errorlevel 1 exit /b 1

echo [3/3] Building plugin_tests.exe against gta6-modding-sdk mock_backend.c...
cl.exe /nologo /std:c11 /W3 /O2 /MD /DG6_BUILDING_RUNTIME=1 /I"$G6Inc" /I"$G6RtSrc" /c "$MockC" /Fo"$OutDir\mock_backend.obj"
if errorlevel 1 exit /b 1
cl.exe /nologo /std:c++20 /EHsc /W4 /O2 /MD /DG6_BUILDING_RUNTIME=1 /I"$CppDir" /I"$ShviInc" /I"$G6Inc" /I"$G6RtSrc" "$TestCpp" "$OutDir\telemetry_core.obj" "$OutDir\native_hooks.obj" "$OutDir\mock_backend.obj" /Fe:"$OutDir\plugin_tests.exe" /Fo"$OutDir\test_plugin.obj" /link ws2_32.lib gdi32.lib user32.lib
if errorlevel 1 exit /b 1
"@ | Set-Content -Path $BatPath -Encoding ASCII

& cmd.exe /c "`"$BatPath`""
if ($LASTEXITCODE -ne 0) {
    throw "Build failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $OutDir\auto_tracker.asi"
Write-Host "Built: $OutDir\plugin_tests.exe"

if (-not $SkipTests) {
    Write-Host "Running plugin_tests.exe..."
    & (Join-Path $OutDir "plugin_tests.exe")
    if ($LASTEXITCODE -ne 0) {
        throw "Unit tests failed with exit code $LASTEXITCODE"
    }
}
