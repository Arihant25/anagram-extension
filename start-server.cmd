@echo off
title Anagram server
"%~dp0anagram\.venv\Scripts\python.exe" "%~dp0server.py" %*
pause
