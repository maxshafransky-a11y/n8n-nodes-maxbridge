const assert = require('node:assert/strict');
const file = require('node:fs').readFileSync;
const pkg = require('../../package.json');
assert.equal(pkg.packageManager, 'pnpm@11.25.0');
assert.equal(require('node:fs').existsSync('package-lock.json'), false);
assert.match(file('pnpm-lock.yaml', 'utf8'), /^lockfileVersion:/);
assert.match(file('pnpm-workspace.yaml', 'utf8'), /^minimumReleaseAge: 2880$/m);
assert.equal(pkg.scripts.prepublishOnly, undefined);
assert.match(pkg.engines.node, /<27$/);
assert.match(pkg.repository.url, /\/n8n-nodes-maxbridge\.git$/);
assert.ok(pkg.author.name && pkg.author.email);
assert.equal(pkg.overrides, undefined);
assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
assert.ok(!pkg.files.includes('dist'));
// Pin the upstream copyright and complete MIT terms, including the attribution.
for (const name of ['LICENSE', 'LICENSE.md']) {
  const text = file(name, 'utf8').replaceAll('\r', '');
  const notice = text.slice(text.indexOf('Copyright 2026'));
  assert.equal(require('node:crypto').createHash('sha256').update(notice).digest('hex'),
    'f1c8a53d2cce89956578abe8fa61e3683d155e0a81e36913818b58b47d52c547');
}
const release = file('.github/workflows/release.yml', 'utf8').replaceAll('\r', '');
const ci = file('.github/workflows/ci.yml', 'utf8').replaceAll('\r', '');
assert.match(release, /workflow_dispatch:/);
assert.doesNotMatch(release, /\n  push:|npm publish |npm stage approve|NODE_AUTH_TOKEN|registry-url:/);
assert.match(release, /refs\/tags\//);
assert.match(release, /git rev-parse HEAD/);
assert.match(release, /npm pack --ignore-scripts --json > pack\.json/);
assert.match(release, /node tests\/release\/verify-archive\.ts pack\.json/);
assert.match(release, /npm stage publish \.\/release\.tgz --ignore-scripts --provenance --access public --tag "\$DIST_TAG" --registry=https:\/\/registry\.npmjs\.org/);
assert.match(release, /sha256sum -c/);
assert.match(release, /npm stage publish --help/);
assert.match(release, /environment: npm/);
assert.match(release, /id-token: write/);
assert.match(release, /GITHUB_STEP_SUMMARY/);
assert.equal(pkg.scripts['test:tls'], 'node tests/release/max-tls.ts');
for (const workflow of [ci, release]) {
  assert.match(workflow, /node-version: 24\.24\.0/);
  assert.match(workflow, /pnpm install --frozen-lockfile --ignore-scripts/);
  for (const command of ['lint', 'typecheck', 'test', 'scan', 'scan:local']) assert.ok(workflow.includes(`pnpm run ${command}`));
  assert.doesNotMatch(workflow, /npm ci|package-lock\.json/);
  assert.match(workflow, /persist-credentials: false/);
  for (const action of workflow.matchAll(/uses: ([^@\s]+)@([^\s]+)/g)) assert.match(action[2], /^[a-f0-9]{40}$/);
}
assert.ok(release.indexOf('pnpm run test:tls') > release.indexOf('pnpm run test\n'));
assert.ok(release.indexOf('pnpm run scan:local') < release.indexOf('npm stage publish ./release.tgz'));

const stage = release.slice(release.indexOf('\n  stage:'));
const compatibility = release.slice(release.indexOf('\n  compatibility:'), release.indexOf('\n  stage:'));
assert.ok(compatibility.includes('needs: prepare'));
assert.ok(compatibility.includes('uses: ./.github/workflows/ci.yml'));
assert.ok(compatibility.includes('release_sha256: ${{ needs.prepare.outputs.sha256 }}'));
assert.doesNotMatch(compatibility, /id-token:|secrets:|environment:/);
assert.ok(stage.includes('needs: [prepare, compatibility]'));
assert.ok(stage.includes("needs.prepare.outputs.ready == 'true'"));
assert.ok(ci.includes("n8n: ['2.48.5', '3.6.6']"));
assert.ok(ci.includes('workflow_call:'));
assert.ok(ci.includes('name: release-archive'));
assert.ok(ci.includes('EXPECTED_SHA256: ${{ inputs.release_sha256 }}'));
assert.ok(ci.includes('release.tgz | sha256sum -c -'));
assert.ok(ci.indexOf('release.tgz | sha256sum -c -') < ci.indexOf('docker run --rm --network none'));
assert.doesNotMatch(ci, /id-token:|npm stage publish/);
const preflight = release.slice(release.indexOf('name: Validate dispatch and tag before checkout'), release.indexOf('name: Checkout exact commit'));
assert.match(preflight, /maxshafransky-a11y\/n8n-nodes-maxbridge/);
assert.match(preflight, /\[0-9a-f\]\{40\}/);
assert.match(preflight, /refs\/tags\/\*/);
assert.match(preflight, /DIST_TAG=rc/);
assert.match(preflight, /DIST_TAG=latest/);
assert.match(release, /git rev-parse "\$\{EXPECTED_REF\}\^\{commit\}"/);
assert.match(release, /CONFIRM_VERSION.*EXPECTED_VERSION.*CONFIRM_COMMIT.*EXPECTED_COMMIT.*CONFIRM_SHA256.*SHA256/);
assert.ok(release.indexOf('name: Validate dispatch and tag before checkout') < release.indexOf('uses: actions/checkout'));
assert.ok(release.indexOf('node tests/release/verify-archive.ts pack.json') < release.indexOf('uses: actions/upload-artifact'));
assert.doesNotMatch(stage, /checkout|pnpm|install|secrets\.|contents:|npm stage approve/);
assert.ok(stage.indexOf('sha256sum -c') < stage.indexOf('npm stage publish ./release.tgz'));
console.log('release checks passed');
