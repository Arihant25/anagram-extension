@echo off
rem Installs Anagram, its model and the Chrome helper into this folder. Safe to run again.
setlocal
cd /d "%~dp0"
set ANAGRAM_COMMIT=78fec08c52a7c0d83512bc1a415ef3088eafc368
set MODEL_REVISION=68493e3c88e4ff439c3d73a3d28a55f0ba00657c

where git >nul 2>nul || (echo Install Git first: https://git-scm.com/downloads & goto :failed)
where uv >nul 2>nul || (echo Install uv first: https://docs.astral.sh/uv/getting-started/installation/ & goto :failed)

echo [1/4] Anagram source
if not exist anagram\pyproject.toml (
  git clone -q https://github.com/cal-data-audit/anagram.git anagram || goto :failed
  git -C anagram checkout -q %ANAGRAM_COMMIT% || goto :failed
)

echo [2/4] Python packages
if not exist anagram\.venv uv venv -q --python 3.12 anagram\.venv || goto :failed
uv pip install --python anagram\.venv --torch-backend cpu --overrides overrides.txt "./anagram[ettin]" fasttext-predict==0.9.2.4 || goto :failed

echo [3/4] Models, about 1.7 GB
anagram\.venv\Scripts\hf.exe download cal-data-audit/anagram-detector --revision %MODEL_REVISION% --local-dir anagram-deps\anagram-0.4b || goto :failed
anagram\.venv\Scripts\python.exe -c "from anagram.detector.language import _model; _model()" || goto :failed

echo [4/4] Chrome helper
call "%~dp0install-helper.cmd" || goto :failed

echo.
echo Done. In Chrome, open chrome://extensions, turn on Developer mode, click Load unpacked and choose:
echo   %~dp0extension
pause
exit /b 0

:failed
echo.
echo Setup did not finish. Fix the problem above and run setup.cmd again.
pause
exit /b 1
