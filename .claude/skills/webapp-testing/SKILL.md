---
name: webapp-testing
description: Toolkit for interacting with and testing local web applications using Playwright. Supports verifying frontend functionality, debugging UI behavior, capturing browser screenshots, and viewing browser logs.
license: Complete terms in LICENSE.txt
---

# Web Application Testing

Test the running app with one short Playwright script, and keep its output small:
everything printed is re-read on every later step of the session.

1. Reuse the dev server if it is up. Otherwise start it in the background
   (`npm run dev`, web on port 5173) and stop only what you started.
2. Use the Playwright that is installed (Python or Node). If there is none,
   ask before adding it to the project.
3. Find selectors by searching the page's source file, not by dumping the page.
4. Put all checks for the task in one script, saved in the scratchpad. Wait for
   a specific element, and always close the browser.
5. Print one line per check (name, pass or fail) plus console errors and failed
   requests, without repeats. Cap output at about 40 lines.
6. On a failure, print only the text of the failing element. Take a screenshot
   only when layout is the question: visible area only, one per problem.
7. After a fix, rerun the failed check alone, then the whole script once at the end.

Do not print `page.content()`, full API responses or whole server logs.
Do not start subagents for this.
