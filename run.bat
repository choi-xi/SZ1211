@echo off
setlocal
if "%PORT%"=="" set PORT=8011
where python >NUL 2>NUL
if errorlevel 1 (
    py -3.11 server.py --port %PORT%
) else (
    python server.py --port %PORT%
)
endlocal
