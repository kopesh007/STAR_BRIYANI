const fs=require("node:fs");
module.exports=function demo(){
 if(fs.existsSync(".env.local"))process.loadEnvFile(".env.local");
 Object.assign(process.env,{STAR_MODE:"demo",STAR_LOCAL:"loopback",APP_URL:"http://127.0.0.1:3100"});
 if(!process.env.MONGODB_URI||process.env.MONGODB_DB!=="star_biryani_demo")throw Error("Configure the demo replica set in .env.local");
};