@echo off
setlocal
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"
set "ps=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if /I "%~1"=="-CheckOnly" goto :check
if /I "%~1"=="-Remove" goto :remove
if not "%~1"=="" goto :usage
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1"
:finish
set "result=%errorlevel%"
if not "%result%"=="0" echo Setup stopped. Check the message above.
pause
exit /b %result%

:check
if "%~2"=="" goto :usage
if /I "%~3"=="-Remove" goto :previewRemove
if not "%~3"=="" goto :usage
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -CheckOnly -PrintTargets -GameDir "%~2"
exit /b %errorlevel%

:previewRemove
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -CheckOnly -PrintTargets -Remove -GameDir "%~2"
exit /b %errorlevel%

:remove
if not "%~2"=="" goto :usage
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -Remove
goto :finish

:usage
echo Usage: Install.cmd [-Remove] or Install.cmd -CheckOnly "D:\Runner" [-Remove]
exit /b 2
