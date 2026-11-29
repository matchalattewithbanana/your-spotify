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

change("apps/server/src/tools/importers/importer.ts","import { Types } from \"mongoose\";","import { Types } from \"mongoose\";\nimport { ImporterStateModel } from \"../../database/Models\";\nimport { fixRunningImportsAtStart } from \"../../database/queries/importer\";\nimport { isDurableHistory, persistHistoryUploads, removeHistoryFiles } from \"./durableHistory\";");
change("apps/server/src/tools/importers/importer.ts","  await setImporterStateStatus(existingStateId, \"failure-removed\");\n","");
change("apps/server/src/tools/importers/importer.ts","getUserFromField(\"_id\", importState._id, false)","getUserFromField(\"_id\", importState.user, false)");
change("apps/server/src/tools/importers/importer.ts","    await instance.cleanup(importState.metadata);\n  } catch {\n    // nothing\n  }","    await instance.cleanup(importState.metadata);\n    await setImporterStateStatus(existingStateId, \"failure-removed\");\n  } catch(error) { logger.warn(\"Unable to clean import\", error); throw error; }");
change("apps/server/src/tools/importers/importer.ts","  const user = await getUserFromField(\"_id\", new Types.ObjectId(userId), true);","  let notified=false;\n  const callback=initDone;\n  initDone=(success)=>{if(!notified){notified=true;callback(success);}};\n  const user = await getUserFromField(\"_id\", new Types.ObjectId(userId), true);");
change("apps/server/src/tools/importers/importer.ts","    const initedMetadata = await instance.init(existingState, requiredInitData);","    if(!existingStateId && name===\"full-privacy\") requiredInitData=await persistHistoryUploads(requiredInitData,userId) as ImporterStateFromType<T>[\"metadata\"];\n    const initedMetadata = await instance.init(existingState, requiredInitData);");
change("apps/server/src/tools/importers/importer.ts","      if (existingState) {\n        await cleanupImport(existingState._id.toString());\n      }\n      return initDone(false);","      if(existingState) await setImporterStateStatus(existingState._id.toString(),\"failure\");\n      else if(name===\"full-privacy\") await removeHistoryFiles(requiredInitData,userId);\n      return initDone(false);");
change("apps/server/src/tools/importers/importer.ts","    await instance.cleanup(requiredInitData);\n    await setImporterStateStatus(existingState._id.toString(), \"success\");","    await setImporterStateStatus(existingState._id.toString(), \"success\");\n    await instance.cleanup(requiredInitData).catch(error=>logger.warn(\"Import succeeded; upload cleanup deferred\",error));");
change("apps/server/src/tools/importers/importer.ts","  } catch (e) {\n    if (existingState) {","  } catch (e) {\n    initDone(false);\n    if(!existingState && !existingStateId && name===\"full-privacy\") await removeHistoryFiles(requiredInitData,userId).catch(logger.error);\n    if (existingState) {");
change("apps/server/src/tools/importers/importer.ts","export async function runImporter<T extends ImporterStateType>(","export async function recoverInterruptedImports(){\n  const interrupted=await ImporterStateModel.find({type:\"full-privacy\",status:\"progress\"}).lean();\n  await fixRunningImportsAtStart();\n  const completed=await ImporterStateModel.find({type:\"full-privacy\",status:\"success\"}).lean();\n  for(const state of completed){\n    if(Array.isArray(state.metadata)) await removeHistoryFiles(state.metadata.filter(isDurableHistory),state.user.toString()).catch(logger.error);\n  }\n  for(const state of interrupted){\n    if(Array.isArray(state.metadata) && state.metadata.length && state.metadata.every(isDurableHistory)){\n      runImporter(state._id.toString(),\"full-privacy\",state.user.toString(),state.metadata,ok=>logger.info(\"Interrupted import recovery: \"+(ok?\"started\":\"not started\"))).catch(logger.error);\n    }\n  }\n}\n\nexport async function runImporter<T extends ImporterStateType>(");
change("apps/server/src/bin/www.ts","import { fixRunningImportsAtStart } from \"../database/queries/importer\";","import { recoverInterruptedImports } from \"../tools/importers/importer\";");
change("apps/server/src/bin/www.ts","      fixRunningImportsAtStart().catch(logger.error);","      await recoverInterruptedImports();");
change("apps/server/src/bin/www.ts","      dbLoop().catch(logger.error);","      if(process.env.TRACKING_ENABLED!==\"0\") dbLoop().catch(logger.error);");
change("apps/server/src/database/schemas/info.ts","InfosSchema.virtual(\"track\", {","InfosSchema.index({owner:1,id:1,played_at:1});\nInfosSchema.index({owner:1,played_at:1});\nInfosSchema.virtual(\"track\", {");
change("apps/server/src/database/schemas/globalPreference.ts","  allowRegistrations: boolean;","  spotifyRetryAt?: Date;\n  allowRegistrations: boolean;");
change("apps/server/src/database/schemas/globalPreference.ts","  allowRegistrations: { type: Boolean, default: true },","  spotifyRetryAt: {type: Date, default: undefined},\n  allowRegistrations: { type: Boolean, default: true },");
change("apps/server/src/tools/apis/queueHttpClient.ts","  public readonly body: string;","  public readonly body: string;\n  public readonly retryAt?: number;");
change("apps/server/src/tools/apis/queueHttpClient.ts","constructor(options: { status: number; statusText: string; body: string })","constructor(options: { status: number; statusText: string; body: string; retryAt?: number })");
change("apps/server/src/tools/apis/queueHttpClient.ts","    this.body = options.body;","    this.body = options.body;\n    this.retryAt=options.retryAt;");
change("apps/server/src/tools/apis/queueHttpClient.ts","body: `Retry after ${Math.ceil(remaining / 1000)} seconds`","body: `Retry after ${Math.ceil(remaining / 1000)} seconds`, retryAt:this.queueState.retryAfterUntil");
change("apps/server/src/tools/apis/queueHttpClient.ts","body: \"Upstream request failed\"});","body: \"Upstream request failed\",retryAt:response.status===429?this.queueState.retryAfterUntil:undefined});");
change("apps/server/src/spotify/looper.ts","import { Infos } from \"../database/schemas/info\";","import { Infos } from \"../database/schemas/info\";\nimport { GlobalPreferencesModel } from \"../database/Models\";");
change("apps/server/src/spotify/looper.ts","import { retryPromise, wait } from \"../tools/misc\";","import { wait } from \"../tools/misc\";");
change("apps/server/src/spotify/looper.ts","const RETRY = 10;\n","");
change("apps/server/src/spotify/looper.ts","    const response = await retryPromise(\n      () => spotifyApi.raw(nextUrl),\n      RETRY,\n      30,\n    );","    const response=await spotifyApi.raw(nextUrl);");
change("apps/server/src/spotify/looper.ts","      const nbUsers = await getUserCount();","      const prefs=await GlobalPreferencesModel.findOne().select(\"spotifyRetryAt\").lean();\n      const retryAt=Math.max(prefs?.spotifyRetryAt?.getTime()??0,Date.parse(process.env.SPOTIFY_API_PAUSE_UNTIL??\"\")||0);\n      if(retryAt>Date.now()) {await wait(Math.min(900000,retryAt-Date.now()));continue;}\n      const nbUsers = await getUserCount();");
change("apps/server/src/spotify/looper.ts","              logger.info(\"Response of failed request\", error.message);\n              continue;","              logger.info(\"Response of failed request\", error.message);\n              if(error.status===429){\n                const until=new Date(error.retryAt??Date.now()+60000);\n                await GlobalPreferencesModel.updateOne({},{$max:{spotifyRetryAt:until}});\n                logger.warn(\"Spotify tracking paused until \"+until.toISOString());\n                break;\n              }\n              continue;");
change("apps/server/src/routes/oauth.ts","  console.log(\"WYTFUDGZJDGHZAKJHDKJZHZDKJHAZJKDHZAJKDHJKAHZ\");\n","");
change("apps/server/src/routes/oauth.ts","    let user = await getUserFromField(\"spotifyId\", spotifyMe.id, false);","    if(process.env.SPOTIFY_ALLOWED_USER_ID && spotifyMe.id!==process.env.SPOTIFY_ALLOWED_USER_ID) return res.redirect(get(\"CLIENT_ENDPOINT\")+\"/registrations-disabled\");\n    let user = await getUserFromField(\"spotifyId\", spotifyMe.id, false);");
change("apps/server/src/bin/www.ts","import { recoverInterruptedImports } from \"../tools/importers/importer\";","import { recoverInterruptedImports } from \"../tools/importers/importer\";\nimport { historySmokeTest } from \"../tools/historySmokeTest\";");
change("apps/server/src/bin/www.ts","      server.listen(port);","      await historySmokeTest();\n      server.listen(port);");
change("apps/server/src/tools/oauth/Provider.ts","import { QueuedHttpClient } from \"../apis/queueHttpClient\";","import { QueuedHttpClient, QueuedHttpClientFactory } from \"../apis/queueHttpClient\";");
change("apps/server/src/tools/oauth/Provider.ts","  private readonly client = spotifyHttpClientFactory.createClient({});","  // OAuth token exchange has its own origin and respects its own Retry-After.\n  private readonly client = new QueuedHttpClientFactory({baseURL:\"https://accounts.spotify.com\",headers:{}}).createClient({});");