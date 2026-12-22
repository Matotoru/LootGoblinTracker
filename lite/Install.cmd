@echo off
setlocal
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"
set "ps=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if /I "%~1"=="-CheckOnly" (
    "%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -CheckOnly -GameDir "%~2"
    exit /b
)
"%ps%" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Setup.ps1"
if errorlevel 1 echo Installation stopped. Check the message above.
pause
