@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Activer-ModeRenforce.ps1" %*
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" echo L'assistant s'est arrete. Lisez le message ci-dessus.
pause
exit /b %CODE%
