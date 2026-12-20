@echo off
setlocal
rem Dependencies must already be unpacked in dist\pause-map at the pinned revisions below.
for %%I in ("%~dp0..") do set "root=%%~fI"
set "src=%root%\vendor\scripthook-vi"
for /f %%I in ('git -C "%src%" rev-parse HEAD') do set "rev=%%I"
if not "%rev%"=="6833933ff12d77ec8c6a8c1d38f8466c3b174eb6" exit /b 1
rem Apply scripts/scripthook-vi.patch once to a clean checkout before building.
git -C "%src%" apply --reverse --check "%root%\scripts\scripthook-vi.patch" || exit /b 1
set "out=%root%\dist\shvi-%RANDOM%-%RANDOM%"
mkdir "%out%" || exit /b 1
pushd "%out%" || exit /b 1
echo Building in "%out%"
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
set flags=/nologo /O2 /MT /utf-8 /DNDEBUG /DWIN32_LEAN_AND_MEAN /DNOMINMAX /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS /DIMGUI_DISABLE_DEFAULT_SHELL_FUNCTIONS /DIMGUI_DISABLE_OBSOLETE_FUNCTIONS /I"%root%\vendor\scripthook-vi/src" /I"%root%\vendor\scripthook-vi/sdk/include" /I"%root%\dist\pause-map\minhook-c3fcafdc10146beb5919319d0683e44e3c30d537/include" /I"%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859" /I"%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/backends"
cl %flags% /c /std:c11 "%root%\dist\pause-map\minhook-c3fcafdc10146beb5919319d0683e44e3c30d537/src/buffer.c" "%root%\dist\pause-map\minhook-c3fcafdc10146beb5919319d0683e44e3c30d537/src/hook.c" "%root%\dist\pause-map\minhook-c3fcafdc10146beb5919319d0683e44e3c30d537/src/hde/hde64.c" || exit /b 1
cl %flags% /c /std:c11 /Fomh_trampoline.obj "%root%\dist\pause-map\minhook-c3fcafdc10146beb5919319d0683e44e3c30d537/src/trampoline.c" || exit /b 1
cl %flags% /c /MP6 /std:c++20 /EHsc /permissive- "%root%\vendor\scripthook-vi\src/core/log.cpp" "%root%\vendor\scripthook-vi\src/core/pe.cpp" "%root%\vendor\scripthook-vi\src/core/pattern.cpp" "%root%\vendor\scripthook-vi\src/core/crossmap.cpp" "%root%\vendor\scripthook-vi\src/core/invoker.cpp" "%root%\vendor\scripthook-vi\src/core/fiber_scheduler.cpp" "%root%\vendor\scripthook-vi\src/core/online_guard.cpp" "%root%\vendor\scripthook-vi\src/core/probes.cpp" "%root%\vendor\scripthook-vi\src/core/denylist.cpp" "%root%\vendor\scripthook-vi\src/core/native_table.cpp" "%root%\vendor\scripthook-vi\src/core/trampoline.cpp" "%root%\vendor\scripthook-vi\src/core/title_finder.cpp" "%root%\vendor\scripthook-vi\src/core/hot_reload.cpp" "%root%\vendor\scripthook-vi\src/core/input_block.cpp" "%root%\vendor\scripthook-vi\src/core/console_args.cpp" "%root%\vendor\scripthook-vi\src/core/console.cpp" "%root%\vendor\scripthook-vi\src/core/trace.cpp" "%root%\vendor\scripthook-vi\src/engine/draw.cpp" "%root%\vendor\scripthook-vi\src/engine/notify.cpp" "%root%\vendor\scripthook-vi\src/core/overlay_d3d12.cpp" "%root%\vendor\scripthook-vi\src/core/overlay_vtables.cpp" "%root%\vendor\scripthook-vi\src/core/core_main.cpp" "%root%\vendor\scripthook-vi/src/crash/crash_guard.cpp" "%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/imgui.cpp" "%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/imgui_draw.cpp" "%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/imgui_tables.cpp" "%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/imgui_widgets.cpp" "%root%\dist\pause-map\imgui-c1aaac65e896a45f81f47a4d68f9959e0f86c859/backends/imgui_impl_dx12.cpp" || exit /b 1
cl %flags% /c /std:c++20 /EHsc /permissive- "%root%\vendor\scripthook-vi\src\games\gta6\gta6_profile.cpp" || exit /b 1
link /nologo /dll /out:ScriptHookVI.dll *.obj user32.lib shell32.lib d3d12.lib dxgi.lib d3dcompiler.lib windowscodecs.lib ole32.lib advapi32.lib version.lib gdi32.lib || exit /b 1
cl %flags% /std:c++20 /EHsc /permissive- "%root%\scripts\test-shvi-startup.cpp" || exit /b 1
test-shvi-startup.exe || exit /b 1
