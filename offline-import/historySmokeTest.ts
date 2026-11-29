import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createUser } from "../database";
import { AlbumModel, ArtistModel, InfosModel, ImporterStateModel, TrackModel, UserModel } from "../database/Models";
import { createImporterState } from "../database/queries/importer";
import { FullPrivacyImporter } from "./importers/full_privacy";
import { persistHistoryUploads, removeHistoryFiles } from "./importers/durableHistory";
import { logger } from "./logger";
function assert(ok:unknown,message:string){if(!ok)throw new Error("Offline history smoke test: "+message);}
export async function historySmokeTest(){
  if(process.env.HISTORY_SMOKE_TEST!=="1")return;
  if(!process.env.MONGO_ENDPOINT?.includes("/yourspotify_preview?"))throw new Error("Smoke test requires isolated preview database");
  const suffix=randomUUID().replace(/-/g,""), name="__history_smoke_"+suffix, trackId=suffix.slice(0,22);
  const user=await createUser(name,name,false);
  const owner=user._id.toString();
  let refs:string[]=[];
  const filename="/tmp/imports/"+name+".json";
  const rows=[
    {ts:"2024-01-01T00:00:00Z",ms_played:9000,spotify_track_uri:"spotify:track:"+trackId,master_metadata_track_name:name,master_metadata_album_artist_name:name,master_metadata_album_album_name:name,ip_addr:"private-test-value"},
    {ts:"2024-01-01T00:01:00Z",ms_played:45000,spotify_track_uri:"spotify:track:"+trackId,master_metadata_track_name:name,master_metadata_album_artist_name:name,master_metadata_album_album_name:name},
    {ts:"2024-01-01T00:02:00Z",ms_played:0,spotify_track_uri:"spotify:track:"+trackId,master_metadata_track_name:name,master_metadata_album_artist_name:name,master_metadata_album_album_name:name}
  ];
  try{
    await mkdir("/tmp/imports",{recursive:true});
    await writeFile(filename,JSON.stringify(rows));
    refs=await persistHistoryUploads([filename],owner);
    const state=await createImporterState(owner,{type:"full-privacy",status:"progress",total:3,current:0,metadata:refs});
    const importer=new FullPrivacyImporter(user);
    assert((await importer.init(null,refs))?.total===3,"durable input count");
    assert(await importer.run(state._id.toString()),"first ingest");
    const persisted=await ImporterStateModel.findById(state._id).lean();
    assert(persisted?.current===3,"checkpoint");
    const again=new FullPrivacyImporter(user);
    await again.init(null,refs);
    await again.run(state._id.toString());
    const saved=await InfosModel.find({owner:user._id}).lean();
    assert(saved.length===2 && saved.reduce((sum,row)=>sum+row.durationMs,0)===54000,"exact deduplication and actual duration");
    assert(await TrackModel.exists({id:trackId}),"track metadata");
    assert(await AlbumModel.exists({name}),"album metadata");
    assert(await ArtistModel.exists({name}),"artist metadata");
    const storedUser=await UserModel.findById(user._id).select('+tracks').lean();
    assert(storedUser?.tracks?.length===2,"user reference deduplication");
    await again.cleanup(refs);
    refs=[];
    logger.info("HISTORY_SMOKE_TEST PASSED: durable upload, offline ingestion, actual duration, zero-duration skip, replay, checkpoint, metadata and user links");
  }finally{
    await removeHistoryFiles([...refs,filename],owner);
    await InfosModel.deleteMany({owner:user._id});
    await ImporterStateModel.deleteMany({user:user._id});
    await TrackModel.deleteMany({id:trackId});
    await AlbumModel.deleteMany({name});
    await ArtistModel.deleteMany({name});
    await UserModel.deleteOne({_id:user._id});
  }
}
