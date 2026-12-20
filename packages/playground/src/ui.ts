export const PLAYGROUND_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scribo Playground</title>
<meta name="description" content="Scribo Playground — a local Word-style document editor for synthetic .docx files with replace_run_text edits, immutable version history and Simulate stale edit conflict checks.">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%232f5f86'/%3E%3Ctext x='16' y='23' font-family='Georgia,serif' font-size='18' font-weight='700' text-anchor='middle' fill='white'%3ES%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="/assets/editor.css">
</head>
<body>
<div id="root"></div>
<noscript>
  <main>
    <h1>Scribo Playground</h1>
    <p>Enable JavaScript to mount the Scribo editor. Edits are submitted as replace_run_text operations, and Simulate stale edit verifies that stale writers are refused.</p>
  </main>
</noscript>
<script type="module" src="/assets/app.js"></script>
</body>
</html>
`
