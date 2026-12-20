export const PLAYGROUND_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scribo Playground</title>
<meta name="description" content="Scribo Playground — a local Word-style document editor for synthetic .docx files with replace_run_text edits, immutable version history and Simulate stale edit conflict checks.">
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
