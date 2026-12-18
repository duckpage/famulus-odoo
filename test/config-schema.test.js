// The odoo section against the core's validation, the API key masked; the module loads on a core without the Web UI;
// the check action names what is missing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateSection, maskSecrets } = require('@duckpage/famulus');
const { MODULE } = require('../dist/index');

test('the documented section is valid; mistakes are named; the API key is masked', () => {
  const schema = MODULE.configSection.schema;
  const section = {
    url: 'http://odoo:8069', db: 'production', username: 'ai-agent', api_key: 'k', default_lang: 'en_US', agent_role: '',
    crm_stage_unknown_sender: '', stage_todo: '', stage_in_progress: '', stage_to_review: '', stage_done: '', stage_failed: '',
  };
  assert.deepEqual(validateSection(schema, section), []);
  assert.equal(validateSection(schema, { url: 1, stage: 'x' }).length, 2);
  assert.equal(maskSecrets(section, schema).api_key, '***');
  for (const legacy of ['webui', 'navItems', 'configTabs']) assert.equal(MODULE[legacy], undefined);
});

test('check without a URL says the module is off', async () => {
  await assert.rejects(MODULE.actions.check.run({}, { config: { url: '' } }), /odoo\.url is empty/);
});
