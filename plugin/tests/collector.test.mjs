import { test } from "node:test";
import assert from "node:assert/strict";
import { observations } from "../src/assistant.ts";
test("one Collector per answer, missing event streams stay unknown",()=>{
 const id="kvc:3:branch:10.0.0.1:80";
 const snap={instances:[id],minutes:15,cpu:[{name:"kvc:3:branch:system",value:12.1}],events:[],appErrors:[]};
 assert.equal(observations("CPU?",snap,{}).CollectorCPUPercent,12);
 assert.equal(observations("Logs?",snap,{}).ApplicationErrors,null);
 snap.events=[{name:"kvc:3:branch:system",value:4}];
 assert.equal(observations("Logs?",snap,{}).ApplicationErrors,0);
 snap.instances.push("kvc:3:other:10.0.0.1:80");
 assert.equal(observations("CPU?",snap,{}).CollectorCPUPercent,null);
 assert.equal(observations("CPU?",snap,{target:id}).CollectorCPUPercent,12);
});
