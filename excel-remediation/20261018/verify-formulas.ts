import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Service } from "../../src/core/service.js";
import { excelVersions } from "../../src/shared/excel-compatibility.js";
const root=path.dirname(fileURLToPath(import.meta.url));
const svc=new Service(path.join(root,"native-fixture-db"));
try {
  for(const version of excelVersions) await svc.execute("excelFormulaExport",{version,formula:"=IFERROR(ROUNDUP(MAX(0,10-3),0),0)",cell:"D2",confirm:true},path.join(root,`profile-${version}.xlsx`));
  await fs.writeFile(path.join(root,"native-profile-cases.json"),JSON.stringify(excelVersions.map(version=>({file:`profile-${version}.xlsx`,cell:"D2",expected:7,profile:version})),null,2));
} finally {svc.workflow.dispose();svc.db.close();}
