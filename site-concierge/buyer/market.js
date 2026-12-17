// Synthetic used-car market model. Turns a catalog model + model year into one realistic,
// fully fictional listing: body style, drivetrain, mileage, asking price, US city, damage record.
//
// Prices are anchored on a few reference models whose real used prices were checked in
// November-December 2026 (CarWhere dealer asking prices and medians, iSeeCars, CarGurus,
// Cox/KBB). Every other model is priced from a class preset ("new price today" x a
// depreciation curve), not researched one by one. Nothing here describes a real car for sale.
import { DAMAGE_PRICE, damageFor, unit } from "./damage.js";
import { engineFactor, engineInfo, enginesFor, pickEngine } from "./engines.js";

export const MARKET_YEAR = 2026;

// ---- body style / price / depreciation / drivetrain presets -------------------------------
// [bodyStyle, new price today (USD), depreciation exponent k, drivetrain mix]
// k scales the average depreciation curve: 1 = typical mainstream, <1 holds value, >1 loses it.
// Drivetrain letters: F front-wheel, R rear-wheel, A all-wheel, W 4WD; digits are percentages.
const PRESET = {
  sb: ["HATCHBACK", 23000, 1.2, "F"], ss: ["SEDAN", 23500, 1.2, "F"], cs: ["SEDAN", 28500, 1.0, "F"],
  ch: ["HATCHBACK", 29500, 1.0, "F"], ms: ["SEDAN", 36500, 1.1, "F90A10"], ls: ["SEDAN", 41000, 1.25, "F"],
  rs: ["SEDAN", 44000, 1.2, "R70A30"], cp: ["COUPE", 42000, 0.85, "R"], sp: ["COUPE", 62000, 0.8, "R"],
  cv: ["CONVERTIBLE", 46000, 1.0, "R"], wg: ["WAGON", 36000, 1.1, "F40A60"],
  ll: ["SEDAN", 38500, 1.3, "F50A50"], lc: ["SEDAN", 47500, 1.25, "R55A45"], lm: ["SEDAN", 64000, 1.35, "R40A60"],
  lf: ["SEDAN", 108000, 1.85, "A"], lq: ["COUPE", 58000, 1.3, "R60A40"], lv: ["CONVERTIBLE", 72000, 1.3, "R60A40"],
  lw: ["WAGON", 58000, 1.3, "A"],
  u0: ["SUV", 27500, 1.0, "F60A40"], u1: ["SUV", 36500, 0.95, "F45A55"], u2: ["SUV", 43000, 1.1, "F40A60"],
  u3: ["SUV", 50500, 1.1, "F35A65"], uf: ["SUV", 74000, 1.4, "R35W65"], uo: ["SUV", 52000, 0.6, "W"],
  l0: ["SUV", 42000, 1.4, "F35A65"], l1: ["SUV", 53000, 1.45, "R30A70"], l2: ["SUV", 70000, 1.55, "R25A75"],
  l3: ["SUV", 108000, 2.2, "A"],
  p0: ["PICKUP", 37000, 0.85, "R50W50"], p1: ["PICKUP", 62000, 1.4, "R40W60"], p2: ["PICKUP", 74000, 1.3, "R20W80"],
  pu: ["PICKUP", 33000, 1.1, "F40A60"], mv: ["MINIVAN", 42500, 1.2, "F90A10"]
};

// Reference models with researched numbers. Used price at age n = new x base(n)^k x adjustments.
const REF = {
  "Toyota|Camry": ["SEDAN", 36300, 1.12, "F90A10"], "Toyota|Corolla": ["SEDAN", 26500, 0.95, "F"],
  "Honda|Civic": ["SEDAN", 28300, 0.8, "F"], "Honda|Accord": ["SEDAN", 36500, 1.0, "F90A10"],
  "Honda|CR-V": ["SUV", 37100, 0.8, "F40A60"], "Toyota|RAV4": ["SUV", 38500, 0.9, "F30A70"],
  "Mazda|CX-5": ["SUV", 34000, 0.98, "F10A90"], "Ford|F-150": ["PICKUP", 62000, 1.4, "R40W60"],
  "Chevrolet|Silverado": ["PICKUP", 60000, 1.4, "R40W60"], "Toyota|Tacoma": ["PICKUP", 42000, 0.5, "R40W60"],
  "Tesla|Model 3": ["SEDAN", 41000, 1.55, "R50A50"], "Porsche|911": ["COUPE", 206000, 0.22, "R50A50"]
};

// Make-wide retention multiplier on k.
const BRAND_K = {
  Toyota: 0.85, Honda: 0.88, Subaru: 0.9, Lexus: 0.9, Porsche: 0.5, Mazda: 0.95, Hyundai: 1, Kia: 1, Ford: 1.05,
  Chevrolet: 1.05, GMC: 1.05, Ram: 1.05, Jeep: 1.05, Dodge: 1.1, Chrysler: 1.2, Buick: 1.15, Cadillac: 1.1,
  Lincoln: 1.15, Nissan: 1.1, Mitsubishi: 1.15, FIAT: 1.3, MINI: 1.1, Volkswagen: 1.1, BMW: 1, "Mercedes-Benz": 1.05,
  Audi: 1.05, Volvo: 1.1, Infiniti: 1.15, Acura: 0.95, Genesis: 1, Jaguar: 1.25, "Land Rover": 1.2, Maserati: 1.4,
  "Alfa Romeo": 1.3, Tesla: 1, Polestar: 1.1, Rivian: 1, Lucid: 1.1, smart: 1.2
};

// Fallback presets for a model that is not listed below: [car, suv, truck].
const BRAND_DEFAULT = {
  Acura: ["lc", "l1", "p0"], "Alfa Romeo": ["lc", "l1", "p0"], Audi: ["lm", "l1", "p0"], BMW: ["lm", "l1", "p0"],
  Buick: ["ms", "u1", "p0"], Cadillac: ["lm", "l2", "p0"], Chevrolet: ["cs", "u1", "p1"], Chrysler: ["ms", "mv", "p0"],
  Dodge: ["ms", "u2", "p1"], FIAT: ["sb", "u0", "p0"], Ford: ["cs", "u2", "p1"], Genesis: ["lm", "l1", "p0"],
  GMC: ["ms", "u2", "p1"], Honda: ["cs", "u1", "p0"], Hyundai: ["cs", "u1", "p0"], Infiniti: ["lc", "l1", "p0"],
  Jaguar: ["lm", "l1", "p0"], Jeep: ["ms", "u1", "p0"], Kia: ["cs", "u1", "p0"], "Land Rover": ["lm", "l2", "p0"],
  Lexus: ["lc", "l1", "p0"], Lincoln: ["lm", "l2", "p0"], Lucid: ["lf", "l2", "p0"], Maserati: ["lf", "l2", "p0"],
  Mazda: ["cs", "u1", "p0"], "Mercedes-Benz": ["lm", "l2", "p0"], MINI: ["sb", "u0", "p0"], Mitsubishi: ["ss", "u0", "p0"],
  Nissan: ["ms", "u1", "p0"], Polestar: ["lc", "l1", "p0"], Porsche: ["sp", "l2", "p0"], Ram: ["ms", "u2", "p1"],
  Rivian: ["lf", "l2", "p1"], smart: ["sb", "u0", "p0"], Subaru: ["cs", "u1", "p0"], Tesla: ["lc", "l1", "p1"],
  Toyota: ["cs", "u1", "p0"], Volkswagen: ["cs", "u1", "p0"], Volvo: ["lc", "l1", "p0"]
};
// Brands that sell mostly all-wheel drive.
const BRAND_DRIVE = { Subaru: "A", Audi: "A80F20", "Land Rover": "A", Jaguar: "R30A70" };

// Explicit models. "Name|code" where code is a preset or "X:BODY:price:k:drive".
// Everything not listed falls back to BRAND_DEFAULT by NHTSA type.
const MODELS = {
  Acura: "ADX|u0;Integra|ch;MDX|l2;RDX|l1;ZDX|X:SUV:64000:1.7:A;TLX|lc;ILX|ll;NSX|X:COUPE:170000:0.7:A;RLX|lm;TL|lc;TSX|ll;RL|lm;RSX|X:COUPE:27000:1:F;CL|cp",
  "Alfa Romeo": "Giulia|lc;Stelvio|l1;Tonale|l0;4C|X:COUPE:57000:0.8:R",
  Audi: "A3|ll;A5|lq;A6|lm;A8 L|lf;Q3|l0;Q4|X:SUV:52000:1.6:A;Q5|l1;Q6|X:SUV:65000:1.6:A;Q7|l2;Q8|l2;RS 3|X:SEDAN:63000:1.1:A;RS 7|X:SEDAN:130000:1.3:A;RS e-tron GT|X:SEDAN:150000:1.9:A;RS Q8|X:SUV:118000:1.5:A;S e-tron GT|X:SEDAN:125000:1.9:A;S3|X:SEDAN:52000:1.2:A;S5|X:COUPE:63000:1.2:A;S6|X:SEDAN:84000:1.4:A;S8|X:SEDAN:130000:1.7:A;SQ5|X:SUV:64000:1.35:A;SQ6|X:SUV:78000:1.6:A;SQ7|X:SUV:95000:1.5:A;SQ8|X:SUV:105000:1.5:A;A6 allroad|lw;RS 6 Avant|X:WAGON:130000:1.2:A;A4|lc;A4 allroad|X:WAGON:50000:1.3:A;A7|X:SEDAN:70000:1.4:A;Q5 e|X:SUV:68000:1.5:A;RS 5|X:COUPE:80000:1.1:A;S4|X:SEDAN:54000:1.2:A;S7|X:SEDAN:88000:1.4:A;e-tron GT|X:SEDAN:106000:1.9:A;e-tron|X:SUV:68000:1.9:A;R8|X:COUPE:175000:0.6:A;TT|X:COUPE:46000:1:F40A60;TTS|X:COUPE:56000:1:A;A7 e|X:SEDAN:75000:1.6:A;e-tron Sportback|X:SUV:72000:1.9:A;TT RS|X:COUPE:70000:1:A;A8 L e|X:SEDAN:105000:1.9:A;A8|lf;A8 e|X:SEDAN:105000:1.9:A;RS 4|X:WAGON:80000:1.1:A;allroad|X:WAGON:50000:1.4:A;RS 6|X:SEDAN:110000:1.2:A",
  BMW: "i3|X:HATCHBACK:45000:1.7:R;i4|X:SEDAN:56000:1.6:R50A50;i5|X:SEDAN:67000:1.7:A;i7|X:SEDAN:108000:2:A;i8|X:COUPE:148000:1.2:A;iX|X:SUV:88000:1.9:A;iX3|X:SUV:68000:1.8:R;iX4|X:SUV:70000:1.8:A;iX5|X:SUV:92000:1.9:A;M2|X:COUPE:66000:0.9:R;M3|X:SEDAN:82000:1:R50A50;M4|X:COUPE:84000:1:R50A50;M5|X:SEDAN:112000:1.1:A;M6|X:COUPE:120000:1.2:R;M8|X:COUPE:135000:1.2:A;M350|X:SEDAN:62000:1.2:A;X1|l0;X2|l0;X3|l1;X4|l1;X5|l2;X6|l2;X7|X:SUV:88000:1.7:A;XM|X:SUV:160000:1.8:A;Z4|X:CONVERTIBLE:55000:1:R;Z3|X:CONVERTIBLE:35000:1:R;Alpina B8|X:SEDAN:140000:1.3:A;B7|X:SEDAN:140000:1.5:A;1M|X:COUPE:48000:0.9:R;M3Ci|X:COUPE:62000:1:R;Alpina|X:SEDAN:90000:1.3:R",
  Buick: "Enclave|u3;Encore GX|u0;Envision|u2;Envista|u0;Encore|u0;Regal|ms;Regal TourX|wg;Cascada|X:CONVERTIBLE:37000:1.4:F;LaCrosse|ls;Verano|cs;Lucerne|ls;Allure|ms;Rainier|u2;Rendezvous|u2;Terraza|mv;Century|ms;LeSabre|ls;Park Avenue|ls",
  Cadillac: "CT4|lc;CT5|lm;Escalade|l3;Escalade ESV|l3;Escalade IQ|X:SUV:130000:2:A;Escalade IQL|X:SUV:150000:2:A;Lyriq|X:SUV:60000:1.9:R50A50;Optiq|X:SUV:54000:1.9:A;Vistiq|X:SUV:78000:1.9:A;XT5|l1;XT4|l0;XT6|l2;CT6|lf;ATS|lc;CTS|lm;XTS|lm;ELR|X:COUPE:75000:1.7:F;SRX|l1;DTS|lm;STS|lm;XLR|X:CONVERTIBLE:85000:1:R;Deville|ls;Seville|ls;Eldorado|X:COUPE:40000:1.2:F;Catera|lc",
  Chevrolet: "Blazer|u2;Bolt|X:HATCHBACK:28000:1.7:F;Colorado|p0;Corvette|X:COUPE:72000:0.8:R;Equinox|X:SUV:33500:1.05:F70A30;Silverado|REF;Silverado HD|p2;Suburban|uf;Suburban HD|uf;Tahoe|uf;Trailblazer|u0;Traverse|u3;Trax|u0;Malibu|ms;Camaro|X:COUPE:40000:0.9:R;Traverse Limited|u3;Bolt EUV|X:SUV:30000:1.7:F;Bolt EV|X:HATCHBACK:28000:1.7:F;Silverado LTD|p1;Spark|sb;Aveo|ss;Impala|ls;Sonic|ss;Tracker|u0;Cruze|cs;Silverado LD|p1;Volt|X:HATCHBACK:34000:1.6:F;SS|X:SEDAN:50000:0.9:R;Cruze Limited|cs;Impala Limited|ls;Malibu Limited|ms;Orlando|X:MINIVAN:30000:1.3:F;Avalanche|p1;HHR|X:WAGON:25000:1.2:F;Cobalt|ss;Uplander|mv;C/K Pickup|p1;SSR|X:CONVERTIBLE:45000:0.9:R;Astro Van|X:MINIVAN:30000:1.2:R50A50;Cavalier|ss;Malibu Classic|ms;S-10 Pickup|p0;Venture|mv;Monte Carlo|X:COUPE:30000:1.2:F;Lumina|ms;Metro|sb;Geo Prizm|cs;Express|DROP",
  Chrysler: "Grand Caravan|X:MINIVAN:33000:1.3:F;Pacifica|X:MINIVAN:46000:1.15:F70A30;Voyager|X:MINIVAN:38000:1.25:F;300|rs;200|ms;Town and Country|X:MINIVAN:37000:1.3:F;300C|rs;PT Cruiser|X:WAGON:22000:1.1:F;Sebring|ms;Aspen|u3;Crossfire|X:COUPE:34000:1:R;Cirrus|ms;Concorde|ls;Intrepid|ls;Neon|ss;Prowler|DROP;LHS|ls",
  Dodge: "Charger|X:SEDAN:44000:1.15:R70A30;Durango|X:SUV:48000:1.1:R45A55;Hornet|X:SUV:36000:1.4:A;Challenger|X:COUPE:43000:0.9:R70A30;Grand Caravan|X:MINIVAN:33000:1.3:F;Journey|u1;Viper|X:COUPE:95000:0.6:R;Dart|cs;Avenger|ms;Caliber|ch;Dakota|p0;Nitro|u2;Ram|p1;Magnum|wg;Stratus|ms;Neon|ss;Caravan|mv;Intrepid|ls;Caravan/Grand Caravan|mv;Sprinter|DROP",
  FIAT: "500e|X:HATCHBACK:34000:1.7:F;500X|u0;124 Spider|X:CONVERTIBLE:28000:1:R;500L|X:WAGON:23000:1.3:F;500|sb",
  Ford: "Bronco|X:SUV:44000:0.6:W;Bronco Sport|X:SUV:33500:0.95:A;Escape|X:SUV:34500:1.1:F50A50;Expedition|uf;Expedition MAX|uf;Explorer|X:SUV:46000:1.1:R50A50;F-150|REF;F-250|p2;F-350|p2;Maverick|pu;Mustang|X:COUPE:42000:0.8:R;Mustang Mach-E|X:SUV:46000:1.7:R50A50;Ranger|p0;Edge|u2;Ecosport|u0;GT|DROP;Fusion|ms;Fiesta|sb;Flex|X:WAGON:36000:1.25:F50A50;Taurus|ls;C-Max|X:WAGON:28000:1.4:F;Focus|cs;Expedition EL|uf;Crown Victoria|ls;Explorer Sport Trac|p0;Taurus X|u2;Five Hundred|ls;Freestar|mv;Freestyle|u2;Excursion|uf;Thunderbird|X:CONVERTIBLE:42000:0.9:R;F-150 Heritage|p1;Explorer Sport|u2;Windstar|mv;ZX2|X:COUPE:18000:1.2:F;Escort|ss;Contour|ms",
  Genesis: "G70|lc;G80|lm;G90|lf;GV60|X:SUV:54000:1.7:A;GV60 Magma|X:SUV:80000:1.8:A;GV70|l1;GV80|l2",
  GMC: "Acadia|u3;Canyon|p0;Hummer EV Pickup|X:PICKUP:98000:2:A;Hummer EV SUV|X:SUV:100000:2:A;Sierra|X:PICKUP:63000:1.4:R40W60;Sierra HD|p2;Terrain|u1;Yukon|uf;Yukon XL|uf;Sierra Limited|p1;Envoy|u2;Jimmy Utility|u2;Safari|X:MINIVAN:30000:1.2:R;Sonoma|p0;Savana|DROP",
  Honda: "Accord|REF;Civic|REF;CR-V|REF;Civic Type R|X:HATCHBACK:46000:0.7:F;HR-V|u0;Odyssey|X:MINIVAN:43000:1:F;Passport|X:SUV:46000:1:F40A60;Pilot|X:SUV:48000:1:F40A60;Prelude|X:COUPE:43000:0.8:F;Prologue|X:SUV:48000:1.8:F50A50;Ridgeline|X:PICKUP:41500:0.9:A;Civic Si|X:SEDAN:30000:0.9:F;Insight|X:SEDAN:28000:1.1:F;Clarity|X:SEDAN:34000:1.8:F;Fit|sb;CR-Z|X:COUPE:21000:1:F;Crosstour|X:HATCHBACK:34000:1.2:F40A60;Accord Crosstour|X:HATCHBACK:34000:1.2:F40A60;Element|X:SUV:25000:0.9:F50A50;S2000|X:CONVERTIBLE:35000:0.4:R;FCX Clarity|DROP",
  Hyundai: "Elantra|X:SEDAN:25500:1.05:F;Elantra N|X:SEDAN:36000:0.9:F;Ioniq 5|X:SUV:44000:1.7:R50A50;Ioniq 5 N|X:SUV:68000:1.6:A;Ioniq 6 N|X:SEDAN:65000:1.6:A;Ioniq 9|X:SUV:60000:1.7:R40A60;Kona|u0;Nexo|X:SUV:60000:2.2:F;Palisade|u3;Santa Cruz|pu;Santa Fe|u2;Sonata|X:SEDAN:31000:1.15:F;Tucson|u1;Venue|u0;Ioniq 6|X:SEDAN:43000:1.7:R50A50;Kona N|X:SUV:36000:1.1:F;Accent|ss;Ioniq|X:HATCHBACK:28000:1.5:F;Veloster N|X:HATCHBACK:34000:0.95:F;Veloster|X:HATCHBACK:23000:1.1:F;Elantra GT|ch;Santa Fe XL|u3;Azera|ls;Santa Fe Sport|u2;Equus|lf;Genesis|lm;Genesis Coupe|X:COUPE:30000:0.95:R;Entourage|mv;Veracruz|u3;Elantra Touring|ch;Tiburon|X:COUPE:21000:1.1:F;XG350|ls;XG300|ls;Xcient|DROP",
  Infiniti: "QX60|l2;QX65|X:SUV:60000:1.5:A;QX80|X:SUV:107000:2.9:R40W60;QX50|l1;QX55|X:SUV:56000:1.5:F30A70;Q50|lc;Q60|lq;Q70|lm;Q70L|lm;QX30|l0;QX70|l1;Q40|ll;EX35|l1;FX37|l1;FX50|l1;G37|lc;JX35|l2;M35h|lm;M37|lm;M56|lm;QX56|l3;FX35|l1;G25|lc;M35|lm;M45|lm;G35|lc;FX45|l1;Q45|lm;I35|lm;QX4|u2;G20|ll;I30|lm",
  Jaguar: "F-PACE|l1;E-PACE|l0;F-TYPE|X:COUPE:72000:1.3:R50A50;I-PACE|X:SUV:72000:2:A;XF|lm;XE|lc;XJ|lf;XK|X:COUPE:90000:1.3:R;S-Type|lm;X-Type|lc;XJR|lf;Vanden Plas|lf;XK8|X:COUPE:75000:1.3:R;XJ8|lf",
  Jeep: "Cherokee|X:SUV:36000:1.05:F40W60;Compass|u1;Gladiator|X:PICKUP:46000:0.7:W;Grand Cherokee|X:SUV:46000:1.1:R40W60;Grand Cherokee L|X:SUV:53000:1.15:R40W60;Grand Wagoneer|l3;Grand Wagoneer L|l3;Recon|X:SUV:62000:1.7:W;Wagoneer S|X:SUV:72000:1.8:A;Wrangler|X:SUV:44000:0.55:W;Wagoneer|X:SUV:68000:1.4:R30W70;Wagoneer L|X:SUV:72000:1.4:R30W70;Renegade|u0;Patriot|u0;Wrangler JK|X:SUV:30000:0.6:W;Liberty|u1;Commander|u3",
  Kia: "Carnival|X:MINIVAN:41000:1.1:F;EV3|X:SUV:36000:1.7:F;EV6|X:SUV:46000:1.7:R50A50;EV9|X:SUV:68000:1.8:R30A70;K4|cs;K5|X:SEDAN:30000:1.1:F70A30;Niro|X:SUV:30000:1.2:F;Seltos|u0;Sorento|X:SUV:38000:1.05:F40A60;Sportage|u1;Telluride|X:SUV:46000:0.95:F40A60;Soul|X:HATCHBACK:24000:1.1:F;Forte|cs;Rio|ss;Stinger|X:SEDAN:45000:1.2:R50A50;Sedona|mv;Cadenza|ls;K900|lf;Optima|ms;Forte Koup|X:COUPE:21000:1.2:F;Rondo|X:WAGON:22000:1.3:F;Borrego|u3;Amanti|ls;Spectra|ss;Sephia|ss",
  "Land Rover": "Defender|X:SUV:68000:1.2:A;Discovery|l2;Discovery Sport|l0;Range Rover|X:SUV:118000:2.2:A;Range Rover Evoque|l0;Range Rover Sport|X:SUV:100000:1.8:A;Range Rover Velar|l1;New Range Rover|X:SUV:118000:2.2:A;LR4|l2;LR2|l0;LR3|l2;Freelander|u1",
  Lexus: "ES|X:SEDAN:44000:1:F70A30;GX|X:SUV:68000:0.8:W;IS|lc;LC|X:COUPE:100000:1.1:R;LS|lf;LX|X:SUV:100000:1:W;NX|l1;RX|X:SUV:53000:1:F40A60;RZ|X:SUV:60000:1.8:A;TX|X:SUV:68000:1.2:F30A70;TZ|X:SUV:75000:1.8:A;UX|l0;RC|lq;GS|lm;CT|X:HATCHBACK:34000:1.2:F;LFA|DROP;HS|ll;SC|X:CONVERTIBLE:68000:1.1:R",
  Lincoln: "Aviator|l2;Corsair|l0;Nautilus|l1;Navigator|l3;Navigator L|l3;Continental|lm;MKZ|lc;MKC|l0;MKT|l2;MKX|l1;MKS|lm;Town Car|ls;Mark LT|p1;LS|lc;Zephyr|lc;Blackwood|p1",
  Lucid: "Air|X:SEDAN:90000:1.9:A;Gravity|X:SUV:95000:1.9:A",
  Maserati: "Grancabrio|X:CONVERTIBLE:185000:1.4:R;Granturismo|X:COUPE:175000:1.3:R50A50;Grecale|X:SUV:78000:1.6:A;MCPura|X:COUPE:250000:0.8:R;MC20|DROP;Ghibli|X:SEDAN:80000:1.7:R50A50;Levante|X:SUV:88000:1.7:A;Quattroporte|X:SEDAN:115000:1.8:R50A50;Coupe|X:COUPE:90000:1.2:R;Spyder|X:CONVERTIBLE:95000:1.2:R",
  Mazda: "CX-30|u0;CX-5|REF;CX-50|X:SUV:36000:0.95:A;CX-90|X:SUV:50500:1.15:R20A80;Mazda3|X:SEDAN:26500:1:F60A40;MX-5|X:CONVERTIBLE:33000:0.6:R;CX-70|X:SUV:52000:1.2:A;CX-9|u3;MX-30|X:SUV:34000:2:F;CX-3|u0;Mazda2|sb;Mazda6|ms;Mazda5|X:MINIVAN:25000:1.1:F;CX-7|u1;RX-8|X:COUPE:28000:0.9:R;Tribute|u1;B-Series|p0;MPV|mv;Protege|cs;626|ms;Millenia|ls",
  "Mercedes-Benz": "AMG GT|X:COUPE:140000:0.8:R50A50;C-Class|lc;CLA-Class|ll;CLE|lq;E-Class|lm;EQE-Class SUV|X:SUV:80000:2:R50A50;EQS-Class Sedan|X:SEDAN:105000:2.2:R;EQS-Class SUV|X:SUV:108000:2.2:A;G-Class|X:SUV:162000:0.85:A;GLC-Class|l1;GLE-Class|l2;GLS-Class|l3;S-Class|lf;SL-Class|X:CONVERTIBLE:110000:1.4:R;EQE-Class Sedan|X:SEDAN:77000:2.1:R;GLA-Class|l0;GLB-Class|X:SUV:44000:1.35:F40A60;EQB-Class|X:SUV:54000:1.8:A;CLS-Class|X:SEDAN:75000:1.4:R50A50;A-Class|ll;B-Class|X:HATCHBACK:36000:1.4:F;GLK-Class|l1;M-Class|l2;GL-Class|l2;SLK-Class|X:CONVERTIBLE:50000:1.2:R;ML-Class|l2;CL-Class|X:COUPE:120000:1.5:R;R-Class|X:WAGON:55000:1.5:A;CLK-Class|lq;SLC-Class|X:CONVERTIBLE:56000:1.2:R;SLS-Class|DROP;SLR McLaren|DROP;Metris|DROP;Sprinter|DROP;eSprinter|DROP",
  MINI: "Cooper Convertible|X:CONVERTIBLE:35000:1.1:F;Countryman|X:SUV:38000:1.2:F40A60;Hardtop|X:HATCHBACK:30000:1.1:F;Clubman|X:WAGON:36000:1.2:F50A50;Paceman|X:SUV:30000:1.3:F;Cooper Coupe|X:COUPE:29000:1.1:F;Cooper Roadster|X:CONVERTIBLE:32000:1.1:F;Cooper|X:HATCHBACK:26000:1.1:F",
  Mitsubishi: "Outlander|X:SUV:33000:1.15:F50A50;Outlander Sport|u0;Eclipse Cross|u0;Mirage|sb;Mirage G4|ss;RVR|u0;i-MiEV|X:HATCHBACK:23000:2:F;Lancer|cs;Lancer SportBack|ch;Lancer Evolution|X:SEDAN:40000:0.9:A;Eclipse|X:COUPE:25000:1.1:F;Galant|ms;Endeavor|u2;Raider|p0;Montero|u3;Diamante|ls;Montero Sport|u2",
  Nissan: "Altima|X:SEDAN:30000:1.15:F70A30;Ariya MPV|X:SUV:44000:1.8:F50A50;Armada|uf;Frontier|X:PICKUP:35000:0.9:R50W50;Kicks MPV|u0;Leaf|X:HATCHBACK:31000:1.8:F;Murano|u2;Nissan Z|X:COUPE:45000:0.8:R;Pathfinder|X:SUV:43000:1.15:F40A60;Rogue|X:SUV:33500:1.05:F45A55;Sentra|X:SEDAN:23500:1.1:F;Kicks Play|u0;Versa|ss;Ariya Hatchback|X:SUV:44000:1.8:F50A50;GT-R|X:COUPE:125000:0.6:A;Kicks|u0;NV200|DROP;Titan|X:PICKUP:50000:1.3:R40W60;Maxima|ls;370Z|X:COUPE:38000:0.85:R;Rogue Sport|u0;NV|DROP;Versa Note|sb;Juke|u0;Quest|mv;Xterra|X:SUV:34000:0.8:R40W60;Cube|X:WAGON:21000:1.2:F;Rogue Select|u1;350Z|X:COUPE:30000:0.9:R;X-Trail|DROP;Altra-EV|DROP;240SX|X:COUPE:25000:0.8:R",
  Polestar: "Polestar 2|X:SEDAN:50000:1.7:F40A60;Polestar 3|X:SUV:75000:1.9:A;Polestar 4|X:SUV:56000:1.8:A;Polestar 1|X:COUPE:155000:1.2:A",
  Porsche: "911|REF;Cayenne|X:SUV:92000:0.9:A;Macan|X:SUV:68000:0.9:A;Panamera|X:SEDAN:105000:1.2:R30A70;Taycan|X:SEDAN:105000:1.7:R30A70;718 Boxster|X:CONVERTIBLE:75000:0.35:R;718 Cayman|X:COUPE:72000:0.3:R;718 Spyder|X:CONVERTIBLE:100000:0.3:R;Boxster|X:CONVERTIBLE:65000:0.45:R;Cayman|X:COUPE:66000:0.45:R;918|DROP",
  Ram: "1500|X:PICKUP:58000:1.4:R40W60;2500|p2;3500|p2;4500|DROP;5500|DROP;ProMaster 1500|DROP;ProMaster 2500|DROP;ProMaster 3500|DROP;Promaster City|DROP;4000|DROP;Cargo Van|DROP",
  Rivian: "R1S|X:SUV:80000:1.6:A;R1T|X:PICKUP:78000:1.6:A;R2|X:SUV:48000:1.7:A;EDV|DROP;RCV|DROP",
  smart: "EQ Fortwo|X:HATCHBACK:25000:2:R;Fortwo|X:HATCHBACK:19000:1.3:R;smart|X:HATCHBACK:15000:1.3:R",
  Subaru: "Ascent|X:SUV:42000:0.95:A;BRZ|X:COUPE:32000:0.75:R;Crosstrek|X:SUV:30000:0.85:A;Forester|X:SUV:34000:0.85:A;Impreza|X:SEDAN:24500:0.9:A;Outback|X:SUV:38000:0.9:A;Solterra|X:SUV:46000:1.8:A;Trailseeker|X:SUV:44000:1.5:A;Uncharted|X:SUV:44000:1.7:A;WRX|X:SEDAN:36000:0.8:A;Legacy|X:SEDAN:28500:1:A;XV CrossTrek|X:SUV:26000:0.9:A;B9 Tribeca|X:SUV:34000:1.1:A;Baja|X:PICKUP:25000:0.9:A",
  Tesla: "Model 3|REF;Model Y|X:SUV:48000:1.5:R40A60;Model S|X:SEDAN:82000:1.9:A;Model X|X:SUV:92000:1.9:A;Cybertruck|X:PICKUP:82000:1.7:A;Cybercab|DROP;Semi|DROP;Roadster|DROP",
  Toyota: "4Runner|X:SUV:50500:0.55:R30W70;bZ|X:SUV:44000:1.7:F40A60;bZ Woodland|X:SUV:48000:1.7:A;C-HR|u0;Camry|REF;Corolla|REF;Corolla Cross|u0;Crown|X:SEDAN:44000:1.1:A;Crown Signia|X:SUV:46000:1.2:A;GR Corolla|X:HATCHBACK:40000:0.7:A;GR86|X:COUPE:32000:0.75:R;Grand Highlander|X:SUV:54000:1:F30A70;Highlander|X:SUV:44500:0.95:F40A60;Land Cruiser|X:SUV:68000:0.6:W;Mirai|X:SEDAN:51000:2.2:R;Prius|X:HATCHBACK:30500:0.95:F80A20;Prius Prime|X:HATCHBACK:35000:1:F;RAV4|REF;RAV4 Prime|X:SUV:46000:0.9:A;Sequoia|X:SUV:72000:0.8:R20W80;Sienna|X:MINIVAN:42500:0.85:F50A50;Supra|X:COUPE:57000:0.7:R;Tacoma|REF;Tundra|X:PICKUP:57000:1.05:R40W60;bZ4X|X:SUV:44000:1.9:F40A60;Venza|X:SUV:41000:1:A;Avalon|X:SEDAN:40000:1.05:F;86|X:COUPE:29000:0.75:R;Prius C|sb;Yaris|sb;Yaris iA|ss;Corolla iM|ch;Prius V|X:WAGON:30000:1.1:F;Scion FR-S|X:COUPE:29000:0.75:R;Scion iA|ss;Scion iM|ch;Scion tC|X:COUPE:22000:1.1:F;Scion iQ|sb;Scion xB|X:WAGON:21000:1.1:F;FJ Cruiser|X:SUV:37000:0.5:W;Scion xD|sb;Corolla Matrix|ch;Camry Solara|X:COUPE:29000:1.1:F;MR2|X:CONVERTIBLE:28000:0.8:R;Celica|X:COUPE:24000:1:F;Scion xA|sb;Echo|ss;FCHV-adv|DROP",
  Volkswagen: "Atlas|X:SUV:42500:1.1:F40A60;Atlas Cross Sport|X:SUV:42000:1.1:F40A60;Golf GTI|X:HATCHBACK:35000:0.9:F;Golf R|X:HATCHBACK:46000:0.9:A;ID.4|X:SUV:41000:1.8:R50A50;Jetta|X:SEDAN:24500:1.15:F;Jetta GLI|X:SEDAN:33000:1:F;Taos|u0;Tiguan|X:SUV:34000:1.1:F40A60;GTI|X:HATCHBACK:30000:0.95:F;ID. Buzz|X:MINIVAN:61000:1.9:R50A50;Arteon|X:SEDAN:43000:1.3:F40A60;Passat|X:SEDAN:30000:1.2:F;Golf|ch;e-Golf|X:HATCHBACK:32000:1.8:F;Golf Alltrack|X:WAGON:31000:1.1:A;Golf SportWagen|X:WAGON:28000:1.1:F;Beetle|X:HATCHBACK:23000:1.1:F;CC|ms;Tiguan Limited|u1;Touareg|l2;Eos|X:CONVERTIBLE:35000:1.2:F;Jetta SportWagen|X:WAGON:27000:1.1:F;Routan|mv;GLI|X:SEDAN:28000:1:F;Rabbit|ch;R32|X:HATCHBACK:34000:0.9:A;Jetta Wagon|X:WAGON:25000:1.1:F;Phaeton|lf;EuroVan|X:MINIVAN:35000:1.1:F;Cabrio|X:CONVERTIBLE:24000:1.1:F",
  Volvo: "EX30|X:SUV:40000:1.8:A;EX30 CC|X:SUV:44000:1.8:A;EX60|X:SUV:60000:1.8:A;EX90|X:SUV:82000:1.9:A;S90|lm;XC60|l1;XC90|l2;EC40|X:SUV:55000:1.8:A;EX40|X:SUV:54000:1.8:A;V60CC|X:WAGON:50000:1.3:A;V90CC|X:WAGON:62000:1.3:A;XC40|l0;S60|lc;V60|X:WAGON:46000:1.3:A;C40|X:SUV:56000:1.8:A;V90|X:WAGON:58000:1.3:A;S60CC|lc;S80|lm;XC70|X:WAGON:44000:1.2:A;C30|X:HATCHBACK:26000:1.2:F;C70|X:CONVERTIBLE:42000:1.2:F;C70 / C30|X:CONVERTIBLE:42000:1.2:F;S40|ll;V50|X:WAGON:27000:1.2:F;V70|X:WAGON:36000:1.2:F;V40|ch;S70|lc;Cab Behind Engine|DROP;Cab Over Engine HT|DROP;Cab Over Engine LT|DROP;F12 w/F7 Cab|DROP;F6 w/F7 Cab|DROP;VS|DROP;VT|DROP"
};
// Anything else the catalog lists that a normal used-car site would not sell. Applied per make.
const DROP_ANYWHERE = new Set([
  "BrightDrop", "Motorhome Chassis", "'34", "GT MKII", "Mustang GTD", "Transit", "Transit Connect", "E-150", "E-250",
  "E-350", "E-450", "E-550", "F-450", "F-550", "F-600", "F-650", "F-750", "F-800", "B-750", "City Express", "Ducato", "Freemont",
  "Cruise Origin AV", "Hearse", "Limousine", "Commercial Chassis", "Incomplete", "3 ton", "B7", "U100", "GMT-400", "C5",
  "C6", "C7", "S-10 Blazer", "Electric Vehicle", "Caprice Police Vehicle", "Matiz", "Kalos", "Optra", "Epica", "Onix",
  "Celestiq", "Ram Chassis Cab", "Ram Van", "Ram Wagon", "Captiva Sport", "8C Competizione Spider", "MC20", "Ram Wagon"
]);

function parseMix(spec) {
  const mix = [];
  for (const [, letter, digits] of spec.matchAll(/([FRAW])(\d+)?/g)) mix.push([letter, Number(digits ?? 100)]);
  const total = mix.reduce((sum, [, w]) => sum + w, 0);
  return mix.map(([letter, w]) => [{ F: "FWD", R: "RWD", A: "AWD", W: "4WD" }[letter], w / total]);
}

// Which preset or tuple applies to one model? Returns null when a used-car site would not list it.
const table = new Map();
for (const [make, text] of Object.entries(MODELS)) {
  const rows = new Map();
  for (const entry of text.split(";")) {
    const cut = entry.lastIndexOf("|");
    rows.set(entry.slice(0, cut), entry.slice(cut + 1));
  }
  table.set(make, rows);
}

function bmwCode(model) {
  if (/^[12]\d\d|^M2\d\d|^M235|^M240/.test(model)) return "X:COUPE:45000:1.3:R";
  if (/^3\d\d/.test(model)) return "lc";
  if (/^4\d\d/.test(model)) return "lq";
  if (/^5\d\d|^ActiveHybrid 5/.test(model)) return "lm";
  if (/^6\d\d/.test(model)) return "X:COUPE:90000:1.5:R50A50";
  if (/^7\d\d|^ActiveHybrid 7/.test(model)) return "lf";
  if (/^8\d\d/.test(model)) return "X:COUPE:100000:1.3:R50A50";
  if (/^M\d\d?\d?/.test(model)) return "X:SEDAN:95000:1.1:R50A50";
  if (/^ActiveHybrid 3/.test(model)) return "lc";
  return null;
}

function resolve(make, model, types) {
  const rows = table.get(make);
  let code = rows?.get(model);
  if (code === undefined && make === "BMW") code = bmwCode(model);
  if (code === "DROP" || DROP_ANYWHERE.has(model)) return null;
  const brandK = BRAND_K[make] ?? 1;
  let spec;
  let fromRef = false;
  if (code === "REF") {
    spec = REF[make + "|" + model];
    fromRef = true;
  } else if (code?.startsWith("X:")) {
    const [, body, price, k, drive] = code.split(":");
    spec = [body, Number(price), Number(k), drive];
    fromRef = true; // k in an explicit tuple is final, the make multiplier does not apply
  } else if (code) {
    spec = PRESET[code];
  } else {
    const [car, suv, truck] = BRAND_DEFAULT[make] ?? ["cs", "u1", "p0"];
    const t = types[0];
    spec = PRESET[t === "truck" ? truck : t === "mpv" ? suv : car];
  }
  const [body, newPrice, k, drive] = spec;
  const fixed = BRAND_DRIVE[make];
  return { body, newPrice, k: fromRef ? k : k * brandK, drive: parseMix(fixed && !fromRef ? fixed : drive) };
}

const profiles = new Map();
export function profile(make, model, types = ["car"]) {
  const key = make + "|" + model;
  if (!profiles.has(key)) profiles.set(key, resolve(make, model, types));
  return profiles.get(key);
}

// Used-car listings only include model years that can be on a used lot in late 2026.
export const listedYear = year => year >= 2000 && year <= MARKET_YEAR;

// ---- depreciation ------------------------------------------------------------------------
const BASE = [0.92, 0.84, 0.78, 0.72, 0.68, 0.64, 0.595, 0.55, 0.51, 0.47, 0.435, 0.40, 0.37, 0.345, 0.32, 0.30,
  0.28, 0.26, 0.245, 0.23, 0.215, 0.20, 0.19, 0.18, 0.17, 0.16, 0.15];
const baseAt = age => BASE[Math.min(age, BASE.length - 1)];

export function baseValue(newPrice, k, age) {
  // Models that hold value (k < 1) converge toward the average curve once they are old.
  const exponent = k < 1 ? k + (1 - k) * Math.min(1, Math.max(0, (age - 8) / 14)) : k;
  return newPrice * Math.pow(baseAt(age), exponent);
}

const expectedMiles = age => age === 0 ? 4000 : age <= 10 ? 3000 + 11500 * age : 118000 + 8000 * (age - 10);

// ---- US cities ---------------------------------------------------------------------------
export const CITIES = [
  "New York, NY", "Brooklyn, NY", "Buffalo, NY", "Rochester, NY", "Albany, NY", "Los Angeles, CA", "San Diego, CA",
  "San Jose, CA", "San Francisco, CA", "Sacramento, CA", "Fresno, CA", "Irvine, CA", "Chicago, IL", "Naperville, IL",
  "Houston, TX", "Dallas, TX", "Austin, TX", "San Antonio, TX", "Fort Worth, TX", "El Paso, TX", "Phoenix, AZ",
  "Tucson, AZ", "Mesa, AZ", "Philadelphia, PA", "Pittsburgh, PA", "Allentown, PA", "Jacksonville, FL", "Miami, FL",
  "Tampa, FL", "Orlando, FL", "Fort Lauderdale, FL", "Atlanta, GA", "Savannah, GA", "Charlotte, NC", "Raleigh, NC",
  "Columbus, OH", "Cleveland, OH", "Cincinnati, OH", "Detroit, MI", "Grand Rapids, MI", "Ann Arbor, MI", "Seattle, WA",
  "Spokane, WA", "Portland, OR", "Eugene, OR", "Denver, CO", "Colorado Springs, CO", "Boston, MA", "Worcester, MA",
  "Minneapolis, MN", "Saint Paul, MN", "Milwaukee, WI", "Madison, WI", "Indianapolis, IN", "Nashville, TN",
  "Memphis, TN", "Louisville, KY", "Kansas City, MO", "St. Louis, MO", "Oklahoma City, OK", "Tulsa, OK",
  "Las Vegas, NV", "Reno, NV", "Salt Lake City, UT", "Albuquerque, NM", "New Orleans, LA", "Baton Rouge, LA",
  "Birmingham, AL", "Richmond, VA", "Virginia Beach, VA", "Baltimore, MD", "Newark, NJ", "Hartford, CT",
  "Providence, RI", "Burlington, VT", "Manchester, NH", "Portland, ME", "Omaha, NE", "Des Moines, IA", "Boise, ID",
  "Charleston, SC", "Little Rock, AR", "Anchorage, AK", "Honolulu, HI", "Wichita, KS", "Overland Park, KS", "Jackson, MS",
  "Billings, MT", "Fargo, ND", "Sioux Falls, SD", "Charleston, WV", "Cheyenne, WY", "Wilmington, DE", "Washington, DC"
];

function pickDrive(mix, u) {
  let total = 0;
  for (const [drive, weight] of mix) {
    total += weight;
    if (u < total) return drive;
  }
  return mix.at(-1)[0];
}

/**
 * One synthetic listing for a catalog model-year.
 * claimed: the drivetrain the seller advertises. truth: what the VIN really decodes to.
 * About one in nine AWD/4WD claims is overstated (the audit demo needs those).
 */
export function listing({ make, model, year, code, spec, forceAwdClaim = false, damageRoll, variant = 0 }) {
  const age = Math.max(0, MARKET_YEAR - year);
  // The first listing of a model year keeps its original numbers; copies of it get their own seed.
  const seed = variant ? Math.imul(code ^ Math.imul(variant, 0x9e3779b1), 0x85ebca6b) >>> 8 : code;
  const rnd = salt => unit(seed, year, salt);
  const claimed = forceAwdClaim ? "AWD" : pickDrive(spec.drive, rnd(101));
  const overstated = (claimed === "AWD" || claimed === "4WD") && rnd(102) < 0.11;
  const body = spec.body;
  const truth = overstated
    ? (body === "SUV" || body === "PICKUP" || body === "MINIVAN" ? "4x2" : spec.drive.some(([d]) => d === "RWD") ? "RWD" : "FWD")
    : claimed;
  // Where a model comes both with and without all-wheel drive, the AWD one asks a little more.
  const driveFactor = (claimed === "AWD" || claimed === "4WD") && spec.drive.some(([d]) => d === "FWD" || d === "RWD") ? 1.035 : 1;
  const damage = damageRoll ?? damageFor(salt => unit(seed, year, 200 + salt), age);
  const engine = pickEngine(enginesFor(make, model, year), rnd(107));

  const annual = 0.55 + 0.7 * rnd(103) + 0.25 * rnd(104);
  const expected = expectedMiles(age);
  const miles = age === 0 ? Math.round(800 + 7200 * rnd(103)) : Math.min(275000, Math.round(expected * annual / 100) * 100);
  const mileAdj = Math.min(1.12, Math.max(0.78, 1 - 0.0042 * (miles - expected) / 1000));
  const noise = 0.95 + 0.1 * rnd(105);
  const floor = Math.max(2200, spec.newPrice * 0.03);
  const raw = Math.max(floor, baseValue(spec.newPrice, spec.k, age) * mileAdj * DAMAGE_PRICE[damage.damageLevel] * engineFactor(engine) * driveFactor * noise);
  // Dealer-style prices: 18,995 rather than 19,003.
  const price = raw >= 8000 ? Math.round(raw / 100) * 100 - 5 : Math.round(raw / 50) * 50 - 5;

  return {
    bodyStyle: body,
    askingPrice: Math.max(1995, price),
    mileage: miles,
    city: CITIES[Math.floor(rnd(106) * CITIES.length)],
    drivetrain: claimed,
    engine: engineInfo(engine),
    truth,
    damageLevel: damage.damageLevel,
    bodyWork: damage.bodyWork
  };
}

// True when the model has its own entry above (not the brand fallback).
export const hasExplicit = (make, model) => !!table.get(make)?.has(model) || (make === "BMW" && !!bmwCode(model));
