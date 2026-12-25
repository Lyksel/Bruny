@echo off
setlocal
set "MRMAK_LAUNCH_ROOT=%~dp0"
if exist "%LOCALAPPDATA%\Bruny\mrmak-workspace.exe" (
  start "" "%LOCALAPPDATA%\Bruny\mrmak-workspace.exe" --repo "%MRMAK_LAUNCH_ROOT%." --show chats
  exit /b 0
)
rem An installation from before the rename keeps its folder.
if exist "%LOCALAPPDATA%\Mr. Mak Workspace\mrmak-workspace.exe" (
  start "" "%LOCALAPPDATA%\Mr. Mak Workspace\mrmak-workspace.exe" --repo "%MRMAK_LAUNCH_ROOT%." --show chats
  exit /b 0
)
if exist "%MRMAK_LAUNCH_ROOT%src-tauri\target\release\mrmak-workspace.exe" (
  start "" "%MRMAK_LAUNCH_ROOT%src-tauri\target\release\mrmak-workspace.exe" --repo "%MRMAK_LAUNCH_ROOT%." --show chats
  exit /b 0
)
echo Bruny is not installed yet. Download the installer under Releases of your GitHub repository and run it.
echo Or build it here with: powershell -NoProfile -ExecutionPolicy Bypass -File Setup.ps1 -Mode Desktop
echo See docs\getting-started.md for agent-guided setup.
pause
