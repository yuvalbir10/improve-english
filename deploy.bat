@echo off
REM ============================================================
REM  deploy.bat  -  One-click deploy from laptop to phone.
REM
REM  What it does: commits your latest changes and pushes them to
REM  GitHub. GitHub Pages then rebuilds the site (~1 min), and your
REM  installed phone app updates itself the next time you open it.
REM
REM  How to use:
REM    - Double-click this file, OR
REM    - Run  deploy.bat  in a terminal, OR
REM    - Run  deploy.bat your commit message here
REM
REM  Reusable: drop a copy of this file into ANY git-backed project
REM  folder and it will deploy that project too.
REM ============================================================

setlocal enabledelayedexpansion
cd /d "%~dp0"

REM --- make sure this folder is a git repo ---
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo [X] This folder is not a git repository.
  echo     Run this script from inside your project folder.
  pause
  exit /b 1
)

REM --- current branch ---
set "BRANCH="
for /f "delims=" %%b in ('git branch --show-current') do set "BRANCH=%%b"
if "!BRANCH!"=="" set "BRANCH=master"

REM --- commit message: from arguments, else prompt, else timestamp ---
set "MSG=%*"
if "!MSG!"=="" set /p "MSG=Describe what changed (or press Enter for an auto message): "
if "!MSG!"=="" set "MSG=Update %DATE% %TIME%"

echo.
echo ============================================
echo   Deploying to phone
echo   Branch:  !BRANCH!
echo   Message: !MSG!
echo ============================================
echo.

git add -A
git commit -m "!MSG!"
if errorlevel 1 echo [i] Nothing new to commit - pushing any unpushed commits instead.

echo.
echo Pushing to GitHub...
git push -u origin !BRANCH!
if errorlevel 1 (
  echo.
  echo [X] Push failed. Check your internet connection / GitHub sign-in,
  echo     then run this script again.
  pause
  exit /b 1
)

REM --- work out the GitHub Pages URL from the remote ---
set "REMOTE="
for /f "delims=" %%u in ('git remote get-url origin') do set "REMOTE=%%u"
set "PAGESURL="
for /f "delims=" %%p in ('powershell -NoProfile -Command "$u='!REMOTE!'; if($u -match 'github.com[:/]+([^/]+)/([^/.]+)'){ 'https://{0}.github.io/{1}/' -f $matches[1].ToLower(), $matches[2] }"') do set "PAGESURL=%%p"

echo.
echo ============================================
echo   Done - pushed to GitHub!
if not "!PAGESURL!"=="" (
  echo.
  echo   Live in ~1 minute at:
  echo       !PAGESURL!
  echo.
  echo   On your phone: reopen the installed app - it updates
  echo   itself. First time, open that URL in Chrome and choose
  echo   "Add to Home screen".
)
echo ============================================
echo.
pause
