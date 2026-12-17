'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { certificateSpkiHash, readCertificate, resolveCertificatePath } = require('./settings');

const certificateDirectory = path.resolve(__dirname, '../../api/certs');
const nativeCertificate = path.join(certificateDirectory, 'localhost-cert.pem');
const composeCertificate = path.join(certificateDirectory, 'compose-localhost-cert.pem');

test('an explicit CA path stays authoritative and relative paths resolve from e2e', () => {
  assert.equal(resolveCertificatePath('../api/certs/custom.pem'), path.join(certificateDirectory, 'custom.pem'));
  assert.equal(resolveCertificatePath(composeCertificate), composeCertificate);
});

test('the Docker export is used only when the native certificate is absent', (t) => {
  const available = new Set([nativeCertificate, composeCertificate]);
  t.mock.method(fs, 'existsSync', (file) => available.has(file));

  assert.equal(resolveCertificatePath(''), nativeCertificate);
  available.delete(nativeCertificate);
  assert.equal(resolveCertificatePath(''), composeCertificate);
  available.clear();
  assert.equal(resolveCertificatePath(''), nativeCertificate);
});

test('missing and invalid certificate files explain how to use the API certificate', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hustlehub-cert-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const certPath = path.join(directory, 'api.pem');

  assert.throws(() => readCertificate(certPath), /certificate not found.*integration\.mjs browser/);

  fs.writeFileSync(certPath, 'This is not a certificate.');
  assert.throws(() => certificateSpkiHash(certPath), /not a valid X\.509 certificate/);
});

test('certificate read errors retain their cause', (t) => {
  const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
  t.mock.method(fs, 'readFileSync', () => { throw denied; });

  assert.throws(() => readCertificate(nativeCertificate), {
    message: /Cannot read the local API certificate.*EACCES/,
    cause: denied
  });
});
