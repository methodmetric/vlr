/**
 * Environment switches for side effects that must run only in production.
 *
 * Each one is off unless its variable is exactly "true", so a missing or
 * mistyped value fails safe: a staging or local instance never emails real
 * people or edits property status. Production sets both in /etc/vlr/env, and
 * deploy.sh refuses to deploy while either is missing.
 *
 *   ENABLE_EMAIL      send email through Mailgun (lib/mailer.js); when off,
 *                     each message is logged instead of sent
 *   ENABLE_DAILY_JOB  run the 00:10 job (server.js) that updates property
 *                     status and emails tenants
 */

function isOn(name, env) {
    return (env || process.env)[name] === 'true';
}

module.exports = {
    emailEnabled: function (env) { return isOn('ENABLE_EMAIL', env); },
    dailyJobEnabled: function (env) { return isOn('ENABLE_DAILY_JOB', env); },
    isOn: isOn
};
