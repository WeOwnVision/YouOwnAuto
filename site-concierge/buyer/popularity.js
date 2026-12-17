// How many listings a model year gets in the sample market. A used-car site shows many of a
// popular model (Camry, RAV4, F-150) and few of a rare one, so shoppers can compare.
// A = the best-selling used models (iSeeCars' most-popular used cars, 2025 new-car sales ranking);
// B = other mainstream and mainstream-luxury models; everything else is rare.
import { MARKET_YEAR } from "./market.js";

const set = text => new Set(text.split(";").map(s => s.trim()).filter(Boolean));

const A = set(`Ford|F-150;Ford|Escape;Ford|Explorer;Ford|Fusion;Ford|Mustang;Chevrolet|Silverado;Chevrolet|Equinox;Chevrolet|Malibu;
Chevrolet|Tahoe;Chevrolet|Traverse;Chevrolet|Cruze;GMC|Sierra;Ram|1500;Toyota|Camry;Toyota|Corolla;Toyota|RAV4;Toyota|Tacoma;
Toyota|Highlander;Toyota|4Runner;Honda|Civic;Honda|Accord;Honda|CR-V;Honda|Pilot;Nissan|Rogue;Nissan|Altima;Nissan|Sentra;
Hyundai|Elantra;Hyundai|Tucson;Hyundai|Sonata;Hyundai|Santa Fe;Kia|Sportage;Subaru|Outback;Subaru|Forester;Mazda|CX-5;
Jeep|Grand Cherokee;Jeep|Wrangler;Tesla|Model 3;Tesla|Model Y`);

const B = set(`Ford|Edge;Ford|Expedition;Ford|Ranger;Ford|Bronco;Ford|Bronco Sport;Ford|Focus;Ford|Fiesta;Ford|Flex;Ford|Taurus;Ford|Ecosport;
Ford|Maverick;Ford|Mustang Mach-E;Chevrolet|Colorado;Chevrolet|Suburban;Chevrolet|Trax;Chevrolet|Trailblazer;Chevrolet|Blazer;
Chevrolet|Camaro;Chevrolet|Impala;Chevrolet|Sonic;Chevrolet|Spark;Chevrolet|Bolt EV;Chevrolet|Corvette;GMC|Acadia;GMC|Terrain;
GMC|Yukon;GMC|Canyon;Chrysler|300;Chrysler|Pacifica;Dodge|Charger;Dodge|Challenger;Dodge|Durango;Dodge|Grand Caravan;Dodge|Journey;
Jeep|Cherokee;Jeep|Compass;Jeep|Renegade;Jeep|Gladiator;Jeep|Patriot;Jeep|Liberty;Toyota|Avalon;Toyota|C-HR;Toyota|Corolla Cross;
Toyota|Sienna;Toyota|Prius;Toyota|Prius Prime;Toyota|Yaris;Toyota|Venza;Toyota|Sequoia;Toyota|Tundra;Toyota|Land Cruiser;Honda|HR-V;
Honda|Odyssey;Honda|Ridgeline;Honda|Fit;Honda|Passport;Honda|Insight;Nissan|Frontier;Nissan|Murano;Nissan|Pathfinder;Nissan|Maxima;
Nissan|Kicks;Nissan|Versa;Nissan|Armada;Nissan|Leaf;Nissan|Titan;Nissan|Juke;Hyundai|Kona;Hyundai|Palisade;Hyundai|Accent;
Hyundai|Venue;Hyundai|Veloster;Hyundai|Santa Cruz;Hyundai|Ioniq 5;Hyundai|Elantra GT;Hyundai|Santa Fe Sport;Kia|Telluride;Kia|Soul;
Kia|Forte;Kia|Optima;Kia|K5;Kia|Seltos;Kia|Niro;Kia|Rio;Kia|EV6;Kia|Carnival;Kia|Sedona;Kia|Sorento;Subaru|Impreza;Subaru|Crosstrek;
Subaru|Legacy;Subaru|Ascent;Subaru|WRX;Subaru|BRZ;Mazda|Mazda3;Mazda|Mazda6;Mazda|CX-9;Mazda|CX-30;Mazda|CX-50;Mazda|MX-5;Mazda|CX-3;
Mitsubishi|Outlander;Mitsubishi|Outlander Sport;Mitsubishi|Eclipse Cross;Mitsubishi|Mirage;Volkswagen|Jetta;Volkswagen|Tiguan;
Volkswagen|Atlas;Volkswagen|Passat;Volkswagen|Golf;Volkswagen|GTI;Volkswagen|Taos;Volkswagen|ID.4;Volkswagen|Beetle;Buick|Enclave;
Buick|Encore;Buick|Encore GX;Buick|Envision;BMW|330i;BMW|328i;BMW|530i;BMW|X3;BMW|X5;BMW|X1;BMW|320i;BMW|528i;BMW|335i;
Mercedes-Benz|C-Class;Mercedes-Benz|E-Class;Mercedes-Benz|GLC-Class;Mercedes-Benz|GLE-Class;Mercedes-Benz|GLA-Class;
Mercedes-Benz|ML-Class;Audi|A4;Audi|Q5;Audi|A3;Audi|Q7;Audi|A6;Audi|Q3;Lexus|RX;Lexus|ES;Lexus|NX;Lexus|IS;Lexus|GX;Lexus|UX;
Acura|MDX;Acura|RDX;Acura|TLX;Acura|ILX;Infiniti|Q50;Infiniti|QX60;Infiniti|QX50;Cadillac|Escalade;Cadillac|XT5;Cadillac|CTS;
Lincoln|Navigator;Lincoln|MKZ;Lincoln|Aviator;Lincoln|Corsair;Lincoln|Nautilus;Volvo|XC60;Volvo|XC90;Volvo|XC40;Volvo|S60;
Land Rover|Range Rover;Land Rover|Range Rover Sport;Land Rover|Discovery Sport;Land Rover|Range Rover Evoque;Porsche|Cayenne;
Porsche|Macan;Porsche|911;Genesis|G70;Genesis|GV70;Genesis|G80;Jaguar|F-PACE;MINI|Cooper;MINI|Countryman;Tesla|Model S;Tesla|Model X`);

export const tierOf = (make, model) => A.has(`${make}|${model}`) ? "A" : B.has(`${make}|${model}`) ? "B" : "C";

/**
 * Listings for one model year. `u` is a stable 0..1 roll for this model year, `newest` says
 * whether it is the model's newest year (a rare model always keeps that one).
 */
export function copies(tier, year, u, newest = false) {
  const age = Math.max(0, MARKET_YEAR - year);
  if (tier === "A") return age === 0 ? 3 : age === 1 ? 4 : age <= 8 ? 5 + Math.floor(u * 3) : age <= 12 ? 3 : age <= 18 ? 2 : 1;
  if (tier === "B") {
    if (age === 0) return 1;
    if (age === 1) return 2;
    if (age <= 8) return 2 + (u < 0.5 ? 1 : 0);
    if (age <= 12) return 2;
    return u < (age <= 18 ? 0.7 : 0.35) ? 1 : 0;
  }
  const keep = age <= 1 ? 0.8 : age <= 8 ? 0.6 : age <= 14 ? 0.35 : 0.15;
  return u < keep || newest ? 1 : 0;
}
