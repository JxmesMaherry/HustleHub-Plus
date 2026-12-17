'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const e2eDirectory = path.resolve(__dirname, '..');
const nativeCertificate = path.resolve(e2eDirectory, '../api/certs/localhost-cert.pem');
const composeCertificate = path.resolve(e2eDirectory, '../api/certs/compose-localhost-cert.pem');

function localOrigin(value, protocols, name) {
  const url = new URL(value);

  // The suite creates accounts and bookings, so it must never target a remote system.
  if (!protocols.includes(url.protocol) || !LOCAL_HOSTS.has(url.hostname) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(`${name} must be a local origin without a path, for example ${protocols[0]}//localhost`);
  }

  return url.origin;
}

function resolveCertificatePath(override = process.env.E2E_CA_CERT) {
  if (override) return path.resolve(e2eDirectory, override);
  if (!fs.existsSync(nativeCertificate) && fs.existsSync(composeCertificate)) return composeCertificate;
  return nativeCertificate;
}

const settings = Object.freeze({
  webUrl: localOrigin(process.env.E2E_BASE_URL || 'http://localhost:5173', ['http:', 'https:'], 'E2E_BASE_URL'),
  apiUrl: localOrigin(process.env.E2E_API_URL || 'https://localhost:4000', ['https:'], 'E2E_API_URL'),
  caCertPath: resolveCertificatePath()
});

function readCertificate(certPath) {
  try {
    return fs.readFileSync(certPath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`Cannot read the local API certificate at ${certPath} (${error.code}).`, { cause: error });
    }
    throw new Error(
      `Local API certificate not found at ${certPath}. ` +
      'Run "node scripts/ci/integration.mjs browser" for an isolated Docker run, or set E2E_CA_CERT ' +
      'to the public certificate used by your running HTTPS API. See docs/testing/e2e-playwright.md.',
      { cause: error }
    );
  }
}

// Base64 SHA-256 of the certificate's SubjectPublicKeyInfo, as Chromium expects.
function certificateSpkiHash(certPath) {
  const pem = readCertificate(certPath);
  let certificate;
  try {
    certificate = new crypto.X509Certificate(pem);
  } catch (error) {
    throw new Error(`The file at ${certPath} is not a valid X.509 certificate. Use the API's public certificate.`, {
      cause: error
    });
  }
  const spki = certificate.publicKey.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(spki).digest('base64');
}

module.exports = { settings, resolveCertificatePath, readCertificate, certificateSpkiHash };
