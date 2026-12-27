const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync, readdirSync, writeFileSync } = require('node:fs');

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(pkg.name, 'n8n-nodes-maxbridge');
assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
assert.equal(report.length, 1, 'Expected one npm pack result');
const filename = `${pkg.name}-${pkg.version}.tgz`;
const entry = report[0];
assert.equal(entry.name, pkg.name);
assert.equal(entry.version, pkg.version);
assert.equal(entry.filename, filename);
const data = readFileSync(filename);
assert.equal('sha512-' + createHash('sha512').update(data).digest('base64'), entry.integrity);

// Compare the tarball with the tested build without unpacking files to disk.
function tar(option: string, ...names: string[]) {
	return execFileSync('tar', [option, '-', ...names], { input: data, maxBuffer: 8 * 1024 * 1024 });
}
const names = tar('-tzf').toString().trimEnd().split(/\r?\n/);
const types = tar('-tvzf').toString().trimEnd().split(/\r?\n/);
assert.equal(types.length, names.length);
assert.ok(types.every(line => line.startsWith('-')), 'Only regular files are allowed');
const expected = ['LICENSE', 'LICENSE.md', 'README.md', 'package.json'];
const paths = ['dist/nodes', 'dist/credentials', 'dist/icons'];
assert.deepEqual([...pkg.files].sort(), [...paths].sort());
for (const file of paths.flatMap(dir => readdirSync(dir, { recursive: true, withFileTypes: true }))) {
	if (file.isDirectory()) continue;
	const name = (file.parentPath + '/' + file.name).replaceAll('\\', '/');
	assert.ok(file.isFile() && /^dist\/(?:nodes|credentials|icons)\/[\w./-]+\.(?:js|js\.map|d\.ts|svg)$/.test(name),
		`Unexpected build output: ${name}`);
	expected.push(name);
}
for (const name of [...pkg.n8n.nodes, ...pkg.n8n.credentials]) assert.ok(expected.includes(name));
assert.deepEqual([...names].sort(), expected.map(name => 'package/' + name).sort(), 'Unexpected package contents');
for (const path of names) {
	const name = path.slice('package/'.length);
	assert.ok(tar('-xOzf', path).equals(readFileSync(name)), `Content mismatch: ${name}`);
}
writeFileSync('release.tgz', data, { flag: 'wx' });
process.stdout.write(`Verified ${names.length} files. SHA-256 ${createHash('sha256').update(data).digest('hex')}\n`);
