# Usage

`@duckpage/famulus-odoo` connects a Famulus agent to Odoo through Odoo's standard external API: Community and Enterprise,
older versions included, nothing to install in Odoo. The agent works as an Odoo user.

## What it adds

- the **`odoo` module**: a connection that recovers by itself when Odoo comes back, a status item and a config tab
  in the Web UI; a task that fails because Odoo is down is put back in the queue;
- **`tools/odoo.mjs`**, the CLI the agent runs to read and write Odoo (`auth`, `call`, `project-create`,
  `task-create`, `ensure-stages`), with the credentials in its environment (`ODOO_URL`, `ODOO_DB`,
  `ODOO_USERNAME`, `ODOO_API_KEY`, `ODOO_STAGE_*`);
- the **`odoo-formatting` skill**: how to call the tool and format rich-text fields;
- with **[`@duckpage/famulus-email`](https://github.com/duckpage/famulus-email)**: the Odoo user of each sender is resolved,
  and with `crm_stage_unknown_sender` an email from someone who is not an Odoo user opens a lead in that stage (the
  sales managers are notified);
- the **Odoo API** for other modules: `ctx.modules.get('odoo').ensureOdoo()` returns the facade
  (`res`, `crm`, `project`, `sale`, `mail`) or `null` while Odoo is unreachable.

## Known gaps

- Odoo events as triggers (a mention in the chatter, an assignment, a stage change) are not modules' triggers yet:
  the core's *Actions* page still carries an older version of them.
- Odoo's JSON-2 API alongside `/jsonrpc`.
