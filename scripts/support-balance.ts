import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {runSuite,runEdges,runAllPairs} from './balance-suite.ts';
import {assertBalance} from './balance-gates.ts';
export function runSupportBalance(){
 const report={supportVersion:1,method:'雙方同等技巧：靠齒軌且命中完美區才應援，最多三次；獨立校準與驗收種子，另跑全型號配對及發射極端條件。',calibration:runSuite(256,49,true),validation:runSuite(1024,20261207,true),edges:runEdges(true),allPairs:runAllPairs(undefined,true)};
 writeFileSync(new URL('../artifacts/support-balance.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
 assert.ok(report.calibration.supports!>0&&report.validation.supports!>0,'應援驗收必須實際使用操作');
 assertBalance(report);
 console.log('節奏應援平衡通過',JSON.stringify({battles:report.calibration.battles+report.validation.battles+report.edges.battles+report.allPairs.battles,supports:report.validation.supports,types:report.validation.types,minSeconds:report.validation.minSeconds,maxSeconds:report.validation.maxSeconds}));
 return report;
}
