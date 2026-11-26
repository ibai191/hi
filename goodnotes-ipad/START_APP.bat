@echo off
title NoteStudio - iPad Digital Notebook Server
echo Starting NoteStudio Server...
start "" http://localhost:8080
powershell -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Port 8080
pause
