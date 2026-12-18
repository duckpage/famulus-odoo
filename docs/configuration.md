# Configuration

```yaml
odoo:
  url: "http://odoo:8069"
  db: "production"
  username: "ai-agent"
  api_key: ""              # better: ODOO_API_KEY
  default_lang: "en_US"
  agent_role: ""
  crm_stage_unknown_sender: ""   # optional: a lead in this stage for an email from someone who is not an Odoo user
  stage_todo: ""                 # optional: project stages used by odoo.mjs
  stage_in_progress: ""
  stage_to_review: ""
  stage_done: ""
  stage_failed: ""
```

The section is described with JSON Schema (`configSection`): the CLI and the app edit it through the core's API
(`PUT /api/v1/config/odoo`), validated, with the API key masked. The action `check`
(`POST /api/v1/modules/odoo/actions/check`) logs in with the saved section and lists the CRM and project stages, to
fill `crm_stage_unknown_sender` and `stage_*`.

The module stays off while `odoo.url` is empty. The agent's sessions and `tools/odoo.mjs` get the credentials as
`ODOO_URL`, `ODOO_DB`, `ODOO_USERNAME`, `ODOO_API_KEY` and the stages as `ODOO_STAGE_*`.

## Network

The module opens one connection, only while `odoo.url` is set: to that Odoo server, through Odoo's external API
(`/jsonrpc`). The agent's `tools/odoo.mjs` uses the same server and credentials.
