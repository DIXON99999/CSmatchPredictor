@echo off
REM Double-click to start CSOdds: backend (:3001) + frontend (:5173).
REM Close this window (or press Ctrl+C) to stop both.
cd /d "%~dp0aura-platform"
start "" cmd /c "timeout /t 5 >nul && start http://localhost:5173"
npm run dev:all
