@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 18+ 后再运行。
  pause
  exit /b 1
)
echo 正在启动游戏活动日历本地服务 (http://127.0.0.1:3456) ...
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://127.0.0.1:3456"
node server.mjs
pause
