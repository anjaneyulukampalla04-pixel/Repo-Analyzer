export const DASHBOARD_CSS = `
:root {
  --bg: #0b1120;
  --bg-elevated: #111827;
  --card: #162033;
  --card-hover: #1c2942;
  --border: #263449;
  --text: #f1f5f9;
  --text-muted: #94a3b8;
  --accent: #38bdf8;
  --accent-violet: #818cf8;
  --accent-blue: #3b82f6;
  --critical: #ef4444;
  --high: #f97316;
  --medium: #eab308;
  --low: #38bdf8;
  --info: #94a3b8;
  --ok: #22c55e;
  --radius: 10px;
}

* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}

a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.85em;
  background: rgba(15, 23, 42, 0.7);
  padding: 2px 5px;
  border-radius: 4px;
  border: 1px solid var(--border);
}

.layout {
  display: grid;
  grid-template-columns: 250px 1fr;
  min-height: 100vh;
}

.sidebar {
  position: sticky;
  top: 0;
  height: 100vh;
  background: var(--bg-elevated);
  border-right: 1px solid var(--border);
  padding: 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  overflow-y: auto;
}

.brand-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.01em;
}
.brand-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}

.nav-links {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.nav-links a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 7px;
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 500;
  transition: background 0.15s ease, color 0.15s ease;
}
.nav-links a:hover, .nav-links a.active {
  background: var(--card);
  color: var(--text);
  text-decoration: none;
}

.export-group {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.export-group-title {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

button, input, select {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 7px 11px;
  font-size: 12px;
  font-family: inherit;
}
button {
  cursor: pointer;
  font-weight: 500;
  transition: border-color 0.15s ease, background 0.15s ease;
}
button:hover { border-color: var(--accent); background: var(--card); }
button.primary { background: #0284c7; border-color: #38bdf8; color: #fff; }
button.primary:hover { background: #0369a1; }

.content {
  padding: 24px 32px 64px;
  max-width: 1400px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.topbar {
  display: none;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--bg-elevated);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 20;
}

section {
  scroll-margin-top: 20px;
}
.section-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}
.section-header h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.01em;
}
.section-sub {
  font-size: 12px;
  color: var(--text-muted);
}

.grid-4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: 16px;
}

.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 16px;
}
.card h3 {
  margin: 0 0 10px 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.kpi-label { font-size: 12px; color: var(--text-muted); }
.kpi-value { font-size: 24px; font-weight: 700; margin-top: 4px; color: var(--text); }
.kpi-foot { font-size: 11px; color: var(--text-muted); margin-top: 4px; }

.badge {
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-muted);
}
.sev-Critical { color: #fca5a5; border-color: rgba(239, 68, 68, 0.5); background: rgba(239, 68, 68, 0.12); }
.sev-High { color: #fdba74; border-color: rgba(249, 115, 22, 0.5); background: rgba(249, 115, 22, 0.12); }
.sev-Medium { color: #fde047; border-color: rgba(234, 179, 8, 0.45); background: rgba(234, 179, 8, 0.1); }
.sev-Low { color: #7dd3fc; border-color: rgba(56, 189, 248, 0.45); background: rgba(56, 189, 248, 0.1); }
.sev-Informational { color: #cbd5e1; }
.ev-Direct, .ev-Corroborated, .status-Validated { color: #86efac; border-color: rgba(34, 197, 94, 0.45); }
.ev-Inferred { color: #fde68a; border-color: rgba(245, 158, 11, 0.45); }
.ev-Insufficient, .status-Contradicted { color: #fca5a5; border-color: rgba(239, 68, 68, 0.5); }

.filters-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
}
.filters-bar input[type="search"] { min-width: 220px; flex: 1; max-width: 340px; }

.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
th, td {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
th {
  background: var(--bg-elevated);
  color: var(--text-muted);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  cursor: pointer;
  user-select: none;
}
tr:last-child td { border-bottom: none; }
tbody tr:hover { background: var(--card-hover); }

.graph-box {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: #090f1d;
  height: 440px;
  position: relative;
  overflow: hidden;
}
.graph-box svg { width: 100%; height: 100%; display: block; cursor: grab; }
.graph-controls {
  position: absolute;
  left: 12px;
  bottom: 12px;
  display: flex;
  gap: 6px;
}

details.card-expand {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 14px;
  margin-bottom: 8px;
}
details.card-expand summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 13px;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
details.card-expand .expand-body {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  font-size: 12.5px;
  color: var(--text-muted);
}

pre.mermaid-src {
  background: #070b14;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  font-size: 11.5px;
  overflow-x: auto;
  color: #cbd5e1;
  max-height: 280px;
}

.tab-row { display: flex; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
.tab-btn.active { background: #0284c7; border-color: var(--accent); color: #fff; }

.chat-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.chat-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}
.chat-messages {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 14px;
  min-height: 240px;
  max-height: 440px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.chat-msg {
  padding: 10px 14px;
  border-radius: 9px;
  border: 1px solid var(--border);
  font-size: 13px;
}
.chat-msg.user {
  background: rgba(56, 189, 248, 0.1);
  border-color: rgba(56, 189, 248, 0.35);
  align-self: flex-end;
  max-width: 85%;
}
.chat-msg.assistant {
  background: var(--bg-elevated);
  align-self: stretch;
}
.chat-msg-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--text-muted);
}
.chat-code {
  background: #070b14;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  overflow-x: auto;
  color: #cbd5e1;
  margin: 6px 0;
}
.tok-kw { color: #c084fc; font-weight: 600; }
.tok-str { color: #86efac; }
.tok-num { color: #fbbf24; }
.tok-cmt { color: #64748b; font-style: italic; }
.chat-meta-note {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--text-muted);
}
.chat-form {
  display: flex;
  gap: 8px;
  align-items: center;
}
.chat-form input[type="text"] { flex: 1; padding: 9px 12px; }
.chat-suggestions { display: flex; flex-wrap: wrap; gap: 6px; }
.chat-suggestions button { font-size: 11px; padding: 4px 9px; }

@media (max-width: 960px) {
  .layout { grid-template-columns: 1fr; }
  .topbar { display: flex; }
  .sidebar {
    position: fixed;
    left: -270px;
    top: 0;
    z-index: 30;
    width: 260px;
    transition: left 0.2s ease;
  }
  .sidebar.open { left: 0; }
  .content { padding: 16px; }
}

@media print {
  body { background: #fff; color: #0f172a; }
  .sidebar, .topbar, .filters-bar, .graph-controls, .export-group { display: none !important; }
  .layout { display: block; }
  .content { padding: 0; max-width: 100%; }
  .card, .table-wrap, details.card-expand {
    background: #fff;
    color: #0f172a;
    border-color: #cbd5e1;
    break-inside: avoid;
  }
  details.card-expand[open] .expand-body { color: #334155; }
}
`;
