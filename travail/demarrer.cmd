@echo off
rem Lance la version travail de Tâches et ouvre l'appli dans le navigateur.
rem Données : %LOCALAPPDATA%\TachesTravail (rien ne sort du PC).
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe sur ce PC. Installe la version LTS depuis https://nodejs.org puis relance ce fichier.
  pause
  exit /b 1
)
if not exist node_modules\@electric-sql\pglite (
  echo Premiere fois : installation de la base locale...
  call npm install --omit=dev --no-audit --no-fund
)
title Taches travail
node serveur.mjs --ouvrir
pause
