@echo off
setlocal
rem CutTransfer installer (Windows)
rem
rem Installs both panels on this machine:
rem   1. CutTransfer Linker (CEP)  - copied into Adobe's CEP extensions folder,
rem      unsigned-panel loading enabled (PlayerDebugMode registry keys).
rem   2. CutTransfer (UXP conform panel) - installed from CutTransfer.ccx via
rem      Adobe's plugin installer; falls back to opening the file with
rem      Creative Cloud Desktop.
rem
rem Usage: copy the whole CutTransfer folder to the computer, then
rem double-click install.bat. Restart Premiere Pro afterwards.

set "DIR=%~dp0"

echo == CutTransfer installer (Windows) ==
echo.

rem --- 1. CEP linker panel --------------------------------------------------
set "CEPDIR=%APPDATA%\Adobe\CEP\extensions"
if not exist "%CEPDIR%" mkdir "%CEPDIR%"
if exist "%CEPDIR%\CutTransferLinker" rmdir /s /q "%CEPDIR%\CutTransferLinker"
xcopy /e /i /q "%DIR%cep-linker" "%CEPDIR%\CutTransferLinker" >nul
for %%v in (10 11 12 13) do reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo   [OK] CutTransfer Linker installed (Window ^> Extensions ^> CutTransfer Linker)

rem --- 2. UXP conform panel -------------------------------------------------
set "CCX=%DIR%CutTransfer.ccx"
set "UPIA=%ProgramFiles%\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"

if not exist "%CCX%" (
    echo   [ERROR] CutTransfer.ccx not found next to install.bat - copy the full folder.
    goto :end
)

if exist "%UPIA%" (
    echo   Installing UXP panel via Adobe plugin installer...
    "%UPIA%" --install "%CCX%"
    if errorlevel 1 (
        echo   [!] Installer refused the package, opening with Creative Cloud instead...
        start "" "%CCX%"
        echo       If that fails too, load it with UXP Developer Tools:
        echo       Add Plugin - select %DIR%manifest.json - Load.
    ) else (
        echo   [OK] CutTransfer UXP panel installed (Window ^> UXP Plugins ^> CutTransfer)
    )
) else (
    echo   Adobe plugin installer not found, opening CutTransfer.ccx with Creative Cloud...
    start "" "%CCX%"
    echo       If nothing happens, load it with UXP Developer Tools:
    echo       Add Plugin - select %DIR%manifest.json - Load.
)

:end
echo.
echo Done. Restart Premiere Pro to pick up both panels.
pause
