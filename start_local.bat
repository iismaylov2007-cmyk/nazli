@echo off
chcp 65001 >nul
echo Запуск локального сервера ExamPrep на http://localhost:8080 ...
start "" "http://localhost:8080"
py "%~dp0local_server.py"
pause
