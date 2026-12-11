// Odoo module: a reconnecting connection (the agent recovers when Odoo comes back, no restart), the agent's env and the email hook.
import * as fs from 'fs';
import { BaseModule, logger, type ConfigTab, type ModuleContext } from '@duckpage/famulus';
import { Odoo, OdooError, OdooUnavailableError, textToHtml } from './api';
import { parseOdooConfig, rawOdooSection, type OdooConfig } from './api/config';

function senderEmail(fromAddr: string): string {
  const m = (fromAddr || '').match(/<([^>]+)>/);
  return (m ? m[1] : fromAddr || '').trim().toLowerCase();
}

function stripSignature(body: string): string {
  const idx = (body || '').search(/\n\s*-- \s*\n/);
  return (idx > 0 ? body.slice(0, idx) : body || '').trim();
}

export class OdooModule extends BaseModule {
  name = 'odoo';
  description = 'Odoo (CRM, Projects, Sales, messages) through the standard external API: the agent acts as an Odoo user';
  readonly statusLabel = 'Odoo';

  configTabs: ConfigTab[] = [{
    id: 'odoo',
    label: 'Odoo',
    section: 'odoo',
    optional: true,
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://odoo:8069' },
      { key: 'db', label: 'Database' },
      { key: 'username', label: 'Username' },
      { key: 'api_key', label: 'API key', type: 'password', helpText: 'Better: the ODOO_API_KEY environment variable.' },
      { key: 'default_lang', label: 'Default language', default: 'en_US' },
      { key: 'agent_role', label: 'Agent role', placeholder: 'e.g. AI operator' },
      { key: 'crm_stage_unknown_sender', label: 'CRM stage for unknown senders', helpText: 'Set it to open a lead for emails from people who are not Odoo users (needs @duckpage/famulus-email).' },
    ],
  }];

  private _config: OdooConfig | null = null;
  private _odoo: Odoo | null = null;
  private _connecting: Promise<Odoo | null> | null = null;

  // An empty odoo.url (as in the example config) means: not configured.
  isAvailable(config: any): boolean {
    return !!rawOdooSection(config)?.url;
  }

  sessionEnv(config: any): Record<string, string | undefined> {
    const o = rawOdooSection(config) || {};
    return {
      ODOO_URL: o.url, ODOO_DB: o.db, ODOO_USERNAME: o.username, ODOO_API_KEY: o.api_key,
      ODOO_STAGE_TODO: o.stage_todo, ODOO_STAGE_IN_PROGRESS: o.stage_in_progress,
      ODOO_STAGE_TO_REVIEW: o.stage_to_review, ODOO_STAGE_DONE: o.stage_done, ODOO_STAGE_FAILED: o.stage_failed,
    };
  }

  async setup(config: any): Promise<void> {
    this._config = parseOdooConfig(rawOdooSection(config));
    await this.ensureOdoo();
  }

  /** The connected facade, or null while Odoo is unreachable; one connection attempt at a time. */
  ensureOdoo(): Promise<Odoo | null> {
    if (this._odoo && this._odoo.connected) return Promise.resolve(this._odoo);
    if (!this._connecting) {
      this._connecting = this._connect().finally(() => {
        this._connecting = null;
      });
    }
    return this._connecting;
  }

  private async _connect(): Promise<Odoo | null> {
    try {
      this._odoo = new Odoo(this._config!);
      await this._odoo.connect();
      return this._odoo;
    } catch (exc) {
      if (exc instanceof OdooUnavailableError || exc instanceof OdooError) {
        // Transient: keep the module, retry when needed.
        this._odoo = null;
        logger.warning(`Odoo unreachable, will retry when needed: ${(exc as Error).message}`);
        return null;
      }
      throw exc;
    }
  }

  /** The connected facade, without connecting. */
  get odoo(): Odoo | null {
    return this._odoo && this._odoo.connected ? this._odoo : null;
  }

  get client() {
    return this.odoo ? this.odoo.client : null;
  }

  get config(): OdooConfig | null {
    return this._config;
  }

  getHealthStatus(): { state: 'ok' | 'error' | 'unknown'; message?: string } {
    return this.odoo ? { state: 'ok' } : { state: 'error', message: 'Odoo unreachable' };
  }

  // Before the email handlers: who sent it in Odoo, and a lead for unknown senders when a stage is configured.
  hooks = {
    'email.received': { priority: 10, handler: (ctx: any, m: ModuleContext) => this.onEmailReceived(ctx, m) },
  };

  private async onEmailReceived(ctx: any, _m: ModuleContext): Promise<void> {
    const odoo = await this.ensureOdoo();
    if (!odoo) return;
    const addr = senderEmail(ctx.email.fromAddr);
    ctx.senderUserId = addr ? await odoo.res.get_user_by_email(addr) : null;
    if (ctx.senderUserId === null && this._config?.crmStageUnknownSender) {
      const leadId = await this.openUnknownSenderLead(odoo, ctx.email, ctx.inputDir);
      ctx.handled = true;
      ctx.handlerName = this.name;
      ctx.note = `unknown sender, lead ${leadId} in stage '${this._config.crmStageUnknownSender}'`;
    }
  }

  private async openUnknownSenderLead(odoo: Odoo, email: any, inputDir: string): Promise<number> {
    const m = email.fromAddr.match(/^(.*?)\s*<([^>]*)>$/);
    const senderName = (m ? m[1].trim() : '').replace(/^"|"$/g, '') || null;
    const senderAddr = senderEmail(email.fromAddr);
    const description = textToHtml(
      `Email from a sender who is NOT an Odoo user.\n\n` +
      `From: ${email.fromAddr}\n` +
      `Date: ${email.date || 'n/a'}\n\n` +
      `--- Email text ---\n${stripSignature(email.body)}`,
    );
    const leadId = await odoo.crm.create_lead(
      email.subject || 'Email from an unknown sender',
      description,
      this._config!.crmStageUnknownSender!,
      { email_from: senderAddr, contact_name: senderName },
    );
    await odoo.mail.upload_attachments('crm.lead', leadId, inputDir);
    fs.rmSync(inputDir, { recursive: true, force: true });

    // Best effort: the lead stays even if the notification fails.
    try {
      const managers = await odoo.res.get_sales_managers();
      if (managers.length) {
        const text = `Email from an unknown sender: ${email.fromAddr}. Check the lead and decide whether to discard or reassign it.`;
        await odoo.mail.notify_users('crm.lead', leadId, managers, text, 'Unknown sender');
        for (const managerId of managers) {
          await odoo.mail.create_activity('crm.lead', leadId, managerId, 'Check unknown sender', textToHtml(text), 1);
        }
      }
    } catch (exc: any) {
      logger.warning(`odoo: notifying the sales managers failed (lead ${leadId} created): ${exc?.message}`);
    }
    return leadId;
  }
}

export const MODULE = new OdooModule();
