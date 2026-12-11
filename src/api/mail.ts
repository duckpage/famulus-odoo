// Interfaccia verso il sistema di messaggistica/notifica di Odoo (sostituisce SMTP: chatter + attivita' + allegati), portata da odoo/mail.py.
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '@duckpage/famulus';
import { OdooClient } from './client';
import { OdooConfig } from './crm';

function stripHtml(html: string): string {
  let text = html.replace(/<[^>]+>/g, ' ');
  text = text
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return text.split(/\s+/).join(' ');
}

const _MIME_BY_EXT: Record<string, string> = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.pdf': 'application/pdf',
  '.csv': 'text/csv', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
};

function guessMime(filename: string): string {
  return _MIME_BY_EXT[path.extname(filename).toLowerCase()] || 'application/octet-stream';
}

export interface ChatterMessage {
  id: number;
  date: string;
  author: string;
  type: string;
  body: string;
  attachments: string[];
}

export class MailApi {
  private _c: OdooClient;
  private _config: OdooConfig;
  private _activity_type_todo_id: number | null = null;
  private _activity_type_email_id: number | null = null;
  private _chat_cache: Record<number, number> = {};

  constructor(client: OdooClient, config: OdooConfig) {
    this._c = client;
    this._config = config;
  }

  async _init(): Promise<void> {
    if (this._activity_type_todo_id !== null) return;
    this._activity_type_todo_id = await this._c.resolve_xmlid('mail', 'mail_activity_data_todo');
    this._activity_type_email_id = await this._c.resolve_xmlid('mail', 'mail_activity_data_email');
  }

  /** Pubblica una nota nel chatter. body e' testo semplice (vedi nota Python). */
  async post_note(model: string, res_id: number, body: string, message_type = 'comment'): Promise<number[]> {
    const result = await this._c.execute_kw(
      model, 'message_post', [[res_id]], { body, message_type },
    );
    return Array.isArray(result) ? result : [result];
  }

  /** Pubblica sul record notificando gli utenti indicati (via partner_id). */
  async notify_users(
    model: string, res_id: number, user_ids: number[], body: string, subject?: string,
  ): Promise<void> {
    const partner_ids: number[] = [];
    for (const uid of user_ids) {
      const rows: any[] = await this._c.execute_kw('res.users', 'read', [[uid], ['partner_id']]);
      if (rows.length && rows[0].partner_id) partner_ids.push(rows[0].partner_id[0]);
    }
    const kwargs: Record<string, any> = { body, message_type: 'comment' };
    if (partner_ids.length) kwargs.partner_ids = partner_ids;
    if (subject) kwargs.subject = subject;
    await this._c.execute_kw(model, 'message_post', [[res_id]], kwargs);
  }

  /** Invia un messaggio diretto (Discuss) a un utente interno. */
  async send_direct_message(user_id: number, body: string): Promise<void> {
    const agent_partner = (await this._c.execute_kw(
      'res.users', 'read', [[this._c.uid], ['partner_id']],
    ))[0].partner_id[0];
    const rows: any[] = await this._c.execute_kw('res.users', 'read', [[user_id], ['partner_id']]);
    if (!rows.length || !rows[0].partner_id) {
      logger.warning(`send_direct_message: partner non trovato per user_id=${user_id}`);
      return;
    }
    const dest_partner = rows[0].partner_id[0];

    let channel_id = this._chat_cache[dest_partner];
    if (!channel_id) {
      const found: any[] = await this._c.execute_kw('discuss.channel', 'search_read', [[
        [['channel_type', '=', 'chat'],
         ['channel_partner_ids', 'in', [agent_partner]],
         ['channel_partner_ids', 'in', [dest_partner]]],
      ], ['id']], { limit: 1 });
      if (found.length) {
        channel_id = found[0].id;
      } else {
        channel_id = await this._c.execute_kw('discuss.channel', 'create', [{
          name: 'Agente',
          channel_type: 'chat',
          channel_member_ids: [
            [0, 0, { partner_id: agent_partner }],
            [0, 0, { partner_id: dest_partner }],
          ],
        }]);
        logger.info(`Odoo: creata chat diretta con partner ${dest_partner} (channel=${channel_id})`);
      }
      this._chat_cache[dest_partner] = channel_id;
    }

    await this._c.execute_kw('discuss.channel', 'message_post', [[channel_id]], { body });
  }

  /** Crea un'attivita' assegnata a user_id sul record. */
  async create_activity(
    model: string, res_id: number, user_id: number, summary: string,
    note_html = '', days_deadline = 1, activity_type = 'todo',
  ): Promise<number | null> {
    await this._init();
    const type_id = activity_type === 'email' ? this._activity_type_email_id : this._activity_type_todo_id;
    if (!type_id) return null;
    const today = new Date();
    today.setDate(today.getDate() + days_deadline);
    return this._c.execute_kw('mail.activity', 'create', [{
      res_model_id: await this._c.model_id(model),
      res_id,
      activity_type_id: type_id,
      user_id,
      summary,
      note: note_html,
      date_deadline: today.toISOString().slice(0, 10),
    }]);
  }

  async upload_attachment(model: string, res_id: number, filename: string, data: Buffer): Promise<number> {
    return this._c.execute_kw('ir.attachment', 'create', [{
      name: filename,
      datas: data.toString('base64'),
      res_model: model,
      res_id,
      mimetype: guessMime(filename),
    }]);
  }

  /** Carica tutti i file di una directory come allegati del record. */
  async upload_attachments(
    model: string, res_id: number, directory: string,
    skip_prefixes: string[] = ['qwen_transcript_', 'mistral_transcript_', 'pi_transcript_'],
    allowed_extensions?: string[],
  ): Promise<void> {
    if (!fs.existsSync(directory)) return;
    for (const name of fs.readdirSync(directory).sort()) {
      const p = path.join(directory, name);
      if (!fs.statSync(p).isFile() || skip_prefixes.some((s) => name.startsWith(s))) continue;
      if (allowed_extensions && !allowed_extensions.includes(path.extname(name).toLowerCase())) continue;
      await this.upload_attachment(model, res_id, name, fs.readFileSync(p));
    }
  }

  /** Scarica un allegato; ritorna [filename, contenuto] oppure null. */
  async download_attachment(attachment_id: number): Promise<[string, Buffer] | null> {
    const rows: any[] = await this._c.execute_kw(
      'ir.attachment', 'read', [[attachment_id], ['name', 'datas']],
    );
    if (!rows.length || !rows[0].datas) return null;
    const name = path.basename(rows[0].name || `attachment_${attachment_id}`);
    return [name, Buffer.from(rows[0].datas, 'base64')];
  }

  /** Scarica gli allegati in dest_dir; ritorna i nomi scritti. */
  async download_attachments(attachment_ids: number[], dest_dir: string): Promise<string[]> {
    fs.mkdirSync(dest_dir, { recursive: true });
    const filenames: string[] = [];
    for (const att_id of attachment_ids) {
      const result = await this.download_attachment(att_id);
      if (!result) {
        logger.warning(`download_attachments: allegato ${att_id} non scaricabile`);
        continue;
      }
      const [name, data] = result;
      fs.writeFileSync(path.join(dest_dir, name), data);
      filenames.push(name);
    }
    return filenames;
  }

  /** Storico del chatter in ordine cronologico (esclude le notifiche). */
  async read_chatter_history(model: string, res_id: number, limit = 100): Promise<ChatterMessage[]> {
    const messages: any[] = await this._c.execute_kw(
      'mail.message', 'search_read', [[
        ['model', '=', model],
        ['res_id', '=', res_id],
        ['message_type', 'not in', ['notification', 'user_notification']],
      ]], {
        fields: ['id', 'create_date', 'author_id', 'message_type', 'body', 'attachment_ids', 'subtype_id'],
        order: 'create_date ASC, id ASC',
        limit,
      },
    );
    const history: ChatterMessage[] = [];
    for (const msg of messages) {
      const att_names: string[] = [];
      for (const att_id of msg.attachment_ids || []) {
        try {
          const rows: any[] = await this._c.execute_kw('ir.attachment', 'read', [[att_id], ['name']]);
          att_names.push(rows.length ? rows[0].name : `allegato_${att_id}`);
        } catch {
          att_names.push(`allegato_${att_id}`);
        }
      }
      history.push({
        id: msg.id,
        date: msg.create_date || '',
        author: msg.author_id ? msg.author_id[1] : 'Sistema',
        type: msg.message_type || '',
        body: stripHtml(msg.body || ''),
        attachments: att_names,
      });
    }
    return history;
  }

  /** Tutti gli allegati collegati a un record. */
  async read_record_attachments(model: string, res_id: number): Promise<{ id: number; name: string; mimetype: string }[]> {
    const rows: any[] = await this._c.execute_kw(
      'ir.attachment', 'search_read',
      [[['res_model', '=', model], ['res_id', '=', res_id]]],
      { fields: ['id', 'name', 'mimetype'], order: 'create_date ASC' },
    );
    return rows.map((r) => ({ id: r.id, name: r.name, mimetype: r.mimetype || '' }));
  }
}
