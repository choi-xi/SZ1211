@echo off
setlocal
if "%PORT%"=="" set PORT=8011
where python >NUL 2>NUL
if errorlevel 1 (
    py -3.11 "%~dp0engine\server.py" --stop --port %PORT%
) else (
    python "%~dp0engine\server.py" --stop --port %PORT%
)
endlocal
