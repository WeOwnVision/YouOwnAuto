import { CATALOG } from "../data/catalog.js";
import { VehicleResearch } from "./vehicle-research.js";

// Older EPA years group several makes under the manufacturer.
const manufacturer={
  FORD:"FORD MOTOR COMPANY",LINCOLN:"FORD MOTOR COMPANY",SUBARU:"FUJI HEAVY IND",
  ACURA:"HONDA",LEXUS:"TOYOTA",INFINITI:"NISSAN",JAGUAR:"JAGUAR CARS LIMITED",
  MAZDA:"MAZDA MOTOR CORP.",KIA:"KIA MOTORS CORPORATION",MINI:"BMW",
  CHEVROLET:"GENERAL MOTORS",CADILLAC:"GENERAL MOTORS",BUICK:"GENERAL MOTORS",GMC:"GENERAL MOTORS",
  DODGE:"CHRYSLER LLC",CHRYSLER:"CHRYSLER LLC",JEEP:"CHRYSLER LLC",SMART:"MERCEDES-BENZ"
};

// Model-year examples from the bundled EPA Test Car List, never a VIN decode.
export async function engineOptions({make,model,year}) {
  make=VehicleResearch.normalizeMake(make);
  if (!model || !Number.isInteger(year) || year<2000 || year>2027) return [];
  const {TCL}=await import(`../data/tcl/${year}.js`);
  const siblings=(CATALOG.makes[make] || []).map(([name])=>name);
  const namesake=make==="SUBARU" && model==="Crosstrek" && year<=2017 ? "XV Crosstrek" : model;
  // Some older years list the make in the model field or group Acura with Honda.
  const group=make==="ACURA" && model==="MDX" && [2017,2018].includes(year) ? "HONDA" : make;
  const rows=Object.entries(TCL.makes).flatMap(([key,items])=>{
    const brand=VehicleResearch.normalizeMake(key);
    if (brand===group) return items;
    if (make==="LUCID" && /^20\d{2}$/.test(key)) return items.filter(([name])=>/^(Lucid |Air |Gravity )/i.test(name));
    if (TCL.makes[make]) return [];
    if (brand===manufacturer[make] || (make==="MITSUBISHI" && key.startsWith("MITSUBISHI "))) return items;
    return [];
  });
  const names=rows.map(([name])=>name.toUpperCase().startsWith(make+" ")?name.slice(make.length+1):name);
  if (make==="NISSAN") siblings.push("Rogue Sport");
  const matches=new Set(VehicleResearch.assignNames([...new Set(names)],namesake,siblings,make));
  if (!matches.size) for (const name of VehicleResearch.classEpaNames(names,model)) matches.add(name);
  const engines=new Map();
  rows.forEach(([,hp,liters,cylinders],i)=>{
    if (!matches.has(names[i]) || !Number.isFinite(liters) || !Number.isFinite(hp)) return;
    const kind=!liters?"Electric":/\bPHEV\b|plug.in hybrid/i.test(names[i])?"PHEV":
      /hybrid|\b[FM]?HEV\b/i.test(names[i])?"Hybrid":"";
    const size=liters?liters.toFixed(1)+" L":"Electric";
    const label=[size,liters?kind:"",hp?hp+" hp":""].filter(Boolean).join(" · ");
    engines.set(label,{label,liters,cylinders,hp,kind,source:TCL.source});
  });
  return [...engines.values()].sort((a,b)=>a.liters-b.liters || a.hp-b.hp);
}

const keyOf=({make,model,year})=>[VehicleResearch.normalizeMake(make),model,year].join("|");

// The fuel-economy records often omit rated horsepower. Filter by the specifications
// the row actually supplies, without claiming a VIN-level match.
export function matchesEngine(engine,row) {
  const text=[row.engine,row.powertrain,row.epaModel].filter(Boolean).join(" ");
  const liters=Number(row.engineDisplacementL || text.match(/(\d+(?:\.\d+)?)\s*L\b/i)?.[1]);
  if (engine.liters===0) {
    if (liters || !/electric|\bEV\b|fuel cell/i.test(text)) return false;
  } else if (engine.liters!==liters) return false;
  const cylinders=Number(row.cylinders || text.match(/(\d+)[- ]cyl/i)?.[1]);
  if (cylinders && engine.cylinders && cylinders!==engine.cylinders) return false;
  const plugIn=/plug.in|\bPHEV\b/i.test(text);
  const hybrid=/hybrid|\b[FM]?HEV\b/i.test(text);
  if (engine.kind==="Hybrid" && (!hybrid || plugIn)) return false;
  if (engine.kind==="PHEV" && !plugIn) return false;
  if (!engine.kind && (hybrid || plugIn)) return false;
  const hp=String(row.horsepower || "").split(/[–-]/).map(Number);
  return !hp[0] || !engine.hp || (engine.hp>=hp[0] && engine.hp<=hp.at(-1));
}

export class EnginePicker {
  constructor(select,manual) {
    this.select=select;
    this.manual=manual;
    if (manual) select.addEventListener("change",()=>{
      manual.hidden=select.value!=="other";
      if (!manual.hidden) manual.focus();
    });
    this.options=[];
  }

  async update(vehicle) {
    const key=keyOf(vehicle);
    if (key===this.key) return;
    this.key=key;
    this.options=[];
    if (this.manual) {this.manual.hidden=true;this.manual.value="";}
    const ready=vehicle.make && vehicle.model && vehicle.year;
    this.select.replaceChildren(new Option(ready?"Loading…":"Choose a year",""));
    this.select.disabled=true;
    if (!ready) return;
    const options=await engineOptions(vehicle).catch(()=>[]);
    if (key!==this.key) return;
    this.options=options;
    this.select.replaceChildren(new Option(options.length?"Any engine":"No EPA data",""),
      ...options.map(o=>new Option(o.label,o.label)));
    if (this.manual) this.select.add(new Option("Enter manually…","other"));
    this.select.disabled=!options.length && !this.manual;
  }

  selected(vehicle) {
    if (keyOf(vehicle)!==this.key) return;
    if (this.manual && this.select.value==="other") {
      const label=this.manual.value.trim();
      return label?{label,manual:true}:undefined;
    }
    return this.options.find(o=>o.label===this.select.value);
  }
}
