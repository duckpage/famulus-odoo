#!/usr/bin/env node
// Client JSON-RPC per Odoo: auth | call | project-create | task-create | ensure-stages
// credenziali/fasi da env (ODOO_URL/DB/USERNAME/API_KEY, ODOO_STAGE_*)
const cfg = {
  url: process.env.ODOO_URL || '',
  db: process.env.ODOO_DB || '',
  username: process.env.ODOO_USERNAME || 'admin',
  password: process.env.ODOO_API_KEY || '',
};
if (!cfg.url || !cfg.db) {
  console.error('odoo.mjs: ODOO_URL/ODOO_DB non impostate in ambiente');
  process.exit(1);
}
const endpoint = cfg.url.replace(/\/+$/, '') + '/jsonrpc';

// nome, sequence, fold — porta di project.ts._STAGE_PLAN
const STAGE_PLAN = [
  [process.env.ODOO_STAGE_TODO || '', 10, false],
  [process.env.ODOO_STAGE_IN_PROGRESS || '', 20, false],
  [process.env.ODOO_STAGE_TO_REVIEW || '', 30, false],
  [process.env.ODOO_STAGE_DONE || '', 40, true],
  [process.env.ODOO_STAGE_FAILED || '', 50, true],
];

async function rpc(service, method, args) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: 1 }),
  });
  const data = await res.json().catch(() => ({}));
  if (data.error) {
    console.error(JSON.stringify(data.error));
    process.exit(1);
  }
  return data.result;
}

async function authenticate() {
  const uid = await rpc('common', 'authenticate', [cfg.db, cfg.username, cfg.password, {}]);
  if (!uid) { console.error('autenticazione fallita'); process.exit(1); }
  return uid;
}

async function executeKw(uid, model, method, args, kwargs = {}) {
  return rpc('object', 'execute_kw', [cfg.db, uid, cfg.password, model, method, args, kwargs]);
}

async function getOrCreateStage(uid, project_id, name, opts = {}) {
  const rows = await executeKw(uid, 'project.task.type', 'search_read', [[['name', '=', name], ['project_ids', 'in', [project_id]]], ['id']]);
  let stage_id;
  if (rows.length) {
    stage_id = rows[0].id;
  } else {
    const anyRows = await executeKw(uid, 'project.task.type', 'search_read', [[['name', '=', name]], ['id']]);
    if (anyRows.length) {
      stage_id = anyRows[0].id;
      await executeKw(uid, 'project.task.type', 'write', [[stage_id], { project_ids: [[4, project_id]] }]);
    } else {
      stage_id = await executeKw(uid, 'project.task.type', 'create', [{ name, project_ids: [[4, project_id]] }]);
    }
  }
  if (opts.sequence !== undefined) {
    await executeKw(uid, 'project.task.type', 'write', [[stage_id], { sequence: opts.sequence, fold: opts.fold ?? false }]);
  }
  return stage_id;
}

async function ensureDefaultStages(uid, project_id) {
  for (const [name, sequence, fold] of STAGE_PLAN) {
    if (name) await getOrCreateStage(uid, project_id, name, { sequence, fold });
  }
}

// Markdown ristretto -> HTML per i campi description/note (porta standalone di textToHtml in client.ts, vedi skill odoo-formatting).
const FENCE = '```';
const BANNER_CLASS = {
  info: 'alert alert-info',
  warning: 'alert alert-warning',
  danger: 'alert alert-danger',
  success: 'alert alert-success',
};

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineMd(s) {
  s = escapeHtml(s);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return s;
}

function textToHtml(text) {
  if (!text) return '';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const parts = [];
  let para = [];

  const flushPara = () => {
    if (para.length) {
      parts.push('<p>' + inlineMd(para.join(' ')) + '</p>');
      para = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      flushPara();
      continue;
    }

    if (trimmed.startsWith(FENCE)) {
      flushPara();
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(FENCE)) {
        code.push(lines[i]);
        i++;
      }
      parts.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (trimmed === '---') {
      flushPara();
      parts.push('<hr>');
      continue;
    }

    const mH = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (mH) {
      flushPara();
      const level = mH[1].length;
      parts.push(`<h${level}>${inlineMd(mH[2])}</h${level}>`);
      continue;
    }

    const mBanner = trimmed.match(/^>\s*\[!(\w+)\]\s*(.*)$/);
    if (mBanner && BANNER_CLASS[mBanner[1]]) {
      flushPara();
      const body = [mBanner[2]];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('>') && !/^>\s*\[!/.test(lines[j].trim())) {
        body.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      i = j - 1;
      parts.push(`<div class="${BANNER_CLASS[mBanner[1]]}">${inlineMd(body.filter((l) => l).join(' '))}</div>`);
      continue;
    }

    const mToggle = trimmed.match(/^>\s*\[!toggle\]\s*(.*)$/);
    if (mToggle) {
      flushPara();
      const body = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !/^(#{1,3}\s|>\s*\[!|---$)/.test(lines[j].trim())) {
        body.push(lines[j].trim());
        j++;
      }
      i = j - 1;
      parts.push(`<details><summary>${inlineMd(mToggle[1])}</summary><div>${body.map((l) => inlineMd(l)).join('<br>')}</div></details>`);
      continue;
    }

    if (trimmed.includes('|')) {
      flushPara();
      const rows = [];
      let j = i;
      while (j < lines.length && lines[j].trim().includes('|')) {
        rows.push(lines[j].trim());
        j++;
      }
      i = j - 1;
      const dataRows = rows
        .filter((r) => !/^\|?[\s:|-]+\|?$/.test(r))
        .map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
      if (dataRows.length) {
        const head = dataRows[0].map((c) => `<th>${inlineMd(c)}</th>`).join('');
        const body = dataRows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`).join('');
        parts.push(`<table class="table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
      }
      continue;
    }

    const mCheck = trimmed.match(/^-\s*\[([ xX])\]\s*(.*)$/);
    if (mCheck) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length) {
        const m = lines[j].trim().match(/^-\s*\[([ xX])\]\s*(.*)$/);
        if (!m) break;
        const checked = m[1].toLowerCase() === 'x';
        items.push(`<li${checked ? ' class="o_checked"' : ''}>${checked ? '&#9745; ' : '&#9744; '}${inlineMd(m[2])}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ul class="o_checklist">${items.join('')}</ul>`);
      continue;
    }

    if (/^[-•]\s/.test(trimmed)) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length && /^[-•]\s/.test(lines[j].trim())) {
        items.push(`<li>${inlineMd(lines[j].trim().replace(/^[-•]\s/, ''))}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s/.test(trimmed)) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length && /^\d+[.)]\s/.test(lines[j].trim())) {
        items.push(`<li>${inlineMd(lines[j].trim().replace(/^\d+[.)]\s/, ''))}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    if (trimmed.startsWith('>')) {
      flushPara();
      const body = [];
      let j = i;
      while (j < lines.length && lines[j].trim().startsWith('>') && !/^>\s*\[!/.test(lines[j].trim())) {
        body.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      i = j - 1;
      parts.push(`<blockquote>${inlineMd(body.join('<br>'))}</blockquote>`);
      continue;
    }

    para.push(trimmed);
  }
  flushPara();

  return parts.join('');
}

// mail.activity.description e' HTML vero scritto direttamente dall'agente: escluso dalla conversione.
const RAW_HTML_MODELS = new Set(['mail.activity']);
const MARKDOWN_FIELDS = new Set(['description', 'note']);

function convertMarkdownFields(vals) {
  if (!vals || typeof vals !== 'object') return;
  for (const key of Object.keys(vals)) {
    if (MARKDOWN_FIELDS.has(key) && typeof vals[key] === 'string' && !vals[key].trim().startsWith('<')) {
      vals[key] = textToHtml(vals[key]);
    }
  }
}

function applyMarkdownConversion(model, method, args) {
  if (RAW_HTML_MODELS.has(model)) return;
  if (method === 'create') {
    const vals = args[0];
    if (Array.isArray(vals)) vals.forEach(convertMarkdownFields);
    else convertMarkdownFields(vals);
  } else if (method === 'write') {
    convertMarkdownFields(args[1]);
  }
}

const [, , cmd, ...rest] = process.argv;
if (cmd === 'auth') {
  const uid = await rpc('common', 'authenticate', [cfg.db, cfg.username, cfg.password, {}]);
  if (!uid) { console.error('autenticazione fallita'); process.exit(1); }
  console.log(String(uid));
} else if (cmd === 'call') {
  const [model, method, argsJson, kwargsJson] = rest;
  const args = argsJson ? JSON.parse(argsJson) : [];
  const kwargs = kwargsJson ? JSON.parse(kwargsJson) : {};
  applyMarkdownConversion(model, method, args);
  const uid = await rpc('common', 'authenticate', [cfg.db, cfg.username, cfg.password, {}]);
  // execute_kw: args = argomenti posizionali del metodo (es. search_read: [domain, fields]); kwargs = opzioni {limit, offset, context}.
  const result = await rpc('object', 'execute_kw', [cfg.db, uid, cfg.password, model, method, args, kwargs]);
  console.log(JSON.stringify(result, null, 2));
} else if (cmd === 'project-create') {
  const [name, partnerIdRaw, saleOrderIdRaw] = rest;
  if (!name) { console.error('uso: odoo.mjs project-create <name> [partner_id] [sale_order_id]'); process.exit(2); }
  const vals = { name };
  if (partnerIdRaw) vals.partner_id = Number(partnerIdRaw);
  if (saleOrderIdRaw) { vals.sale_order_id = Number(saleOrderIdRaw); vals.allow_billable = true; }
  const uid = await authenticate();
  const project_id = await executeKw(uid, 'project.project', 'create', [vals]);
  await ensureDefaultStages(uid, project_id);
  console.log(JSON.stringify({ project_id }));
} else if (cmd === 'task-create') {
  const [projectIdRaw, stageName, valsJson] = rest;
  if (!projectIdRaw || !stageName || !valsJson) {
    console.error('uso: odoo.mjs task-create <project_id> <stage_name> \'<vals-json>\'');
    process.exit(2);
  }
  const project_id = Number(projectIdRaw);
  const vals = JSON.parse(valsJson);
  convertMarkdownFields(vals);
  vals.project_id = project_id;
  const uid = await authenticate();
  vals.stage_id = await getOrCreateStage(uid, project_id, stageName);
  // normalizza user_ids in comando relazionale Odoo
  if (!vals.user_ids) vals.user_ids = [[6, 0, [uid]]];
  else if (Array.isArray(vals.user_ids) && (vals.user_ids.length === 0 || typeof vals.user_ids[0] === 'number')) {
    vals.user_ids = [[6, 0, vals.user_ids]];
  }
  const task_id = await executeKw(uid, 'project.task', 'create', [vals]);
  console.log(JSON.stringify({ task_id, stage_id: vals.stage_id }));
} else if (cmd === 'ensure-stages') {
  const [projectIdRaw] = rest;
  if (!projectIdRaw) { console.error('uso: odoo.mjs ensure-stages <project_id>'); process.exit(2); }
  const uid = await authenticate();
  await ensureDefaultStages(uid, Number(projectIdRaw));
  console.log(JSON.stringify({ ok: true }));
} else {
  console.error('comando sconosciuto: ' + cmd + ' (usa auth | call | project-create | task-create | ensure-stages)');
  process.exit(2);
}
