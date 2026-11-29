import { AlbumModel, ArtistModel, ImporterStateModel } from "../database/Models";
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
async function json(url: URL) {
  await wait(Math.max(0,nextRequest-Date.now()));
  nextRequest=Date.now()+1500;
  const response=await fetch(url,{headers:{"User-Agent":agent,Accept:"application/json"},signal:AbortSignal.timeout(15000)});
  if(response.status===429 || response.status===503) {
    const header=response.headers.get("retry-after");
    const seconds=header===null?NaN:Number(header);
    const delay=Number.isFinite(seconds)?seconds*1000:header?Date.parse(header)-Date.now():NaN;
    throw new Deferred(Math.max(60000,Number.isFinite(delay)?delay:300000));
  }
  if(!response.ok) throw new Error("MusicBrainz HTTP "+response.status);
  return response.json();
}
export function uniqueReleaseGroup(groups: Group[], count:number, album:string, artist:string) {
  if(count>groups.length) return undefined; // truncated searches cannot establish uniqueness
  const exact=groups.filter(g=>mbid(g.id) && Number(g.score)>=95 && normalize(g.title)===normalize(album) &&
    g["artist-credit"]?.length===1 && normalize(g["artist-credit"][0]?.name ?? g["artist-credit"][0]?.artist?.name ?? "")===normalize(artist));
  return exact.length===1?exact[0]:undefined;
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
    const match=uniqueReleaseGroup(data["release-groups"],data.count!,album.name,artist.name);
    if(!match){await update({metadataEnrichment:{status:"unmatched",source:"musicbrainz",checkedAt:new Date()}});return 1500;}
    const artistMbid=match["artist-credit"]?.[0]?.artist?.id;
    const fields:Record<string,unknown>={metadataEnrichment:{status:"matched",source:"musicbrainz",mbid:match.id,checkedAt:new Date()},"external_urls.musicbrainz":"https://musicbrainz.org/release-group/"+match.id};
    const date=match["first-release-date"];
    if(!album.release_date && date && /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)){
      fields.release_date=date; fields.release_date_precision=date.length===4?"year":date.length===7?"month":"day";
    }
    if(!album.album_type && match["primary-type"]) fields.album_type=match["primary-type"].toLowerCase();
    // No automatic merge of artists by name; attach a provider ID only when corroborated.
    if(mbid(artistMbid)) await ArtistModel.updateOne({id:artist.id,"external_urls.musicbrainz":{$exists:false}},{$set:{"external_urls.musicbrainz":"https://musicbrainz.org/artist/"+artistMbid}});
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
