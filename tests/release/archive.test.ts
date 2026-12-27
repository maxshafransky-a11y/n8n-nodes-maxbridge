const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('only an unchanged, complete npm archive can reach the stage job', (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxbridge-pack-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const pkg = require('../../package.json');
	const filename = pkg.name + '-' + pkg.version + '.tgz';
	const files = ['package.json', 'README.md', 'LICENSE', 'LICENSE.md', ...pkg.n8n.nodes, ...pkg.n8n.credentials, 'dist/icons/max.svg'];
	const put = (name: string, value: string) => {
		const file = path.join(dir, name);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, value);
	};
	for (const name of files) {
		const value = name === 'package.json' ? JSON.stringify(pkg) : name;
		put(name, value);
		put('package/' + name, value);
	}
	const run = () => spawnSync(process.execPath, [path.resolve('tests/release/verify-archive.ts'), 'pack.json'], { cwd: dir, encoding: 'utf8' });
	const pack = (entries: string[]) => {
		execFileSync('tar', ['-czf', filename, ...entries.map(name => 'package/' + name)], { cwd: dir });
		const data = fs.readFileSync(path.join(dir, filename));
		const integrity = 'sha512-' + createHash('sha512').update(data).digest('base64');
		put('pack.json', JSON.stringify([{ name: pkg.name, version: pkg.version, filename, integrity }]));
		return data;
	};
	const output = path.join(dir, 'release.tgz');
	const original = pack(files);
	const success = run();
	assert.equal(success.status, 0, success.stderr);
	assert.deepEqual(fs.readFileSync(output), original);
	fs.unlinkSync(output);
	fs.appendFileSync(path.join(dir, filename), 'changed');
	assert.notEqual(run().status, 0, 'changed bytes');
	assert.ok(!fs.existsSync(output));
	put('package/unexpected.txt', 'extra');
	for (const entries of [files.slice(0, -1), [...files, 'unexpected.txt'], [...files, files[0]]]) {
		pack(entries);
		assert.notEqual(run().status, 0, 'wrong file list');
		assert.ok(!fs.existsSync(output));
	}
	put('package/README.md', 'README.mdL');
	put('package/LICENSE', 'ICENSE');
	pack(files);
	assert.notEqual(run().status, 0, 'changed file boundaries with identical concatenation');
	assert.ok(!fs.existsSync(output));
	put('package/README.md', 'README.md');
	put('package/LICENSE', 'LICENSE');
	put('package/' + pkg.n8n.nodes[0], 'mismatched build');
	pack(files);
	assert.notEqual(run().status, 0, 'wrong content with valid checksum');
	assert.ok(!fs.existsSync(output));
});
