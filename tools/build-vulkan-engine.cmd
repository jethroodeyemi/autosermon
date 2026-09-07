@echo off
REM ---------------------------------------------------------------------------
REM Build a whisper.cpp engine that uses the graphics chip, on Windows, without
REM administrator rights.
REM
REM Why this exists: whisper.cpp publishes no Vulkan build. Its only accelerated
REM Windows asset is CUDA, which serves NVIDIA cards and nothing else, so every
REM AMD and Intel machine — including the laptop this church runs its services
REM on — transcribes on its processor. There, Large v3 Turbo takes 12.2 seconds
REM to transcribe twenty and cannot keep up. Built here against Vulkan it takes
REM 3.0, and Turbo becomes usable: 25.3% word error against Small's 29.3%, and
REM 44% against 68% on the choir, which is where the app was weakest.
REM
REM One build serves AMD, Intel and NVIDIA alike, because every modern Windows
REM driver ships a Vulkan ICD. It is about 60 MB against CUDA's 1.1 GB, and it
REM contains every processor backend as well, so it also runs on a machine with
REM no usable graphics chip at all.
REM
REM What it needs, none of which requires an installer or elevation:
REM   * Visual Studio Build Tools with the C++ workload (brings its own CMake
REM     and Ninja, so nothing else has to be installed)
REM   * git
REM   * the LunarG Vulkan SDK installer, read as an archive rather than run —
REM     its own install step is the only part that wants administrator rights,
REM     and all this needs out of it is glslc.exe
REM   * 7-Zip, to read that archive
REM
REM Usage:  tools\build-vulkan-engine.cmd [work-dir]
REM Output: <work-dir>\build\bin — copy its contents over
REM         %APPDATA%\autosermon\models\bin
REM ---------------------------------------------------------------------------
setlocal enabledelayedexpansion

set WORK=%~1
if "%WORK%"=="" set WORK=%~dp0..\.cache\vk
for %%I in ("%WORK%") do set WORK=%%~fI
set TAG=v1.9.2

set VS=C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools
if not exist "%VS%\VC\Auxiliary\Build\vcvars64.bat" (
  echo Visual Studio Build Tools with the C++ workload are needed.
  exit /b 1
)
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set CMAKE="%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
set NINJA="%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja\ninja.exe"
set SZ=C:\Program Files\7-Zip\7z.exe

mkdir "%WORK%" 2>nul
pushd "%WORK%"

REM --- sources ---------------------------------------------------------------
if not exist wcpp git clone --depth 1 --branch %TAG% https://github.com/ggml-org/whisper.cpp.git wcpp || exit /b 1
if not exist vkh  git clone --depth 1 https://github.com/KhronosGroup/Vulkan-Headers.git vkh || exit /b 1
if not exist spirvh git clone --depth 1 https://github.com/KhronosGroup/SPIRV-Headers.git spirvh || exit /b 1

REM --- glslc, taken out of the SDK installer rather than installed -----------
if not exist "%WORK%\sdkx\Bin\glslc.exe" (
  if not exist vksdk.exe (
    echo Downloading the Vulkan SDK installer, to read glslc out of it...
    curl -sL -o vksdk.exe "https://sdk.lunarg.com/sdk/download/latest/windows/vulkan-sdk.exe" || exit /b 1
  )
  if not exist "%SZ%" (echo 7-Zip is needed to read the SDK archive. & exit /b 1)
  "%SZ%" x vksdk.exe -osdkx "Bin/glslc.exe" -y >nul || exit /b 1
)

REM --- an import library for the loader Windows already has ------------------
if not exist "%WORK%\lib\vulkan-1.lib" (
  mkdir "%WORK%\lib" 2>nul
  copy /y "%SystemRoot%\System32\vulkan-1.dll" "%WORK%\lib\" >nul || exit /b 1
  dumpbin /exports "%WORK%\lib\vulkan-1.dll" > "%WORK%\lib\exports.txt" || exit /b 1
  > "%WORK%\lib\vulkan-1.def" echo EXPORTS
  for /f "skip=19 tokens=4" %%A in ('type "%WORK%\lib\exports.txt"') do @echo %%A >> "%WORK%\lib\vulkan-1.def"
  lib /def:"%WORK%\lib\vulkan-1.def" /out:"%WORK%\lib\vulkan-1.lib" /machine:x64 >nul 2>&1
  if not exist "%WORK%\lib\vulkan-1.lib" (echo Could not build vulkan-1.lib & exit /b 1)
)

REM ggml includes the SPIRV headers by path, so they sit beside the Vulkan ones
if not exist "%WORK%\vkh\include\spirv" xcopy /e /i /q "%WORK%\spirvh\include\spirv" "%WORK%\vkh\include\spirv" >nul

REM --- configure and build ---------------------------------------------------
%CMAKE% -S "%WORK%\wcpp" -B "%WORK%\build" -G Ninja ^
  -DCMAKE_MAKE_PROGRAM=%NINJA% -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON ^
  -DGGML_VULKAN=ON -DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON -DGGML_NATIVE=OFF ^
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DWHISPER_BUILD_SERVER=ON ^
  -DVulkan_INCLUDE_DIR="%WORK%\vkh\include" ^
  -DVulkan_LIBRARY="%WORK%\lib\vulkan-1.lib" ^
  -DVulkan_GLSLC_EXECUTABLE="%WORK%\sdkx\Bin\glslc.exe" || exit /b 1

%CMAKE% --build "%WORK%\build" --target whisper-cli whisper-server || exit /b 1

echo.
echo Built: %WORK%\build\bin
echo Check it found the card:  "%WORK%\build\bin\whisper-cli.exe" --help ^| findstr /i vulkan
echo Install it:               copy /y "%WORK%\build\bin\*" "%%APPDATA%%\autosermon\models\bin\"
popd
