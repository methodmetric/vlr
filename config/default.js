module.exports = {
  port: 3000,
  session: {
    secret: process.env.SESSION_SECRET,
    key: 'VLR',
    maxAge: 99999999999
  },
  mongodb: 'mongodb://localhost:27017/VLR',
  // Locally this is the LIVE bucket unless S3_BUCKET says otherwise: keep
  // placeholder AWS keys in .env (see CLAUDE.md).
  bucket: process.env.S3_BUCKET || 'vancouverluxuryrental.com',
  // Canonical hostname redirect. Only hosts listed in redirectHosts are
  // redirected, so localhost (the deploy health check) and
  // dev.vancouverluxuryrentals.com are never affected.
  canonicalHost: null,
  redirectHosts: []
};
