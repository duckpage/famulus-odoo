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

The module stays off while `odoo.url` is empty. The agent's sessions and `tools/odoo.mjs` get the credentials as
`ODOO_URL`, `ODOO_DB`, `ODOO_USERNAME`, `ODOO_API_KEY` and the stages as `ODOO_STAGE_*`.

## Network

The module opens one connection, only while `odoo.url` is set: to that Odoo server, through Odoo's external API
(`/jsonrpc`). The agent's `tools/odoo.mjs` uses the same server and credentials.
