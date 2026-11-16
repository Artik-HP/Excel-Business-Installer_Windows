# Реестр 48 действий Excel / trade / transfer

A15 проверяет фактическую регистрацию обработчика в Service/moduleHandlers. Ссылки в последнем столбце найдены по тексту файлов из текущего полного набора тестов и UI. Это навигационный индекс, а не утверждение о независимой проверке каждого действия через UI или всех его параметров. Результаты областей смотрите в FUNCTION_TEST_MATRIX.md.

| Действие | Обработчик зарегистрирован | Файлы тестов с прямым упоминанием |
|---|---|---|
| excelOpen | да, A15 | test/table-paths.test.ts, test/table-tools.test.ts |
| excelEdit | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| excelRows | да, A15 | test/audit.test.ts |
| excelAppend | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| excelExport | да, A15 | test/audit-20261016.test.ts, test/audit-session.test.ts, test/audit.test.ts |
| excelCombine | да, A15 | test/audit.test.ts |
| excelValidate | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| excelCommit | да, A15 | test/extended.test.ts, test/permissions.test.ts |
| excelSave | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| excelEditRange | да, A15 | test/remediation.test.ts |
| excelSheet | да, A15 | test/remediation.test.ts |
| excelExportBook | да, A15 | test/remediation.test.ts |
| excelReopen | да, A15 | test/table-paths.test.ts |
| excelOpenPath | да, A15 | test/table-paths.test.ts |
| excelClean | да, A15 | test/audit-session.test.ts, test/table-tools.test.ts |
| excelCheck | да, A15 | test/table-tools.test.ts |
| excelUndo | да, A15 | test/audit-session.test.ts, test/remediation.test.ts, test/table-tools.test.ts |
| excelRedo | да, A15 | test/audit-session.test.ts, test/remediation.test.ts, test/table-tools.test.ts |
| excelDeleteRows | да, A15 | test/table-tools.test.ts |
| tradeOpen | да, A15 | test/trading.test.ts |
| tradeClose | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeConfigure | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeColumn | да, A15 | test/trading.test.ts |
| tradePlan | да, A15 | test/trading.test.ts |
| tradeApply | да, A15 | test/trading.test.ts |
| tradeUndo | да, A15 | test/trading.test.ts |
| tradeExport | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeAnalyze | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeQuality | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeExcludeRows | да, A15 | test/trading.test.ts |
| tradeTemplates | да, A15 | test/trading.test.ts |
| tradeTemplateSave | да, A15 | test/trading.test.ts |
| tradeTemplateDelete | да, A15 | Прямое строковое упоминание не найдено; возможен вызов через общий помощник |
| tradeTemplateExport | да, A15 | test/trading.test.ts |
| tradeTemplateImport | да, A15 | test/trading.test.ts |
| transferOpen | да, A15 | test/remediation.test.ts, test/transfer-module.test.ts |
| transferReopen | да, A15 | test/transfer-module.test.ts |
| transferClose | да, A15 | test/transfer-module.test.ts |
| transferSuggest | да, A15 | test/transfer-module.test.ts |
| transferPlan | да, A15 | test/transfer-module.test.ts |
| transferRun | да, A15 | test/permissions.test.ts, test/remediation.test.ts, test/transfer-module.test.ts |
| transferRuns | да, A15 | test/remediation.test.ts, test/transfer-module.test.ts |
| transferRunLog | да, A15 | test/transfer-module.test.ts |
| transferRollback | да, A15 | test/audit-independent.test.ts, test/audit-session.test.ts, test/permissions.test.ts, test/remediation.test.ts, test/transfer-module.test.ts |
| transferReport | да, A15 | test/transfer-module.test.ts |
| transferTemplates | да, A15 | test/transfer-module.test.ts |
| transferTemplateSave | да, A15 | test/transfer-module.test.ts |
| transferTemplateDelete | да, A15 | test/transfer-module.test.ts |
