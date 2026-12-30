@echo off
setlocal
title SENSR
pushd "%~dp0" || exit /b 1
echo Starting SENSR...

if exist ".venv\Scripts\python.exe" goto run
echo First setup may take a few minutes. Please keep this window open.
py -3.11 -m venv .venv 2>nul && goto run
py -3.10 -m venv .venv 2>nul && goto run
python -m venv .venv && goto run
echo Install Python 3.10 or 3.11 and try again.
goto failed

:run
".venv\Scripts\python.exe" -u -m scripts.launch
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo.
echo SENSR could not start. Check the message above.
pause
popd
exit /b 1
