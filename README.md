# королевский xyi

Локальный консольный proxy для Minecraft: запускает fake server на выбранном порту, принимает подключение клиента и пересылает трафик на целевой сервер.

## Требования

Перед запуском нужно скачать и установить Node.js 20 или новее:

```text
https://nodejs.org/
```

После установки можно проверить Node.js командой:

```powershell
node --version
```

## Запуск

Самый простой вариант:

```bat
start.bat
```

Или напрямую через Node.js:

```powershell
node src\index.js
```
## Команды консоли

```text
help
banip <ip>
deaf <player|id|all> [on|off]
kick <player|id|all> [reason]
list
logfile <path|off>
mute <player|id|all> [on|off]
stop
```
