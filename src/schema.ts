// The `odoo:` section as JSON Schema, for the CLI and the app; and the check of a connection with it.
import { Odoo } from './api';
import { parseOdooConfig } from './api/config';

const stage = (title: string) => ({ type: 'string', title, description: 'A project stage name, used by tools/odoo.mjs' });

export const ODOO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    url: { type: 'string', title: 'URL', examples: ['http://odoo:8069'], description: 'Empty: the module is off' },
    db: { type: 'string', title: 'Database' },
    username: { type: 'string', title: 'Username', default: 'admin', description: "The agent's Odoo user" },
    api_key: { type: 'string', title: 'API key', writeOnly: true, description: 'Or ODOO_API_KEY' },
    default_lang: { type: 'string', title: 'Default language', default: 'en_US' },
    agent_role: { type: 'string', title: 'Agent role', examples: ['AI operator'] },
    crm_stage_unknown_sender: {
      type: 'string', title: 'CRM stage for unknown senders',
      description: 'A lead in this stage for an email from someone who is not an Odoo user (needs @duckpage/famulus-email)',
    },
    stage_todo: stage('Stage: to do'),
    stage_in_progress: stage('Stage: in progress'),
    stage_to_review: stage('Stage: to review'),
    stage_done: stage('Stage: done'),
    stage_failed: stage('Stage: failed'),
    default_deadline_days: { type: 'integer', title: 'Default deadline (days)', minimum: 0 },
  },
};

async function names(odoo: Odoo, model: string): Promise<string[] | null> {
  try {
    const rows: any[] = await odoo.client.execute_kw(model, 'search_read', [[], ['name']],
      { order: 'sequence, id', context: { lang: odoo.config.defaultLang } });
    return rows.map((r) => String(r.name));
  } catch {
    return null; // the app is not installed
  }
}

/** Logs in with an `odoo:` section (ODOO_API_KEY applied): the agent's user id and the stages it can use. */
export async function checkOdoo(section: any): Promise<{ uid: number; crmStages: string[] | null; projectStages: string[] | null }> {
  const config = parseOdooConfig(section);
  if (!config?.url) throw new Error('odoo.url is empty: the module is off');
  const odoo = new Odoo(config);
  try {
    await odoo.connect();
  } catch (exc: any) {
    throw new Error(`Odoo ${config.url}: ${exc?.message || exc}`);
  }
  return { uid: odoo.uid, crmStages: await names(odoo, 'crm.stage'), projectStages: await names(odoo, 'project.task.type') };
}
