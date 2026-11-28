#!/usr/bin/env node
// Turns Claude Code's raw session logs (.jsonl) into one readable Markdown file per session,
// with private details removed. No dependencies. Safe to run again: it rewrites the output each time.
//
// Usage: node tools/session-logs/build-logs.cjs [--root <folder>] [--only <session-id-prefix>] [--out <folder>]
//   --root  the folder the Claude Code sessions were started in. Default: the folder that holds this repo.
//   --out   where the files go. Default: <root>/logs-out.
// Words to remove that are private themselves go in private.json beside this script (ignored by git).

"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

// ---------- settings ----------
const rootArg = process.argv.indexOf("--root");
const PROJECT_ROOT = path.resolve(rootArg >= 0 ? process.argv[rootArg + 1] : path.join(__dirname, "..", "..", ".."));   // the folder the sessions were started in
const PROJECTS_DIR = process.argv.includes("--in") ? path.resolve(process.argv[process.argv.indexOf("--in") + 1]) : path.join(os.homedir(), ".claude", "projects");
const FOLDER_PREFIX = PROJECT_ROOT.replace(/[^A-Za-z0-9]/g, "-");   // how Claude Code names a project's log folder
const MAX_LINES = 15;        // tool output lines kept
const MAX_LINE_CHARS = 300;  // a single kept line is cut after this
const args = process.argv.slice(2);
const argVal = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const OUT_DIR = path.resolve(argVal("--out") || path.join(PROJECT_ROOT, "logs-out"));
const ONLY = argVal("--only");

// ---------- removal rules ----------
const counts = {};
const bump = (k, n = 1) => { counts[k] = (counts[k] || 0) + n; };
const keyHits = [];          // { session, where, sample }
const HOME = os.homedir();   // C:\Users\<name>
const USER_NAME = path.basename(HOME);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sepify = (p) => p.split(/[\\/]+/).filter(Boolean).map(esc).join("[\\\\/]+");

// Home folder in Windows, forward-slash and Git Bash (/c/Users/x) forms.
const homeDrive = HOME.slice(0, 1);
const homeRest = sepify(HOME.slice(2));
const HOME_RE = new RegExp(`(?:${homeDrive}:[\\\\/]+|/${homeDrive.toLowerCase()}/)${homeRest}(?![A-Za-z0-9])`, "gi");
// Project folder: becomes relative.
const projDrive = PROJECT_ROOT.slice(0, 1);
const projRest = sepify(PROJECT_ROOT.slice(2));
const PROJ_RE = new RegExp(`(?:${projDrive}:[\\\\/]+|/${projDrive.toLowerCase()}/)${projRest}(?:([\\\\/]+)|(?![A-Za-z0-9_-]))`, "gi");
const USER_RE = new RegExp(`\\b${esc(USER_NAME)}\\b`, "gi");

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_KEEP = new Set(["git@github.com", "noreply@anthropic.com"]); // not a person's address (Amaan chose to keep both)
// Private words live in private.json beside this script. That file is never published.
//   { "removeWords": ["..."], "removeLinesWith": ["..."] }
// removeWords: deleted with no marker, with a joining space or dash (Amaan's choice, D7).
// removeLinesWith: any line holding one of these is replaced by a marker.
const PRIVATE_FILE = path.join(__dirname, "private.json");
const PRIVATE = fs.existsSync(PRIVATE_FILE) ? JSON.parse(fs.readFileSync(PRIVATE_FILE, "utf8")) : {};
const WORD_RES = (PRIVATE.removeWords || []).map((w) => new RegExp("\\b" + esc(w) + "(?:[ -](?=\\S)|\\b)", "gi"));
const LINE_WORDS = (PRIVATE.removeLinesWith || []).map((w) => w.toLowerCase());
const B64_RE = /[A-Za-z0-9+/]{160,}={0,2}/g;
const REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const PIPE_RE = /uds:[\\]+\.[\\]+pipe[\\]+LOCAL[\\]+cc-msg-[0-9a-f]+/g;
const ID_KEY_RE = /("?(?:accountUuid|organizationUuid|orgId|organizationId|accountId)"?\s*[:=]\s*"?)[0-9a-f-]{20,}/gi;
const ANSI_RE = /\x1B\[[0-9;]*[A-Za-z]/g;

// Shaped like a key or token. Any hit stops the run.
const KEY_RES = [
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  /\bsk-[A-Za-z0-9]{32,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/g,
];

let accountIds = [];   // filled from session-owner records
let personalLines = []; // long lines of the personal instructions file

function loadPersonalLines() {
  const f = path.join(HOME, ".claude", "CLAUDE.md");
  if (!fs.existsSync(f)) return;
  personalLines = fs.readFileSync(f, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 40);
}

let currentSession = "";
let currentWhere = "";
function clean(text) {
  if (text == null) return "";
  // Colour codes go, then any other control character (a file with one is shown as binary).
  let s = String(text).replace(ANSI_RE, "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F�]/g, "");
  s = s.replace(REMINDER_RE, () => (bump("system reminder"), "[removed: system reminder]"));
  for (const line of personalLines) {
    if (s.includes(line)) { s = s.split(line).join("[removed: personal instructions]"); bump("personal instructions"); }
  }
  s = s.replace(B64_RE, () => (bump("encoded data"), "[removed: encoded data]"));
  s = s.replace(EMAIL_RE, (m) => (EMAIL_KEEP.has(m.toLowerCase()) ? m : (bump("email"), "[redacted: email]")));
  for (const id of accountIds) {
    if (s.includes(id)) { s = s.split(id).join("[redacted: account id]"); bump("account id"); }
  }
  s = s.replace(ID_KEY_RE, (m, k) => (bump("account id"), k + "[redacted: account id]"));
  s = s.replace(PROJ_RE, (m, sep) => (bump("project path made relative"), sep ? "" : "."));
  s = s.replace(HOME_RE, () => (bump("home folder path"), "~"));
  s = s.replace(USER_RE, () => (bump("user name"), "[redacted: user name]"));
  s = s.replace(PIPE_RE, () => (bump("session address"), "[session address]"));
  if (LINE_WORDS.some((w) => s.toLowerCase().includes(w))) {
    s = s.split("\n").map((l) => (LINE_WORDS.some((w) => l.toLowerCase().includes(w)) ? (bump("private line"), "[removed: a line about something private]") : l)).join("\n");
  }
  for (const re of WORD_RES) s = s.replace(re, () => (bump("private word (no marker)"), ""));
  for (const re of KEY_RES) {
    s = s.replace(re, (m) => {
      keyHits.push({ session: currentSession, where: currentWhere, sample: m.slice(0, 8) + "…" });
      bump("key or token");
      return "[redacted: key]";
    });
  }
  return s;
}

// ---------- small format helpers ----------
const hhmm = (ts) => new Date(ts).toISOString().slice(11, 16);
const day = (ts) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = (ts) => new Date(ts).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function code(s) { // inline code that survives backticks inside
  s = s.replace(/\s*\n\s*/g, " ");
  const runs = s.match(/`+/g) || [];
  const fence = "`".repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  return fence.length > 1 || s.startsWith("`") || s.endsWith("`") ? `${fence} ${s} ${fence}` : `${fence}${s}${fence}`;
}
function block(s, indent = "  ") { // fenced block, indented under a bullet
  const runs = s.match(/`{3,}/g) || [];
  const fence = "`".repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
  return [indent + fence, ...s.split("\n").map((l) => indent + l), indent + fence].join("\n");
}
function cutLine(l) { return l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) + ` [+${l.length - MAX_LINE_CHARS} chars]` : l; }
function cutLines(s, max = MAX_LINES) {
  const lines = String(s).replace(/\r/g, "").replace(/\n+$/, "").split("\n");
  const kept = lines.slice(0, max).map(cutLine);
  if (lines.length > max) kept.push(`[+${lines.length - max} lines]`);
  return kept.join("\n");
}
function firstLine(s, max = 160) {
  const lines = String(s).replace(/\r/g, "").trim().split("\n");
  let l = lines[0];
  if (l.length > max) l = l.slice(0, max) + "…";
  return lines.length > 1 ? `${l} [+${lines.length - 1} lines]` : l;
}
const lineCount = (s) => (s ? String(s).replace(/\n$/, "").split("\n").length : 0);

function resultText(res) {
  if (!res) return "";
  const c = res.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c.map((b) => {
      if (b.type === "text") return b.text;
      if (b.type === "image") { bump("image"); return "[removed: image]"; }
      if (b.type === "document") { bump("encoded data"); return "[removed: document data]"; }
      if (b.type === "tool_reference") return b.tool_name;
      return `[${b.type}]`;
    }).join("\n");
  }
  return "";
}

// ---------- one tool call → one bullet ----------
function toolLine(use, res, tur) {
  const name = use.name;
  const inp = use.input || {};
  const raw = resultText(res);
  const err = res && res.is_error;
  const out = (s) => (s && s.trim() ? "\n" + block(cutLines(clean(s))) : "");
  const errOut = () => (err ? " → error" + out(raw) : null);
  const p = (f) => code(clean(f || ""));
  switch (name) {
    case "Read": {
      let extra = inp.offset || inp.limit ? ` (lines ${inp.offset || 1}+${inp.limit ? ", " + inp.limit : ""})` : "";
      if (err) return `- Read ${p(inp.file_path)}${extra}` + errOut();
      const t = tur && tur.type;
      bump("file content");
      if (t === "image") return `- Read ${p(inp.file_path)} → image [file content removed]`;
      if (t === "pdf" || /\.pdf$/i.test(inp.file_path || "")) {
        const size = tur && tur.file && tur.file.originalSize;
        return `- Read ${p(inp.file_path)} → PDF${size ? ", " + Math.round(size / 1024) + " KB" : ""} [file content removed]`;
      }
      const n = tur && tur.file && (tur.file.numLines || lineCount(tur.file.content));
      return `- Read ${p(inp.file_path)}${extra} → ${n || lineCount(raw)} lines [file content removed]`;
    }
    case "Write":
      if (inp.content) bump("file content");
      return `- Write ${p(inp.file_path)} (${lineCount(inp.content)} lines)` + (err ? errOut() : "");
    case "Edit":
      if (inp.old_string || inp.new_string) bump("file content");
      return `- Edit ${p(inp.file_path)} (−${lineCount(inp.old_string)} +${lineCount(inp.new_string)} lines${inp.replace_all ? ", every match" : ""})` + (err ? errOut() : "");
    case "NotebookEdit":
      return `- NotebookEdit ${p(inp.notebook_path)}` + (err ? errOut() : "");
    case "Bash": case "PowerShell": case "Monitor": {
      const bg = inp.run_in_background ? " (in background)" : "";
      return `- ${name}${bg} ${code(firstLine(clean(inp.command || "")))}${err ? " → error" : ""}` + out(raw);
    }
    case "Grep":
      return `- Grep ${code(clean(inp.pattern || ""))}${inp.path ? " in " + p(inp.path) : ""}${inp.glob ? " (" + clean(inp.glob) + ")" : ""}` + out(raw);
    case "Glob":
      return `- Glob ${code(clean(inp.pattern || ""))}${inp.path ? " in " + p(inp.path) : ""}` + out(raw);
    case "Agent": case "Task":
      return `- Agent: ${clean(inp.description || "")}${inp.subagent_type ? " (" + inp.subagent_type + ")" : ""}, prompt:` +
        "\n" + block(cutLines(clean(inp.prompt || ""))) + (raw ? "\n  → " + firstLine(clean(raw.replace(/agentId:.*$/m, "")), 200) : "");
    case "SendMessage":
      return `- SendMessage to ${code(clean(String(inp.to || "")))}${inp.summary ? ": " + clean(inp.summary) : ""}` +
        "\n" + block(cutLines(clean(inp.message || ""))) + (err ? errOut() : "");
    case "advisor":
      return "- Advisor (a second model reviews the work so far) → [its reply is encrypted in the log, so it cannot be shown]";
    case "Skill":
      return `- Skill ${code(clean(inp.skill || ""))}`;
    case "ToolSearch":
      return `- ToolSearch ${code(clean(inp.query || ""))}`;
    case "TaskStop":
      return `- TaskStop ${code(String(inp.task_id || ""))}${err ? " → error" : ""}`;
    case "ListAgents":
      return `- ListAgents` + out(raw);
    case "SendFeedback":
      return `- SendFeedback: ${clean(inp.title || "")} (a draft feedback note for the Claude Code team, queued locally)`;
    default: {
      let s = JSON.stringify(inp);
      if (s.length > 200) s = s.slice(0, 200) + "…";
      return `- ${name} ${code(clean(s))}${err ? " → error" : ""}` + out(raw);
    }
  }
}

// ---------- parse one session ----------
function readJsonl(file) {
  const recs = [];
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((l, i) => { if (!l.trim()) return; try { const r = JSON.parse(l); r._line = i + 1; recs.push(r); } catch { /* half-written last line */ } });
  return recs;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => {
    if (b.type === "text") return b.text;
    if (b.type === "image") { bump("image"); return "[removed: image]"; }
    if (b.type === "document") { bump("encoded data"); return "[removed: document data]"; }
    return "";
  }).filter(Boolean).join("\n");
}

const tag = (s, t) => { const m = s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].trim() : ""; };

// Classify a user record that is not a tool result.
function classifyUser(r, text, isSub) {
  const kind = r.origin && r.origin.kind;
  if (r.isCompactSummary) return { kind: "note", text: "[Context compacted here. The automatic summary Claude got is left out.]" };
  if (/^\s*<local-command-caveat>/.test(text)) return null;
  if (/^\s*<command-name>/.test(text)) {
    const cmd = tag(text, "command-name"), a = tag(text, "command-args");
    return { kind: "command", cmd: (cmd + (a ? " " + a : "")).trim() };
  }
  if (/^\s*<local-command-stdout>/.test(text) || /^\s*<local-command-stderr>/.test(text)) {
    return { kind: "stdout", text: tag(text, "local-command-stdout") || tag(text, "local-command-stderr") };
  }
  if (/^\s*<task-notification>/.test(text)) {
    const sum = tag(text, "summary") || tag(text, "status") || "background task update";
    return { kind: "note", text: `Background task notice: ${sum}` };
  }
  if (/^\s*<system-reminder>/.test(text) && r.isMeta) { bump("system reminder"); return null; }
  if (/^Base directory for this skill:/.test(text)) {
    bump("skill instructions");
    const name = (text.match(/^Base directory for this skill:.*[\\/]([^\\/\n]+)\s*$/m) || [])[1] || "skill";
    return { kind: "note", text: `[Skill "${name}" loaded. Its instructions are left out.]` };
  }
  if (kind === "peer" || /<cross-session-message/.test(text)) {
    const from = (text.match(/from-name="([^"]*)"/) || [])[1] || "another session";
    const body = (text.match(/<cross-session-message[^>]*>([\s\S]*?)<\/cross-session-message>/) || [])[1];
    return { kind: "peer", from, text: body != null ? body.trim() : text };
  }
  if (/^\[Cross-session [a-z ]+notice\]/i.test(text)) return { kind: "note", text: firstLine(text, 200) };
  if (kind === "plugin") return { kind: "note", text: firstLine(text, 200) };
  if (kind === "human" || r.promptSource === "typed") {
    if (/^\[Request interrupted by user/.test(text)) return { kind: "note", text: text.trim() };
    return { kind: "human", text };
  }
  if (r.isMeta) return null;
  if (/^\[Request interrupted by user/.test(text)) return { kind: "note", text: text.trim() };
  if (isSub) return { kind: "peer", label: "Prompt from the main session", text };
  return { kind: "note", text: firstLine(text, 200) };
}

function buildEvents(recs, sessionLabel, isSub = false) {
  // Main chain: from the last conversation record back to the start.
  const byId = new Map();
  for (const r of recs) if (r.uuid && !byId.has(r.uuid)) byId.set(r.uuid, r);
  const onChain = new Set();
  const last = [...recs].reverse().find((r) => (r.type === "user" || r.type === "assistant") && (isSub || !r.isSidechain));
  for (let n = last; n && !onChain.has(n.uuid); n = byId.get(n.parentUuid || n.logicalParentUuid)) onChain.add(n.uuid);

  // Tool results by tool_use_id.
  const results = new Map();
  for (const r of recs) {
    if (r.type === "user" && Array.isArray(r.message && r.message.content)) {
      for (const b of r.message.content) if (b.type === "tool_result") results.set(b.tool_use_id, { res: b, tur: r.toolUseResult });
    }
  }

  const events = [];
  const seen = new Set();
  for (const r of recs) {
    if (r.uuid) { if (seen.has(r.uuid)) continue; seen.add(r.uuid); }
    currentWhere = `${sessionLabel} line ${r._line}`;
    const off = r.uuid && last && !onChain.has(r.uuid) && (r.type === "user" || r.type === "assistant");
    if (r.type === "system" && r.subtype === "local_command") {
      const t = String(r.content || "");
      if (/<command-name>/.test(t)) events.push({ kind: "command", ts: r.timestamp, cmd: (tag(t, "command-name") + " " + tag(t, "command-args")).trim() });
      else if (/<local-command-std(out|err)>/.test(t)) events.push({ kind: "stdout", ts: r.timestamp, text: tag(t, "local-command-stdout") || tag(t, "local-command-stderr") });
      continue;
    }
    if (r.type === "user") {
      const c = r.message && r.message.content;
      if (Array.isArray(c) && c.some((b) => b.type === "tool_result")) continue; // shown with the call
      const text = textOf(c);
      const ev = classifyUser(r, text, isSub);
      if (ev) events.push({ ...ev, ts: r.timestamp, off });
      continue;
    }
    if (r.type === "assistant") {
      const c = (r.message && r.message.content) || [];
      for (const b of c) {
        if (b.type === "thinking" || b.type === "redacted_thinking") { bump("thinking block (empty)"); continue; }
        if (b.type === "text") { if (b.text && b.text.trim() && b.text.trim() !== "No response requested.") events.push({ kind: "reply", ts: r.timestamp, text: b.text, off, model: r.message.model }); continue; }
        if (b.type === "tool_use" || b.type === "server_tool_use") {
          const got = results.get(b.id) || {};
          events.push({ kind: "tool", ts: r.timestamp, line: toolLine(b, got.res, got.tur), off, model: r.message.model });
          continue;
        }
        if (b.type === "advisor_tool_result") { bump("encoded data"); continue; }
      }
    }
  }
  return events;
}

// ---------- render ----------
function render(events, meta) {
  const out = [];
  const firstDay = day(meta.start);
  const when = (ts) => (day(ts) === firstDay ? `${hhmm(ts)}` : `${day(ts)} ${hhmm(ts)}`);
  out.push(`# Session: ${clean(meta.title)}`);
  const end = day(meta.end) === firstDay ? `${hhmm(meta.end)}` : `${day(meta.end)} ${hhmm(meta.end)}`;
  out.push(`Claude Code ${meta.version} · ${meta.models.join(", ")} · ${fullDate(meta.start)}, ${hhmm(meta.start)} to ${end} UTC`);
  out.push("Built from the raw .jsonl by a script. Removed: file contents, account ids, system setup, private details.");
  if (meta.extra) out.push(meta.extra);

  let n = 0;
  let claude = null; // open Claude block
  let pendingCmd = null;
  const flushClaude = () => {
    if (!claude) return;
    const times = claude.start === claude.end ? when(claude.start) : `${when(claude.start)} to ${hhmm(claude.end)}`;
    out.push("", `## ${n} · Claude${claude.cont ? ", continued" : ""} · ${times} UTC${claude.off ? " · *dropped: Amaan rewound or edited the prompt above*" : ""}`);
    let prevTool = false;
    for (const it of claude.items) {
      if (it.kind === "tool" || it.kind === "inline") { out.push(it.text); prevTool = true; }
      else { out.push("", it.text, ""); prevTool = false; }
    }
    void prevTool;
    claude = null;
  };
  const flushCmd = (stdout) => {
    if (!pendingCmd) return;
    out.push("", `- Amaan ran ${code(clean(pendingCmd.cmd))}${stdout ? " → " + firstLine(clean(stdout), 200) : ""} (${when(pendingCmd.ts)} UTC)`);
    pendingCmd = null;
  };
  let turnHasClaude = false;
  for (const e of events) {
    if (e.kind === "stdout") { if (pendingCmd) flushCmd(e.text); continue; }
    flushCmd();
    if (e.kind === "command") { flushClaude(); pendingCmd = e; continue; }
    if (e.kind === "human" || e.kind === "peer") {
      flushClaude();
      n++; turnHasClaude = false;
      const who = e.kind === "human" ? "Amaan" : e.label || `Message from session "${clean(e.from)}"`;
      out.push("", `## ${n} · ${who} · ${when(e.ts)} UTC${e.off ? " · *later rewound or edited and sent again*" : ""}`);
      out.push(clean(e.text).replace(/\s+$/, ""));
      continue;
    }
    if (e.kind === "note") {
      if (claude) claude.items.push({ kind: "inline", text: `- ${clean(e.text)}` });
      else out.push("", `- ${clean(e.text)} (${when(e.ts)} UTC)`);
      continue;
    }
    // reply or tool
    if (!claude) { claude = { start: e.ts, end: e.ts, items: [], cont: turnHasClaude, off: e.off }; turnHasClaude = true; }
    claude.end = e.ts;
    if (e.kind === "tool") claude.items.push({ kind: "tool", text: e.line });
    else claude.items.push({ kind: "reply", text: clean(e.text).replace(/\s+$/, "") });
  }
  flushCmd(); flushClaude();
  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

function sessionMeta(recs, fallbackTitle) {
  const titles = recs.filter((r) => r.type === "custom-title").map((r) => r.customTitle);
  const conv = recs.filter((r) => (r.type === "user" || r.type === "assistant") && r.timestamp);
  const models = [...new Set(recs.filter((r) => r.type === "assistant" && r.message && r.message.model && !/synthetic/.test(r.message.model)).map((r) => r.message.model))];
  const versions = [...new Set(recs.filter((r) => r.version).map((r) => r.version))];
  const ts = conv.map((r) => r.timestamp).sort();
  return {
    title: titles[titles.length - 1] || fallbackTitle,
    version: versions.join(", ") || "?",
    models: models.length ? models : ["?"],
    start: ts[0], end: ts[ts.length - 1],
  };
}

function slugFor(title, id) {
  const num = (title.match(/\b(\d{2})\b/) || [])[1];
  const words = title.replace(/\b\d{2}\b/, "").replace(/-\s*Lomi Labs\s*$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${num || (/^(Assignment MVP|Intro and Setup)$/.test(title) ? "00" : "xx")}-${words || id.slice(0, 8)}`;
}

// ---------- main ----------
function main() {
  loadPersonalLines();
  const folders = fs.readdirSync(PROJECTS_DIR).filter((d) => d.startsWith(FOLDER_PREFIX)).map((d) => path.join(PROJECTS_DIR, d));
  const files = [];
  for (const d of folders) for (const f of fs.readdirSync(d)) if (f.endsWith(".jsonl")) files.push(path.join(d, f));

  // Account ids from every log, so they are caught wherever they appear.
  const owners = new Set();
  for (const f of files) for (const r of readJsonl(f)) if (r.type === "session-owner") { if (r.accountUuid) owners.add(r.accountUuid); if (r.organizationUuid) owners.add(r.organizationUuid); }
  accountIds = [...owners];

  const written = [], skipped = [];
  const pages = [];
  for (const f of files) {
    const id = path.basename(f, ".jsonl");
    if (ONLY && !id.startsWith(ONLY)) continue;
    const recs = readJsonl(f);
    const meta = sessionMeta(recs, id);
    currentSession = meta.title;
    const events = buildEvents(recs, meta.title);
    if (!events.some((e) => e.kind === "human" || e.kind === "peer")) { skipped.push(`${id.slice(0, 8)} (${meta.title}): no prompts, only ${events.map((e) => e.cmd || e.kind).join(", ") || "machinery"}`); continue; }

    // Sub-agents this session started live in <session>/subagents/.
    const subDir = path.join(path.dirname(f), id, "subagents");
    const subParts = [];
    if (fs.existsSync(subDir)) {
      for (const sf of fs.readdirSync(subDir).filter((x) => x.endsWith(".jsonl"))) {
        const srecs = readJsonl(path.join(subDir, sf));
        let desc = sf;
        const mf = path.join(subDir, sf.replace(/\.jsonl$/, ".meta.json"));
        if (fs.existsSync(mf)) { try { const m = JSON.parse(fs.readFileSync(mf, "utf8")); desc = m.description || m.agentType || desc; } catch {} }
        const sm = sessionMeta(srecs, desc);
        sm.title = `${desc} (started by this session)`;
        const body = render(buildEvents(srecs, sm.title, true), sm);
        subParts.push(body.replace(/^# Session: /m, "# Sub-agent: "));
      }
    }
    let md = render(events, meta);
    for (const part of subParts) md += "\n---\n\n" + part.replace(/^(#+) /gm, "#$1 "); // headings one level down
    let slug = slugFor(meta.title, id);
    if (pages.some((p) => p.slug === slug)) slug += "-" + id.slice(0, 8); // two sessions with one name: keep both
    pages.push({ id, title: meta.title, slug, md });
  }

  // A full scan of the finished pages for anything still shaped like a key.
  for (const p of pages) p.md.split("\n").forEach((l, i) => { for (const re of KEY_RES) { re.lastIndex = 0; if (re.test(l)) keyHits.push({ session: p.title, where: `output line ${i + 1}`, sample: "" }); } });
  if (keyHits.length) {
    console.error("\nSTOPPED: found text shaped like a key or token. Nothing was written. Look at:");
    for (const h of keyHits) console.error(`  - ${h.session}: ${h.where} ${h.sample}`);
    process.exit(2);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const p of pages) {
    const file = path.join(OUT_DIR, `${p.slug}.md`);
    fs.writeFileSync(file, p.md);
    written.push({ file: path.relative(PROJECT_ROOT, file), title: p.title, lines: p.md.split("\n").length });
  }

  console.log(`\nSessions found: ${files.length} (in ${folders.length} folder${folders.length === 1 ? "" : "s"})`);
  console.log(`Files written: ${written.length}`);
  for (const w of written) console.log(`  - ${w.file}  (${w.title}, ${w.lines} lines)`);
  if (skipped.length) { console.log(`Skipped: ${skipped.length}`); for (const s of skipped) console.log(`  - ${s}`); }
  console.log("Removals:");
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  - ${k}: ${v}`);
  checkThreads(written);
}

// Compare the files against the Threads table in DELIVERABLES.md.
function checkThreads(written) {
  const f = path.join(PROJECT_ROOT, "DELIVERABLES.md");
  if (!fs.existsSync(f)) return;
  const rows = fs.readFileSync(f, "utf8").split("\n").filter((l) => /^\|\s*[0-9R]+\s*\|/.test(l));
  console.log("\nThreads table check:");
  const used = new Set();
  for (const row of rows) {
    const cells = row.split("|").map((c) => c.trim());
    const num = cells[1], name = cells[2];
    const key = num === "0" ? "00" : /^\d$/.test(num) ? "0" + num : num;
    const hit = written.find((w) => path.basename(w.file).startsWith(key + "-"));
    if (hit) { used.add(hit.file); console.log(`  - ${num} ${name}: ${hit.file}`); }
    else if (/codex/i.test(name)) console.log(`  - ${num} ${name}: NOT IN THESE LOGS. Export it from Codex yourself.`);
    else console.log(`  - ${num} ${name}: NO FILE (no log found for it yet)`);
  }
  for (const w of written) if (!used.has(w.file)) console.log(`  - FILE WITH NO THREAD: ${w.file} (${w.title})`);
}

main();
