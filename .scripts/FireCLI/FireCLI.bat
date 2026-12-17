@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

set "PYW="
set "PYC="
where pythonw >nul 2>nul
if not errorlevel 1 (
    set "PYW=pythonw"
    set "PYC=python"
    goto :have_python
)
where python >nul 2>nul
if not errorlevel 1 (
    set "PYW=python"
    set "PYC=python"
    goto :have_python
)
where pyw >nul 2>nul
if not errorlevel 1 (
    set "PYW=pyw -3"
    set "PYC=py -3"
    goto :have_python
)
echo [FireCLI] Python not found. Install Python 3.10 or newer from python.org and add it to PATH.
pause
exit /b 1

:have_python
%PYC% -c "import customtkinter" >nul 2>nul
if not errorlevel 1 goto :run
echo [FireCLI] customtkinter not found. Installing requirements...
%PYC% -m pip install -r "%~dp0requirements.txt"
if errorlevel 1 goto :install_failed
goto :run

:install_failed
echo.
echo [FireCLI] Failed to install customtkinter automatically.
echo Run manually: %PYC% -m pip install customtkinter
pause
exit /b 1

:run
start "" %PYW% "%~dp0FireCLI.py"
endlocal