@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:43108/ in Chrome.
echo Keep this window open while touring.
node serve.mjs
if errorlevel 1 pause
