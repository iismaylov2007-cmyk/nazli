@echo off
cd /d "%~dp0"
start "" http://localhost:8000
"C:\Users\ismay\AppData\Local\Programs\Python\Python312\python.exe" server.py
pause
