import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { historySchema as schema, historyCount, readHistoryFile, removeHistoryFiles, type HistoryEntry as Entry } from "./durableHistory";
import { storeFirstListenedAtIfLess } from "../../database";
import { AlbumModel, ArtistModel, InfosModel, TrackModel, UserModel } from "../../database/Models";
import { setImporterStateCurrent } from "../../database/queries/importer";
import { Infos } from "../../database/schemas/info";
import { Track } from "../../database/schemas/track";
import { Album } from "../../database/schemas/album";
import { Artist } from "../../database/schemas/artist";
import { User } from "../../database/schemas/user";
import { storeTrackAlbumArtist } from "../../spotify/dbTools";
import { longWriteDbLock } from "../lock";
import { logger } from "../logger";
import { FullPrivacyImporterState, HistoryImporter } from "./types";

export type FullPrivacyItem = Entry;
const BATCH_SIZE = 250;
const label = (value: string | null | undefined) => value?.normalize("NFC").trim() || "";
export const provisionalId = (kind: "artist" | "album", ...parts: string[]) =>
  "history:" + kind + ":" + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
type Play = Omit<Infos, "owner">;

export class FullPrivacyImporter implements HistoryImporter<"full-privacy"> {
  private elements: Entry[] = [];
  private paths: {ref:string;count:number}[] = [];
  private total=0;
  private currentItem = 0;
  private readonly userId: Types.ObjectId;
  private readonly blacklisted: Set<string>;
  constructor(user: User) {
    this.userId = new Types.ObjectId(user._id.toString());
    this.blacklisted = new Set(user.settings?.blacklistedArtists ?? []);
  }
  static idFromSpotifyURI = (uri: string) => /^spotify:track:([A-Za-z0-9]{22})$/.exec(uri)?.[1];
  initWithJSONContent = async (content: unknown) => {
    const parsed = schema.safeParse(content);
    if (!parsed.success) { logger.error("Invalid extended history export", parsed.error.issues); return null; }
    this.elements = parsed.data;
    this.paths=[];
    this.total=parsed.data.length;
    return this.elements;
  };
  init = async (state: FullPrivacyImporterState | null, paths: string[]) => {
    try {
      this.currentItem = state?.current ?? 0;
      this.elements=[];
      this.paths=[];
      this.total=0;
      for(const ref of paths){
        const count=await historyCount(ref,this.userId.toString());
        this.paths.push({ref,count});
        this.total+=count;
      }
      if(this.currentItem>this.total) throw new Error("Invalid import checkpoint");
      return {total:this.total};
    } catch (error) { logger.error(error); return null; }
  };
  private async ingest(entries: Entry[]) {
    const valid = entries.flatMap(entry => {
      const id = entry.spotify_track_uri && FullPrivacyImporter.idFromSpotifyURI(entry.spotify_track_uri);
      const time = Date.parse(entry.ts);
      // Preserve every positive-duration music play, including short plays.
      return id && Number.isFinite(time) && Number.isSafeInteger(entry.ms_played) && entry.ms_played > 0
        ? [{ entry, id, date: new Date(time) }] : [];
    });
    if (!valid.length) return;
    await longWriteDbLock.lock();
    try {
      const ids = [...new Set(valid.map(play => play.id))];
      const existing = await TrackModel.find({id: {$in: ids}}).lean();
      const tracks = new Map<string, Track>(existing.map(track => [track.id, track]));
      const newTracks: Track[] = [];
      const albums = new Map<string, Album>();
      const artists = new Map<string, Artist>();
      const plays = new Map<string, Play>();
      for (const {entry, id, date} of valid) {
        let track = tracks.get(id);
        if (!track) {
          const name = label(entry.master_metadata_track_name) || "Unknown track";
          const artistName = label(entry.master_metadata_album_artist_name) || "Unknown artist";
          const albumName = label(entry.master_metadata_album_album_name) || "Unknown album";
          // Unknown identities must not accidentally merge unrelated recordings.
          const artistId = provisionalId("artist", artistName, artistName === "Unknown artist" ? id : "");
          const albumId = provisionalId("album", artistId, albumName, albumName === "Unknown album" ? id : "");
          artists.set(artistId, {id:artistId, name:artistName, type:"artist", uri:"", href:"", external_urls:{}, images:[], genres:[]});
          albums.set(albumId, {id:albumId,name:albumName,artists:[artistId],album_type:"",copyrights:[],external_urls:{},genres:[],href:"",images:[],release_date:"",release_date_precision:"",type:"album",uri:""});
          track = {id,name,album:albumId,artists:[artistId],duration_ms:0,disc_number:0,track_number:0,explicit:false,external_urls:{spotify:"https://open.spotify.com/track/"+id},href:"",is_local:false,preview_url:"",type:"track",uri:"spotify:track:"+id};
          tracks.set(id, track);
          newTracks.push(track);
        }
        const primary = track.artists[0];
        if (!primary) continue;
        const play: Play = {id, played_at:date, albumId:track.album, primaryArtistId:primary, artistIds:track.artists, durationMs:entry.ms_played, ...(this.blacklisted.has(primary) ? {blacklistedBy:"artist" as const} : {})};
        const key = id + ":" + date.getTime();
        const previous = plays.get(key);
        if (!previous || previous.durationMs < play.durationMs) plays.set(key, play);
      }
      await storeTrackAlbumArtist({tracks:newTracks,albums:[...albums.values()],artists:[...artists.values()]});
      // Upsert exact export identity. Replaying a checkpoint is safe, and an
      // existing live listen at the exact timestamp gets its measured duration.
      const rows = [...plays.values()];
      if (!rows.length) return;
      await InfosModel.bulkWrite(rows.map(play => {
        const {durationMs, ...identity} = play;
        return {updateOne:{filter:{owner:this.userId,id:play.id,played_at:play.played_at},update:{$setOnInsert:{owner:this.userId,...identity},$set:{durationMs}},upsert:true}};
      }), {ordered:true});
      const saved = await InfosModel.find({owner:this.userId,$or:rows.map(play=>({id:play.id,played_at:play.played_at}))}).select("_id").lean();
      await UserModel.updateOne({_id:this.userId},{$addToSet:{tracks:{$each:saved.map(row=>row._id)}}});
      const earliest = new Date(Math.min(...rows.map(row=>row.played_at.getTime())));
      await storeFirstListenedAtIfLess(this.userId.toString(),earliest);
    } finally { longWriteDbLock.unlock(); }
  }
  run = async (id: string) => {
    let offset=0;
    const files=this.paths.length?this.paths:[{ref:"",count:this.elements.length}];
    for(const file of files){
      if(this.currentItem>=offset+file.count){offset+=file.count;continue;}
      const entries=file.ref?await readHistoryFile(file.ref,this.userId.toString()):this.elements;
      if(entries.length!==file.count) throw new Error("History upload length changed");
      for(let start=Math.max(0,this.currentItem-offset);start<entries.length;start+=BATCH_SIZE){
        const end=Math.min(start+BATCH_SIZE,entries.length);
        await this.ingest(entries.slice(start,end));
        await setImporterStateCurrent(id,offset+end);
        this.currentItem=offset+end;
        logger.info("Offline import checkpoint "+this.currentItem+"/"+this.total);
      }
      offset+=file.count;
    }
    return true;
  };
  cleanup = async (paths:string[]) => removeHistoryFiles(paths,this.userId.toString());
}
