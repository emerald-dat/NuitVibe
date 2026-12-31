@echo off
setlocal
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
"%CSC%" /nologo /target:winexe /platform:x64 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /out:"%~dp0NuitVibe Taskbar.exe" "%~dp0NuitVibeTaskbar.cs"
if errorlevel 1 exit /b %errorlevel%
"%CSC%" /nologo /target:winexe /platform:x64 /out:"%~dp0..\native\bin\win32-x64\screen-watch.exe" "%~dp0ScreenWatch.cs"
exit /b %errorlevel%
