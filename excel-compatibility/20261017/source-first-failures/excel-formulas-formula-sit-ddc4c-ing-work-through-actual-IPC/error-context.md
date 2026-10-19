# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: excel-formulas.spec.ts >> formula sites, clipboard prompt and version filtering work through actual IPC
- Location: test\ui\excel-formulas.spec.ts:62:1

# Error details

```
Error: electronApplication.evaluate: TypeError: clipboard.write cannot accept a ClipboardItem returned from clipboard.read() — construct a new ClipboardItem to write.
    at [toNative] (node:electron/js2c/browser_init:1:23803)
    at Object.write (node:electron/js2c/browser_init:1:24758)
    at eval (eval at evaluate (:370:30), <anonymous>:5:32)
    at UtilityScript.evaluate (<anonymous>:372:16)
    at UtilityScript.<anonymous> (<anonymous>:1:44)
```