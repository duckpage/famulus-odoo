// @duckpage/famulus-odoo: the module and the Odoo API for other modules (e.g. `ctx.modules.get('odoo').ensureOdoo()`).
export { MODULE, OdooModule } from './module';
export * from './api';
export { parseOdooConfig, rawOdooSection } from './api/config';
export type { OdooConfig } from './api/config';
