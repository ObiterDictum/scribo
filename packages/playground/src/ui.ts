export const PLAYGROUND_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scribo Playground</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f4ef;
    --panel: #ffffff;
    --text: #1d2327;
    --muted: #5c6670;
    --border: #d9d5cc;
    --accent: #1f5f4a;
    --accent-soft: #e6f1ec;
    --danger: #9b2c2c;
    --danger-soft: #fbeaea;
    --warn: #8a5a00;
    --warn-soft: #fdf3dc;
    --code: #f0ede5;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #14171a;
      --panel: #1d2226;
      --text: #e8ecef;
      --muted: #a4b0ba;
      --border: #343d44;
      --accent: #6fd0a8;
      --accent-soft: #1b3329;
      --danger: #f08a8a;
      --danger-soft: #3a1f1f;
      --warn: #f0c36a;
      --warn-soft: #382c15;
      --code: #252c31;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main {
    max-width: 1220px;
    margin: 0 auto;
    padding: 28px 20px 48px;
    display: grid;
    gap: 18px;
  }
  h1, h2, h3, h4, p { margin: 0; }
  h1 { font-size: 1.9rem; letter-spacing: -0.02em; }
  h2 { font-size: 1.1rem; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  code { background: var(--code); padding: 1px 5px; border-radius: 4px; font-size: 0.85em; }
  .hero { display: grid; gap: 6px; }
  .eyebrow { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.08em; }
  .lede { color: var(--muted); max-width: 78ch; }
  .hint { color: var(--muted); font-size: 0.86rem; }
  .panel {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px;
    display: grid;
    gap: 14px;
    align-content: start;
  }
  .panel-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
  .profile-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
  .profile-card {
    text-align: left;
    display: grid;
    gap: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    border-radius: 10px;
    padding: 13px;
    cursor: pointer;
    font: inherit;
  }
  .profile-card:hover { border-color: var(--accent); background: var(--accent-soft); }
  .profile-title { font-weight: 650; }
  .profile-meta { color: var(--muted); font-size: 0.8rem; font-family: ui-monospace, monospace; }
  .profile-desc { font-size: 0.88rem; }
  .profile-features { color: var(--muted); font-size: 0.78rem; }
  .upload-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  input[type="file"], input[type="text"], select {
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 7px 9px;
    background: var(--panel);
    color: var(--text);
    font: inherit;
    max-width: 100%;
  }
  input[type="text"] { min-width: 190px; }
  button, .button-link {
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 8px 12px;
    background: var(--panel);
    color: var(--text);
    font: inherit;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  button:hover:not(:disabled), .button-link:hover { border-color: var(--accent); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--bg); }
  button.danger { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); }
  button.ghost { background: transparent; }
  button.small, .button-link.small { padding: 4px 8px; font-size: 0.8rem; }
  .notice {
    border-radius: 10px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    display: grid;
    gap: 3px;
  }
  .notice.ok { background: var(--accent-soft); border-color: var(--accent); }
  .notice.warn { background: var(--warn-soft); border-color: var(--warn); }
  .notice.error { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); }
  .notice span { font-size: 0.88rem; overflow-wrap: anywhere; }
  .notice strong { overflow-wrap: anywhere; }
  .empty-state { text-align: center; padding: 36px 18px; }
  .doc-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(320px, 1fr);
    gap: 18px;
    align-items: start;
  }
  .side-column { display: grid; gap: 18px; min-width: 0; }
  .badges { display: flex; gap: 8px; flex-wrap: wrap; }
  .badge {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 4px 10px;
    font-size: 0.8rem;
    background: var(--bg);
  }
  .badge-label { color: var(--muted); }
  .paragraph-list { display: grid; gap: 10px; }
  .paragraph {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 11px;
    display: grid;
    gap: 8px;
    background: var(--bg);
  }
  .paragraph-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .paragraph-index { color: var(--muted); font-size: 0.72rem; font-weight: 700; letter-spacing: 0.05em; }
  .paragraph-text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .style-chip, .mark-chip, .head-chip {
    font-size: 0.7rem;
    border-radius: 999px;
    padding: 1px 7px;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .head-chip { color: var(--accent); border-color: var(--accent); font-weight: 700; }
  .runs { display: grid; gap: 6px; }
  .run-row {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
    border-top: 1px dashed var(--border);
    padding-top: 6px;
    font-size: 0.88rem;
  }
  .run-meta { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; min-width: 0; }
  .run-text { overflow-wrap: anywhere; white-space: pre-wrap; }
  .run-editor {
    grid-column: 1 / -1;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
    padding: 8px;
    border-radius: 8px;
    background: var(--accent-soft);
  }
  .version-list { display: grid; gap: 9px; }
  .version-row {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
    display: grid;
    gap: 6px;
    background: var(--bg);
  }
  .version-top { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .version-meta { display: flex; gap: 4px 10px; flex-wrap: wrap; color: var(--muted); font-size: 0.76rem; }
  .version-reason { font-size: 0.83rem; overflow-wrap: anywhere; }
  .version-actions { display: flex; gap: 6px; flex-wrap: wrap; }
  .version-preview { display: grid; gap: 10px; }
  .preview-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .preview-paragraphs { display: grid; gap: 6px; max-height: 290px; overflow: auto; padding-right: 4px; }
  .preview-paragraph { border-left: 2px solid var(--border); padding-left: 8px; display: grid; gap: 2px; }
  .preview-paragraph p { font-size: 0.83rem; overflow-wrap: anywhere; }
  .compare-panel { grid-column: 1 / -1; }
  .compare-controls { display: flex; gap: 10px; flex-wrap: wrap; align-items: end; }
  .compare-controls label { display: grid; gap: 4px; font-size: 0.8rem; color: var(--muted); }
  .compare-result { display: grid; gap: 10px; }
  .compare-banner {
    display: flex;
    gap: 10px;
    align-items: baseline;
    flex-wrap: wrap;
    border-radius: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
  }
  .compare-banner.equivalent { background: var(--accent-soft); border-color: var(--accent); }
  .compare-banner.different { background: var(--warn-soft); border-color: var(--warn); }
  .difference-list { margin: 0; padding-left: 20px; font-size: 0.86rem; }
  .json-block {
    margin: 0;
    padding: 12px;
    border-radius: 8px;
    background: var(--code);
    font-size: 0.76rem;
    overflow: auto;
    max-height: 360px;
    white-space: pre;
  }
  .footer { color: var(--muted); font-size: 0.78rem; text-align: center; padding-top: 4px; }
  @media (max-width: 880px) {
    .doc-layout { grid-template-columns: 1fr; }
    .run-row { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<main>
  <header class="hero">
    <p class="eyebrow">Scribo · standalone local playground</p>
    <h1>Scribo Playground</h1>
    <p class="lede">Open a synthetic legal .docx, make typed run edits, reject stale writers, inspect append-only version history, and compare OOXML packages. Everything stays in memory in this process.</p>
  </header>

  <div id="notice" class="notice" role="status" aria-live="polite" hidden></div>

  <section class="panel" aria-labelledby="profiles-heading">
    <div class="panel-head">
      <div>
        <h2 id="profiles-heading">Synthetic legal corpus profiles</h2>
        <p class="hint">Deterministic legal .docx fixtures generated by the conformance corpus builder.</p>
      </div>
    </div>
    <div id="profiles" class="profile-grid"></div>
  </section>

  <section class="panel" aria-labelledby="upload-heading">
    <div class="panel-head">
      <div>
        <h2 id="upload-heading">Upload a local .docx</h2>
        <p class="hint">Bytes are parsed with parseDocx and stored as version 1 in memory.</p>
      </div>
    </div>
    <div class="upload-row">
      <input id="file-input" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
      <button id="upload-button" type="button" class="primary">Upload .docx</button>
    </div>
  </section>

  <section id="doc-empty" class="panel empty-state">
    <h2>No document open</h2>
    <p class="hint">Choose a corpus profile above or upload a local .docx to begin.</p>
  </section>

  <section id="doc-details" class="doc-layout" hidden>
    <div class="panel doc-main">
      <div class="panel-head">
        <div>
          <p class="eyebrow" id="doc-id"></p>
          <h2 id="doc-title"></h2>
        </div>
        <button id="stale-button" type="button" class="danger">Simulate stale edit against v1</button>
      </div>
      <div id="doc-badges" class="badges"></div>
      <p class="hint">Edit any run below. Edits are submitted as typed replace_run_text operations.</p>
      <div id="paragraphs" class="paragraph-list"></div>
    </div>

    <aside class="side-column">
      <section class="panel" aria-labelledby="versions-heading">
        <div class="panel-head">
          <div>
            <h2 id="versions-heading">Version history</h2>
            <p class="hint">Append-only, oldest first.</p>
          </div>
        </div>
        <div id="versions" class="version-list"></div>
      </section>

      <section class="panel" aria-labelledby="preview-heading">
        <div class="panel-head">
          <div>
            <h2 id="preview-heading">Version preview</h2>
            <p class="hint">Read-only view of any stored version.</p>
          </div>
        </div>
        <div id="version-preview" class="version-preview"></div>
      </section>
    </aside>

    <section class="panel compare-panel" aria-labelledby="compare-heading">
      <div class="panel-head">
        <div>
          <h2 id="compare-heading">Compare two versions</h2>
          <p class="hint">Runs compareOoxmlPackages over both .docx packages.</p>
        </div>
      </div>
      <div class="compare-controls">
        <label>Left <select id="compare-left"></select></label>
        <label>Right <select id="compare-right"></select></label>
        <button id="compare-button" type="button" class="primary">Compare</button>
      </div>
      <div id="compare-result" class="compare-result"></div>
    </section>
  </section>

  <footer class="footer">MIT licensed · Local-only in-memory playground · No document data leaves this machine.</footer>
</main>
<script>
(function () {
  'use strict';

  var state = {
    document: null,
    previewVersionId: null,
    previewData: null,
    compare: null,
    busy: false
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function shortHash(hash) {
    return typeof hash === 'string' ? hash.slice(0, 12) : '';
  }

  function showNotice(kind, title, detail) {
    var box = byId('notice');
    clear(box);
    box.className = 'notice ' + kind;
    box.hidden = false;
    box.appendChild(el('strong', '', title));
    if (detail) box.appendChild(el('span', '', detail));
  }

  function showError(error, prefix) {
    var status = error && error.status ? ' (HTTP ' + error.status + ')' : '';
    var code = error && error.code ? ' [' + error.code + ']' : '';
    showNotice(
      'error',
      (prefix || 'Request failed') + status,
      (error && error.message ? error.message : String(error)) + code
    );
  }

  async function readResponse(response) {
    var contentType = response.headers.get('content-type') || '';
    var data;
    if (contentType.indexOf('application/json') !== -1) {
      data = await response.json();
    } else {
      data = await response.text();
    }
    if (!response.ok) {
      var message = data && data.error ? data.error : ('Request failed with HTTP ' + response.status);
      var error = new Error(message);
      error.status = response.status;
      error.code = data && data.code ? data.code : null;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function api(path, options) {
    var response = await fetch(path, options);
    return readResponse(response);
  }

  function jsonOptions(payload) {
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
  }

  function documentPath(id, suffix) {
    return '/api/documents/' + encodeURIComponent(id) + (suffix || '');
  }

  function addBadge(container, label, value) {
    var badge = el('span', 'badge');
    badge.appendChild(el('span', 'badge-label', label));
    badge.appendChild(el('strong', '', String(value)));
    container.appendChild(badge);
  }

  function renderBadges(container, counts, versionCount) {
    clear(container);
    addBadge(container, 'paragraphs', counts.paragraphs);
    addBadge(container, 'tables', counts.tables);
    addBadge(container, 'comments', counts.comments);
    addBadge(container, 'footnotes', counts.footnotes);
    addBadge(container, 'endnotes', counts.endnotes);
    addBadge(container, 'tracked changes', counts.trackedChanges);
    if (versionCount !== undefined) addBadge(container, 'versions', versionCount);
  }

  async function loadProfiles() {
    var host = byId('profiles');
    try {
      var data = await api('/api/profiles');
      clear(host);
      data.profiles.forEach(function (profile) {
        var button = el('button', 'profile-card');
        button.type = 'button';
        button.appendChild(el('span', 'profile-title', profile.title));
        button.appendChild(el('span', 'profile-meta', profile.profile + ' · ' + profile.id));
        button.appendChild(el('span', 'profile-desc', profile.description));
        button.appendChild(el('span', 'profile-features', (profile.features || []).join(' · ')));
        button.addEventListener('click', function () {
          openProfile(profile.id);
        });
        host.appendChild(button);
      });
    } catch (error) {
      showError(error, 'Could not load corpus profiles');
    }
  }

  async function openProfile(profileId) {
    if (state.busy) return;
    state.busy = true;
    try {
      var data = await api('/api/documents/from-profile', jsonOptions({ profileId: profileId }));
      applyDocumentResponse(data);
      showNotice('ok', 'Loaded synthetic profile', data.title + ' · ' + data.version.versionId);
    } catch (error) {
      showError(error, 'Could not load profile');
    } finally {
      state.busy = false;
    }
  }

  async function uploadFile() {
    if (state.busy) return;
    var input = byId('file-input');
    var file = input.files && input.files[0];
    if (!file) {
      showNotice('warn', 'Choose a .docx file first', 'Use the file picker above, then upload.');
      return;
    }
    state.busy = true;
    try {
      var form = new FormData();
      form.append('file', file, file.name);
      var data = await api('/api/documents/upload', { method: 'POST', body: form });
      applyDocumentResponse(data);
      showNotice('ok', 'Uploaded .docx', data.title + ' · ' + data.version.versionId);
      input.value = '';
    } catch (error) {
      showError(error, 'Upload failed');
    } finally {
      state.busy = false;
    }
  }

  function applyDocumentResponse(data) {
    state.document = data;
    state.previewVersionId = null;
    state.previewData = null;
    state.compare = null;
    byId('doc-empty').hidden = true;
    byId('doc-details').hidden = false;
    renderDocument();
  }

  function renderDocument() {
    var data = state.document;
    if (!data) return;
    byId('doc-id').textContent = data.documentId + ' · base version ' + data.version.versionId;
    byId('doc-title').textContent = data.title;
    renderBadges(byId('doc-badges'), data.summary.counts, data.versions.length);

    var staleButton = byId('stale-button');
    staleButton.disabled = data.versions.length < 2;
    staleButton.title = data.versions.length < 2
      ? 'Create a second version first so version 1 is stale.'
      : 'Submit a replace_run_text operation against version 1 while a newer head exists.';

    renderParagraphs(data.summary, data.version.versionId);
    renderVersions(data);
    renderPreview();
    renderCompareControls(data);
    renderCompareResult();
  }

  function renderParagraphs(summary, headVersionId) {
    var host = byId('paragraphs');
    clear(host);
    if (!summary.paragraphs.length) {
      host.appendChild(el('p', 'hint', 'No paragraphs in the main document story.'));
      return;
    }
    summary.paragraphs.forEach(function (paragraph, index) {
      var item = el('article', 'paragraph');
      var header = el('div', 'paragraph-head');
      header.appendChild(el('span', 'paragraph-index', 'P' + (index + 1)));
      header.appendChild(el('code', '', paragraph.id));
      if (paragraph.styleId) header.appendChild(el('span', 'style-chip', paragraph.styleId));
      item.appendChild(header);
      item.appendChild(el('p', 'paragraph-text', paragraph.text.length ? paragraph.text : '(empty paragraph)'));

      var runs = el('div', 'runs');
      paragraph.runs.forEach(function (run) {
        var row = el('div', 'run-row');
        var meta = el('div', 'run-meta');
        meta.appendChild(el('code', '', run.id));
        if (run.styleId) meta.appendChild(el('span', 'style-chip', run.styleId));
        (run.emphasis || []).forEach(function (mark) {
          meta.appendChild(el('span', 'mark-chip', mark));
        });
        row.appendChild(meta);
        row.appendChild(el('span', 'run-text', run.text.length ? run.text : '(empty run)'));

        var editButton = el('button', 'ghost small', 'Edit text');
        editButton.type = 'button';
        editButton.addEventListener('click', function () {
          toggleRunEditor(row, run, headVersionId);
        });
        row.appendChild(editButton);
        runs.appendChild(row);
      });
      item.appendChild(runs);
      host.appendChild(item);
    });
  }

  function toggleRunEditor(row, run, headVersionId) {
    var existing = row.querySelector('.run-editor');
    if (existing) {
      existing.parentNode.removeChild(existing);
      return;
    }
    var editor = el('div', 'run-editor');
    var textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.value = run.text;
    textInput.setAttribute('aria-label', 'Replacement text for ' + run.id);
    var reasonInput = document.createElement('input');
    reasonInput.type = 'text';
    reasonInput.placeholder = 'Optional reason';
    reasonInput.setAttribute('aria-label', 'Optional edit reason');
    var saveButton = el('button', 'primary small', 'Save edit');
    saveButton.type = 'button';
    var cancelButton = el('button', 'ghost small', 'Cancel');
    cancelButton.type = 'button';
    saveButton.addEventListener('click', function () {
      submitRunEdit(run.id, textInput.value, reasonInput.value, headVersionId);
    });
    cancelButton.addEventListener('click', function () {
      if (editor.parentNode) editor.parentNode.removeChild(editor);
    });
    editor.appendChild(textInput);
    editor.appendChild(reasonInput);
    editor.appendChild(saveButton);
    editor.appendChild(cancelButton);
    row.appendChild(editor);
    textInput.focus();
  }

  async function submitRunEdit(runId, text, reason, baseVersionId) {
    if (state.busy || !state.document) return;
    state.busy = true;
    var payload = {
      baseVersionId: baseVersionId,
      operations: [{ type: 'replace_run_text', runId: runId, text: text }]
    };
    if (reason && reason.trim()) payload.reason = reason.trim();
    try {
      var data = await api(documentPath(state.document.documentId, '/edits'), jsonOptions(payload));
      applyDocumentResponse(data);
      showNotice('ok', 'Edit saved', 'Created version ' + data.version.versionId + ' from ' + baseVersionId + '.');
    } catch (error) {
      showError(error, 'Edit refused');
    } finally {
      state.busy = false;
    }
  }

  function renderVersions(data) {
    var host = byId('versions');
    clear(host);
    data.versions.forEach(function (version) {
      var row = el('article', 'version-row');
      var top = el('div', 'version-top');
      top.appendChild(el('code', '', version.versionId));
      if (version.versionId === data.version.versionId) {
        top.appendChild(el('span', 'head-chip', 'HEAD'));
      }
      row.appendChild(top);

      var meta = el('div', 'version-meta');
      meta.appendChild(el('span', '', 'parent ' + (version.parentVersionId || '—')));
      meta.appendChild(el('span', '', 'hash ' + shortHash(version.contentHash)));
      meta.appendChild(el('span', '', version.authorName));
      meta.appendChild(el('span', '', version.createdAt));
      row.appendChild(meta);

      row.appendChild(el('p', 'version-reason', version.reason ? version.reason : 'No reason recorded'));

      var actions = el('div', 'version-actions');
      var viewButton = el('button', 'ghost small', 'View');
      viewButton.type = 'button';
      viewButton.addEventListener('click', function () {
        viewVersion(version.versionId);
      });
      actions.appendChild(viewButton);

      var restoreButton = el('button', 'ghost small', 'Restore as new version');
      restoreButton.type = 'button';
      restoreButton.addEventListener('click', function () {
        restoreVersion(version.versionId);
      });
      actions.appendChild(restoreButton);

      var download = el('a', 'button-link small', 'Download .docx');
      download.href = documentPath(
        data.documentId,
        '/versions/' + encodeURIComponent(version.versionId) + '/download'
      );
      download.setAttribute('download', '');
      actions.appendChild(download);

      row.appendChild(actions);
      host.appendChild(row);
    });
  }

  async function viewVersion(versionId) {
    if (!state.document) return;
    try {
      var data = await api(
        documentPath(state.document.documentId, '/versions/' + encodeURIComponent(versionId))
      );
      state.previewVersionId = versionId;
      state.previewData = data;
      renderPreview();
    } catch (error) {
      showError(error, 'Could not load version');
    }
  }

  function renderPreview() {
    var host = byId('version-preview');
    clear(host);
    if (!state.document) return;
    var data = state.previewData;
    if (!data || !state.previewVersionId || data.version.versionId !== state.previewVersionId) {
      host.appendChild(el('p', 'hint', 'Choose View on a version to inspect its parsed summary.'));
      return;
    }
    var head = el('div', 'preview-head');
    head.appendChild(el('code', '', data.version.versionId));
    head.appendChild(el('span', 'hint', 'hash ' + shortHash(data.version.contentHash)));
    host.appendChild(head);
    var badges = el('div', 'badges');
    renderBadges(badges, data.summary.counts);
    host.appendChild(badges);
    var list = el('div', 'preview-paragraphs');
    data.summary.paragraphs.forEach(function (paragraph, index) {
      var item = el('div', 'preview-paragraph');
      var label = 'P' + (index + 1);
      if (paragraph.styleId) label += ' · ' + paragraph.styleId;
      item.appendChild(el('span', 'paragraph-index', label));
      item.appendChild(el('p', '', paragraph.text.length ? paragraph.text : '(empty paragraph)'));
      list.appendChild(item);
    });
    host.appendChild(list);
  }

  async function restoreVersion(targetVersionId) {
    if (state.busy || !state.document) return;
    state.busy = true;
    try {
      var data = await api(
        documentPath(state.document.documentId, '/restore'),
        jsonOptions({ targetVersionId: targetVersionId, reason: 'Restored from playground UI' })
      );
      applyDocumentResponse(data);
      showNotice(
        'ok',
        'Restored as new version',
        targetVersionId + ' → ' + data.version.versionId + ' (append-only history).'
      );
    } catch (error) {
      showError(error, 'Restore failed');
    } finally {
      state.busy = false;
    }
  }

  function findFirstRun(summary) {
    var paragraphs = summary && summary.paragraphs ? summary.paragraphs : [];
    for (var i = 0; i < paragraphs.length; i += 1) {
      var runs = paragraphs[i].runs || [];
      for (var j = 0; j < runs.length; j += 1) {
        return runs[j];
      }
    }
    return null;
  }

  async function simulateStaleEdit() {
    if (state.busy || !state.document) return;
    var data = state.document;
    if (data.versions.length < 2) {
      showNotice('warn', 'No stale version yet', 'Create a second version with an edit or restore first.');
      return;
    }
    var v1 = data.versions[0];
    state.busy = true;
    try {
      var base = await api(
        documentPath(data.documentId, '/versions/' + encodeURIComponent(v1.versionId))
      );
      var target = findFirstRun(base.summary);
      if (!target) {
        showNotice('error', 'No run to edit', 'The oldest version has no runs.');
        return;
      }
      var payload = {
        baseVersionId: v1.versionId,
        operations: [
          { type: 'replace_run_text', runId: target.id, text: target.text + ' (stale edit)' }
        ],
        reason: 'Simulated stale edit against ' + v1.versionId
      };
      var response = await fetch(documentPath(data.documentId, '/edits'), jsonOptions(payload));
      var result = await response.json();
      if (response.status === 409) {
        showNotice(
          'error',
          'Stale edit refused — HTTP 409',
          'code: ' + result.code + ' · ' + result.error +
            ' · head remains ' + (result.headVersionId || data.version.versionId)
        );
        return;
      }
      if (!response.ok) {
        showNotice(
          'error',
          'Unexpected response — HTTP ' + response.status,
          (result && result.error ? result.error : 'Unknown error') +
            (result && result.code ? ' [' + result.code + ']' : '')
        );
        return;
      }
      applyDocumentResponse(result);
      showNotice(
        'warn',
        'Edit was not stale',
        'Version ' + result.version.versionId + ' was created; later edits should now be stale.'
      );
    } catch (error) {
      showError(error, 'Stale simulation failed');
    } finally {
      state.busy = false;
    }
  }

  function renderCompareControls(data) {
    var left = byId('compare-left');
    var right = byId('compare-right');
    var previousLeft = left.value;
    clear(left);
    clear(right);
    data.versions.forEach(function (version) {
      var isHead = version.versionId === data.version.versionId;
      var label = version.versionId + (isHead ? ' (head)' : '') + ' · ' + shortHash(version.contentHash);
      var leftOption = document.createElement('option');
      leftOption.value = version.versionId;
      leftOption.textContent = label;
      left.appendChild(leftOption);
      var rightOption = document.createElement('option');
      rightOption.value = version.versionId;
      rightOption.textContent = label;
      right.appendChild(rightOption);
    });
    function hasOption(select, value) {
      for (var i = 0; i < select.options.length; i += 1) {
        if (select.options[i].value === value) return true;
      }
      return false;
    }
    if (hasOption(left, previousLeft)) {
      left.value = previousLeft;
    } else if (left.options.length > 0) {
      left.value = left.options[0].value;
    }
    right.value = data.version.versionId;
  }

  async function compareVersions() {
    if (state.busy || !state.document) return;
    var left = byId('compare-left').value;
    var right = byId('compare-right').value;
    if (!left || !right) {
      showNotice('warn', 'Pick two versions', 'Choose a left and right version to compare.');
      return;
    }
    state.busy = true;
    try {
      var query = '?left=' + encodeURIComponent(left) + '&right=' + encodeURIComponent(right);
      var data = await api(documentPath(state.document.documentId, '/compare') + query);
      state.compare = data;
      renderCompareResult();
    } catch (error) {
      showError(error, 'Compare failed');
    } finally {
      state.busy = false;
    }
  }

  function renderCompareResult() {
    var host = byId('compare-result');
    clear(host);
    var data = state.compare;
    if (!data) {
      host.appendChild(el('p', 'hint', 'Choose two versions and compare their OOXML packages.'));
      return;
    }
    var banner = el('div', data.equivalent ? 'compare-banner equivalent' : 'compare-banner different');
    banner.appendChild(el('strong', '', data.equivalent ? 'Equivalent' : 'Different'));
    var detail = data.left.versionId + ' ↔ ' + data.right.versionId;
    if (!data.equivalent && data.differences.length) {
      detail += ' · ' + data.differences[0].reason;
      if (data.differences[0].partName) detail += ' · ' + data.differences[0].partName;
    }
    banner.appendChild(el('span', '', detail));
    host.appendChild(banner);

    if (!data.equivalent && data.differences.length) {
      var list = el('ul', 'difference-list');
      data.differences.forEach(function (difference) {
        var text = difference.reason + (difference.partName ? ' — ' + difference.partName : '');
        list.appendChild(el('li', '', text));
      });
      host.appendChild(list);
    }

    var pre = el('pre', 'json-block');
    pre.textContent = JSON.stringify(data, null, 2);
    host.appendChild(pre);
  }

  byId('upload-button').addEventListener('click', uploadFile);
  byId('stale-button').addEventListener('click', simulateStaleEdit);
  byId('compare-button').addEventListener('click', compareVersions);

  loadProfiles();
})();
</script>
</body>
</html>`
