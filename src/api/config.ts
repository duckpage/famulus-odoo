// The `odoo:` config section, parsed (snake_case in YAML, camelCase here).
export interface OdooConfig {
  url: string;
  db: string;
  apiKey: string;
  username: string;
  defaultLang: string;
  agentRole: string;
  stageTodo?: string;
  stageInProgress?: string;
  stageToReview?: string;
  stageDone?: string;
  stageFailed?: string;
  crmStageUnknownSender?: string;
  defaultDeadlineDays?: number;
}

export function parseOdooConfig(raw: any): OdooConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    url: raw.url || '',
    db: raw.db || '',
    apiKey: process.env.ODOO_API_KEY || raw.api_key || '',
    username: raw.username || 'admin',
    defaultLang: raw.default_lang || 'en_US',
    agentRole: raw.agent_role || '',
    stageTodo: raw.stage_todo || '',
    stageInProgress: raw.stage_in_progress || '',
    stageToReview: raw.stage_to_review || '',
    stageDone: raw.stage_done || '',
    stageFailed: raw.stage_failed || '',
    crmStageUnknownSender: raw.crm_stage_unknown_sender || '',
    defaultDeadlineDays: raw.default_deadline_days,
  };
}

/** The raw section from the core's Config (module sections live in config.extra). */
export function rawOdooSection(config: any): any {
  return config?.extra?.odoo ?? config?.odoo;
}
