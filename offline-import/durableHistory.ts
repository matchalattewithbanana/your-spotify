import mongoose, { Types } from "mongoose";
import { readFile, unlink } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";

export const historySchema=z.array(z.object({
  ts:z.string(),ms_played:z.number(),
  spotify_track_uri:z.string().nullable(),
  master_metadata_track_name:z.string().nullable(),
  master_metadata_album_artist_name:z.string().nullable(),
  master_metadata_album_album_name:z.string().nullable().optional(),
}));
export type HistoryEntry=z.infer<typeof historySchema>[number];
const prefix="gridfs:";
export const isDurableHistory=(ref:string)=>/^gridfs:[a-f0-9]{24}$/i.test(ref);
function bucket(){
  if(!mongoose.connection.db) throw new Error("Database not connected");
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db,{bucketName:"historyUploads"});
}
function objectId(ref:string){if(!isDurableHistory(ref)) throw new Error("Invalid durable history reference");return new Types.ObjectId(ref.slice(prefix.length));}
async function fileInfo(ref:string,owner:string){
  const file=await bucket().find({_id:objectId(ref),"metadata.owner":owner}).next();
  if(!file || !Number.isSafeInteger(file.metadata?.count) || file.metadata!.count<0) throw new Error("History upload not found");
  return file;
}
export async function historyCount(ref:string,owner:string){
  return isDurableHistory(ref)?(await fileInfo(ref,owner)).metadata!.count as number:(await readHistoryFile(ref,owner)).length;
}
export async function readHistoryFile(ref:string,owner:string):Promise<HistoryEntry[]>{
  if(!isDurableHistory(ref)){
    if(!ref.startsWith("/tmp/imports/")) throw new Error("Invalid temporary upload");
    return historySchema.parse(JSON.parse(await readFile(ref,"utf8")));
  }
  await fileInfo(ref,owner);
  const parts:Buffer[]=[];
  for await(const part of bucket().openDownloadStream(objectId(ref))) parts.push(Buffer.from(part));
  return historySchema.parse(JSON.parse(gunzipSync(Buffer.concat(parts),{maxOutputLength:32*1024*1024}).toString("utf8")));
}
export async function removeHistoryFiles(refs:string[],owner:string){
  for(const ref of refs){
    if(isDurableHistory(ref)){
      const file=await bucket().find({_id:objectId(ref),"metadata.owner":owner}).next();
      if(file) await bucket().delete(file._id);
    }else if(ref.startsWith("/tmp/imports/")){
      await unlink(ref).catch(error=>{if(error.code!=="ENOENT")throw error;});
    }
  }
}
export async function persistHistoryUploads(paths:string[],owner:string){
  if(!paths.length) throw new Error("No history files");
  if(paths.every(isDurableHistory)) return paths;
  if(paths.some(isDurableHistory)) throw new Error("Mixed upload references");
  const refs:string[]=[];
  try{
    for(const path of paths){
      const entries=await readHistoryFile(path,owner);
      // zod strips unrelated personal data before permanent storage.
      const bytes=gzipSync(JSON.stringify(entries),{level:6});
      const upload=bucket().openUploadStream("normalized-history.json.gz",{metadata:{owner,count:entries.length}});
      try{await pipeline(Readable.from([bytes]),upload);}
      catch(error){await upload.abort().catch(()=>{});throw error;}
      refs.push(prefix+upload.id.toHexString());
    }
    return refs;
  }catch(error){await removeHistoryFiles(refs,owner).catch(()=>{});throw error;}
  finally{await removeHistoryFiles(paths,owner).catch(()=>{});}
}
