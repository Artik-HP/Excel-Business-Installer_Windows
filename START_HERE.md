# StoreFlow 5.5.3 · запуск и исходники

Из корня проекта в PowerShell:

```powershell
.\OPEN_STOREFLOW.ps1 -Check
.\OPEN_STOREFLOW.ps1
.\OPEN_STOREFLOW.ps1 -Example
```

Первая команда проверяет выбранный комплект. Вторая открывает рабочий профиль, третья — отдельный профиль примера. Пути берутся из `local-work/CURRENT.json`. Итоговый локальный комплект 5.5.3 находится в `local-work/stages/20261205-final/candidate`. Setup, Portable и SHA-256 для загрузки находятся в GitHub Releases.

Перед переключением комплекта закройте StoreFlow и проверьте его через `SELECT_STOREFLOW_BUILD.ps1 -Bundle <путь> -Manifest <путь> -Check`. Повторите без `-Check`, чтобы применить выбор. Пути рабочего профиля и примера сохраняются. [Руководство пользователя](docs/USER_GUIDE_RU.md) описывает операции, восстановление данных и лицензию.

## Исходники

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm run test:ui
npm run build:win
```

[Сборка из исходников и восстановление](README.md#19-восстановление-программы-из-исходников) · [Текущая передача](HANDOFF.md) · [Промпты StoreFlow](prompts/storeflow/README.md)

Рабочие профили, книги примера и архивы находятся в `local-work`, за пределами Git. Снимок исходников можно создать командой `node scripts/storeflow-source-snapshot.cjs --out local-work/archives/source-NEW-NAME`. Он сохраняет код и историю Git. Для базы создавайте проверенную копию через приложение.

Сохранённые исторические Temp-материалы и прежний системный ярлык перечислены в [реестре](audit-evidence/20261023-prompt-reconciliation/EXTERNAL_RETENTION.md).
