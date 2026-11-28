@echo off
title DeskBeam Host Agent
cd /d "%~dp0"
set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY_EXE%" set "PY_EXE=python"
echo Starting DeskBeam Host Agent connecting to wss://deskbeam-relay.onrender.com ...
"%PY_EXE%" deskbeam_host.py --server wss://deskbeam-relay.onrender.com %*
pause
