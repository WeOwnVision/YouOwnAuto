import { BRANDS } from "../data/brands.js";
import { buyerCars, generatedVin } from "./demo.js";
import { selectVehicle } from "./sample-catalog.js";
import { normalizePhoto,samplePhoto } from "./photos.js";
import { EnginePicker } from "../lib/engine-options.js";
import { vinOf } from "../lib/vin-evidence.js";
import { defaultModel } from "./policy.js";

const byMake=Map.groupBy(buyerCars,c=>c.claimed.make);
const years=[...new Set(buyerCars.map(c=>c.claimed.year))].sort((a,b)=>b-a);

export function setupPhotos($,price,refresh,{readerLabel,personalModel}={}) {
  const personal=()=>$("buyer").elements.side.value==="buyer";
  const engines=new EnginePicker($("engine"),$("manualEngine"));
  $("manualEngine").oninput=refresh;
  const slots=["vin","badge"].map(id=>({id,version:0}));
  const images=()=>slots.filter(s=>s.image).map(s=>s.image);
  const hasExample=()=>slots.some(s=>s.example);
  const typed=()=>$("compareVin").value.trim();
  let car,lastQuery;
  function options(id,items) {
    $(id).replaceChildren(...items.map(item=>new Option(item,item)));
  }
  options("year",years);
  options("make",[...byMake.keys()].sort((a,b)=>a.localeCompare(b)));
  function choose(target,changed) {
    const previous=car;
    car=selectVehicle(buyerCars,target,changed);
    const {make,model,year}=car.claimed;
    if (make!==previous?.claimed.make) {
      options("car",[...new Set(byMake.get(make).map(c=>c.claimed.model))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})));
    }
    $("year").value=year;
    $("make").value=make;
    $("car").value=model;
    const adjusted=year!==target.year || (changed==="year" && (make!==target.make || model!==target.model));
    $("selectionNote").hidden=!changed || !adjusted;
    $("selectionNote").textContent=year!==target.year
      ? "Closest available year for the "+model+" is "+year+"."
      : target.model+" is unavailable for "+year+". Showing "+make+" "+model+".";
    engines.update(car.claimed);
    if (previous!==car && slots[0].example) load(slots[0],null,true);
  }
  function syncLocation() {
    if (location.search===lastQuery) return;
    lastQuery=location.search;
    const params=new URLSearchParams(lastQuery);
    const {make,model,year}=buyerCars[0].claimed;
    choose({make:params.get("make")||make,model:params.get("model")||model,year:Number(params.get("year"))||year});
  }
  syncLocation();
  for (const id of ["year","make","car"]) $(id).onchange=()=>choose({
    year:Number($("year").value),make:$("make").value,model:$("car").value
  },id);

  const modeBySide={seller:"demo",buyer:"live"};
  const side=()=>personal()?"buyer":"seller";
  $("mode").onchange=()=>modeBySide[side()]=$("mode").value;
  $("enterVin").onclick=()=>{
    $("buyer").elements.side.value="buyer";
    modeBySide.buyer="live";
    refresh();
    $("content").scrollTop=0;
    $("compareVin").focus({preventScroll:true});
  };
  function render() {
    const mine=personal(),custom=$("buyer").elements.branch.value==="custom";
    $("mode").value=modeBySide[side()];
    const live=$("mode").value==="live";
    const wrongSource=mine && live && (hasExample() || generatedVin(vinOf(typed())));
    const busy=slots.some(s=>s.loading);
    const withPhotos=images().length>0;
    $("personal").hidden=!mine;
    $("seller").hidden=mine;
    $("seller").classList.toggle("live",live);
    $("agentLabel").hidden=mine;
    $("reader").hidden=!mine;
    $("readerName").textContent=withPhotos?(typeof readerLabel==="function"?readerLabel():"Qwen 3.8 Flash"):"No photo needed";
    $("retryLabel").hidden=mine;
    $("start").textContent=mine?(withPhotos?"Allow photo analysis →":"Review VIN →"):
      ({a:"Request VIN photo →",b:"Request AWD badge →",c:"Check listings →",custom:"Check dealer →"})[$("buyer").elements.branch.value];
    $("start").disabled=mine && (wrongSource || busy || slots.some(s=>s.error) || (!withPhotos && !typed()));
    $("compareVin").disabled=!mine;
    $("sampleCard").hidden=mine?!hasExample():custom;
    for (const slot of slots) {
      const other=slots.find(s=>s!==slot);
      $(slot.id+"Example").disabled=!!((other.image || other.loading) && !other.example);
    }
    $("photoError").textContent=wrongSource?"Live NHTSA needs your own VIN or photos. Replace the examples or select Sample data.":slots.find(s=>s.error)?.error || "";
    if ($("vinTile").dataset.car!==car.id) {
      $("vinTile").dataset.car=car.id;
      const id=car.id;
      if (id==="C101") $("vinPreview").src=$("vinTile").src="./buyer/vin-sample.jpg";
      else samplePhoto("vin",id).then(data=>{
        if (car.id===id) $("vinPreview").src=$("vinTile").src=data;
      });
    }
    const place=mine?"Sample evidence":live?"Live NHTSA":"Sample vehicle";
    $("kind").textContent=place+" · "+car.claimed.make+" "+car.claimed.model;
    $("sample").hidden=mine || live;
    $("sample").textContent=[car.claimed.trim,price(car.askingPrice),car.mileage.toLocaleString("en-US")+" mi","AWD claimed",car.city].filter(Boolean).join(" · ");
    const brand=BRANDS.find(b=>b.name===car.claimed.make);
    const art=car.id==="C101"?"./buyer/rogue.svg":brand.logoUrl;
    $("vehicleArt").hidden=!art;
    $("brandInitials").hidden=!!art;
    $("brandInitials").textContent=brand.initials;
    $("vehicleArt").className=car.id==="C101"?"":"brand";
    if (art) $("vehicleArt").src=art;
    else $("vehicleArt").removeAttribute("src");
    const {year,make,model}=car.claimed;
    const engine=engines.selected(car.claimed);
    const subject=custom?"your listing":"the "+year+" "+make+" "+model;
    const badge=$("sellerDrive").value==="awd"?" and the AWD badge, if present":"";
    $("messageDraft").textContent="Hi, I’m interested in "+subject+". Could you send clear photos of the full 17-character VIN on the vehicle"+badge+"? "+
      (!custom && engine?"Can you also confirm the "+engine.label+" engine? ":"")+"Thank you!";
    $("copyStatus").textContent="";
  }

  $("copyRequest").onclick=async()=>{
    try {
      await navigator.clipboard.writeText($("messageDraft").textContent);
      $("copyStatus").textContent="Copied. Nothing sent.";
    } catch { $("copyStatus").textContent="Select the message above to copy it."; }
  };
  async function load(slot,file,example=false) {
    const {id}=slot;
    const current=++slot.version;
    const thumb=$(id+"Thumb"),note=$(id+"Note");
    Object.assign(slot,{image:null,example,loading:!!(file||example),error:""});
    $(id+"File").value="";
    thumb.hidden=true;
    thumb.removeAttribute("src");
    $(id+"Clear").hidden=!slot.loading;
    note.textContent=slot.loading?"Preparing preview…":"Upload photo";
    refresh();
    if (!slot.loading) return;
    try {
      const data=example?await samplePhoto(id,car.id):await normalizePhoto(file);
      if (slot.version!==current) return;
      slot.image=data;
      thumb.src=data;
      thumb.hidden=false;
      note.textContent=example?"Sample · Replace":"Your photo · Replace";
    } catch(e) {
      if (slot.version!==current) return;
      note.textContent="Try another photo";
      slot.error=e.message;
    } finally {
      if (slot.version===current) {slot.loading=false;refresh();}
    }
  }
  for (const slot of slots) {
    const {id}=slot;
    $(id+"File").onchange=()=>{
      const file=$(id+"File").files[0];
      if (!file) return;
      for (const other of slots) if (other!==slot && other.example) load(other);
      load(slot,file);
    };
    $(id+"Example").onclick=()=>{
      modeBySide.buyer="demo";
      load(slot,null,true);
    };
    $(id+"Clear").onclick=()=>load(slot);
  }
  $("compareVin").oninput=refresh;
  function validate() {
    if (!personal()) return true;
    if ($("start").disabled) return false;
    if (typed() && !vinOf(typed())) {
      $("photoError").textContent="Check all 17 VIN characters, including the check digit.";
      $("compareVin").focus();
      return false;
    }
    return true;
  }
  const model=()=>personal()?(images().length?(typeof personalModel==="function"?personalModel():defaultModel):"local"):$("model").value;
  return {render,validate,personal,selected:()=>car,engine:()=>engines.selected(car.claimed),model,syncLocation,
    get images(){return images();},get example(){return hasExample();}};
}

export async function sellerPhoto(doc,car,custom) {
  if (!custom) return samplePhoto(doc.sample,car.id);
  if (typeof doc.image!=="string" || doc.image.length>600000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(doc.image))
    throw Error("The dealer did not return a supported JPEG photo.");
  const binary=atob(doc.image.split(",")[1]);
  return normalizePhoto(new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:"image/jpeg"}));
}
