// What the system draws and nobody reaches in a browser.
module.exports = new Proxy(
  {},
  { get: (_, name) => (name === "__esModule" ? true : () => null) },
);
