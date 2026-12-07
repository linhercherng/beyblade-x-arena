import type{Battle}from'./physics.ts';
export const SUPPORT_LIMIT=3,SUPPORT_COOLDOWN=480,SUPPORT_PERIOD=288;
export const SUPPORT_DURATION={perfect:.9,good:.6,early:.2,late:.2};
export const SUPPORT_LABEL={perfect:'完美',good:'合拍',early:'稍早',late:'稍晚'};
export function supportState(tick:number,attempts:readonly number[]){
 const phase=(tick%SUPPORT_PERIOD)/SUPPORT_PERIOD,distance=Math.abs(tick%SUPPORT_PERIOD-SUPPORT_PERIOD/2);
 const grade=distance<=12?'perfect':distance<=36?'good':phase<.5?'early':'late';
 const remaining=Math.max(0,SUPPORT_LIMIT-attempts.length),cooldown=Math.max(0,(attempts.at(-1)??-SUPPORT_COOLDOWN)+SUPPORT_COOLDOWN-tick);
 return{phase,grade,remaining,cooldown,ready:remaining>0&&cooldown===0}as const;
}
export function shouldSupport(b:Battle,player:0|1){
 const t=b.tops[player],state=supportState(b.tick,b.shouts[player]);
 return b.supportVersion===1&&b.time>5&&!b.result&&t.rpm>.24&&Math.hypot(t.x,t.z)>3.3&&state.ready&&state.grade==='perfect';
}
export function supportSummary(attempts:readonly number[]){
 const grades=attempts.map(t=>supportState(t,[]).grade);
 return`${grades.filter(g=>g==='perfect').length}次完美 · ${grades.filter(g=>g==='good').length}次合拍 · 已用${attempts.length}/${SUPPORT_LIMIT}`;
}
