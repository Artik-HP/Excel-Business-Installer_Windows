// Строки раздела «Интеграции»: внешние сервисы (необязательные), токены, проверка связи.
const ru = {
  igSolPreset: "Заполнить OpenRouter — GPT-6.1 Sol",
  integrations: "Интеграции",
  igIntro:
    "Внешние сервисы необязательны: вся программа работает без интернета и без подписок. Подключайте их, только если они нужны, — по умолчанию всё выключено.",
  igNoEncryption:
    "На этом компьютере недоступно шифрование Windows: токены сохранить нельзя (открытым текстом программа их не хранит).",
  igTelegram: "Telegram-уведомления",
  igWebhook: "Веб-хук (REST)",
  igTelegramAbout:
    "Бот присылает сообщения автоматизации в Telegram: ошибки, запросы подтверждения и свои уведомления сценариев.",
  igWebhookAbout:
    "Программа отправляет сообщения POST-запросом в формате JSON на ваш адрес — например, в CRM, учётную систему или сервис автоматизации.",
  igEnable: "Включить",
  igChatId: "Идентификатор чата",
  igChatHint:
    "Создайте бота у @BotFather и скопируйте токен. Затем напишите боту /start и укажите номер вашего чата (его показывает бот @userinfobot) или @имя_канала.",
  igUrl: "Адрес (URL)",
  igHeader: "Заголовок с токеном",
  igWebhookHint:
    "Сообщение уходит как JSON: source, level, title, body, time. Допустим адрес https:// (http:// — только для этого компьютера). Перенаправления не выполняются.",
  igMirror: "Дублировать уведомления автоматизации",
  igMinLevel: "Не ниже важности",
  igModel: "Внешняя модель для помощника",
  igModelAbout:
    "Необязательно: помощник сможет понимать свободные формулировки с помощью модели любого OpenAI-совместимого сервера — облачного или установленного на этом компьютере (Ollama, LM Studio). Без модели помощник работает по встроенным правилам.",
  igBaseUrl: "Адрес сервера (до /chat/completions)",
  igModelName: "Имя модели",
  igModelHint:
    "Для GPT-6.1 Sol нажмите «Заполнить OpenRouter», включите подключение, сохраните ключ OpenRouter и настройки. Для своего сервера — http://localhost:11434/v1. Проверка: «Отправить тест».",
  igKeyModel: "Ключ API (для сервера на этом компьютере не нужен)",
  igPrivacyModel:
    "В режиме плана модели уходит только запрос. В «Авто» и «Разговоре» отправляются последние сообщения и краткие итоги планов, без строк таблиц и содержимого файлов. Ответ проверяется схемой; изменения требуют отдельного подтверждения. Ключ доступен только основному процессу программы.",
  igTokenTelegram: "Токен бота",
  igTokenWebhook: "Токен (значение заголовка)",
  igTokenSave: "Сохранить токен",
  igTokenClear: "Удалить токен",
  igTokenSaved:
    "Токен сохранён: он зашифрован средствами Windows и в программе не показывается",
  igTokenMissing: "Токен не задан",
  igSave: "Сохранить настройки",
  igSaved: "Настройки сохранены",
  igTest: "Отправить тест",
  igTestFirst: "Сначала сохраните настройки, чтобы проверить связь",
  igLastTest: "Последняя проверка",
  igDiagnosticStages: "Этапы проверки",
  igDiagnostic_setup: "Настройки, ключ и локальные ограничения",
  igDiagnostic_network: "Соединение с сервисом",
  igDiagnostic_provider: "Ответ сервиса",
  igDiagnosticPassed: "пройден",
  igDiagnosticFailed: "сбой",
  igDiagnosticSkipped: "пропущен",
  igPrivacy:
    "После включения сообщения уходят на внешний сервер. Отправляется только текст уведомления; данные базы не передаются.",
  igOthers: "Другие системы: как подключить сегодня",
  igOthersHint:
    "Прямых подключений к этим системам в программе нет. Обмен идёт через файлы и веб-хук — это работает без ключей и подписок.",
  igSystem: "Система",
  igToday: "Как работать сегодня",
  igSys_cloud: "Google Sheets, Google Drive, OneDrive",
  igHow_cloud:
    "Сценарий «Сохранить отчёт в файл» может писать в папку, которую синхронизирует приложение Google Drive или OneDrive; файлы из такой папки подхватывают «Конструктор переноса» и запуск «Новый файл в папке».",
  igSys_sql: "SQL-базы данных",
  igHow_sql:
    "Экспорт скрипта INSERT и чтение INSERT-файлов в «Конструкторе переноса»; прямого подключения к серверам баз нет.",
  igSys_exchange:
    "POS-системы, CRM, учётные программы, интернет-магазины, маркетплейсы",
  igHow_exchange:
    "Обмен файлами CSV, XLSX, XML, JSON с шаблонами переноса и сопоставлением столбцов; уведомления — через веб-хук.",
  igSys_email: "Электронная почта",
  igHow_email: "Не поддерживается: используйте Telegram или веб-хук.",
  igSys_api: "Входящий REST API",
  igHow_api: "Не поддерживается: программа не открывает сетевых портов.",
};
const uk: Record<keyof typeof ru, string> = {
  igSolPreset: "Заповнити OpenRouter — GPT-6.1 Sol",
  integrations: "Інтеграції",
  igIntro:
    "Зовнішні сервіси необов'язкові: уся програма працює без інтернету та без підписок. Підключайте їх, лише якщо вони потрібні, — за замовчуванням усе вимкнено.",
  igNoEncryption:
    "На цьому комп'ютері недоступне шифрування Windows: токени зберегти не можна (відкритим текстом програма їх не зберігає).",
  igTelegram: "Telegram-сповіщення",
  igWebhook: "Веб-хук (REST)",
  igTelegramAbout:
    "Бот надсилає повідомлення автоматизації в Telegram: помилки, запити на підтвердження та власні сповіщення сценаріїв.",
  igWebhookAbout:
    "Програма надсилає повідомлення POST-запитом у форматі JSON на вашу адресу — наприклад, у CRM, облікову систему або сервіс автоматизації.",
  igEnable: "Увімкнути",
  igChatId: "Ідентифікатор чату",
  igChatHint:
    "Створіть бота в @BotFather і скопіюйте токен. Потім напишіть боту /start і вкажіть номер вашого чату (його показує бот @userinfobot) або @ім'я_каналу.",
  igUrl: "Адреса (URL)",
  igHeader: "Заголовок із токеном",
  igWebhookHint:
    "Повідомлення йде як JSON: source, level, title, body, time. Допустима адреса https:// (http:// — лише для цього комп'ютера). Перенаправлення не виконуються.",
  igMirror: "Дублювати сповіщення автоматизації",
  igMinLevel: "Не нижче важливості",
  igModel: "Зовнішня модель для помічника",
  igModelAbout:
    "Необов’язково: помічник зможе розуміти вільні формулювання за допомогою моделі будь-якого OpenAI-сумісного сервера — хмарного або встановленого на цьому комп’ютері (Ollama, LM Studio). Без моделі помічник працює за вбудованими правилами.",
  igBaseUrl: "Адреса сервера (до /chat/completions)",
  igModelName: "Назва моделі",
  igModelHint:
    "Наприклад, https://api.openai.com/v1 і gpt-4o-mini; для власного сервера — http://localhost:11434/v1. Для перевірки скористайтеся «Надіслати тест»: робота з конкретними хмарними сервісами залежить від їхніх умов.",
  igKeyModel: "Ключ API (для сервера на цьому комп’ютері не потрібен)",
  igPrivacyModel:
    "У режимі плану надсилається лише запит. В «Авто» й «Розмові» — останні повідомлення та короткі підсумки планів, без рядків таблиць і вмісту файлів. Відповідь перевіряється схемою; зміни потребують окремого підтвердження. Ключ доступний лише основному процесу програми.",
  igTokenTelegram: "Токен бота",
  igTokenWebhook: "Токен (значення заголовка)",
  igTokenSave: "Зберегти токен",
  igTokenClear: "Видалити токен",
  igTokenSaved:
    "Токен збережено: його зашифровано засобами Windows, у програмі він не показується",
  igTokenMissing: "Токен не задано",
  igSave: "Зберегти налаштування",
  igSaved: "Налаштування збережено",
  igTest: "Надіслати тест",
  igTestFirst: "Спершу збережіть налаштування, щоб перевірити зв'язок",
  igLastTest: "Остання перевірка",
  igDiagnosticStages: "Етапи перевірки",
  igDiagnostic_setup: "Налаштування, ключ і локальні обмеження",
  igDiagnostic_network: "Зʼєднання із сервісом",
  igDiagnostic_provider: "Відповідь сервісу",
  igDiagnosticPassed: "пройдено",
  igDiagnosticFailed: "збій",
  igDiagnosticSkipped: "пропущено",
  igPrivacy:
    "Після ввімкнення повідомлення йдуть на зовнішній сервер. Надсилається лише текст сповіщення; дані бази не передаються.",
  igOthers: "Інші системи: як підключити сьогодні",
  igOthersHint:
    "Прямих підключень до цих систем у програмі немає. Обмін іде через файли та веб-хук — це працює без ключів і підписок.",
  igSystem: "Система",
  igToday: "Як працювати сьогодні",
  igSys_cloud: "Google Sheets, Google Drive, OneDrive",
  igHow_cloud:
    "Сценарій «Зберегти звіт у файл» може писати в папку, яку синхронізує застосунок Google Drive або OneDrive; файли з такої папки підхоплюють «Конструктор перенесення» та запуск «Новий файл у папці».",
  igSys_sql: "SQL-бази даних",
  igHow_sql:
    "Експорт скрипту INSERT і читання INSERT-файлів у «Конструкторі перенесення»; прямого підключення до серверів баз немає.",
  igSys_exchange:
    "POS-системи, CRM, облікові програми, інтернет-магазини, маркетплейси",
  igHow_exchange:
    "Обмін файлами CSV, XLSX, XML, JSON із шаблонами перенесення та зіставленням стовпців; сповіщення — через веб-хук.",
  igSys_email: "Електронна пошта",
  igHow_email: "Не підтримується: використовуйте Telegram або веб-хук.",
  igSys_api: "Вхідний REST API",
  igHow_api: "Не підтримується: програма не відкриває мережевих портів.",
};
const en: Record<keyof typeof ru, string> = {
  igSolPreset: "Fill in OpenRouter — GPT-6.1 Sol",
  integrations: "Integrations",
  igIntro:
    "External services are optional: the whole program works offline and without subscriptions. Connect them only if you need them — everything is off by default.",
  igNoEncryption:
    "Windows encryption is not available on this computer: tokens cannot be saved (the program never stores them as plain text).",
  igTelegram: "Telegram notifications",
  igWebhook: "Webhook (REST)",
  igTelegramAbout:
    "The bot sends automation messages to Telegram: errors, approval requests and the workflows' own notifications.",
  igWebhookAbout:
    "The program sends messages as a JSON POST request to your address — for example, to a CRM, an accounting system or an automation service.",
  igEnable: "Enable",
  igChatId: "Chat ID",
  igChatHint:
    "Create a bot with @BotFather and copy its token. Then send the bot /start and enter your chat number (the @userinfobot bot shows it) or @channel_name.",
  igUrl: "Address (URL)",
  igHeader: "Header carrying the token",
  igWebhookHint:
    "The message is sent as JSON: source, level, title, body, time. https:// is allowed (http:// only for this computer). Redirects are not followed.",
  igMirror: "Duplicate automation notifications",
  igMinLevel: "At least importance",
  igModel: "External model for the assistant",
  igModelAbout:
    "Optional: the assistant can understand free wording with the help of a model on any OpenAI-compatible server — in the cloud or installed on this computer (Ollama, LM Studio). Without a model the assistant works by its built-in rules.",
  igBaseUrl: "Server address (up to /chat/completions)",
  igModelName: "Model name",
  igModelHint:
    "For example https://api.openai.com/v1 and gpt-4o-mini; for your own server http://localhost:11434/v1. Use “Send a test” to check it: how a particular cloud service works depends on its terms.",
  igKeyModel: "API key (not needed for a server on this computer)",
  igPrivacyModel:
    "Plan mode sends only the request. Auto and Conversation send recent messages and brief plan summaries, without table rows or file contents. Replies are validated; changes require separate confirmation. Only the main application process can access the key.",
  igTokenTelegram: "Bot token",
  igTokenWebhook: "Token (header value)",
  igTokenSave: "Save token",
  igTokenClear: "Delete token",
  igTokenSaved:
    "The token is saved: it is encrypted with Windows and is never shown in the program",
  igTokenMissing: "No token set",
  igSave: "Save settings",
  igSaved: "Settings saved",
  igTest: "Send a test",
  igTestFirst: "Save the settings first to check the connection",
  igLastTest: "Last check",
  igDiagnosticStages: "Diagnostic stages",
  igDiagnostic_setup: "Settings, key and local limits",
  igDiagnostic_network: "Service connection",
  igDiagnostic_provider: "Service response",
  igDiagnosticPassed: "passed",
  igDiagnosticFailed: "failed",
  igDiagnosticSkipped: "skipped",
  igPrivacy:
    "Once enabled, messages go to an external server. Only the notification text is sent; database data is not transmitted.",
  igOthers: "Other systems: how to connect today",
  igOthersHint:
    "The program has no direct connections to these systems. Data is exchanged through files and the webhook — this works without keys or subscriptions.",
  igSystem: "System",
  igToday: "How to work today",
  igSys_cloud: "Google Sheets, Google Drive, OneDrive",
  igHow_cloud:
    "The “Save a report to a file” workflow step can write into a folder synchronised by the Google Drive or OneDrive app; the Transfer constructor and the “New file in a folder” trigger pick up files from such a folder.",
  igSys_sql: "SQL databases",
  igHow_sql:
    "INSERT script export and INSERT file reading in the Transfer constructor; there is no direct connection to database servers.",
  igSys_exchange: "POS systems, CRM, accounting software, online shops, marketplaces",
  igHow_exchange:
    "Exchange CSV, XLSX, XML and JSON files with transfer templates and column mapping; notifications go through the webhook.",
  igSys_email: "Email",
  igHow_email: "Not supported: use Telegram or the webhook.",
  igSys_api: "Incoming REST API",
  igHow_api: "Not supported: the program opens no network ports.",
};
export const integrations = { ru, uk, en };
