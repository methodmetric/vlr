var nodemailer = require('nodemailer');
var mg = require('nodemailer-mailgun-transport');
var ejs = require("ejs");
var log = require('log4js').getLogger("mailer");
var switches = require('./switches');

var MAILGUN_DOMAIN = 'mg.vancouverluxuryrentals.com';
var VLR_FROM = '"VLR Management" <info@vancouverluxuryrealty.com>';
var VLR_REPLY_TO = '"Vancouver Luxury Realty" <info@vancouverluxuryrealty.com>';
var TEMPLATE_DIR = __dirname + "/../views/emailTemplate/";

function mailgunTransport() {
    return nodemailer.createTransport(mg({
        auth: {
            api_key: process.env.MAILGUN_API_KEY,
            domain: MAILGUN_DOMAIN
        }
    }));
}

/**
 * Every email leaves through here. Unless ENABLE_EMAIL=true (lib/switches.js)
 * the message is logged and not sent, so staging and local instances never
 * email real people. `createTransport` and `env` are for tests.
 */
function deliver(message, createTransport, env) {
    if (!switches.emailEnabled(env)) {
        log.info('Email disabled (ENABLE_EMAIL is not "true"); not sent: ' +
            JSON.stringify({ to: message.to, subject: message.subject }));
        return false;
    }
    (createTransport || mailgunTransport)().sendMail(message, function (err, info) {
        if (err) {
            log.error('Error: ' + JSON.stringify(err));
        } else {
            log.info('Response: ' + JSON.stringify(info));
        }
    });
    return true;
}

/** Render views/emailTemplate/<template>.ejs with `locals`, then deliver it as `message`'s html. */
function renderAndSend(template, locals, message) {
    ejs.renderFile(TEMPLATE_DIR + template + ".ejs", locals, function (err, data) {
        if (err) {
            log.error(err);
        } else {
            message.html = data;
            deliver(message);
        }
    });
}

module.exports = {
    deliver: deliver,

    sendScheduleMail: function sendScheduleMail(input, type) {
        renderAndSend(input.filename, {
            name: input.fullName
        }, {
            from: VLR_FROM,
            to: input.email,
            subject: 'Vancouver Luxury Realty Thank you for your Inquiry #' + input.propertyId + ' - This is not a confirmation email',
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendListPropertyMail: function sendListPropertyMail(input, type) {
        renderAndSend(input.filename, {
            name: input.fullName
        }, {
            from: VLR_FROM,
            to: input.email,
            subject: 'Thank You for Your Inquiry - Vancouver Luxury Realty',
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendAgentMail: function sendAgentMail(input) {
        renderAndSend(input.filename, {
            message: input.message
        }, {
            from: VLR_FROM,
            to: input.agentEmail,
            subject: 'You get a new request',
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendRenewalMail: function sendRenewalMail(input) {
        renderAndSend(input.filename, {
            tenantName: input.tenantName,
            leaseEndDate: input.leaseEndDate,
            agentName: input.agentName,
            agentPhone: input.agentPhone
        }, {
            from: input.agentEmail,
            to: input.tenantEmail,
            subject: 'Renewal in 90 days',
            'h:Reply-To': input.agentEmail
        });
    },

    sendTenantEnquiriesMail: function sendTenantEnquiriesMail(input) {
        renderAndSend(input.filename, {
            propertyId: input.propertyId,
            propertyStatus: input.propertyStatus,
            tenantName: input.tenantName,
            tenantEmail: input.tenantEmail,
            tenantPhone: input.tenantPhone,
            comment: input.comment,
            agentName: input.agentName,
            numberOfPets: input.numberOfPets,
            numberOfOccupants: input.numberOfOccupants,
            creditCard: input.creditCard,
            startDate: input.startDate,
            preferredDate: input.preferredDate,
        }, {
            from: VLR_FROM,
            to: input.agentEmail,
            subject: 'You have a new viewing request - For #' + input.propertyId,
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendOwnerLeadMail: function sendOwnerLeadMail(input) {
        renderAndSend(input.filename, {
            ownerName: input.ownerName,
            ownerPhone: input.ownerPhone,
            ownerEmail: input.ownerEmail,
            condition: input.condition,
            type: input.type,
            bed: input.bed,
            bath: input.bath,
            location: input.location,
            comment: input.comment,
            agentName: input.agentName,
            leaseTerm: input.leaseTerm,
            date: input.date,
        }, {
            from: VLR_FROM,
            to: "info@vancouverluxuryrealty.com",
            subject: 'You have a new owner lead - From VLR Admin',
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendAvailableMail: function sendAvailableMail(input) {
        renderAndSend("available", {
            name: input.name,
            customerEmail: input.email,
            propertyId: input.propertyId,
            propertyName: input.propertyName,
            agentName: input.agentName,
            agentPhone: input.agentPhone,
            agentEmail: input.agentEmail,
            _id: input._id,
            propertyAddress: input.propertyAddress,
            propertyAddressEncoded: encodeURIComponent(input.propertyAddress)
        }, {
            from: VLR_FROM,
            to: input.email,
            subject: 'One of Your Favorite Property ID#' + input.propertyId + ' is Now Available!',
            'h:Reply-To': VLR_REPLY_TO
        });
    },

    sendPriceChangeMail: function sendPriceChangeMail(input) {
        renderAndSend("priceChange", {
            name: input.name,
            customerEmail: input.email,
            propertyId: input.propertyId,
            propertyName: input.propertyName,
            rent: input.rent,
            agentPhone: input.agentPhone,
            _id: input._id,
            propertyAddress: input.propertyAddress,
            propertyAddressEncoded: encodeURIComponent(input.propertyAddress)
        }, {
            from: VLR_FROM,
            to: input.email,
            subject: 'Vancouver Luxury Realty - Your favourite property ID#' + input.propertyId + ' has price updates',
            'h:Reply-To': VLR_REPLY_TO
        });
    },
};
