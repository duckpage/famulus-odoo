// Interfaccia verso il modulo Progetti (project.project / project.task / project.task.type), portata da odoo/project.py.
import { logger } from '@duckpage/famulus';
import { OdooClient } from './client';
import { OdooConfig } from './crm';

// (config attr, sequence, fold) — ordine canonico delle colonne Kanban
const _STAGE_PLAN: [keyof OdooConfig, number, boolean][] = [
  ['stageTodo', 10, false],
  ['stageInProgress', 20, false],
  ['stageToReview', 30, false],
  ['stageDone', 40, true],
  ['stageFailed', 50, true],
];

export class ProjectApi {
  private _c: OdooClient;
  private _config: OdooConfig;
  private _stage_cache: Record<string, number> = {};

  constructor(client: OdooClient, config: OdooConfig) {
    this._c = client;
    this._config = config;
  }

  /** project.task.type.name e' tradotto: operazioni nella lingua di default. */
  private _lang_ctx(): Record<string, any> {
    return { context: { lang: this._config.defaultLang } };
  }

  async create_project(
    name: string, partner_id?: number, sale_order_id?: number,
  ): Promise<number> {
    const vals: Record<string, any> = { name };
    if (partner_id) vals.partner_id = partner_id;
    if (sale_order_id) {
      vals.sale_order_id = sale_order_id;
      vals.allow_billable = true;
    }
    const project_id = await this._c.execute_kw('project.project', 'create', [vals]);
    logger.info(`Odoo: creato progetto '${name}' (id=${project_id})`);
    await this._ensure_default_stages(project_id);
    return project_id;
  }

  private async _ensure_default_stages(project_id: number): Promise<void> {
    for (const [attr, sequence, fold] of _STAGE_PLAN) {
      const name = this._config[attr] as string | undefined;
      if (name) await this._get_or_create_stage(project_id, name, { sequence, fold });
    }
  }

  async _get_or_create_stage(
    project_id: number, name: string,
    opts: { sequence?: number; fold?: boolean } = {},
  ): Promise<number> {
    const key = `${project_id}:${name}`;
    if (this._stage_cache[key] !== undefined) return this._stage_cache[key];
    const ctx = this._lang_ctx();
    let stage_id: number;
    const rows: any[] = await this._c.execute_kw(
      'project.task.type', 'search_read',
      [[['name', '=', name], ['project_ids', 'in', [project_id]]], ['id']], ctx,
    );
    if (rows.length) {
      stage_id = rows[0].id;
    } else {
      const any_rows: any[] = await this._c.execute_kw(
        'project.task.type', 'search_read', [[['name', '=', name]], ['id']], ctx,
      );
      if (any_rows.length) {
        stage_id = any_rows[0].id;
        await this._c.execute_kw(
          'project.task.type', 'write', [[stage_id], { project_ids: [[4, project_id]] }],
        );
      } else {
        stage_id = await this._c.execute_kw(
          'project.task.type', 'create',
          [{ name, project_ids: [[4, project_id]] }], ctx,
        );
      }
    }
    if (opts.sequence !== undefined) {
      // Forza l'ordine canonico anche se lo stage esisteva gia' con altro valore
      await this._c.execute_kw(
        'project.task.type', 'write',
        [[stage_id], { sequence: opts.sequence, fold: opts.fold ?? false }],
      );
    }
    this._stage_cache[key] = stage_id;
    return stage_id;
  }

  /** Crea un progetto se non esiste (dedup per nome). Ritorna l'id. */
  async getOrCreateProject(name: string, partnerId?: number): Promise<number> {
    const ctx = this._lang_ctx();
    const rows: any[] = await this._c.execute_kw(
      'project.project', 'search_read', [[['name', '=', name]], ['id']], ctx,
    );
    if (rows.length) return rows[0].id;
    return this.create_project(name, partnerId);
  }

  /** Assegna a un task le etichette con i nomi dati (creandole se mancano). */
  async set_task_tags(task_id: number, names: string[]): Promise<void> {
    const tag_ids: number[] = [];
    for (const n of names) {
      const rows: any[] = await this._c.execute_kw(
        'project.tags', 'search_read', [[['name', '=', n]], ['id']],
      );
      if (rows.length) tag_ids.push(rows[0].id);
      else tag_ids.push(await this._c.execute_kw('project.tags', 'create', [{ name: n }]));
    }
    await this._c.execute_kw('project.task', 'write', [[task_id], { tag_ids: [[6, 0, tag_ids]] }]);
  }

  async stage_id(project_id: number, stage_name: string): Promise<number> {
    return this._get_or_create_stage(project_id, stage_name);
  }

  async create_task(
    project_id: number, title: string, description_html: string, stage_name: string,
    partner_id?: number, user_ids?: number[], date_deadline?: string,
  ): Promise<number> {
    const vals: Record<string, any> = {
      project_id,
      name: title,
      description: description_html,
      stage_id: await this.stage_id(project_id, stage_name),
      user_ids: [[6, 0, user_ids || [this._c.uid]]],
    };
    if (partner_id) vals.partner_id = partner_id;
    if (date_deadline) vals.date_deadline = date_deadline;
    const task_id = await this._c.execute_kw('project.task', 'create', [vals]);
    logger.info(`Odoo: creato task '${title}' (id=${task_id})`);
    return task_id;
  }

  async update_task(
    task_id: number,
    opts: {
      project_id?: number; stage_name?: string; description_html?: string;
      user_ids?: number[]; name?: string;
    } = {},
  ): Promise<void> {
    const vals: Record<string, any> = {};
    if (opts.stage_name != null && opts.project_id != null) {
      vals.stage_id = await this.stage_id(opts.project_id, opts.stage_name);
    }
    if (opts.description_html != null) vals.description = opts.description_html;
    if (opts.user_ids != null) vals.user_ids = [[6, 0, opts.user_ids]];
    if (opts.name != null) vals.name = opts.name;
    if (Object.keys(vals).length) {
      await this._c.execute_kw('project.task', 'write', [[task_id], vals]);
    }
  }

  /** Come create_task, ma riusa il task esistente con lo stesso nome nel progetto (dedup). */
  async get_or_create_task(
    project_id: number, title: string, description_html: string, stage_name: string,
    partner_id?: number, user_ids?: number[], date_deadline?: string,
  ): Promise<number> {
    const rows: any[] = await this._c.execute_kw(
      'project.task', 'search_read', [[['project_id', '=', project_id], ['name', '=', title]], ['id']],
    );
    if (rows.length) return rows[0].id;
    return this.create_task(project_id, title, description_html, stage_name, partner_id, user_ids, date_deadline);
  }

  /** Riga di foglio ore (account.analytic.line/hr_timesheet) su un task. */
  async log_timesheet(
    project_id: number, task_id: number, hours: number, description: string, employee_id?: number,
  ): Promise<number | null> {
    const vals: Record<string, any> = { project_id, task_id, name: description, unit_amount: hours };
    if (employee_id) vals.employee_id = employee_id;
    try {
      const line_id = await this._c.execute_kw('account.analytic.line', 'create', [vals]);
      logger.info(`Odoo: foglio ore registrato (task=${task_id}, ${hours}h)`);
      return line_id;
    } catch (exc: any) {
      logger.warning(`Odoo: registrazione foglio ore fallita (task=${task_id}): ${exc?.message}`);
      return null;
    }
  }

  async read_task(task_id: number, fields: string[]): Promise<Record<string, any>> {
    const rows: any[] = await this._c.execute_kw('project.task', 'read', [[task_id], fields]);
    return rows.length ? rows[0] : {};
  }

  async search_tasks(project_id: number, fields?: string[]): Promise<Record<string, any>[]> {
    fields = fields || ['id', 'name', 'stage_id', 'description', 'user_ids', 'date_deadline'];
    return this._c.execute_kw(
      'project.task', 'search_read', [[['project_id', '=', project_id]], fields],
    );
  }
}
