// Package Odoo — client JSON-RPC e facciate dominio (crm, res, mail, project, sale); nessun modulo custom richiesto, solo API JSON-RPC standard (execute_kw).
import * as crypto from 'crypto';
import { logger } from '@duckpage/famulus';

/** Errore logico verso Odoo (record mancante, permesso negato, validazione). */
export class OdooError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OdooError';
  }
}

/** Odoo irraggiungibile a livello di rete (down/timeout): errore transitorio, chi lo intercetta deve riprovare senza consumare i tentativi. */
// Odoo down or unreachable: the core requeues a task that fails with it (retryable).
export class OdooUnavailableError extends OdooError {
  readonly retryable = true;
  constructor(message: string) {
    super(message);
    this.name = 'OdooUnavailableError';
  }
}

const _BANNER_CLASS: Record<string, string> = {
  info: 'alert alert-info',
  warning: 'alert alert-warning',
  danger: 'alert alert-danger',
  success: 'alert alert-success',
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(s: string): string {
  s = escapeHtml(s);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return s;
}

// Testo semplice -> HTML per i campi description/note di Odoo (parsing riga per riga).
export function textToHtml(text: string): string {
  if (!text) return '';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const parts: string[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      parts.push('<p>' + inline(para.join(' ')) + '</p>');
      para = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      flushPara();
      continue;
    }

    if (trimmed.startsWith('```')) {
      flushPara();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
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
      parts.push(`<h${level}>${inline(mH[2])}</h${level}>`);
      continue;
    }

    const mBanner = trimmed.match(/^>\s*\[!(\w+)\]\s*(.*)$/);
    if (mBanner && _BANNER_CLASS[mBanner[1]]) {
      flushPara();
      const body = [mBanner[2]];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('>') && !/^>\s*\[!/.test(lines[j].trim())) {
        body.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      i = j - 1;
      parts.push(`<div class="${_BANNER_CLASS[mBanner[1]]}">${inline(body.filter((l) => l).join(' '))}</div>`);
      continue;
    }

    const mToggle = trimmed.match(/^>\s*\[!toggle\]\s*(.*)$/);
    if (mToggle) {
      flushPara();
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !/^(#{1,3}\s|>\s*\[!|---$)/.test(lines[j].trim())) {
        body.push(lines[j].trim());
        j++;
      }
      i = j - 1;
      parts.push(`<details><summary>${inline(mToggle[1])}</summary><div>${body.map((l) => inline(l)).join('<br>')}</div></details>`);
      continue;
    }

    // Tabella: righe consecutive con pipe (indipendente dal blocco che le precede)
    if (trimmed.includes('|')) {
      flushPara();
      const rows: string[] = [];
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
        const head = dataRows[0].map((c) => `<th>${inline(c)}</th>`).join('');
        const body = dataRows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
        parts.push(`<table class="table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
      }
      continue;
    }

    const mCheck = trimmed.match(/^-\s*\[([ xX])\]\s*(.*)$/);
    if (mCheck) {
      flushPara();
      const items: string[] = [];
      let j = i;
      while (j < lines.length) {
        const m = lines[j].trim().match(/^-\s*\[([ xX])\]\s*(.*)$/);
        if (!m) break;
        const checked = m[1].toLowerCase() === 'x';
        items.push(`<li${checked ? ' class="o_checked"' : ''}>${checked ? '&#9745; ' : '&#9744; '}${inline(m[2])}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ul class="o_checklist">${items.join('')}</ul>`);
      continue;
    }

    if (/^[-•]\s/.test(trimmed)) {
      flushPara();
      const items: string[] = [];
      let j = i;
      while (j < lines.length && /^[-•]\s/.test(lines[j].trim())) {
        items.push(`<li>${inline(lines[j].trim().replace(/^[-•]\s/, ''))}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s/.test(trimmed)) {
      flushPara();
      const items: string[] = [];
      let j = i;
      while (j < lines.length && /^\d+[.)]\s/.test(lines[j].trim())) {
        items.push(`<li>${inline(lines[j].trim().replace(/^\d+[.)]\s/, ''))}</li>`);
        j++;
      }
      i = j - 1;
      parts.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    if (trimmed.startsWith('>')) {
      flushPara();
      const body: string[] = [];
      let j = i;
      while (j < lines.length && lines[j].trim().startsWith('>') && !/^>\s*\[!/.test(lines[j].trim())) {
        body.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      i = j - 1;
      parts.push(`<blockquote>${inline(body.join('<br>'))}</blockquote>`);
      continue;
    }

    para.push(trimmed);
  }
  flushPara();

  return parts.join('');
}

/** Client JSON-RPC minimale verso Odoo. */
export class OdooClient {
  private _endpoint: string;
  private _db: string;
  private _api_key: string;
  private _model_id_cache: Record<string, number> = {};
  private _xmlid_cache: Record<string, number | null> = {};
  private _username: string;
  private _uid: number | null = null;

  constructor(url: string, db: string, username: string, api_key: string) {
    this._endpoint = url.replace(/\/+$/, '') + '/jsonrpc';
    this._db = db;
    this._api_key = api_key;
    this._username = username;
  }

  /** Autentica la sessione (da chiamare una sola volta prima dell'uso). */
  async connect(): Promise<void> {
    if (this._uid === null) {
      this._uid = await this._authenticate(this._username, this._api_key);
    }
  }

  get connected(): boolean {
    return this._uid !== null;
  }

  get uid(): number {
    if (this._uid === null) throw new OdooError('OdooClient non ancora autenticato: chiamare connect()');
    return this._uid;
  }

  private async _call(service: string, method: string, args: any[]): Promise<any> {
    let r: Response;
    try {
      r = await fetch(this._endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'call',
          params: { service, method, args },
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (exc: any) {
      // fetch solleva TypeError (conn) o TimeoutError: errore transitorio
      throw new OdooUnavailableError(`Odoo non raggiungibile (${this._endpoint}): ${exc?.message || exc}`);
    }
    if (!r.ok) {
      throw new OdooUnavailableError(`Odoo HTTP ${r.status} su ${this._endpoint}`);
    }
    const data: any = await r.json();
    if (data.error) {
      const err = data.error;
      const msg = (err.data && err.data.message) || err.message || String(err);
      throw new OdooError(msg);
    }
    return data.result;
  }

  private async _authenticate(username: string, api_key: string): Promise<number> {
    const uid = await this._call('common', 'authenticate', [this._db, username, api_key, {}]);
    if (!uid) {
      throw new OdooError('Autenticazione Odoo fallita: controlla odoo.db / odoo.username / odoo.api_key');
    }
    return uid;
  }

  execute_kw(model: string, method: string, args: any[], kwargs: Record<string, any> = {}): Promise<any> {
    return this._call('object', 'execute_kw', [
      this._db, this._uid, this._api_key, model, method, args, kwargs,
    ]);
  }

  /** Risolve un external id (es. mail.mail_activity_data_todo) via nome. */
  async resolve_xmlid(module: string, name: string): Promise<number | null> {
    const key = `${module}.${name}`;
    if (key in this._xmlid_cache) return this._xmlid_cache[key];
    const rows: any[] = await this.execute_kw(
      'ir.model.data', 'search_read',
      [[['module', '=', module], ['name', '=', name]], ['res_id']],
    );
    const res_id = rows.length ? rows[0].res_id : null;
    if (res_id === null) {
      logger.warning(`Odoo: external id '${module}.${name}' non trovato`);
    }
    this._xmlid_cache[key] = res_id;
    return res_id;
  }

  async model_id(model_name: string): Promise<number> {
    if (!(model_name in this._model_id_cache)) {
      const rows: any[] = await this.execute_kw(
        'ir.model', 'search_read', [[['model', '=', model_name]], ['id']],
      );
      if (!rows.length) throw new OdooError(`Modello Odoo non trovato: ${model_name}`);
      this._model_id_cache[model_name] = rows[0].id;
    }
    return this._model_id_cache[model_name];
  }
}
