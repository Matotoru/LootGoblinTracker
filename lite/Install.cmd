@echo off
setlocal
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"
set "ps=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if /I "%~1"=="-CheckOnly" goto :check
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1"
set "result=%errorlevel%"
if not "%result%"=="0" echo Installation stopped. Check the message above.
pause
exit /b %result%

:check
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -CheckOnly -PrintTargets -GameDir "%~2"
exit /b %errorlevel%
