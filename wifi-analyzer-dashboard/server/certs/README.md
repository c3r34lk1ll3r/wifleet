# Certificate store (not committed)

This directory is the dashboard's TLS/EAP certificate store. Each sub-directory
is one named certificate set (`ca.pem`, `server.pem`, `server.key`,
`dh_param.pem`, `eap_users`).

**Nothing in here is committed to git** — the contents are ignored (see the
repo `.gitignore`). This is deliberate:

- Private keys (`*.key`) must never live in version control.
- Cert sets are **generated at runtime**, either via the dashboard UI
  (Rogue AP → Setup → *Generate certificates*, which calls
  `POST /api/certs/generate` and runs `openssl` locally) or by uploading your
  own set.

The EAP cert sets are only used by the **Karma rogue-AP** feature, which ships
as a separate project (see the root `README.md`). If you only run monitoring /
detection / non-Karma attacks, you do not need any certificates here.

To create the default set locally, start the dashboard and use the Generate
button, or run `openssl` by hand to produce an unencrypted (`-nodes`) CA +
server chain plus `dh_param.pem`.
