@echo off
rem Compila (rápido) e abre o Vigia. Feche esta janela preta à vontade depois que o app abrir.
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias pela primeira vez...
  call npm install || goto erro
  call node node_modules\electron\install.js || goto erro
)
call npx electron-vite build || goto erro
start "" npx electron .
exit /b 0
:erro
echo.
echo Algo deu errado. Copie a mensagem acima e mande para o Claude.
pause
