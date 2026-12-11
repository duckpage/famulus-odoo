// Interfaccia verso il modulo Vendite (sale.order / sale.order.line), portata da odoo/sale.py.
import { logger } from '@duckpage/famulus';
import { OdooClient } from './client';
import { OdooConfig } from './crm';

export interface SaleLine {
  name: string;
  qty?: number;
  price_unit?: number;
}

export class SaleApi {
  private _c: OdooClient;
  private _config: OdooConfig;

  constructor(client: OdooClient, config: OdooConfig) {
    this._c = client;
    this._config = config;
  }

  // Crea un preventivo (stato draft) collegato a un'opportunita'; le righe non richiedono product_id, restano come riferimento testuale.
  async create_quotation(
    partner_id: number, opportunity_id: number, origin: string,
    user_id?: number, lines: SaleLine[] = [],
  ): Promise<number> {
    const vals: Record<string, any> = { partner_id, opportunity_id, origin };
    if (user_id) vals.user_id = user_id;
    const order_id = await this._c.execute_kw('sale.order', 'create', [vals]);

    for (let seq = 10, i = 0; i < lines.length; i++, seq += 10) {
      const line = lines[i];
      await this._c.execute_kw('sale.order.line', 'create', [{
        order_id,
        sequence: seq,
        name: line.name,
        product_uom_qty: line.qty ?? 1,
        price_unit: line.price_unit ?? 0,
      }]);
    }

    logger.info(
      `Odoo: creato preventivo ${origin} (id=${order_id}) per opportunita' ${opportunity_id} con ${lines.length} righe`,
    );
    return order_id;
  }

  // Crea un ordine di vendita senza opportunita' collegata (es. ordine estratto direttamente da un'email cliente).
  async create_order(
    partner_id: number, origin: string, user_id?: number, lines: SaleLine[] = [],
  ): Promise<number> {
    const vals: Record<string, any> = { partner_id, origin };
    if (user_id) vals.user_id = user_id;
    const order_id = await this._c.execute_kw('sale.order', 'create', [vals]);

    for (let seq = 10, i = 0; i < lines.length; i++, seq += 10) {
      const line = lines[i];
      await this._c.execute_kw('sale.order.line', 'create', [{
        order_id,
        sequence: seq,
        name: line.name,
        product_uom_qty: line.qty ?? 1,
        price_unit: line.price_unit ?? 0,
      }]);
    }

    logger.info(`Odoo: creato ordine ${origin} (id=${order_id}) con ${lines.length} righe`);
    return order_id;
  }

  /** Id del primo preventivo collegato al lead, oppure null. */
  async get_order_for_lead(lead_id: number): Promise<number | null> {
    const rows: number[] = await this._c.execute_kw(
      'sale.order', 'search', [[['opportunity_id', '=', lead_id]]], { limit: 1 },
    );
    return rows.length ? rows[0] : null;
  }

  /** Aggiunge righe a un preventivo esistente. */
  async add_order_lines(order_id: number, lines: SaleLine[]): Promise<void> {
    const existing: number[] = await this._c.execute_kw(
      'sale.order.line', 'search', [[['order_id', '=', order_id]]],
      { order: 'sequence desc', limit: 1 },
    );
    let seq = 10;
    if (existing.length) {
      const rows: any[] = await this._c.execute_kw(
        'sale.order.line', 'read', [[existing[0]], ['sequence']],
      );
      if (rows.length) seq = rows[0].sequence + 10;
    }
    for (const line of lines) {
      await this._c.execute_kw('sale.order.line', 'create', [{
        order_id,
        sequence: seq,
        name: line.name,
        product_uom_qty: line.qty ?? 1,
        price_unit: line.price_unit ?? 0,
      }]);
      seq += 10;
    }
    logger.info(`Odoo: aggiunte ${lines.length} righe al preventivo ${order_id}`);
  }
}
