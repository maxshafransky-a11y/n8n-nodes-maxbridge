// Release-only TLS check. No credentials, HTTP request or scheduled job.
const assert = require('node:assert/strict');
const { X509Certificate } = require('node:crypto');
const tls = require('node:tls');
const { MAX_API_ROOT_CA: ca } = require('../../dist/nodes/Max/transport/maxRoot.js');
const { DEFAULT_MAX_BASE_URL } = require('../../dist/nodes/Max/transport/maxApiRequest.js');
const host = new URL(DEFAULT_MAX_BASE_URL).hostname;
assert.equal(host, 'platform-api2.max.ru');
const root = new X509Certificate(ca);
assert.ok(root.ca && root.verify(root.publicKey));
assert.equal(
	root.fingerprint256.replaceAll(':', ''),
	'D26D2D0231B7C39F92CC738512BA54103519E4405D68B5BD703E9788CA8ECF31',
);
assert.ok(Date.parse(root.validFrom) <= Date.now() && Date.now() < Date.parse(root.validTo));
process.exitCode = 1;
const socket = tls.connect({ host, servername: host, port: 443, ca, rejectUnauthorized: true }, () => {
	assert.ok(socket.authorized);
	console.log(
		host,
		socket.getProtocol(),
		'certificate verified. Leaf valid to',
		socket.getPeerCertificate().valid_to,
	);
	process.exitCode = 0;
	socket.end();
});
socket.setTimeout(15000, () => socket.destroy(new Error('MAX handshake timed out')));
socket.on('error', (error: Error) => {
	console.error(error.message);
	process.exitCode = 1;
});
