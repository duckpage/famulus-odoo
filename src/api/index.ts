// Facade verso Odoo: compone le interfacce dei singoli moduli (res, crm, project, sale, mail) condividendo un unico client JSON-RPC. Portato da odoo/__init__.py.
import { logger } from '@duckpage/famulus';
import { OdooClient } from './client';
import { CrmApi, OdooConfig } from './crm';
import { ResApi } from './res';
import { MailApi } from './mail';
import { ProjectApi } from './project';
import { SaleApi } from './sale';

export { OdooClient, OdooError, OdooUnavailableError, textToHtml } from './client';
export type { OdooConfig } from './config';
export { CrmApi } from './crm';
export { ResApi } from './res';
export { MailApi } from './mail';
export type { ChatterMessage } from './mail';
export { ProjectApi } from './project';
export { SaleApi } from './sale';
export type { SaleLine } from './sale';

const _RELATED_MODELS: Record<string, Array<{
  model: string; domain_field: string; label: string; fields: string[];
}>> = {
  'crm.lead': [
    { model: 'sale.order', domain_field: 'opportunity_id', label: 'Preventivo',
      fields: ['id', 'name', 'state', 'amount_total', 'date_order'] },
  ],
};

function stripHtml(html: string): string {
  let text = html.replace(/<[^>]+>/g, ' ');
  text = text
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return text.split(/\s+/).join(' ');
}

function formatField(value: any): string {
  if (Array.isArray(value) && value.length === 2) return String(value[1]);
  return String(value);
}

export class Odoo {
  config: OdooConfig;
  client: OdooClient;
  res: ResApi;
  crm: CrmApi;
  project: ProjectApi;
  sale: SaleApi;
  mail: MailApi;

  connected = false;

  constructor(config: OdooConfig) {
    this.config = config;
    this.client = new OdooClient(config.url, config.db, config.username, config.apiKey);
    this.res = new ResApi(this.client, config);
    this.crm = new CrmApi(this.client, config);
    this.project = new ProjectApi(this.client, config);
    this.sale = new SaleApi(this.client, config);
    this.mail = new MailApi(this.client, config);
  }

  /** Autentica il client. Solleva OdooUnavailableError se Odoo e' giu'. */
  async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect();
    this.connected = true;
    logger.info(`Odoo: connesso a ${this.config.url} (db=${this.config.db}, uid=${this.client.uid})`);
  }

  get uid(): number {
    return this.client.uid;
  }

  // Raccoglie il contesto completo di un record per i prompt AI: dati, storico chatter, allegati e oggetti collegati.
  async gather_record_context(model: string, res_id: number): Promise<string> {
    const parts: string[] = [];

    const record = await this._read_record_summary(model, res_id);
    if (record) parts.push(record);

    const history = await this.mail.read_chatter_history(model, res_id);
    if (history.length) {
      const lines = ["## Storico del chatter (dal piu' vecchio al piu' recente)"];
      for (const msg of history) {
        const att_str = msg.attachments.length ? ` [allegati: ${msg.attachments.join(', ')}]` : '';
        lines.push(`\n### ${msg.date} — ${msg.author} (${msg.type})${att_str}`);
        if (msg.body) lines.push(msg.body);
      }
      parts.push(lines.join('\n'));
    }

    const attachments = await this.mail.read_record_attachments(model, res_id);
    if (attachments.length) {
      const lines = ['## Allegati della scheda'];
      for (const att of attachments) lines.push(`- ${att.name} (${att.mimetype})`);
      parts.push(lines.join('\n'));
    }

    const related = await this._read_related_records(model, res_id);
    if (related) parts.push(related);

    return parts.join('\n\n');
  }

  private async _read_record_summary(model: string, res_id: number): Promise<string | null> {
    try {
      if (model === 'crm.lead') {
        const lead = await this.crm.read_lead(res_id, [
          'name', 'description', 'stage_id', 'partner_id',
          'email_from', 'contact_name', 'expected_revenue',
          'date_deadline', 'user_id',
        ]);
        if (!lead || Object.keys(lead).length === 0) return null;
        const lines = [`## Scheda: ${lead.name || model}`];
        if (lead.stage_id) lines.push(`Stage: ${lead.stage_id[1]}`);
        if (lead.partner_id) lines.push(`Cliente: ${lead.partner_id[1]}`);
        if (lead.contact_name) lines.push(`Referente: ${lead.contact_name}`);
        if (lead.email_from) lines.push(`Email: ${lead.email_from}`);
        if (lead.expected_revenue) lines.push(`Budget stimato: ${lead.expected_revenue}`);
        if (lead.date_deadline) lines.push(`Scadenza: ${lead.date_deadline}`);
        if (lead.user_id) lines.push(`Responsabile: ${lead.user_id[1]}`);
        const desc = stripHtml(lead.description || '');
        if (desc) lines.push(`\nDescrizione/Note:\n${desc}`);
        return lines.join('\n');
      }
      const rows: any[] = await this.client.execute_kw(model, 'read', [[res_id], ['display_name']]);
      if (rows.length) {
        return `## Scheda: ${rows[0].display_name || `${model} #${res_id}`}`;
      }
    } catch (exc: any) {
      logger.warning(`gather_context: lettura ${model} #${res_id} fallita: ${exc?.message}`);
    }
    return null;
  }

  private async _read_related_records(model: string, res_id: number): Promise<string | null> {
    const related_defs = _RELATED_MODELS[model];
    if (!related_defs) return null;
    const parts: string[] = [];
    for (const rel of related_defs) {
      try {
        const rows: any[] = await this.client.execute_kw(
          rel.model, 'search_read',
          [[[rel.domain_field, '=', res_id]]],
          { fields: rel.fields, limit: 10 },
        );
        if (!rows.length) continue;
        const lines = [`## ${rel.label} collegati`];
        for (const row of rows) {
          const fields_str = Object.entries(row)
            .filter(([k, v]) => k !== 'id' && v)
            .map(([k, v]) => `${k}: ${formatField(v)}`)
            .join(', ');
          lines.push(`- [${row.id}] ${fields_str}`);
        }
        parts.push(lines.join('\n'));
      } catch (exc: any) {
        logger.debug(`gather_context: ricerca ${rel.model} collegati fallita: ${exc?.message}`);
      }
    }
    return parts.length ? parts.join('\n\n') : null;
  }
}
