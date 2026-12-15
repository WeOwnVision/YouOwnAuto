import { CATALOG } from "../data/catalog.js";
import { BRANDS } from "../data/brands.js";
import { VehicleResearch } from "../lib/vehicle-research.js";
import { vinOf } from "../lib/vin-evidence.js";

// Stable fixture numbers, make, model and the years represented by this sample dealer.
// Only model years present in the site's vPIC catalog are eligible.
const models = [
  [11,"Acura","MDX",2015,2020],
  [12,"Acura","RDX",2015,2021],
  [13,"Audi","Q3",2015,2021],
  [14,"Audi","Q5",2015,2021],
  [15,"BMW","X1",2015,2022],
  [16,"BMW","X3",2015,2021],
  [17,"Chevrolet","Equinox",2015,2025],
  [18,"Chevrolet","Trailblazer",2021,2026],
  [19,"Ford","Edge",2015,2024],
  [20,"Ford","Escape",2015,2025],
  [21,"Ford","Explorer",2015,2022],
  [22,"Honda","CR-V",2015,2024],
  [23,"Honda","HR-V",2016,2026],
  [24,"Honda","Pilot",2015,2021],
  [25,"Hyundai","Kona",2018,2026],
  [26,"Hyundai","Santa Fe",2015,2023],
  [27,"Hyundai","Tucson",2015,2025],
  [28,"Jeep","Cherokee",2015,2023],
  [29,"Jeep","Compass",2015,2025],
  [30,"Kia","Seltos",2021,2026],
  [31,"Kia","Sorento",2015,2023],
  [32,"Kia","Sportage",2015,2025],
  [33,"Mazda","CX-30",2020,2026],
  [34,"Mazda","CX-5",2015,2025],
  [35,"Mazda","CX-9",2015,2023],
  [36,"Mitsubishi","Outlander",2015,2025],
  [37,"Nissan","Murano",2015,2024],
  [38,"Nissan","Pathfinder",2015,2023],
  [39,"Nissan","Rogue",2015,2025],
  [40,"Subaru","Ascent",2019,2022],
  [41,"Subaru","Crosstrek",2016,2025],
  [42,"Subaru","Forester",2015,2024],
  [43,"Subaru","Outback",2015,2024],
  [44,"Tesla","Model Y",2020,2023],
  [45,"Toyota","Corolla Cross",2022,2025],
  [46,"Toyota","Highlander",2015,2022],
  [47,"Toyota","RAV4",2015,2024],
  [48,"Volkswagen","Atlas",2018,2022],
  [49,"Volkswagen","Tiguan",2015,2025],
  [50,"Volvo","XC40",2019,2023],
  [51,"Volvo","XC60",2015,2021]
];

// Deliberately fictional identifiers. Keep the VIN year code and check digit valid
// so the demo uses exactly the same local validation as a real vehicle.
function demoVin(code,year) {
  const yearCode="ABCDEFGHJKLMNPRSTVWXY123456789"[(year-1980)%30];
  for (const check of "0123456789X") {
    const vin=code<100 ? "CPTEST"+code+check+yearCode+"A"+year+code
      : "CPDEMAAA"+check+yearCode+"A"+String(year).slice(-2)+String(code).padStart(4,"0");
    if (vinOf(vin)) return vin;
  }
  throw Error("Invalid sample VIN for "+code+" / "+year);
}

export function moreSamples(originals) {
  const samples=[];
  for (const [code,make,model,first,last] of models) {
    const rows=CATALOG.makes[make.toUpperCase()].filter(([name])=>name===model);
    const [entry]=VehicleResearch.expandCatalog(make,rows,CATALOG).models;
    if (!entry) continue;
    for (const year of entry.years) {
      if (year<first || year>last || originals.some(({claimed:c})=>c.make===make && c.model===model && c.year===year)) continue;
      // Prices, usage and drivetrain outcomes are fictional test inputs, not valuations.
      const age=last-year;
      const city=originals[(code+year)%originals.length].city;
      const car={id:"S"+code+"-"+year,vin:demoVin(code,year),bodyStyle:"SUV",city,
        askingPrice:21850-age*950-(code%8)*150,mileage:(2026-year)*9100+16000+(code%9)*700,
        claimed:{make,model,year,drivetrain:"AWD"}};
      const drive=make==="Jeep"?"4WD":["AWD","AWD","4x2","AWD","4WD"][(code+year)%5];
      samples.push({car,drive});
    }
  }
  return samples;
}

// The model/year comes from the site catalog. All listing attributes are demo
// fixtures. Keep the original SUV scenarios isolated from these extra groups.
export function catalogSamples(existing) {
  const key=c=>[c.make.toUpperCase(),c.model,c.year].join("|");
  const included=new Set(existing.map(c=>key(c.claimed)));
  const samples=[];
  let code=100;
  for (const {name:make,make:brand} of BRANDS) {
    const catalog=VehicleResearch.expandCatalog(brand,CATALOG.makes[brand],CATALOG);
    for (const {model,years,types} of catalog.models) {
      code++;
      const bodyStyle=types[0].toUpperCase();
      for (const year of years) {
        const claimed={year,make,model,drivetrain:"AWD"};
        if (included.has(key(claimed))) continue;
        const age=Math.max(0,2026-year);
        const car={id:"D"+code+"-"+year,vin:demoVin(code,year),bodyStyle,claimed,
          city:existing[(code+year)%7].city,askingPrice:21750-age*550-(code%10)*175,
          mileage:age*7200+12000+(code%10)*900};
        samples.push({car,drive:["4x2","AWD","4WD","AWD"][(code+year)%4]});
      }
    }
  }
  return samples;
}

// A year change keeps the model when possible. Browsing by make/model always
// exposes every model, even one only sold outside the currently selected year.
export function selectVehicle(cars,{year,make,model},changed) {
  const same=(a,b)=>a.toUpperCase()===String(b).toUpperCase();
  const pool=changed==="year"?cars.filter(c=>c.claimed.year===year):cars;
  const brand=pool.filter(c=>same(c.claimed.make,make));
  const variants=brand.filter(c=>same(c.claimed.model,model));
  const candidates=variants.length?variants:brand.length?brand:pool;
  return candidates.reduce((best,c)=>Math.abs(c.claimed.year-year)<Math.abs(best.claimed.year-year)?c:best);
}

// A search is scoped to the chosen listing and six nearby model-year/price peers.
// Use one vehicle per model so that changing a year does not flood the alternatives.
export function comparisonGroup(focus,cars) {
  const distance=car=>Math.abs(car.claimed.year-focus.claimed.year)*1000+Math.abs(car.askingPrice-focus.askingPrice);
  const result=[focus];
  const names=new Set([focus.claimed.make+" "+focus.claimed.model]);
  for (const car of [...cars].sort((a,b)=>distance(a)-distance(b))) {
    const key=car.claimed.make+" "+car.claimed.model;
    if (names.has(key)) continue;
    names.add(key);
    result.push(car);
    if (result.length===7) break;
  }
  return result;
}
