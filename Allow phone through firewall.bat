@echo off
rem Opens only port 8443, only for devices on your own network. Asks for administrator approval.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -Command New-NetFirewallRule -Name Binario-Phone -DisplayName Binario-Phone -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443 -RemoteAddress LocalSubnet'"
