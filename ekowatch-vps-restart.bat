@echo off
REM Avvia backend e receiver Ekowatch su VPS (da usare in PowerShell o cmd su Windows)

REM 1. Connessione SSH (modifica user@host se necessario)
REM Puoi lanciare manualmente questa riga se vuoi interazione:
REM ssh root@87.106.255.182

REM 2. Comandi da eseguire una volta collegato:
echo Avvio servizi PM2...
cd /var/www/ekowatch/server
pm2 start src/index.js --name ekowatch-api
cd /var/www/ekowatch-receiver
pm2 start index.js --name ekowatch-receiver
pm2 list
echo Fatto! Controlla che entrambi i servizi siano ONLINE.

REM Per log:
REM pm2 logs ekowatch-api
REM pm2 logs ekowatch-receiver

pause
