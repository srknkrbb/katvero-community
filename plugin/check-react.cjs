// Grafana 13.4.1 supplies React. The 3D renderer bundles react-dom/client.
const assert = require('node:assert/strict');
const { dependencies } = require('./package.json');
for (const name of ['react', 'react-dom']) {
  assert.equal(dependencies[name], '19.2.8', 'Review the Grafana runtime before changing React');
  assert.equal(require(name + '/package.json').version, dependencies[name]);
}
