# Необходимое решение: исключение для Electron

Статус: обновление НЕ выполнялось. package.json/package-lock.json сохраняют исходный Electron44.7.0. Из первоначального прямого задания: «Не обновляй зависимости в рамках этого задания» (вложенный текст владельца, строка189). Это ограничение сохранено в актуализированном PROMPT.md.

## Проверенные факты

- Полный npm audit24.10 сообщил3 package entries: Electron high, undici high, fast-uri moderate. npm audit --omit=dev сообщил0, поскольку Electron указан в devDependencies. При этом Electron44.7.0 — реальный runtime проверенного EXE, что подтверждает smoke.json/versions.
- Официальный [GHSA-jr5w-w6x2-84p9](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9), опубликован22.10.2026: версии44.x ниже44.9.1 не содержат блокировку скомпрометированных intermediate eMudhra. Mitigation нужна Chromium networking и Node TLS/https/fetch; app-side workaround производитель не предлагает. Для эксплуатации нужны возможность перехвата сети и соответствующий сертификат; эксплуатация/утечка в StoreFlow не воспроизводилась и не утверждается.
- StoreFlow передаёт запросы интеграций, подключений и Telegram в Electron net.fetch (src/main.ts765/782/872). Поэтому это не только риск инструмента сборки. Офлайн-пути без TLS не являются affected-сценарием этого advisory.
- [Electron44.9.3](https://github.com/electron/electron/releases/tag/v44.9.3) выпущен21.10.2026, содержит исправление. Метаданные registry/version/integrity сохранены в logs/electron-proposed-metadata.json. Новый runtime не устанавливался и не тестировался.

## Конкретное предлагаемое исключение

Изменить только точный pin Electron44.7.0→44.9.3 в package.json и согласованный lock-файл. Сначала сохранить новый dirty-source/Git snapshot, отдельно проверить полученный dependency diff, не выполнять npm audit fix --force и массовые обновления. Версия приложения остаётся0.4.3, CURRENT/main/example/установка не меняются.

После разрешения: npm ci в новой копии, typecheck/lint/unit, полный dev UI, новый NSIS/portable/MSI output, verify-package/strict source/docs comparison, полный packaged UI и оба smoke; подтвердить фактическую версию Electron нового EXE. Прежний проверенный комплект44.7.0 сохранить как исторический. Затем отдельно оценить оставшиеся npm undici/fast-uri и встроенный Node/undici; они этим предложением автоматически не объявляются исправленными.

Весь уже авторизованный ремонт настроек проверен независимо от этого решения. Новый unsigned комплект0.4.3/44.7.0 содержит эти два исправления, но не mitigation Electron. Его нельзя представлять как пакет с закрытым TLS-advisory.
