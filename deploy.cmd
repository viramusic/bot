@echo off
setlocal
cd /d "%~dp0"

if not exist ".env" (
  echo Missing bot\.env. Copy .env.example to .env and fill in the Discord bot values first.
  exit /b 1
)

echo Installing locked bot dependencies...
call npm ci
if errorlevel 1 goto :failed

echo Building Vira Systems...
call npm run build
if errorlevel 1 goto :failed

echo Registering Vira Systems slash commands...
call npm run deploy:commands
if errorlevel 1 goto :failed

echo Starting Vira Systems. Keep this window open while the bot is online.
call npm start
if errorlevel 1 goto :failed
exit /b 0

:failed
echo Deployment stopped because a step failed. Check the error above.
exit /b 1
