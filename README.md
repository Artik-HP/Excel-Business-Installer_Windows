# Excel-Business-Installer_Windows

Файлы программы Excel Business и готовые сборки для Windows, версия 0.1.0.

## Скачать программу

Откройте [релиз v0.1.0](https://github.com/Artik-HP/Excel-Business-Installer_Windows/releases/tag/v0.1.0) и выберите файл:

- **StoreFlow-Setup-0.1.0.exe** — установщик для Windows. Скачайте и запустите его, затем следуйте шагам мастера установки.
- **StoreFlow-Portable-0.1.0.exe** — portable-версия для запуска без установки.
- **SHA256SUMS.txt** — контрольные суммы SHA-256 обеих сборок.

Оригинальные имена сборок StoreFlow сохранены. Репозиторий приватный; скачивание доступно владельцу и пользователям с доступом к репозиторию.

## Файлы репозитория

- `baseline-0.1.0-src.zip` — исходный архив проекта версии 0.1.0.
- `baseline-release/SHA256SUMS.txt` — оригинальный файл контрольных сумм готовых EXE.

Установщик и portable-версия находятся в Releases, поскольку каждый EXE превышает лимит обычного GitHub-файла в 100 MiB.

## Проверка скачанного файла

В PowerShell выполните:

```powershell
Get-FileHash -Algorithm SHA256 .\StoreFlow-Setup-0.1.0.exe
```

Сравните результат с соответствующей строкой `SHA256SUMS.txt`.

SHA-256 исходного архива `baseline-0.1.0-src.zip`:

```text
7396649da07bfd8b18d72715bad8a7f7249b517bc81186280c3617fdb0f3fee7
```

Файлы опубликованы из сохранённой сборки без пересборки и изменения содержимого.
