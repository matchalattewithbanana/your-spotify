import fs from "node:fs";
import path from "node:path";
const root=process.argv[2];
function change(file,from,to){
 const target=path.join(root,file), source=fs.readFileSync(target,"utf8");
 if(!source.includes(from)) throw new Error("Expected source not found: "+file);
 fs.writeFileSync(target,source.replace(from,to));
}
// Extended history doesn't need a live Spotify token.
change("apps/server/src/tools/importers/importer.ts",'if (!user.accessToken || !user.refreshToken) {','if (name !== "full-privacy" && (!user.accessToken || !user.refreshToken)) {');
// Unknown album years must not produce aggregation errors or distort averages.
change("apps/server/src/database/queries/stats.ts",'    { $unwind: "$album" },\n    {\n      $group: {\n        _id: getGroupingByTimeSplit(timeSplit, "_id"),\n        totalYear:', '    { $unwind: "$album" },\n    { $match: { "album.release_date": { $regex: /^[0-9]{4}(-|$)/ } } },\n    {\n      $group: {\n        _id: getGroupingByTimeSplit(timeSplit, "_id"),\n        totalYear:');
