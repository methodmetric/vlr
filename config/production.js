module.exports = {
  port: 80,
  session: {
    secret: process.env.SESSION_SECRET,
    key: 'VLR',
    maxAge: 99999999999
  },
  mongodb: 'mongodb://localhost:27017/VLR',
  // No fallback: staging also runs as production, and must never default to the
  // live bucket. server.js refuses to start without it.
  bucket: process.env.S3_BUCKET,
  // Canonical hostname redirect. Only hosts listed in redirectHosts are
  // redirected, so localhost (the deploy health check) and
  // dev.vancouverluxuryrentals.com are never affected.
  canonicalHost: 'www.vancouverluxuryrentals.com',
  redirectHosts: ['vancouverluxuryrentals.com']
};
