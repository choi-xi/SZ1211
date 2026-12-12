@echo off
setlocal
echo Note: in PowerShell use .\run.bat
if "%PORT%"=="" set PORT=8011
where python >NUL 2>NUL
if errorlevel 1 (
    py -3.11 "%~dp0engine\server.py" --port %PORT%
) else (
    python "%~dp0engine\server.py" --port %PORT%
)
endlocal
