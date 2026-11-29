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

change("apps/server/src/database/schemas/album.ts",'  album_type: string;', '  metadataEnrichment?: {status: string; source: string; mbid?: string; checkedAt?: Date; attempts?: number; nextAttempt?: Date};\n  album_type: string;');
change("apps/server/src/database/schemas/album.ts",'    album_type: String,','    metadataEnrichment: {type: new Schema({status:String,source:String,mbid:String,checkedAt:Date,attempts:Number,nextAttempt:Date},{_id:false}),default:undefined},\n    album_type: String,');
change("apps/server/src/bin/www.ts",'import { dbLoop } from "../spotify/looper";','import { dbLoop } from "../spotify/looper";\nimport { metadataLoop } from "../spotify/metadataEnrichment";');
change("apps/server/src/bin/www.ts",'      dbLoop().catch(logger.error);','      dbLoop().catch(logger.error);\n      metadataLoop().catch(logger.error);');
// Existing provisional track IDs can be upgraded when Spotify observes the same exact ID.
change("apps/server/src/spotify/dbTools.ts",'import { TrackModel, AlbumModel, ArtistModel }','import { TrackModel, AlbumModel, ArtistModel, InfosModel }');
change("apps/server/src/spotify/dbTools.ts",'const storedIds = new Set(storedTracks.map((track) => track.id));','const storedIds = new Set(storedTracks.filter(track => !track.album.startsWith("history:album:") && !track.artists.some(id=>id.startsWith("history:artist:"))).map((track) => track.id));');
change("apps/server/src/spotify/dbTools.ts",'  await addTrackIdsToUser(userId, infos);',`  // Exact Spotify track identity is authoritative. Do not merge name-based identities.
  for(const track of tracks) {
    if(track.album.startsWith("history:") || !track.artists[0] || track.artists.some(id=>id.startsWith("history:"))) continue;
    const provisional=await TrackModel.findOne({id:track.id,$or:[{album:/^history:album:/},{artists:/^history:artist:/}]});
    if(!provisional) continue;
    const canonicalAlbum=await AlbumModel.exists({id:track.album});
    const canonicalArtists=await ArtistModel.countDocuments({id:{$in:[...new Set(track.artists)]}});
    if(!canonicalAlbum || canonicalArtists!==new Set(track.artists).size) continue;
    await InfosModel.updateMany({id:track.id},{$set:{albumId:track.album,primaryArtistId:track.artists[0],artistIds:track.artists}});
    // Upgrade the track last, so a crash can retry the history rewrite.
    await TrackModel.updateOne({id:track.id},{$set:track});
  }
  await addTrackIdsToUser(userId, infos);`);
