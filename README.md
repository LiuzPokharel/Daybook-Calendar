# Daybook calendar

A personal calendar with a Liquid Glass look: day, week, month, year and agenda views, drag to edit, repeating events, to-dos, reminders, plain-word quick add, and import from schedule screenshots or `.ics` files.

It runs as a claude.ai artifact, which provides storage, screenshot reading and Mac notifications. Opened on its own, it works as a preview and saves events in that browser only.

- `index.html`: page and styles
- `app.js`: views, editing, storage, reminders, Mac app features
- `core.js`: dates, repeats, `.ics` and quick-add parsing

Preview it with `python3 -m http.server`, then open http://localhost:8000. Test the date logic with `node test.mjs`.
