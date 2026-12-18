# @duckpage/famulus-odoo

Odoo for [Famulus](https://github.com/duckpage/famulus) agents, through Odoo's standard external API: Community
and Enterprise, older versions included, nothing to install in Odoo. The agent works as an Odoo user.

## Install

In a Famulus project:

```sh
npx famulus add @duckpage/famulus-odoo
```

Then fill the `odoo:` section of the config (or edit it from the CLI or the app) and restart:

```yaml
odoo:
  url: "http://odoo:8069"
  db: "production"
  username: "ai-agent"
  api_key: ""              # better: ODOO_API_KEY
```

## Documentation

| | |
|---|---|
| [Usage](docs/usage.md) | the module, the `odoo.mjs` tool, the skill, the API for other modules |
| [Configuration](docs/configuration.md) | every key and the agent's environment |
| [Development](docs/development.md) | build, try it from a core build, the source files |

Odoo is a trademark of Odoo S.A.; this module is not affiliated with or endorsed by Odoo S.A.

## License

Apache-2.0 ([LICENSE](LICENSE)).
