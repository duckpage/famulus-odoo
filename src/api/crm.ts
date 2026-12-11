/** Interfaccia verso il modulo CRM (crm.lead / crm.stage). Portata da odoo/crm.py. */
import { logger } from '@duckpage/famulus';
import { OdooClient } from './client';
import type { OdooConfig } from './config';
export type { OdooConfig } from './config';


export interface CreateLeadOpts {
  partner_id?: number;
  email_from?: string;
  contact_name?: string;
  phone?: string;
  expected_revenue?: number;
  salesperson_user_id?: number;
  date_deadline?: string;
}

export interface UpdateLeadOpts {
  stage_name?: string;
  description_html?: string;
  salesperson_user_id?: number;
  expected_revenue?: number;
  [k: string]: any;
}

export class CrmApi {
  private _c: OdooClient;
  private _config: OdooConfig;
  private _stage_cache: Record<string, number> = {};

  constructor(client: OdooClient, config: OdooConfig) {
    this._c = client;
    this._config = config;
  }

  /** Contesto nella lingua di default: crm.stage.name e' un campo tradotto. */
  private _lang_ctx(): Record<string, any> {
    return { context: { lang: this._config.defaultLang } };
  }

  async stage_id(name: string): Promise<number> {
    if (this._stage_cache[name] !== undefined) return this._stage_cache[name];
    const rows: any[] = await this._c.execute_kw(
      'crm.stage', 'search_read', [[['name', '=', name]], ['id']], this._lang_ctx(),
    );
    let stage_id: number;
    if (rows.length) {
      stage_id = rows[0].id;
    } else {
      stage_id = await this._c.execute_kw(
        'crm.stage', 'create', [{ name }], this._lang_ctx(),
      );
      logger.info(`Odoo: creato stage CRM '${name}' (id=${stage_id})`);
    }
    this._stage_cache[name] = stage_id;
    return stage_id;
  }

  async create_lead(
    name: string, description_html: string, stage_name: string, opts: CreateLeadOpts = {},
  ): Promise<number> {
    const vals: Record<string, any> = {
      name,
      description: description_html,
      stage_id: await this.stage_id(stage_name),
      type: 'opportunity',
      // Assegnato all'agente: resta in carico suo finché il commerciale non subentra
      user_id: opts.salesperson_user_id || this._c.uid,
    };
    if (opts.partner_id) vals.partner_id = opts.partner_id;
    if (opts.email_from) vals.email_from = opts.email_from;
    if (opts.contact_name) vals.contact_name = opts.contact_name;
    if (opts.phone) vals.phone = opts.phone;
    if (opts.expected_revenue != null) vals.expected_revenue = opts.expected_revenue;
    if (opts.date_deadline) vals.date_deadline = opts.date_deadline;
    const lead_id = await this._c.execute_kw('crm.lead', 'create', [vals]);
    logger.info(`Odoo: creato lead CRM '${name}' (id=${lead_id})`);
    return lead_id;
  }

  async read_lead(lead_id: number, fields: string[]): Promise<Record<string, any>> {
    const rows: any[] = await this._c.execute_kw('crm.lead', 'read', [[lead_id], fields]);
    return rows.length ? rows[0] : {};
  }

  /** Nome dello stage nella lingua di default (coerente con i nomi in config). */
  async get_stage_name(lead_id: number): Promise<string | null> {
    const rows: any[] = await this._c.execute_kw(
      'crm.lead', 'read', [[lead_id], ['stage_id']], this._lang_ctx(),
    );
    if (rows.length && rows[0].stage_id) return rows[0].stage_id[1];
    return null;
  }

  async update_lead(lead_id: number, opts: UpdateLeadOpts = {}): Promise<void> {
    const { stage_name, description_html, salesperson_user_id, expected_revenue, ...extra } = opts;
    const vals: Record<string, any> = { ...extra };
    if (stage_name != null) vals.stage_id = await this.stage_id(stage_name);
    if (description_html != null) vals.description = description_html;
    if (salesperson_user_id != null) vals.user_id = salesperson_user_id;
    if (expected_revenue != null) vals.expected_revenue = expected_revenue;
    if (Object.keys(vals).length) {
      await this._c.execute_kw('crm.lead', 'write', [[lead_id], vals]);
    }
  }
}
