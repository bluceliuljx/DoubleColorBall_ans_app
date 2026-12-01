@echo off
REM ============================================================
REM  Build Android APK for SSQ Generator
REM  Downloads + installs into D:\buildtools:
REM     JDK 17 (Temurin) | Android SDK | Gradle 8.7 | signing key
REM  Output: app\build\outputs\apk\release\app-release.apk
REM
REM  NOTE: this script deletes nothing. Downloaded zips and extract
REM        folders stay in D:\buildtools\dl\ - remove them yourself.
REM  NOTE: this file is intentionally ASCII-only. cmd.exe reads .bat
REM        in the OEM codepage, so non-ASCII bytes break parsing.
REM ============================================================
setlocal enabledelayedexpansion
cd /d "%~dp0"

if "%SSQ_BT%"=="" set BT=D:\buildtools
if not exist "D:\" set BT=C:\buildtools
set DL=%BT%\dl
set JDK_DIR=%BT%\jdk17
set SDK_DIR=%BT%\android-sdk
set GRADLE_DIR=%BT%\gradle-8.7
set KEYSTORE=%BT%\ssq-release.jks

if not exist "%BT%" mkdir "%BT%"
if not exist "%DL%" mkdir "%DL%"

echo.
echo ============================================================
echo  SSQ Generator - Android APK build
echo  Toolchain dir: %BT%
echo ============================================================
echo.

REM ---------- 1. JDK 17 ----------
if exist "%JDK_DIR%\bin\java.exe" (
    echo [1/5] JDK ready
) else (
    echo [1/5] Downloading JDK 17 ...
    powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse' -OutFile '%DL%\jdk17.zip'; Expand-Archive -Path '%DL%\jdk17.zip' -DestinationPath '%BT%\jdk-extract' -Force; $d=(Get-ChildItem '%BT%\jdk-extract' -Directory | Select-Object -First 1).FullName; Move-Item $d '%JDK_DIR%'"
    if errorlevel 1 goto :fail
)
set JAVA_HOME=%JDK_DIR%
set PATH=%JDK_DIR%\bin;%PATH%
if "%GRADLE_USER_HOME%"=="" set GRADLE_USER_HOME=%BT%\gradle-home

REM ---------- 2. Android SDK ----------
if exist "%SDK_DIR%\cmdline-tools\latest\bin\sdkmanager.bat" (
    echo [2/5] Android SDK ready
) else (
    echo [2/5] Downloading Android command-line tools ...
    powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' -OutFile '%DL%\cmdtools.zip'; Expand-Archive -Path '%DL%\cmdtools.zip' -DestinationPath '%BT%\ct-extract' -Force; New-Item -ItemType Directory -Force -Path '%SDK_DIR%\cmdline-tools' | Out-Null; Move-Item '%BT%\ct-extract\cmdline-tools' '%SDK_DIR%\cmdline-tools\latest'"
    if errorlevel 1 goto :fail
)
set ANDROID_HOME=%SDK_DIR%
set ANDROID_SDK_ROOT=%SDK_DIR%
set PATH=%SDK_DIR%\cmdline-tools\latest\bin;%SDK_DIR%\platform-tools;%PATH%

echo [3/5] Installing / checking SDK packages ...
REM sdkmanager asks for many licenses - feed it 50 "y" at once
(for /l %%i in (1,1,50) do @echo y) | "%SDK_DIR%\cmdline-tools\latest\bin\sdkmanager.bat" --sdk_root="%SDK_DIR%" --licenses > nul 2>&1
"%SDK_DIR%\cmdline-tools\latest\bin\sdkmanager.bat" --sdk_root="%SDK_DIR%" "platform-tools" "platforms;android-34" "build-tools;34.0.0"
if not exist "%SDK_DIR%\platforms\android-34" (
    echo [ERROR] android-34 platform not installed - license acceptance failed
    goto :fail
)

REM ---------- 3. Gradle ----------
if exist "%GRADLE_DIR%\bin\gradle.bat" (
    echo [4/5] Gradle ready
) else (
    echo [4/5] Downloading Gradle 8.7 ...
    powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://services.gradle.org/distributions/gradle-8.7-bin.zip' -OutFile '%DL%\gradle.zip'; Expand-Archive -Path '%DL%\gradle.zip' -DestinationPath '%BT%' -Force"
    if errorlevel 1 goto :fail
)

REM ---------- 4. signing key ----------
REM The password is generated randomly by keystore_helper.py and stored ONLY in
REM ssq-signing.properties (gitignored). Nothing is hardcoded in this script.
echo [5/5] Preparing signing key ...
where python > nul 2>&1
if errorlevel 1 (
    echo    [WARN] python not found - cannot create keystore, output will be unsigned
) else (
    set SSQ_STORE_FILE=%KEYSTORE%
    python "%~dp0keystore_helper.py"
)

REM ---------- 5. build ----------
echo.
echo Building (first run takes 5-15 min, downloads Gradle deps) ...
"%GRADLE_DIR%\bin\gradle.bat" -p "%~dp0" assembleRelease --no-daemon --stacktrace
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo  DONE
set APK=%~dp0app\build\outputs\apk\release\app-release.apk
if exist "%APK%" (
    echo    APK: %APK%
    echo    Install: adb install "%APK%"
    echo    Or copy the APK to the phone and tap it
    echo    (allow "install from unknown sources" when prompted)
    echo.
    echo    Verifying ...
    where python > nul 2>&1 && python "%~dp0..\verify_apk.py" "%APK%"
) else (
    echo    [WARN] APK not found - check app\build\outputs\apk\release\
)
echo ============================================================
exit /b 0

:fail
echo.
echo [ERROR] Build failed - see the output above.
exit /b 1
