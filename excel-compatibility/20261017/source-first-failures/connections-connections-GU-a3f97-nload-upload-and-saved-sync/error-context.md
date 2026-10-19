# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: connections.spec.ts >> connections: GUI config, Windows secret vault, REST download/upload and saved sync
- Location: test\ui\connections.spec.ts:6:1

# Error details

```
Error: expect(received).toContain(expected) // indexOf

Expected substring: "Чай"
Received string:    "SKU;Name
008;Coffee
"

Call Log:
- Timeout 5000ms exceeded while waiting on the predicate
```

# Test source

```ts
  30  |   });
  31  |   try {
  32  |     const page = await app.firstWindow();
  33  |     await page
  34  |       .locator("nav")
  35  |       .getByRole("button", { name: "Интеграции", exact: true })
  36  |       .click();
  37  |     const panel = page
  38  |       .locator("section")
  39  |       .filter({
  40  |         has: page.getByRole("heading", {
  41  |           name: "Облачные подключения и REST / CRM / POS",
  42  |           exact: true,
  43  |         }),
  44  |       });
  45  |     await panel
  46  |       .getByLabel("Название подключения", { exact: true })
  47  |       .fill("Local REST");
  48  |     await panel.getByLabel("Провайдер", { exact: true }).selectOption("rest");
  49  |     await panel.getByLabel("Адрес REST API", { exact: true }).fill(base);
  50  |     await panel.getByRole("button", { name: "Сохранить", exact: true }).click();
  51  |     await panel
  52  |       .getByLabel("Client secret / Bearer-токен (только запись)", {
  53  |         exact: true,
  54  |       })
  55  |       .fill("private-ui-token");
  56  |     await panel
  57  |       .getByRole("button", { name: "Сохранить секрет", exact: true })
  58  |       .click();
  59  |     await expect(
  60  |       panel.getByLabel("Client secret / Bearer-токен (только запись)", {
  61  |         exact: true,
  62  |       }),
  63  |     ).toHaveValue("");
  64  |     expect(
  65  |       fs.readFileSync(path.join(data, "connections.json"), "utf8"),
  66  |     ).not.toContain("private-ui-token");
  67  |     await panel
  68  |       .getByLabel("Spreadsheet ID / путь OneDrive / REST-ресурс", {
  69  |         exact: true,
  70  |       })
  71  |       .fill("data");
  72  |     await panel
  73  |       .getByRole("button", { name: "Посмотреть ресурс", exact: true })
  74  |       .click();
  75  |     await expect(
  76  |       panel.getByRole("cell", { name: "2 записей", exact: true }),
  77  |     ).toHaveCount(0);
  78  |     const output = path.join(root, "download.csv");
  79  |     await app.evaluate(({ dialog }, file) => {
  80  |       dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  81  |     }, output);
  82  |     await panel
  83  |       .getByRole("button", { name: "Скачать в файл", exact: true })
  84  |       .click();
  85  |     await expect.poll(() => fs.existsSync(output)).toBe(true);
  86  |     expect(fs.readFileSync(output, "utf8")).toContain("007;Чай");
  87  |     expect(
  88  |       received.some((r) => r.authorization === "Bearer private-ui-token"),
  89  |     ).toBe(true);
  90  |     fs.writeFileSync(output, "SKU;Name\n008;Coffee\n");
  91  |     await app.evaluate(({ dialog }, file) => {
  92  |       dialog.showOpenDialog = async () => ({
  93  |         canceled: false,
  94  |         filePaths: [file],
  95  |       });
  96  |     }, output);
  97  |     await panel
  98  |       .getByRole("button", { name: "Загрузить из файла", exact: true })
  99  |       .click();
  100 |     await page
  101 |       .getByRole("dialog", { name: "Подтверждение" })
  102 |       .getByRole("button", { name: "Подтверждение", exact: true })
  103 |       .click();
  104 |     await expect
  105 |       .poll(() => received.some((r) => r.body.includes("Coffee")))
  106 |       .toBe(true);
  107 |     await panel
  108 |       .getByRole("button", {
  109 |         name: "Выбрать файл и сохранить профиль",
  110 |         exact: true,
  111 |       })
  112 |       .click();
  113 |     await page
  114 |       .getByRole("dialog", { name: "Подтверждение" })
  115 |       .getByRole("button", { name: "Подтверждение", exact: true })
  116 |       .click();
  117 |     await expect(
  118 |       panel.getByRole("button", {
  119 |         name: "Синхронизировать сейчас",
  120 |         exact: true,
  121 |       }),
  122 |     ).toBeVisible();
  123 |     await panel
  124 |       .getByRole("button", { name: "Синхронизировать сейчас", exact: true })
  125 |       .click();
  126 |     await page
  127 |       .getByRole("dialog", { name: "Подтверждение" })
  128 |       .getByRole("button", { name: "Подтверждение", exact: true })
  129 |       .click();
> 130 |     await expect.poll(() => fs.readFileSync(output, "utf8")).toContain("Чай");
      |                                                              ^ Error: expect(received).toContain(expected) // indexOf
  131 |     const info = await page.evaluate(() =>
  132 |       window.storeflow.call("connectionList", {}),
  133 |     );
  134 |     expect(JSON.stringify(info)).not.toContain("private-ui-token");
  135 |   } finally {
  136 |     await app.close();
  137 |     server.closeAllConnections();
  138 |     await new Promise<void>((r) => server.close(() => r()));
  139 |     fs.rmSync(root, { recursive: true, force: true });
  140 |   }
  141 | });
  142 | 
```