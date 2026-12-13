// EPA/DOE Fuel Economy Guides. Model-level gasoline configurations, not VIN proof.
const estimates = new Map([
  ["2019 NISSAN ROGUE",[27,"AWD 2.5 L"]],
  ["2019 HYUNDAI TUCSON",[23,"AWD 2.0 L"]],
  ["2019 MAZDA CX-5",[26,"4WD 2.5 L, non-turbo"]],
  ["2018 HONDA CR-V",[27,"AWD 2.4 L"]],
  ["2018 TOYOTA RAV4",[25,"AWD 2.5 L"]],
  ["2023 HYUNDAI KONA",[30,"AWD 2.0 L"]],
  ["2019 SUBARU OUTBACK",[28,"AWD 2.5 L"]]
]);

export function fuel({year,make,model},miles,price) {
  const entry=estimates.get([year,make,model].join(" ").toUpperCase());
  if (!entry || ![miles,price].every(v=>Number.isFinite(v) && v>0)) return null;
  const [mpg,variant]=entry;
  return {mpg,variant,annual:miles/mpg*price,
    source:"https://www.fueleconomy.gov/feg/pdfs/guides/FEG"+year+".pdf"};
}
