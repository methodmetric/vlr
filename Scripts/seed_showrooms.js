/**
 * Create the showroom documents the site expects, so an empty or freshly
 * restored database does not crash workers.
 *
 * The homepage, search and property-management pages read the
 * featuredProperties, recentlyRentedProperties and bannerProperties showroom
 * lists and crash a worker when a list is missing (VLR-20). This creates each
 * missing one with an empty list. Existing documents are never changed, so it
 * is safe to re-run, including against a copy of production data.
 *
 *     node Scripts/seed_showrooms.js --dry-run   # report only
 *     node Scripts/seed_showrooms.js             # create the missing ones
 *
 * Uses MONGO_URL, or config.mongodb (mongodb://localhost:27017/VLR).
 */

var path = require('path');
var mongoose = require('../lib/mongooseCompat');
var config = require('config-lite')(path.join(__dirname, '..'));
var ShowRoomModel = require('../models/showRoom');

var CATEGORIES = ['featuredProperties', 'recentlyRentedProperties', 'bannerProperties'];

async function main() {
    var dryRun = process.argv.indexOf('--dry-run') !== -1;
    var url = process.env.MONGO_URL || config.mongodb;
    await mongoose.connect(url);
    try {
        for (var i = 0; i < CATEGORIES.length; i++) {
            var category = CATEGORIES[i];
            var existing = await ShowRoomModel.findOne({ category: category }).exec();
            if (existing) {
                console.log('exists   ' + category + ' (' + (existing.value || []).length + ' entries)');
            } else if (dryRun) {
                console.log('missing  ' + category + ' (dry run, not created)');
            } else {
                await ShowRoomModel.updateOne(
                    { category: category },
                    { $setOnInsert: { category: category, value: [] } },
                    { upsert: true }
                ).exec();
                console.log('created  ' + category);
            }
        }
    } finally {
        await mongoose.connection.close();
    }
}

main().catch(function (err) {
    console.error(err.message);
    process.exit(1);
});
