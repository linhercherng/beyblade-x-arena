interface Point{x:number;y:number;z:number}

export function combatTurn(current:number,target:number,blend:number){
 return current+Math.atan2(Math.sin(target-current),Math.cos(target-current))*blend;
}

/** Fit both model envelopes to the usable image, reserving the top for battle HUD. */
export function combatFrame(points:Point[],fov:number,aspect:number,azimuth:number){
 const focus=points.reduce((a,p)=>({x:a.x+p.x/points.length,y:a.y+p.y/points.length,z:a.z+p.z/points.length}),{x:0,y:0,z:0});
 const elevation=Math.atan(aspect<.8?1:.75),s=Math.sin(azimuth),c=Math.cos(azimuth),se=Math.sin(elevation),ce=Math.cos(elevation);
 const normal={x:s*ce,y:se,z:c*ce};
 const distance=combatDistance(points,focus,normal,fov,aspect);
 return {x:focus.x+normal.x*distance,y:focus.y+normal.y*distance,z:focus.z+normal.z*distance};
}

export function combatDistance(points:Point[],focus:Point,normal:Point,fov:number,aspect:number){
 const horizontalLength=Math.max(.001,Math.hypot(normal.x,normal.z));
 const s=normal.x/horizontalLength,c=normal.z/horizontalLength,se=normal.y,ce=horizontalLength;
 const tan=Math.tan(fov*Math.PI/360),horizontal=tan*aspect*.9;
 let distance=5.2;
 for(const p of points){
  const x=p.x-focus.x,y=p.y-focus.y,z=p.z-focus.z;
  const depth=x*s*ce+y*se+z*c*ce,right=x*c-z*s,up=-x*s*se+y*ce-z*c*se;
  const vertical=tan*(up>=0?.75:.68);
  distance=Math.max(distance,depth+Math.abs(right)/horizontal+.76*Math.hypot(1,horizontal)/horizontal,
   depth+Math.abs(up)/vertical+.76*Math.hypot(1,vertical)/vertical);
 }
 return distance;
}
