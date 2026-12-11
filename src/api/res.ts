/** Interfaccia verso res.users (utenti interni) e res.partner (clienti). Portata da odoo/res.py. */
import { logger } from '@duckpage/famulus';
import { OdooClient, OdooError } from './client';
import { OdooConfig } from './crm';

export interface GetOrCreateCustomerOpts {
  email?: string;
  vat?: string;
  salesperson_user_id?: number;
  phone?: string;
  mobile?: string;
  website?: string;
  street?: string;
  city?: string;
  zip_code?: string;
  country?: string;
}

export class ResApi {
  private _c: OdooClient;
  private _config: OdooConfig;
  private _internal_group_id: number | null;
  private _sales_manager_group_id: number | null;
  private _admin_group_id: number | null;
  private _user_cache: Record<string, number> = {};
  private _customer_cache: Record<string, number> = {};

  constructor(client: OdooClient, config: OdooConfig) {
    this._c = client;
    this._config = config;
    // Risolvi i gruppi una tantum al setup (best-effort: possono non esistere).
    this._internal_group_id = null;
    this._sales_manager_group_id = null;
    this._admin_group_id = null;
  }

  async _init_groups(): Promise<void> {
    if (this._internal_group_id !== null || this._sales_manager_group_id !== null) return;
    this._internal_group_id = await this._c.resolve_xmlid('base', 'group_user');
    this._sales_manager_group_id = await this._c.resolve_xmlid('sales_team', 'group_sale_manager');
  }

  /** Utente Odoo associato alla api_key dell'agente. */
  get agent_user_id(): number {
    return this._c.uid;
  }

  /** User ID dei Responsabili di vendita (Odoo e' la fonte di verita'). */
  async get_sales_managers(): Promise<number[]> {
    await this._init_groups();
    if (!this._sales_manager_group_id) return [];
    const rows: any[] = await this._c.execute_kw(
      'res.users', 'search_read',
      [[['groups_id', 'in', [this._sales_manager_group_id]], ['active', '=', true]], ['id']],
    );
    return rows.map((r) => r.id);
  }

  /** User ID degli Amministratori Odoo (gruppo base.group_system). */
  async get_administrators(): Promise<number[]> {
    if (this._admin_group_id === null) {
      this._admin_group_id = await this._c.resolve_xmlid('base', 'group_system');
    }
    if (!this._admin_group_id) return [];
    const rows: any[] = await this._c.execute_kw(
      'res.users', 'search_read',
      [[['groups_id', 'in', [this._admin_group_id]], ['active', '=', true]], ['id']],
    );
    return rows.map((r) => r.id);
  }

  /** hr.employee collegato a uno user Odoo (serve per i fogli ore: account.analytic.line vuole employee_id, non user_id). */
  async get_employee_id_for_user(user_id: number): Promise<number | null> {
    const rows: any[] = await this._c.execute_kw(
      'hr.employee', 'search_read', [[['user_id', '=', user_id]], ['id']],
    );
    return rows.length ? rows[0].id : null;
  }

  async get_user_by_email(email: string): Promise<number | null> {
    email = (email || '').trim().toLowerCase();
    if (!email) return null;
    const rows: any[] = await this._c.execute_kw(
      'res.users', 'search_read', [[['login', '=', email]], ['id']],
      { context: { active_test: false } },
    );
    return rows.length ? rows[0].id : null;
  }

  async get_or_create_internal_user(email: string, display_name?: string): Promise<number> {
    await this._init_groups();
    email = (email || '').trim().toLowerCase();
    if (!email) throw new OdooError('email mancante per get_or_create_internal_user');
    if (this._user_cache[email] !== undefined) return this._user_cache[email];
    // active_test:False: trova anche utenti disattivati (altrimenti create fallirebbe).
    const rows: any[] = await this._c.execute_kw(
      'res.users', 'search_read', [[['login', '=', email]], ['id', 'active']],
      { context: { active_test: false } },
    );
    let user_id: number;
    if (rows.length) {
      user_id = rows[0].id;
      if (!rows[0].active) {
        await this._c.execute_kw('res.users', 'write', [[user_id], { active: true }]);
        logger.info(`Odoo: riattivato utente interno ${email} (id=${user_id})`);
      }
    } else {
      const vals: Record<string, any> = {
        name: display_name || email, login: email, email,
      };
      if (this._internal_group_id) vals.group_ids = [[6, 0, [this._internal_group_id]]];
      // Attivo ma senza password: nessuna mail di invito, nessun accesso.
      user_id = await this._c.execute_kw(
        'res.users', 'create', [vals],
        { context: { no_reset_password: true, mail_create_nosubscribe: true, mail_notrack: true } },
      );
      logger.info(`Odoo: creato utente interno per ${email} (id=${user_id})`);
    }
    this._user_cache[email] = user_id;
    return user_id;
  }

  /** Cerca un cliente (res.partner) per email, senza crearlo. Ritorna id e nome, o null se non trovato. */
  async get_customer_by_email(email: string): Promise<{ id: number; name: string } | null> {
    email = (email || '').trim().toLowerCase();
    if (!email) return null;
    const rows: any[] = await this._c.execute_kw(
      'res.partner', 'search_read', [[['email', '=ilike', email]], ['id', 'name']],
    );
    return rows.length ? { id: rows[0].id, name: rows[0].name } : null;
  }

  async get_or_create_customer(name: string, opts: GetOrCreateCustomerOpts = {}): Promise<number> {
    name = (name || '').trim();
    if (!name) throw new OdooError('nome cliente mancante per get_or_create_customer');
    const vat = (opts.vat || '').trim() || undefined;
    const cache_key = vat || name.toLowerCase();
    if (this._customer_cache[cache_key] !== undefined) return this._customer_cache[cache_key];

    let rows: any[] = [];
    if (vat) {
      rows = await this._c.execute_kw(
        'res.partner', 'search_read',
        [[['vat', '=ilike', vat], ['is_company', '=', true]], ['id']],
      );
    }
    if (!rows.length) {
      rows = await this._c.execute_kw(
        'res.partner', 'search_read',
        [[['name', '=ilike', name], ['is_company', '=', true]], ['id']],
      );
    }
    let partner_id: number;
    if (rows.length) {
      partner_id = rows[0].id;
      const update_vals: Record<string, any> = {};
      if (opts.email && !rows[0].email) update_vals.email = opts.email;
      if (opts.phone) update_vals.phone = opts.phone;
      if (opts.mobile) update_vals.mobile = opts.mobile;
      if (opts.website) update_vals.website = opts.website;
      if (opts.street) update_vals.street = opts.street;
      if (opts.city) update_vals.city = opts.city;
      if (opts.zip_code) update_vals.zip = opts.zip_code;
      if (opts.country) {
        const country_id = await this._resolve_country(opts.country);
        if (country_id) update_vals.country_id = country_id;
      }
      if (vat) update_vals.vat = vat;
      if (Object.keys(update_vals).length) {
        await this._c.execute_kw('res.partner', 'write', [[partner_id], update_vals]);
      }
    } else {
      const vals: Record<string, any> = {
        name, is_company: true, lang: this._config.defaultLang,
      };
      if (opts.email) vals.email = opts.email;
      if (vat) vals.vat = vat;
      if (opts.phone) vals.phone = opts.phone;
      if (opts.mobile) vals.mobile = opts.mobile;
      if (opts.website) vals.website = opts.website;
      if (opts.street) vals.street = opts.street;
      if (opts.city) vals.city = opts.city;
      if (opts.zip_code) vals.zip = opts.zip_code;
      if (opts.country) {
        const country_id = await this._resolve_country(opts.country);
        if (country_id) vals.country_id = country_id;
      }
      if (opts.salesperson_user_id) vals.user_id = opts.salesperson_user_id;
      partner_id = await this._c.execute_kw('res.partner', 'create', [vals]);
      logger.info(`Odoo: creato cliente '${name}' (id=${partner_id})`);
    }
    this._customer_cache[cache_key] = partner_id;
    return partner_id;
  }

  /** Cerca un paese per nome o codice ISO. Ritorna l'id o null. */
  private async _resolve_country(country_name: string): Promise<number | null> {
    const name = (country_name || '').trim();
    if (!name) return null;
    if (name.length <= 3 && /^[a-zA-Z]+$/.test(name)) {
      const rows: any[] = await this._c.execute_kw(
        'res.country', 'search_read', [[['code', '=ilike', name.toUpperCase()]], ['id']],
      );
      if (rows.length) return rows[0].id;
    }
    const rows: any[] = await this._c.execute_kw(
      'res.country', 'search_read', [[['name', '=ilike', name]], ['id']],
    );
    return rows.length ? rows[0].id : null;
  }

  async partner_id_of_user(user_id: number): Promise<number | null> {
    const rows: any[] = await this._c.execute_kw('res.users', 'read', [[user_id], ['partner_id']]);
    if (rows.length && rows[0].partner_id) return rows[0].partner_id[0];
    return null;
  }
}
