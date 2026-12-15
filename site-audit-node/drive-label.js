import { compareAwd } from "./lib/vin-evidence.js";

// Public, read-only action. Compare just a label, with no VIN or external query.
export const driveLabel={
  name:"compare_drivetrain",
  description:"Compare a supplied drivetrain label with an AWD claim. No VIN lookup.",
  effect:"read",
  inputSchema:{type:"object",additionalProperties:false,required:["drive"],
    properties:{drive:{type:"string",maxLength:80}}},
  execute:({drive})=>({comparison:compareAwd(drive),source:"label"})
};
