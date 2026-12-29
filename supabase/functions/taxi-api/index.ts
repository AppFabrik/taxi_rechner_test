import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOMTOM_API_KEY = Deno.env.get("TOMTOM_API_KEY") || "";
const ALLOWED_ORIGINS = new Set([
  "https://appfabrik.github.io",
  "https://taxi-pfeiffer-blankenburg.de",
  "https://www.taxi-pfeiffer-blankenburg.de",
]);
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Point = { latitude: number; longitude: number };
type Address = Record<string, unknown> & { freeformAddress?: string; municipality?: string; municipalitySubdivision?: string; municipalitySecondarySubdivision?: string };

function json(body: unknown, status = 200, origin: string | null = null) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Origin" });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(JSON.stringify(body), { status, headers });
}
async function timedFetch(url: string, ms = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(url, { signal: controller.signal }); }
  finally { clearTimeout(timer); }
}
async function tomtom(path: string) {
  if (!TOMTOM_API_KEY) throw new Error("TOMTOM_API_KEY_NOT_CONFIGURED");
  const separator = path.includes("?") ? "&" : "?";
  const response = await timedFetch("https://api.tomtom.com" + path + separator + "key=" + encodeURIComponent(TOMTOM_API_KEY));
  if (!response.ok) throw new Error("TOMTOM_REQUEST_FAILED");
  return await response.json();
}
function normalize(value: unknown): string {
  return String(value || "").toLocaleLowerCase("de").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss");
}
const BLANKENBURG_LOCALITIES = ["blankenburg", "boernecke", "cattenstedt", "derenburg", "heimburg", "huettenrode", "timmenrode", "wienrode"];
function inBlankenburgMunicipality(address: Address | null): boolean | null {
  if (!address) return null;
  const locality = [address.municipality, address.municipalitySubdivision, address.municipalitySecondarySubdivision].filter(Boolean).join(" ");
  const normalized = normalize(locality);
  if (!normalized) return null;
  return BLANKENBURG_LOCALITIES.some(name => new RegExp("(^|[^a-z])" + name + "([^a-z]|$)", "i").test(normalized));
}
function easterDate(year: number): Date {
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
  return new Date(year, month-1, day);
}
function holidaySA(date: Date): boolean {
  const y=date.getFullYear(),m=date.getMonth(),d=date.getDate();
  if ([ [0,1],[0,6],[4,1],[9,3],[9,31],[11,25],[11,26] ].some(([mm,dd])=>m===mm&&d===dd)) return true;
  const easter=easterDate(y);
  return [-2,1,39,50].some(offset=>{const x=new Date(easter);x.setDate(x.getDate()+offset);return x.getFullYear()===y&&x.getMonth()===m&&x.getDate()===d;});
}
function roundKm(meters: number): number { return Math.ceil((meters / 1000) * 10) / 10; }
function tieredFare(km: number, settings: Record<string, number>): number {
  const first = Math.min(km,5)*Number(settings.km_rate_first);
  const middle = Math.min(Math.max(km-5,0),20)*Number(settings.km_rate_middle);
  const long = Math.max(km-25,0)*Number(settings.km_rate_long);
  return first+middle+long;
}
async function geocode(address: string) {
  const data = await tomtom("/search/2/geocode/" + encodeURIComponent(address) + ".json?countrySet=DE&limit=1");
  const item = data.results?.[0];
  if (!item?.position || !item?.address) throw new Error("ADDRESS_NOT_FOUND");
  return { point: { latitude: item.position.lat, longitude: item.position.lon } as Point, address: item.address as Address };
}
async function route(from: Point, to: Point, type: string) {
  const allowed = new Set(["fastest","shortest","eco"]);
  const routeType = allowed.has(type) ? type : "fastest";
  const path = "/routing/1/calculateRoute/" + from.latitude + "," + from.longitude + ":" + to.latitude + "," + to.longitude + "/json?routeType=" + routeType + "&traffic=true&routeRepresentation=polyline";
  const data = await tomtom(path);
  const result = data.routes?.[0];
  if (!result?.summary || !result?.legs?.[0]?.points) throw new Error("ROUTE_NOT_FOUND");
  return { km: roundKm(result.summary.lengthInMeters), points: result.legs[0].points.map((p: any) => [p.latitude,p.longitude]) };
}
async function rateLimit(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("cf-connecting-ip") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(forwarded + ":" + SERVICE_KEY));
  const hash = Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
  const { data, error } = await supabase.rpc("consume_taxi_request", { p_ip_hash: hash, p_limit: 45, p_window_seconds: 60 });
  if (error || data !== true) return false;
  return true;
}
Deno.serve(async (req: Request) => {
  const origin=req.headers.get("origin");
  if (req.method==="OPTIONS") {
    if (!origin || !ALLOWED_ORIGINS.has(origin)) return new Response(null,{status:403});
    return new Response(null,{status:204,headers:{
      "Access-Control-Allow-Origin":origin,
      "Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
      "Access-Control-Max-Age":"86400",
      "Vary":"Origin"
    }});
  }
  if (req.method!=="POST") return json({error:"Methode nicht erlaubt."},405,origin);
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return json({error:"Nicht erlaubter Aufruf."},403,origin);
  if (!(await rateLimit(req))) return json({error:"Zu viele Anfragen. Bitte kurz warten."},429,origin);
  let body: any;
  try { body=await req.json(); } catch { return json({error:"Ungültige Anfrage."},400,origin); }
  try {
    if (body.action==="health") {
      const { error } = await supabase.from("taxi_settings").select("id").eq("id",true).single();
      return json({ok:!error,tomtomConfigured:Boolean(TOMTOM_API_KEY),databaseReady:!error},error?503:200,origin);
    }
    if (body.action==="public-config") {
      const { data, error } = await supabase.from("taxi_settings").select("company_name,phone_display,phone_e164,whatsapp_phone,base_fare,km_rate_first,km_rate_middle,km_rate_long,wait_rate_hour,night_start_hour,night_end_hour,surcharge_base,surcharge_per_km,tariff_note").eq("id",true).single();
      if (error || !data) throw new Error("SETTINGS_UNAVAILABLE");
      return json({settings:data},200,origin);
    }
    if (body.action==="suggest") {
      const query=String(body.query||"").trim().slice(0,160);
      if (query.length<3) return json({results:[]},200,origin);
      const data=await tomtom("/search/2/search/"+encodeURIComponent(query)+".json?countrySet=DE&limit=5");
      const results=(data.results||[]).slice(0,5).map((item:any)=>({
        address:item.address?.freeformAddress || (item.poi?[item.poi.name,item.address?.municipality].filter(Boolean).join(", "):""),
        position:item.position?{latitude:item.position.lat,longitude:item.position.lon}:null
      })).filter((item:any)=>item.address);
      return json({results},200,origin);
    }
    if (body.action==="reverse") {
      const lat=Number(body.lat),lon=Number(body.lon);
      if (!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180) return json({error:"Ungültige Koordinaten."},400,origin);
      const data=await tomtom("/search/2/reverseGeocode/"+lat+","+lon+".json");
      const item=data.addresses?.[0];
      if (!item?.address) throw new Error("ADDRESS_NOT_FOUND");
      return json({address:item.address.freeformAddress||"",position:{latitude:lat,longitude:lon}},200,origin);
    }
    if (body.action==="estimate") {
      const start=String(body.start||"").trim().slice(0,300),destination=String(body.destination||"").trim().slice(0,300);
      const dateTime=String(body.dateTime||"");
      const passengerCount=Math.max(1,Math.min(8,Math.floor(Number(body.passengerCount)||1)));
      const largeVehicleRequested=body.largeVehicleRequested===true;
      const waitMinutes=Math.max(0,Math.min(600,Math.floor(Number(body.waitMinutes)||0)));
      const wheelchairTaxi=body.wheelchairTaxi===true;
      const wheelchairStairs=wheelchairTaxi?Math.max(0,Math.min(30,Math.floor(Number(body.wheelchairStairs)||0))):0;
      const companyWheelchair=wheelchairTaxi&&body.companyWheelchair===true;
      const wheelchairTransportFee=wheelchairTaxi?10:0;
      const wheelchairStairsFee=wheelchairStairs*10;
      const companyWheelchairFee=companyWheelchair?12:0;
      const wheelchairExtra=wheelchairTransportFee+wheelchairStairsFee+companyWheelchairFee;
      const routeType=String(body.routeType||"fastest");
      if (!start||!destination||!dateTime||!Number.isFinite(new Date(dateTime).getTime())) return json({error:"Bitte Start, Ziel und Datum vollständig angeben."},400,origin);
      const [s,z,settingsResult]=await Promise.all([
        geocode(start),geocode(destination),
        supabase.from("taxi_settings").select("*").eq("id",true).single()
      ]);
      if (settingsResult.error||!settingsResult.data) throw new Error("SETTINGS_UNAVAILABLE");
      const settings=settingsResult.data;
      const trip=await route(s.point,z.point,routeType);
      const startLocal=inBlankenburgMunicipality(s.address),destLocal=inBlankenburgMunicipality(z.address);
      const localityUnknown=startLocal===null||destLocal===null;
      const approachAllowed=startLocal===false&&destLocal===false;
      let approachKm=0;
      if (approachAllowed) {
        const approach=await route({latitude:Number(settings.depot_lat),longitude:Number(settings.depot_lon)},s.point,"fastest");
        approachKm=approach.km;
      }
      const totalKm=trip.km+approachKm;
      const dt=new Date(dateTime);
      const germanParts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(dt);
      const part=(type:string)=>Number(germanParts.find(p=>p.type===type)?.value||0);
      const germanDate=new Date(Date.UTC(part("year"),part("month")-1,part("day")));
      const germanHour=part("hour");
      const surchargeTime=germanHour>=Number(settings.night_start_hour)||germanHour<Number(settings.night_end_hour)||germanDate.getUTCDay()===0||holidaySA(germanDate);
      const requiresLarge=passengerCount>4||largeVehicleRequested;
      const waitFare=waitMinutes/60*Number(settings.wait_rate_hour);
      const approachFare=tieredFare(approachKm,settings);
      const tripFare=tieredFare(totalKm,settings)-approachFare;
      const surcharge=(surchargeTime?Number(settings.surcharge_base)+totalKm*Number(settings.surcharge_per_km):0);
      const base=Number(settings.base_fare);
      const total=base+tieredFare(totalKm,settings)+surcharge+waitFare+wheelchairExtra;
      return json({
        ok:true,routeType,passengerCount,largeVehicle:requiresLarge,
        distanceKm:trip.km,approachKm,totalKm,routePoints:trip.points,
        approachAllowed,localityUnknown,
        tariff:{status:settings.tariff_status,note:settings.tariff_note},
        wheelchair:{active:wheelchairTaxi,transportFee:wheelchairTransportFee,stairs:wheelchairStairs,stairsFee:wheelchairStairsFee,companyWheelchair,companyWheelchairFee,totalExtra:wheelchairExtra},
        breakdown:requiresLarge?null:{
          baseFare:base,approachFare,tripFare,surcharge,waitFare,wheelchairExtra,
          waitMinutes,totalFare:Math.round(total*100)/100
        }
      },200,origin);
    }
    return json({error:"Unbekannte Aktion."},400,origin);
  } catch (error) {
    const message=error instanceof Error?error.message:"UNKNOWN";
    const status=message==="ADDRESS_NOT_FOUND"||message==="ROUTE_NOT_FOUND"?422:message==="TOMTOM_API_KEY_NOT_CONFIGURED"?503:502;
    const publicMessage=message==="TOMTOM_API_KEY_NOT_CONFIGURED"?"Die Karten- und Routendienste sind noch nicht vollständig eingerichtet.":message==="ADDRESS_NOT_FOUND"?"Eine Adresse wurde nicht gefunden. Bitte prüfe die Eingabe.":message==="ROUTE_NOT_FOUND"?"Für diese Adressen wurde keine Route gefunden.":"Die Anfrage konnte gerade nicht verarbeitet werden. Bitte erneut versuchen.";
    return json({error:publicMessage},status,origin);
  }
});
