# Первый этап трёх направлений

Применённый промпт: `prompts/storeflow/STOREFLOW_REMAINING_IMPLEMENTATION_PROMPT_2026-10-24.md`. Пользователь выбрал все варианты «1 2 3». Точный scope/контракты/критерии — в этом документе. Здесь сохраняются реализация и наблюдаемые результаты; старые отчёты не переписываются.

Baseline до изменений: source snapshot `local-work/archives/20261024-next-stage-initial`, metadata `BASELINE.json`, Git staged patch SHA отдельно. Выбор готовой ранней-close сборки уже применён через штатный selector, прежний CURRENT сохранён атомарно в selection-history; обе проверки launcher PASS. Приложение на рабочем профиле не запускалось.

T1 использует новый durable batch draft и прежний Ledger.postInside внутри общей транзакции, без изменения метода проводок. T2 расширяет metadata существующей одной stock-строки optional received/date. T3 анализирует явно сопоставленный месячный вектор; результаты описательные, не вводят неоговорённые новые правила закупки.
