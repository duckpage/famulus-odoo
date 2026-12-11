# Development

```sh
npm install && npm run build
```

`@duckpage/famulus` is a peer dependency: at runtime it is always the running core. For the build it is a development
dependency from npm. To build against a core you are changing, install it from a built checkout instead:

```sh
npm install --no-save ../famulus     # the core's checkout, built with npm run build
npm run build
```

There is no `package-lock.json`: a module is a library, and the project that uses it pins the versions.

To try it, load the build from a core build with `modules:` in the config (or a project's `famulus.modules`), and
check that it starts. Changes to the Odoo client are tested end to end against a test Odoo database, never a
customer's.

| path | what it holds |
|---|---|
| `src/module.ts` | the module: connection, status, config tab, sender lookup |
| `src/api/` | the Odoo client and its facade (`res`, `crm`, `project`, `sale`, `mail`) |
| `tools/odoo.mjs` | the CLI the agent runs |
| `skills/odoo-formatting/` | the skill for the agent |

## Release

A GitHub release publishes the package: [.github/workflows/release.yml](../.github/workflows/release.yml) runs
when a release is **published**, takes the version from the tag (`v0.2.0` → `0.2.0`), builds against
`@duckpage/famulus` from npm and publishes `@duckpage/famulus-odoo` with provenance. A *pre-release* goes to the
npm tag `next`.

- To release: *Releases → Draft a new release*, a new tag `v0.2.0` on `main`, the title `v0.2.0`, *Publish release*.
  Nothing has to change on `main` first.
- Release the core first when this version needs a newer one, and wait a few minutes for npm to serve it: the build
  installs the core from npm.
- One-time setup: the secret `NPM_TOKEN`, an npm token that can publish to the `@famulus` scope (see the core's
  [release guide](https://github.com/duckpage/famulus/blob/main/docs/release.md)).
