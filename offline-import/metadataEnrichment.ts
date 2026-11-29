import { AlbumModel, ArtistModel, ImporterStateModel, TrackModel } from "../database/Models";
import { logger } from "../tools/logger";
import { wait } from "../tools/misc";

type Credit = {name?: string; artist?: {id?: string; name?: string}};
type Group = {id: string; title: string; score?: number; "artist-credit"?: Credit[]; "first-release-date"?: string; "primary-type"?: string};
const normalize = (s: string) => s.normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
const quote = (s: string) => '"' + s.replace(/[\\"]/g, "\\$&") + '"';
const mbid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const agent = "YourSpotifyHistory/1.20.1 (https://github.com/matchalattewithbanana/your-spotify)";
let nextRequest = 0;
class Deferred extends Error { constructor(public delay: number) {super("Metadata provider temporarily unavailable");} }
async function json(url: URL, extraHeaders: Record<string,string>={}, allowMissing=false) {
  await wait(Math.max(0,nextRequest-Date.now()));
  nextRequest=Date.now()+1500;
  const response=await fetch(url,{headers:{"User-Agent":agent,Accept:"application/json",...extraHeaders},signal:AbortSignal.timeout(15000)});
  if(response.status===429 || response.status===503) {
    const header=response.headers.get("retry-after");
    const seconds=header===null?NaN:Number(header);
    const delay=Number.isFinite(seconds)?seconds*1000:header?Date.parse(header)-Date.now():NaN;
    throw new Deferred(Math.max(60000,Number.isFinite(delay)?delay:300000));
  }
  if(response.status===404 && allowMissing) return null;
  if(!response.ok) throw new Error("Metadata provider HTTP "+response.status);
  return response.json();
}
export function uniqueReleaseGroup(groups: Group[], count:number, album:string, artist:string) {
  if(count>groups.length) return undefined; // truncated searches cannot establish uniqueness
  const exact=groups.filter(g=>mbid(g.id) && Number(g.score)>=95 && normalize(g.title)===normalize(album) &&
    g["artist-credit"]?.length===1 && normalize(g["artist-credit"][0]?.name ?? g["artist-credit"][0]?.artist?.name ?? "")===normalize(artist));
  return exact.length===1?exact[0]:undefined;
}

type ReleaseDetails={id?:string;title?:string;genres?:{name:string;count:number}[];"artist-credit"?:Credit[];"first-release-date"?:string;"primary-type"?:string};
async function listenBrainzCandidate(album:string,artist:string,track:string):Promise<Group|undefined>{
  const token=process.env.LISTENBRAINZ_TOKEN;
  if(!token || !track) return;
  const url=new URL("https://api.listenbrainz.org/1/metadata/lookup/");
  url.search=new URLSearchParams({artist_name:artist,recording_name:track,release_name:album}).toString();
  const match=await json(url,{Authorization:"Token "+token},true) as {artist_credit_name?:string;recording_name?:string;release_name?:string;release_mbid?:string;recording_mbid?:string}|null;
  if(!match || !mbid(match.release_mbid) || !mbid(match.recording_mbid) || normalize(match.artist_credit_name??"")!==normalize(artist) || normalize(match.recording_name??"")!==normalize(track) || normalize(match.release_name??"")!==normalize(album))return;
  const release=await json(new URL("https://musicbrainz.org/ws/2/release/"+match.release_mbid+"?inc=release-groups+artist-credits&fmt=json")) as {title?:string;"release-group"?:Group;"artist-credit"?:Credit[]};
  const group=release["release-group"];
  if(!group || !mbid(group.id) || normalize(group.title)!==normalize(album) || normalize(release.title??"")!==normalize(album) || release["artist-credit"]?.length!==1 || normalize(release["artist-credit"][0]?.name??release["artist-credit"][0]?.artist?.name??"")!==normalize(artist))return;
  return {...group,"artist-credit":release["artist-credit"]};
}
function genreNames(genres:ReleaseDetails["genres"]){
  return [...new Set((genres??[]).filter(g=>typeof g.name==="string" && g.count>0).sort((a,b)=>b.count-a.count).slice(0,8).map(g=>g.name))];
}
async function coverFor(groupId:string){
  const base="https://coverartarchive.org/release-group/"+groupId;
  const data=await json(new URL(base),{},true) as {images?:{front?:boolean;approved?:boolean}[]}|null;
  if(data?.images?.some(image=>image.front && image.approved!==false))return [{url:base+"/front-250",height:250,width:250}];
  return [];
}

async function enrichOne() {
  // Do not compete for database resources with historical ingestion.
  if(await ImporterStateModel.exists({status:"progress"})) return 30000;
  const album=await AlbumModel.findOne({id:/^history:album:/,$or:[
    {"metadataEnrichment.status":{$exists:false}},
    {"metadataEnrichment.status":"retry","metadataEnrichment.nextAttempt":{$lte:new Date()}}
  ]}).sort({id:1}).lean();
  if(!album) return 60000;
  const update=async (fields: Record<string,unknown>)=>AlbumModel.updateOne({id:album.id},{$set:fields});
  const artist=album.artists.length===1?await ArtistModel.findOne({id:album.artists[0]}).lean():null;
  if(!artist || album.name==="Unknown album" || artist.name==="Unknown artist"){
    await update({metadataEnrichment:{status:"unmatched",source:"musicbrainz",checkedAt:new Date()}});
    return 1500;
  }
  try {
    const url=new URL("https://musicbrainz.org/ws/2/release-group/");
    url.search=new URLSearchParams({query:"releasegroup:"+quote(album.name)+" AND artist:"+quote(artist.name),fmt:"json",limit:"25"}).toString();
    const data=await json(url) as {"release-groups"?:Group[];count?:number};
    if(!Array.isArray(data["release-groups"]) || !Number.isInteger(data.count)) throw new Error("Invalid MusicBrainz response");
    let match=uniqueReleaseGroup(data["release-groups"],data.count!,album.name,artist.name);
    if(!match && process.env.LISTENBRAINZ_TOKEN){
      const track=await TrackModel.findOne({album:album.id}).select("name").lean();
      match=await listenBrainzCandidate(album.name,artist.name,track?.name??"");
    }
    if(!match){await update({metadataEnrichment:{status:"unmatched",source:"musicbrainz",checkedAt:new Date()}});return 1500;}
    const artistMbid=match["artist-credit"]?.[0]?.artist?.id;
    const fields:Record<string,unknown>={metadataEnrichment:{status:"matched",source:"musicbrainz",mbid:match.id,checkedAt:new Date()},"external_urls.musicbrainz":"https://musicbrainz.org/release-group/"+match.id};
    const detail=await json(new URL("https://musicbrainz.org/ws/2/release-group/"+match.id+"?inc=genres+artist-credits&fmt=json")) as ReleaseDetails;
    if(detail.id!==match.id || normalize(detail.title??"")!==normalize(album.name)) throw new Error("Metadata identity changed");
    const genres=genreNames(detail.genres);
    if(!album.genres?.length && genres.length) fields.genres=genres;
    if(!album.images?.length){const images=await coverFor(match.id);if(images.length)fields.images=images;}
    const date=detail["first-release-date"]??match["first-release-date"];
    if(!album.release_date && date && /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)){
      fields.release_date=date; fields.release_date_precision=date.length===4?"year":date.length===7?"month":"day";
    }
    if(!album.album_type && match["primary-type"]) fields.album_type=match["primary-type"].toLowerCase();
    // No automatic merge of artists by name; attach a provider ID only when corroborated.
    if(mbid(artistMbid)) {
      const artistFields:Record<string,unknown>={"external_urls.musicbrainz":"https://musicbrainz.org/artist/"+artistMbid};
      if(!artist.genres?.length){
        const artistDetail=await json(new URL("https://musicbrainz.org/ws/2/artist/"+artistMbid+"?inc=genres&fmt=json")) as {id?:string;name?:string;genres?:ReleaseDetails["genres"]};
        if(artistDetail.id===artistMbid && normalize(artistDetail.name??"")===normalize(artist.name)){
          const genres=genreNames(artistDetail.genres);if(genres.length)artistFields.genres=genres;
        }
      }
      await ArtistModel.updateOne({id:artist.id,"external_urls.musicbrainz":{$exists:false}},{$set:artistFields});
    }
    await update(fields);
    return 1500;
  } catch(error) {
    const previous=album.metadataEnrichment?.attempts??0;
    const delay=Math.max(error instanceof Deferred?error.delay:0,Math.min(86400000,60000*2**Math.min(previous,10)));
    await update({metadataEnrichment:{status:"retry",source:"musicbrainz",attempts:previous+1,nextAttempt:new Date(Date.now()+delay)}});
    logger.warn("Metadata enrichment deferred for "+Math.ceil(delay/1000)+" seconds");
    return delay;
  }
}
export async function metadataLoop(){
  if(process.env.METADATA_ENRICHMENT!=="1") return;
  logger.info("MusicBrainz metadata worker enabled");
  while(true){
    let delay=60000;
    try{delay=await enrichOne();}catch(error){logger.warn("Metadata worker database operation failed",error);}
    await wait(Math.min(delay,2147483647));
  }
}
