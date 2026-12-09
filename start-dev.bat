@echo off
setlocal
set "PATH=F:\nodejs;%USERPROFILE%\.cargo\bin;%APPDATA%\npm;%PATH%"
cd /d "%~dp0"
npm run tauri dev
pause
