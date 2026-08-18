@echo off
setlocal
cd /d "%~dp0"

set "NOVEL_ELECTRON=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%NOVEL_ELECTRON%" (
    echo AI小说写作台运行文件缺失，请重新安装 Electron 运行环境。
    pause
    exit /b 1
)

start "" "%NOVEL_ELECTRON%" "%~dp0"
endlocal
