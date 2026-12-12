@echo off
cd /d "%~dp0"
rem do nothing if the POS server is already running
netstat -an | find ":3000" | find "LISTENING" >nul
if not errorlevel 1 exit /b
rem wait until WAMP's MySQL is accepting connections
:wait
netstat -an | find ":3306" | find "LISTENING" >nul
if errorlevel 1 (timeout /t 3 /nobreak >nul & goto wait)
rem run the server; restart it if it ever stops
:run
node server.js
timeout /t 5 /nobreak >nul
goto run
