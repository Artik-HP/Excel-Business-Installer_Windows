# Изменения от собственного dirty-baseline

Source:26 изменённых файлов,10 новых, удалённых нет. Полный список/хеши — patch-verification.json и STAGE_DELTA.patch. Не считать прежние staged-доработки изменениями этого этапа по одному git diff HEAD.

- Версия package/lock/brand0.4.3; runtime dependencies и их версии сохранены.
- Миграция11: только trade_transfer_drafts с owner/status/hash/payload. Прежние миграции и проводки Ledger не менялись.
- Core trading: persistent batches, server-side preview/current plan/stock+data, exact SKU/store mapping, postInside transaction, retry/rollback; даты/неполученный остаток и quality check; monthly CV/XYZ/seasonality и отдельный export.
- Shared contracts: optional mapping/date/history, new typed actions/results; old draft containers сохраняют defaults; main/worker epoch gates для новых операций; narrow capability classification.
- React: отдельные TradeLedger/TradeHistory и интеграция в workspace; explicit confirmations, identity-tagged results, lazy group details, saved/recovered settings, ru/uk/en labels и core error/model translations. Применён vercel:react-best-practices.
- Tests:20 unit и5 real UI; existing workflow fixture date исправлена после воспроизведения исходного отказа на private copy initial470. Production purchasing не менялся.
- Docs: новая TRADING_NEXT_20261024, README/version, актуальные оговорки в Trading/Procurement/Recovery/Known limitations, root HANDOFF/START_HERE/master/index и новый исполняемый prompt. Прежние originals сохранены.
- Local runtime selection: готовая early-close0.4.2 выбрана штатным selector с атомарным backup CURRENT; финальный выбор0.4.3 происходит после всех проверок, если нет пользовательского процесса.

Границы: рабочие профили/БД не открывались; старые evidence/архивы/ярлыки/bot не менялись. Финальный AFTER проверяет это отдельно от списка source changes. Commit/push/install/publish не выполняются.
